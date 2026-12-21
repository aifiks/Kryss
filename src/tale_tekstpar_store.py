"""SQLite-lager og validering for brukarane sine eigne tale-tekstpar (Whisper).

Lagrar normaliserte tekstpar (råtekst frå taleattkjenning → valt artsnamn)
per autentisert AO-brukar i eksisterande SQLite-database (`stats.db`), med
tidsstempel-basert konflikthandtering (siste endring vinn), tombstones for
sletting på tvers av einingar, deterministisk ETag og automatisk opprydding
av gamle tombstones.
"""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import time
import unicodedata


# Tydelege konstanter for kvotar, storleikar og levetid — enkle å justera.
MAX_ACTIVE_PAIRS_PER_USER = 3000
MAX_TOMBSTONES_PER_USER = 6000
MAX_FIELD_LENGTH = 100
MAX_TAXON_ID_LENGTH = 32
MAX_TAXON_GROUP_LENGTH = 16
MAX_BATCH_PAIRS = 1000
MAX_BODY_BYTES = 256 * 1024  # 256 KB
TOMBSTONE_TTL_DAYS = 180
TOMBSTONE_TTL_SECONDS = TOMBSTONE_TTL_DAYS * 24 * 60 * 60
MAX_FUTURE_SKEW_SECONDS = 300  # 5 minutt klokkeforskyving framover

# Tillatne artsgruppe-ID-ar er korte alfanumeriske strenger (vanlegvis tal som «8»).
_TAXON_GROUP_RE = re.compile(r'^[A-Za-z0-9_-]{1,16}$')
_TAXON_ID_RE = re.compile(r'^[A-Za-z0-9_-]{1,32}$')
# Kontrollerer HTML-teikn og kontrollteikn (C0, DEL, C1, samt vanlege bidi/zero-width-teikn).
_FORBUDNE_TEIKN_RE = re.compile(r'[<>]|[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]')
# Teiknsetting som normaliseringa av kjeldetekst erstattar med mellomrom (samsvarar med speech-learning.js).
_KILDE_TEIKNSETTING_RE = re.compile(r'[.,!?;:"\'«»()\[\]{}…\-–—/]')


class TaleTekstparFeil(ValueError):
    """Brukarretta validerings- eller kvotefeil med stabil feilkode til klienten."""

    def __init__(self, melding, kode='invalid_request', *, status=400, params=None):
        super().__init__(melding)
        self.kode = kode
        self.status = status
        self.params = params or {}


class UgyldigTekstpar(TaleTekstparFeil):
    """Eit tekstpar feila normalisering eller validering."""


class KvoteOverskride(TaleTekstparFeil):
    """Brukaren har nådd maksgrensa for aktive tekstpar."""

    def __init__(self, maks=MAX_ACTIVE_PAIRS_PER_USER):
        super().__init__(
            f'Du har nådd grensa på {maks} aktive tekstpar.',
            kode='quota_exceeded',
            status=400,
            params={'max': maks},
        )


def _har_forbudne_teikn(tekst):
    return bool(_FORBUDNE_TEIKN_RE.search(tekst))


def _kollaps_mellomrom(tekst):
    return re.sub(r'\s+', ' ', unicodedata.normalize('NFC', tekst)).strip()


def normaliser_kjeldetekst(raa):
    """Normaliser kjeldetekst (råtekst frå tale) til kanonisk oppslagsnøkkel.

    Avviser HTML-teikn, kontrollteikn, tom streng og lengd over MAX_FIELD_LENGTH.
    """
    if not isinstance(raa, str):
        raise UgyldigTekstpar('Kjeldetekst må vera tekst.', kode='invalid_pair')
    if _har_forbudne_teikn(raa):
        raise UgyldigTekstpar('Kjeldetekst inneheld ugyldige teikn.', kode='invalid_characters')
    rensa = _KILDE_TEIKNSETTING_RE.sub(' ', unicodedata.normalize('NFC', raa))
    rensa = _kollaps_mellomrom(rensa).casefold()
    if not rensa:
        raise UgyldigTekstpar('Kjeldetekst kan ikkje vera tom.', kode='empty_field')
    if len(rensa) > MAX_FIELD_LENGTH:
        raise UgyldigTekstpar(
            f'Kjeldetekst kan vera maks {MAX_FIELD_LENGTH} teikn.',
            kode='field_too_long',
            params={'max': MAX_FIELD_LENGTH},
        )
    return rensa


