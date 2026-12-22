"""Bakgrunnssjekk og varsling for nye/oppdaterte offentlege AO-lokalitetar.

Når serveren svarar raskt frå lokal SQLite (`KART_FRA_LOKAL_DB=1`), sjekkar
denne modulen AO i bakgrunnen med god avkjølingstid per kartrute (standard
15 minutt per ~0,02° rute). Berre offentlege lokalitetar som faktisk er nye
eller endra blir lagra og pusha vidare til klientar som lyttar via SSE.
"""

from collections import deque
from concurrent.futures import ThreadPoolExecutor
import logging
import math
import os
import threading
import time

logger = logging.getLogger('kryss')

DEFAULT_COOLDOWN_SEC = 900.0
DEFAULT_GRID_DEG = 0.02
MAX_HISTORY_ENTRIES = 500
MAX_TRACKED_CELLS = 1000


def _bbox_overlaps(site, bbox):
    if not bbox:
        return True
    lat = site.get('lat')
    lon = site.get('lon')
    if lat is None or lon is None:
        return False
    return (
        bbox['min_y'] <= lat <= bbox['max_y']
        and bbox['min_x'] <= lon <= bbox['max_x']
    )


def _cell_key(bbox, grid_deg=DEFAULT_GRID_DEG):
    center_lat = (bbox['min_y'] + bbox['max_y']) / 2.0
    center_lon = (bbox['min_x'] + bbox['max_x']) / 2.0
    return (
        round(center_lat / grid_deg),
        round(center_lon / grid_deg),
    )


class LocationUpdater:
    """Koordinerer skånsame bakgrunnssjekkar og push-historikk for lokalitetar."""

    def __init__(self, cooldown_sec=DEFAULT_COOLDOWN_SEC, grid_deg=DEFAULT_GRID_DEG, max_workers=2):
        self.cooldown_sec = float(cooldown_sec)
        self.grid_deg = float(grid_deg)
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix='loc-updater')
        self._cond = threading.Condition()
        self._revision = 0
        self._history = deque(maxlen=MAX_HISTORY_ENTRIES)
        self._cell_last_checked = {}
        self._in_flight = set()

    def current_revision(self):
        with self._cond:
            return self._revision

    def publish_updates(self, sites):
        """Registrer nye/endra offentlege lokalitetar og vekk alle SSE-lyttarar."""
        offentlege = [
            s for s in (sites or ())
            if isinstance(s, dict) and not s.get('isPrivate')
        ]
        if not offentlege:
            return 0
        with self._cond:
            self._revision += 1
            rev = self._revision
            for s in offentlege:
                self._history.append((rev, s))
            self._cond.notify_all()
        return rev

    def changes_since(self, since_rev, bbox=None):
        """Returner `(gjeldande_rev, liste_av_endra_offentlege_lokalitetar)`."""
        with self._cond:
            rev = self._revision
            if since_rev >= rev:
                return rev, []
            per_id = {}
            for entry_rev, site in self._history:
                if entry_rev > since_rev and _bbox_overlaps(site, bbox):
                    per_id[site.get('id')] = site
            return rev, list(per_id.values())

    def wait_for_updates(self, since_rev, timeout=20.0, bbox=None):
        """Vent til nye/endra lokalitetar kjem inn eller tidsavbrotet går ut."""
        deadline = time.monotonic() + max(0.0, float(timeout))
        with self._cond:
            while True:
                if self._revision > since_rev:
                    rev = self._revision
                    per_id = {}
                    for entry_rev, site in self._history:
                        if entry_rev > since_rev and _bbox_overlaps(site, bbox):
                            per_id[site.get('id')] = site
                    if per_id:
                        return rev, list(per_id.values())
                    # Dersom endringane var utanfor bbox, flytter me peikaren og ventar vidare.
                    since_rev = rev
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return self._revision, []
                self._cond.wait(timeout=remaining)

    def _run_check(self, cell, bbox, location_db, ao_mobile_base_url, fetcher, normalize_fn, resolve_super_fn):
        try:
            raw_sites = fetcher(bbox, ao_mobile_base_url)
            if not raw_sites:
                return
            sites = [
                normalize_fn(item, set())
                for item in raw_sites
                if isinstance(item, dict)
            ]
            # Me lagrar og pushar ALDRI andre sine private lokalitetar
            offentlege = [
                s for s in sites
                if s and not s.get('isPrivate') and s.get('id') is not None
                and s.get('name') and s.get('lat') is not None and s.get('lon') is not None
            ]
            if not offentlege:
                return
            if resolve_super_fn:
                resolve_super_fn(offentlege)
            if hasattr(location_db, 'upsert_locations_diff'):
                endra = location_db.upsert_locations_diff(offentlege, source='ao_bg')
            else:
                location_db.upsert_locations(offentlege, source='ao_bg')
                endra = offentlege
            if endra:
                rev = self.publish_updates(endra)
                logger.info(
                    '[LOKALITET-OPPDATERING] Fant %d nye/endra offentlege lokalitetar (rev=%d)',
                    len(endra),
                    rev,
                )
        except Exception as e:
            logger.debug('[LOKALITET-OPPDATERING] Bakgrunnssjekk feila (ignorert): %s', e)
        finally:
            with self._cond:
                self._in_flight.discard(cell)

    def schedule_check(
        self,
        bbox,
        location_db,
        ao_mobile_base_url='https://mobil.artsobservasjoner.no',
        *,
        fetcher=None,
        normalize_fn=None,
        resolve_super_fn=None,
        now=None,
    ):
        """Planlegg ein skånsam bakgrunnssjekk for kartruta dersom cooldown er utløpt.

        Returnerer True dersom eit bakgrunnsoppdrag vart sett i kø, False elles.
        """
        if not bbox or not location_db:
            return False
        if os.environ.get('LOKALITET_BAKGRUNNSSJEKK', '1') == '0':
            return False
        try:
            for k in ('min_x', 'max_x', 'min_y', 'max_y'):
                v = float(bbox[k])
                if not math.isfinite(v):
                    return False
        except (KeyError, TypeError, ValueError):
            return False

        cell = _cell_key(bbox, self.grid_deg)
        naa = time.monotonic() if now is None else float(now)
        with self._cond:
            if cell in self._in_flight:
                return False
            siste = self._cell_last_checked.get(cell)
            if siste is not None and (naa - siste) < self.cooldown_sec:
                return False
            if len(self._cell_last_checked) >= MAX_TRACKED_CELLS:
                self._cell_last_checked.clear()
            self._cell_last_checked[cell] = naa
            self._in_flight.add(cell)

        if fetcher is None or normalize_fn is None or resolve_super_fn is None:
            from src import api_handlers
            fetcher = fetcher or api_handlers._fetch_public_sites
            normalize_fn = normalize_fn or api_handlers._normalize_site
            resolve_super_fn = resolve_super_fn or api_handlers._resolve_super_sites

        bbox_copy = dict(bbox)
        self._executor.submit(
            self._run_check,
            cell,
            bbox_copy,
            location_db,
            ao_mobile_base_url,
            fetcher,
            normalize_fn,
            resolve_super_fn,
        )
        return True

    def reset_for_tests(self):
        with self._cond:
            self._revision = 0
            self._history.clear()
            self._cell_last_checked.clear()
            self._in_flight.clear()


_global_updater = LocationUpdater()


def get_updater():
    return _global_updater