def normaliser_maaltekst(raa, *, felt_namn='Måltekst', tillat_tom=False):
    """Normaliser artsnamn / visningsnamn utan å endra stor/liten bokstav."""
    if raa is None:
        if tillat_tom:
            return ''
        raise UgyldigTekstpar(f'{felt_namn} kan ikkje vera tom.', kode='empty_field')
    if not isinstance(raa, str):
        raise UgyldigTekstpar(f'{felt_namn} må vera tekst.', kode='invalid_pair')
    if _har_forbudne_teikn(raa):
        raise UgyldigTekstpar(f'{felt_namn} inneheld ugyldige teikn.', kode='invalid_characters')
    rensa = _kollaps_mellomrom(raa)
    if not rensa:
        if tillat_tom:
            return ''
        raise UgyldigTekstpar(f'{felt_namn} kan ikkje vera tom.', kode='empty_field')
    if len(rensa) > MAX_FIELD_LENGTH:
        raise UgyldigTekstpar(
            f'{felt_namn} kan vera maks {MAX_FIELD_LENGTH} teikn.',
            kode='field_too_long',
            params={'max': MAX_FIELD_LENGTH},
        )
    return rensa


def normaliser_artsgruppe(raa):
    if raa is None or str(raa).strip() == '':
        return '8'
    if isinstance(raa, bool) or not isinstance(raa, (str, int)):
        raise UgyldigTekstpar('Ugyldig artsgruppe.', kode='invalid_pair')
    gruppe = str(raa).strip()
    if not _TAXON_GROUP_RE.fullmatch(gruppe):
        raise UgyldigTekstpar('Ugyldig artsgruppe.', kode='invalid_pair')
    return gruppe


def normaliser_taxon_id(raa):
    if raa is None or raa == '':
        return None
    if isinstance(raa, bool) or not isinstance(raa, (str, int)):
        raise UgyldigTekstpar('Ugyldig takson-ID.', kode='invalid_pair')
    tid = str(raa).strip()
    if not tid:
        return None
    if not _TAXON_ID_RE.fullmatch(tid):
        raise UgyldigTekstpar('Ugyldig takson-ID.', kode='invalid_pair')
    return tid


def parse_tidsstempel(verdi, *, fallback=None, tillat_none=False):
    """Konverter ISO-8601-streng eller unix-tidsstempel (sek/ms) til unix-sekund (float)."""
    if verdi is None or verdi == '':
        if tillat_none:
            return None
        if fallback is not None:
            return float(fallback)
        raise UgyldigTekstpar('Manglar gyldig tidsstempel.', kode='invalid_timestamp')
    if isinstance(verdi, bool):
        raise UgyldigTekstpar('Ugyldig tidsstempel.', kode='invalid_timestamp')
    if isinstance(verdi, (int, float)):
        ts = float(verdi)
        if ts != ts or ts <= 0:  # NaN eller ikkje-positiv
            raise UgyldigTekstpar('Ugyldig tidsstempel.', kode='invalid_timestamp')
        # Handter millisekund dersom ein klient sender Date.now()
        if ts > 1e12:
            ts = ts / 1000.0
        return round(ts, 3)
    if isinstance(verdi, str):
        tekst = verdi.strip()
        if not tekst:
            if tillat_none:
                return None
            if fallback is not None:
                return float(fallback)
            raise UgyldigTekstpar('Manglar gyldig tidsstempel.', kode='invalid_timestamp')
        # Prøv reint tal først (t.d. ?since=1700000000.123)
        try:
            return parse_tidsstempel(float(tekst), fallback=fallback, tillat_none=tillat_none)
        except ValueError:
            pass
        try:
            iso = tekst[:-1] + '+00:00' if tekst.endswith(('Z', 'z')) else tekst
            dt = datetime.fromisoformat(iso)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            ts = dt.timestamp()
            if ts <= 0:
                raise UgyldigTekstpar('Ugyldig tidsstempel.', kode='invalid_timestamp')
            return round(ts, 3)
        except ValueError:
            raise UgyldigTekstpar('Ugyldig tidsstempelformat.', kode='invalid_timestamp') from None
    raise UgyldigTekstpar('Ugyldig tidsstempel.', kode='invalid_timestamp')


def formater_iso(ts):
    """Formater unix-sekund (float) til UTC ISO-8601 med millisekund."""
    if ts is None:
        return None
    dt = datetime.fromtimestamp(float(ts), tz=timezone.utc)
    return dt.strftime('%Y-%m-%dT%H:%M:%S.') + f'{dt.microsecond // 1000:03d}Z'


def _klem_framtids_ts(ts, naa, maks_framtid=MAX_FUTURE_SKEW_SECONDS):
    if ts is None:
        return None
    if maks_framtid is None:
        return round(float(ts), 3)
    grense = float(naa) + float(maks_framtid)
    return round(min(float(ts), grense), 3)


def valider_og_normaliser_par(entry, *, naa=None, maks_framtid=MAX_FUTURE_SKEW_SECONDS):
    """Valider og normaliser eitt innkomande tekstpar (aktivt eller tombstone)."""
    if not isinstance(entry, dict):
        raise UgyldigTekstpar('Tekstpar må vera eit objekt.', kode='invalid_pair')

    naa_ts = float(time.time() if naa is None else naa)
    raw_input = entry.get('rawNormalized')
    if raw_input is None:
        raw_input = entry.get('raw')
    raw_key = normaliser_kjeldetekst(raw_input)

    taxon_group = normaliser_artsgruppe(entry.get('taxonGroup'))
    taxon_id = normaliser_taxon_id(entry.get('taxonId'))

    deleted_raw = entry.get('deletedAt')
    deleted_at = parse_tidsstempel(deleted_raw, tillat_none=True)
    deleted_at = _klem_framtids_ts(deleted_at, naa_ts, maks_framtid=maks_framtid)

    updated_raw = entry.get('updatedAt')
    updated_at = parse_tidsstempel(
        updated_raw,
        fallback=deleted_at if deleted_at is not None else naa_ts,
        tillat_none=False,
    )
    updated_at = _klem_framtids_ts(updated_at, naa_ts, maks_framtid=maks_framtid)
    if deleted_at is not None and deleted_at > updated_at:
        updated_at = deleted_at

    species_input = entry.get('speciesName')
    if species_input is None:
        species_input = entry.get('species')

    if deleted_at is not None:
        # For tombstones kan speciesName vera tomt om klienten berre har nøkkelen,
        # men dersom det er oppgjeve skal det likevel rensast og validerast.
        species_name = normaliser_maaltekst(species_input, felt_namn='Måltekst', tillat_tom=True)
        display_name = normaliser_maaltekst(
            entry.get('speciesDisplayName'),
            felt_namn='Visningsnamn',
            tillat_tom=True,
        )
    else:
        species_name = normaliser_maaltekst(species_input, felt_namn='Måltekst', tillat_tom=False)
        display_name = normaliser_maaltekst(
            entry.get('speciesDisplayName'),
            felt_namn='Visningsnamn',
            tillat_tom=True,
        ) or species_name

        # Avvis identisk frå- og til-tekst (case-insensitivt og normalisert)
        maal_normalisert = _kollaps_mellomrom(_KILDE_TEIKNSETTING_RE.sub(' ', species_name)).casefold()
        if raw_key == maal_normalisert:
            raise UgyldigTekstpar(
                'Frå-tekst og til-tekst kan ikkje vera identiske.',
                kode='identical_source_target',
            )

    raw_count = entry.get('count', 1)
    if isinstance(raw_count, bool):
        raise UgyldigTekstpar('Ugyldig teljar.', kode='invalid_pair')
    try:
        count = int(raw_count) if raw_count is not None else 1
    except (TypeError, ValueError):
        raise UgyldigTekstpar('Ugyldig teljar.', kode='invalid_pair') from None
    count = max(1, min(count, 100_000))

    return {
        'raw_key': raw_key,
        'taxon_group': taxon_group,
        'species_name': species_name,
        'species_display_name': display_name,
        'taxon_id': taxon_id,
        'count': count,
        'updated_at': updated_at,
        'deleted_at': deleted_at,
    }


def _skal_innkomande_vinna(eksisterande, innkomande):
    """Konfliktløysing: siste endring (høgast updated_at) vinn.

    Ved eksakt likt tidsstempel vinn tombstone over aktiv oppføring slik at ei
    sletting ikkje blir overskriven av ein gamal tilstand frå same millisekund.
    """
    if eksisterande is None:
        return True
    eks_ts = float(eksisterande['updated_at'])
    inn_ts = float(innkomande['updated_at'])
    if inn_ts > eks_ts:
        return True
    if inn_ts < eks_ts:
        return False
    eks_sletta = eksisterande['deleted_at'] is not None
    inn_sletta = innkomande['deleted_at'] is not None
    return inn_sletta and not eks_sletta


def _rad_til_api(rad):
    return {
        'rawNormalized': rad['raw_key'],
        'speciesName': rad['species_name'],
        'speciesDisplayName': rad['species_display_name'] or rad['species_name'],
        'taxonId': rad['taxon_id'],
        'taxonGroup': rad['taxon_group'],
        'count': int(rad['count'] or 1),
        'updatedAt': formater_iso(rad['updated_at']),
        'deletedAt': formater_iso(rad['deleted_at']) if rad['deleted_at'] is not None else None,
    }


def _sorter_par(par_liste):
    return sorted(
        par_liste,
        key=lambda p: (
            p['rawNormalized'].casefold(),
            p['taxonGroup'],
            p['speciesName'].casefold(),
        ),
    )


def berekn_etag(par_liste, *, since_ts=None, active_count=None):
    """Deterministisk sterk ETag for sortert resultatsett."""
    grunnlag = {
        'since': round(float(since_ts), 3) if since_ts is not None else None,
        'activeCount': int(active_count) if active_count is not None else None,
        'pairs': par_liste,
    }
    payload = json.dumps(grunnlag, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode('utf-8')
    digest = hashlib.sha256(payload).hexdigest()[:32]
    return f'"{digest}"'


class TaleTekstparLager:
    """SQLite-basert lager for brukarsynkroniserte tale-tekstpar."""

    def __init__(self, db_path, *, max_active_pairs=MAX_ACTIVE_PAIRS_PER_USER, tombstone_ttl_seconds=TOMBSTONE_TTL_SECONDS):
        self.db_path = Path(db_path)
        self.max_active_pairs = int(max_active_pairs)
        self.tombstone_ttl_seconds = int(tombstone_ttl_seconds)

    @contextmanager
    def _tilkobling(self):
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.db_path, timeout=30.0)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute('PRAGMA busy_timeout=30000;')
            conn.execute('PRAGMA journal_mode=WAL;')
            with conn:
                yield conn

    def init_db(self):
        with self._tilkobling() as conn:
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS tale_tekstpar (
                    eier TEXT NOT NULL,
                    raw_key TEXT NOT NULL,
                    taxon_group TEXT NOT NULL DEFAULT '8',
                    species_name TEXT NOT NULL DEFAULT '',
                    species_display_name TEXT NOT NULL DEFAULT '',
                    taxon_id TEXT,
                    count INTEGER NOT NULL DEFAULT 1,
                    updated_at REAL NOT NULL,
                    deleted_at REAL,
                    synced_at REAL NOT NULL DEFAULT 0,
                    PRIMARY KEY (eier, raw_key, taxon_group)
                );
                CREATE INDEX IF NOT EXISTS idx_tale_tekstpar_eier_updated
                    ON tale_tekstpar(eier, updated_at);
                CREATE INDEX IF NOT EXISTS idx_tale_tekstpar_deleted
                    ON tale_tekstpar(deleted_at);
            """)
            # Migrering for eksisterande databasar utan synced_at-kolonne:
            # eksisterande rader får gjeldande servertid slik at einingar med eldre
            # since-peikar fangar opp tekstpar som tidlegare vart hoppa over.
            kolonnar = {
                rad['name'] for rad in conn.execute('PRAGMA table_info(tale_tekstpar)').fetchall()
            }
            if 'synced_at' not in kolonnar:
                conn.execute('ALTER TABLE tale_tekstpar ADD COLUMN synced_at REAL NOT NULL DEFAULT 0')
            migrasjon_ts = round(time.time(), 3)
            conn.execute(
                'UPDATE tale_tekstpar SET synced_at = ? WHERE synced_at IS NULL OR synced_at <= 0',
                (migrasjon_ts,),
            )
            conn.execute(
                'CREATE INDEX IF NOT EXISTS idx_tale_tekstpar_eier_synced ON tale_tekstpar(eier, synced_at)'
            )

    def _rydd_i_transaksjon(self, conn, naa):
        grense = float(naa) - float(self.tombstone_ttl_seconds)
        cursor = conn.execute(
            'DELETE FROM tale_tekstpar WHERE deleted_at IS NOT NULL AND deleted_at <= ?',
            (grense,),
        )
        return cursor.rowcount

    def _maks_synced_at(self, conn, eier):
        rad = conn.execute(
            'SELECT MAX(synced_at) FROM tale_tekstpar WHERE eier = ?',
            (eier,),
        ).fetchone()
        verdi = rad[0] if rad is not None else None
        return float(verdi) if verdi is not None else 0.0

    def rydd_gamle_tombstones(self, *, naa=None):
        naa_ts = float(time.time() if naa is None else naa)
        with self._tilkobling() as conn:
            conn.execute('PRAGMA secure_delete = ON')
            return self._rydd_i_transaksjon(conn, naa_ts)

    def _hent_rader(self, conn, eier, *, since_ts=None):
        if since_ts is not None:
            rader = conn.execute(
                """
                SELECT raw_key, taxon_group, species_name, species_display_name,
                       taxon_id, count, updated_at, deleted_at
                FROM tale_tekstpar
                WHERE eier = ? AND synced_at > ?
                ORDER BY raw_key COLLATE NOCASE ASC, taxon_group ASC, species_name COLLATE NOCASE ASC
                """,
                (eier, float(since_ts)),
            ).fetchall()
        else:
            rader = conn.execute(
                """
                SELECT raw_key, taxon_group, species_name, species_display_name,
                       taxon_id, count, updated_at, deleted_at
                FROM tale_tekstpar
                WHERE eier = ?
                ORDER BY raw_key COLLATE NOCASE ASC, taxon_group ASC, species_name COLLATE NOCASE ASC
                """,
                (eier,),
            ).fetchall()
        return _sorter_par([_rad_til_api(r) for r in rader])

    def _tell_aktive(self, conn, eier):
        return int(conn.execute(
            'SELECT COUNT(*) FROM tale_tekstpar WHERE eier = ? AND deleted_at IS NULL',
            (eier,),
        ).fetchone()[0])

    def hent_liste(self, eier, *, since=None, naa=None):
        """Hent sortert liste av tekstpar (og tombstones) for `eier` med ETag."""
        naa_ts = round(float(time.time() if naa is None else naa), 3)
        since_ts = parse_tidsstempel(since, tillat_none=True) if since not in (None, '') else None
        with self._tilkobling() as conn:
            par = self._hent_rader(conn, eier, since_ts=since_ts)
            aktive = self._tell_aktive(conn, eier)
            maks_synced = self._maks_synced_at(conn, eier)
        etag = berekn_etag(par, since_ts=since_ts, active_count=aktive)
        server_ts = max(naa_ts, maks_synced)
        return {
            'pairs': par,
            'activeCount': aktive,
            'since': formater_iso(since_ts) if since_ts is not None else None,
            'serverTime': formater_iso(server_ts),
            'etag': etag,
        }

    def synkroniser(self, eier, endringer, *, since=None, naa=None, maks_framtid=MAX_FUTURE_SKEW_SECONDS):
        """Valider, dedupliser og flett innkomande endringar med siste-endring-vinn."""
        if not isinstance(endringer, list):
            raise UgyldigTekstpar('«changes» må vera ei liste.', kode='invalid_request')
        if len(endringer) > MAX_BATCH_PAIRS:
            raise UgyldigTekstpar(
                f'Kan senda maks {MAX_BATCH_PAIRS} tekstpar per førespurnad.',
                kode='batch_too_large',
                params={'max': MAX_BATCH_PAIRS},
            )

        naa_ts = float(time.time() if naa is None else naa)
        since_ts = parse_tidsstempel(since, tillat_none=True) if since not in (None, '') else None

        # Normaliser og dedupliser case-insensitivt innanfor same batch (siste endring vinn).
        dedup = {}
        for rad in endringer:
            norm = valider_og_normaliser_par(rad, naa=naa_ts, maks_framtid=maks_framtid)
            nokkel = (norm['raw_key'], norm['taxon_group'])
            if _skal_innkomande_vinna(dedup.get(nokkel), norm):
                dedup[nokkel] = norm

        akseptert = 0
        hoppa_over_eldre = 0

        with self._tilkobling() as conn:
            conn.execute('PRAGMA secure_delete = ON')
            conn.execute('BEGIN IMMEDIATE')
            self._rydd_i_transaksjon(conn, naa_ts)

            eksisterande_aktive = self._tell_aktive(conn, eier)
            planlagde = []
            delta_aktive = 0

            for (raw_key, taxon_group), inn in dedup.items():
                eks = conn.execute(
                    """
                    SELECT raw_key, taxon_group, species_name, species_display_name,
                           taxon_id, count, updated_at, deleted_at
                    FROM tale_tekstpar
                    WHERE eier = ? AND raw_key = ? AND taxon_group = ?
                    """,
                    (eier, raw_key, taxon_group),
                ).fetchone()

                if not _skal_innkomande_vinna(eks, inn):
                    hoppa_over_eldre += 1
                    continue

                var_aktiv = eks is not None and eks['deleted_at'] is None
                blir_aktiv = inn['deleted_at'] is None
                if not var_aktiv and blir_aktiv:
                    delta_aktive += 1
                elif var_aktiv and not blir_aktiv:
                    delta_aktive -= 1

                # Dersom tombstone manglar species_name, ta vare på tidlegare namn for sporbarheit
                if not blir_aktiv and not inn['species_name'] and eks is not None:
                    inn = {
                        **inn,
                        'species_name': eks['species_name'],
                        'species_display_name': eks['species_display_name'],
                        'taxon_id': inn['taxon_id'] or eks['taxon_id'],
                    }
                planlagde.append(inn)

            if eksisterande_aktive + delta_aktive > self.max_active_pairs:
                raise KvoteOverskride(self.max_active_pairs)

            prev_maks_synced = self._maks_synced_at(conn, eier)
            skrive_ts = round(max(naa_ts, prev_maks_synced + 0.001), 3) if planlagde else max(naa_ts, prev_maks_synced)

            for inn in planlagde:
                conn.execute(
                    """
                    INSERT INTO tale_tekstpar
                        (eier, raw_key, taxon_group, species_name, species_display_name,
                         taxon_id, count, updated_at, deleted_at, synced_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(eier, raw_key, taxon_group) DO UPDATE SET
                        species_name = excluded.species_name,
                        species_display_name = excluded.species_display_name,
                        taxon_id = excluded.taxon_id,
                        count = excluded.count,
                        updated_at = excluded.updated_at,
                        deleted_at = excluded.deleted_at,
                        synced_at = excluded.synced_at
                    """,
                    (
                        eier,
                        inn['raw_key'],
                        inn['taxon_group'],
                        inn['species_name'],
                        inn['species_display_name'],
                        inn['taxon_id'],
                        inn['count'],
                        inn['updated_at'],
                        inn['deleted_at'],
                        skrive_ts,
                    ),
                )
                akseptert += 1

            # Avgrens maks tal på tombstones per brukar (rydd eldste først ved behov)
            tombstones = int(conn.execute(
                'SELECT COUNT(*) FROM tale_tekstpar WHERE eier = ? AND deleted_at IS NOT NULL',
                (eier,),
            ).fetchone()[0])
            if tombstones > MAX_TOMBSTONES_PER_USER:
                over = tombstones - MAX_TOMBSTONES_PER_USER
                conn.execute(
                    """
                    DELETE FROM tale_tekstpar
                    WHERE rowid IN (
                        SELECT rowid FROM tale_tekstpar
                        WHERE eier = ? AND deleted_at IS NOT NULL
                        ORDER BY deleted_at ASC
                        LIMIT ?
                    )
                    """,
                    (eier, over),
                )

            par = self._hent_rader(conn, eier, since_ts=since_ts)
            aktive = self._tell_aktive(conn, eier)

        etag = berekn_etag(par, since_ts=since_ts, active_count=aktive)
        return {
            'ok': True,
            'pairs': par,
            'activeCount': aktive,
            'accepted': akseptert,
            'skippedOlder': hoppa_over_eldre,
            'since': formater_iso(since_ts) if since_ts is not None else None,
            'serverTime': formater_iso(skrive_ts),
            'etag': etag,
        }

    def slett_alle(self, eier, *, naa=None):
        """Slett alle synkroniserte tekstpar og tombstones for `eier` frå serveren."""
        naa_ts = float(time.time() if naa is None else naa)
        with self._tilkobling() as conn:
            conn.execute('PRAGMA secure_delete = ON')
            cursor = conn.execute('DELETE FROM tale_tekstpar WHERE eier = ?', (eier,))
            sletta = cursor.rowcount
        return {
            'ok': True,
            'deletedCount': int(sletta),
            'serverTime': formater_iso(naa_ts),
        }
