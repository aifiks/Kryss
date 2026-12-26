"""
Lokal SQLite-database for AO-lokasjonar.

Aktiverast med miljøvariabelen LOCATION_DB_PATH.
"""

from contextlib import contextmanager
import json
import logging
import math
import sqlite3
import time
from datetime import datetime, timedelta, timezone

logger = logging.getLogger('kryss')

# AOs interne område-ID-er (fylke/kommune) endrer seg kun ved administrative
# grensereformer (skjer sjeldent, ca. hvert 5. år) — trygt med lang TTL.
AREAS_CACHE_TTL_DAYS = 30
RARITY_CACHE_TTL_DAYS = 180


def normalise_area_key(areas_csv=None, municipality=None, county=None):
    """Normaliser område til kommunenivå slik at lokalitetar i same kommune deler cache."""
    if isinstance(municipality, str) and municipality.strip():
        mun = municipality.strip().lower()
        cnt = county.strip().lower() if isinstance(county, str) and county.strip() else ''
        return f'kommune:{mun}|{cnt}' if cnt else f'kommune:{mun}'
    if isinstance(areas_csv, str) and areas_csv.strip():
        parts = [p.strip() for p in areas_csv.split(',') if p.strip()]
        if parts:
            # Første 3 ID-ar dekker land/fylke/kommune og filtrerer bort delområde/verneområde
            return 'areas:' + ','.join(parts[:3])
    return None


def iso_week_no(date_str=None):
    """Returner ISO-vekenummer (1–53) for dato YYYY-MM-DD eller dagens dato."""
    if isinstance(date_str, str) and date_str.strip():
        try:
            return datetime.strptime(date_str.strip()[:10], '%Y-%m-%d').date().isocalendar()[1]
        except ValueError:
            pass
    return datetime.now(timezone.utc).date().isocalendar()[1]


_SCHEMA = """
CREATE TABLE IF NOT EXISTS locations (
    ao_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    lat REAL,
    lon REAL,
    is_private INTEGER DEFAULT 0,
    is_super INTEGER DEFAULT 0,
    parent_id INTEGER,
    municipality TEXT,
    county TEXT,
    source TEXT NOT NULL,
    areas TEXT,
    areas_updated_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_locations_geo ON locations(lat, lon);
CREATE INDEX IF NOT EXISTS idx_locations_name ON locations(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS ao_rarity_cache (
    area_key TEXT NOT NULL,
    taxon_id INTEGER NOT NULL,
    week_no INTEGER NOT NULL,
    warning TEXT,
    information TEXT,
    updated_at REAL NOT NULL,
    PRIMARY KEY (area_key, taxon_id, week_no)
);

CREATE INDEX IF NOT EXISTS idx_ao_rarity_area_week ON ao_rarity_cache(area_key, week_no);
"""


class LocationDB:
    """SQLite-basert lokasjons-cache med WAL-modus for deling mellom containere."""

    def __init__(self, db_path):
        self.db_path = db_path
        with self._connect() as conn:
            conn.execute('PRAGMA journal_mode=WAL;')
            row = conn.execute("SELECT sql FROM sqlite_master WHERE name='locations'").fetchone()
            if row and 'lat REAL NOT NULL' in row[0]:
                logger.info('LocationDB: migrerer lat/lon til nullable...')
                conn.execute('ALTER TABLE locations RENAME TO locations_old')
                conn.executescript(_SCHEMA)
                conn.execute('INSERT INTO locations SELECT * FROM locations_old')
                conn.execute('DROP TABLE locations_old')
            else:
                conn.executescript(_SCHEMA)
                # Legg til municipality/county hvis de mangler (eksisterende DB)
                cols = {r[1] for r in conn.execute('PRAGMA table_info(locations)')}
                if 'municipality' not in cols:
                    conn.execute('ALTER TABLE locations ADD COLUMN municipality TEXT')
                if 'county' not in cols:
                    conn.execute('ALTER TABLE locations ADD COLUMN county TEXT')
                if 'areas' not in cols:
                    conn.execute('ALTER TABLE locations ADD COLUMN areas TEXT')
                if 'areas_updated_at' not in cols:
                    conn.execute('ALTER TABLE locations ADD COLUMN areas_updated_at TEXT')
        logger.info(f'LocationDB initialisert: {db_path}')

    @contextmanager
    def _connect(self):
        """Opprett ny tilkobling. WAL-modus er varig i filhovudet og trengst ikkje på kvart oppslag."""
        conn = sqlite3.connect(self.db_path, timeout=30.0)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute('PRAGMA busy_timeout=30000;')
            with conn:
                yield conn
        finally:
            conn.close()

    def upsert_locations(self, sites, source='kryss'):
        """Sett inn eller oppdater lokasjoner.

        Args:
            sites: Liste med site-dicts (id, name, lat, lon, isPrivate, isSuper, parentId)
            source: Kjeldeapp (standard 'kryss')
        """
        with self._connect() as conn:
            inserted = 0
            for site in sites:
                ao_id = site.get('id')
                name = site.get('name')
                lat = site.get('lat')
                lon = site.get('lon')
                if ao_id is None or not name or lat is None or lon is None:
                    continue
                try:
                    conn.execute(
                        """INSERT INTO locations (ao_id, name, lat, lon, is_private, is_super, parent_id, municipality, county, source)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                           ON CONFLICT(ao_id) DO UPDATE SET
                               name=excluded.name,
                               lat=excluded.lat,
                               lon=excluded.lon,
                               is_private=excluded.is_private,
                               is_super=excluded.is_super,
                               parent_id=excluded.parent_id,
                               municipality=COALESCE(excluded.municipality, municipality),
                               county=COALESCE(excluded.county, county),
                               updated_at=datetime('now')""",
                        (
                            int(ao_id),
                            name,
                            float(lat),
                            float(lon),
                            1 if site.get('isPrivate') else 0,
                            1 if site.get('isSuper') else 0,
                            site.get('parentId'),
                            site.get('municipality'),
                            site.get('county'),
                            source,
                        )
                    )
                    inserted += 1
                except (ValueError, TypeError, sqlite3.Error) as e:
                    logger.debug(f'LocationDB upsert feilet for site {ao_id}: {e}')
            if inserted:
                logger.debug(f'LocationDB: upsert {inserted} lokasjoner fra {source}')
            return inserted

    def upsert_locations_diff(self, sites, source='ao_bg'):
        """Sett inn eller oppdater lokalitetar og returner berre dei som faktisk er nye eller endra.

        Me samanliknar namn, koordinatar, privat/super-flagg og overordna ID
        før skriving, så uendra treff ikkje genererer unødig diskskriving eller
        push-meldingar til klientane.
        """
        kandidatar = []
        for site in sites or ():
            if not isinstance(site, dict):
                continue
            ao_id = site.get('id')
            name = site.get('name')
            lat = site.get('lat')
            lon = site.get('lon')
            if ao_id is None or not name or lat is None or lon is None:
                continue
            try:
                ao_id_i = int(ao_id)
                lat_f = float(lat)
                lon_f = float(lon)
            except (ValueError, TypeError):
                continue
            if not (math.isfinite(lat_f) and math.isfinite(lon_f)):
                continue
            kandidatar.append({
                'id': ao_id_i,
                'name': str(name).strip(),
                'lat': lat_f,
                'lon': lon_f,
                'isPrivate': bool(site.get('isPrivate')),
                'isSuper': bool(site.get('isSuper')),
                'parentId': site.get('parentId'),
                'municipality': site.get('municipality'),
                'county': site.get('county'),
            })
        if not kandidatar:
            return []

        endra = []
        with self._connect() as conn:
            eksisterande = {}
            ider = [k['id'] for k in kandidatar]
            for start in range(0, len(ider), 500):
                chunk = ider[start:start + 500]
                for row in conn.execute(
                    f"""SELECT ao_id, name, lat, lon, is_private, is_super, parent_id, municipality, county
                        FROM locations WHERE ao_id IN ({",".join("?" * len(chunk))})""",
                    chunk,
                ):
                    eksisterande[row['ao_id']] = row

            for k in kandidatar:
                if not k['name']:
                    continue
                rad = eksisterande.get(k['id'])
                is_priv_i = 1 if k['isPrivate'] else 0
                is_super_i = 1 if k['isSuper'] else 0
                er_ny = rad is None
                er_endra = False
                if rad is not None:
                    same_coords = (
                        rad['lat'] is not None
                        and rad['lon'] is not None
                        and abs(float(rad['lat']) - k['lat']) < 1e-6
                        and abs(float(rad['lon']) - k['lon']) < 1e-6
                    )
                    er_endra = (
                        rad['name'] != k['name']
                        or not same_coords
                        or int(rad['is_private'] or 0) != is_priv_i
                        or int(rad['is_super'] or 0) != is_super_i
                        or rad['parent_id'] != k['parentId']
                        or (k['municipality'] is not None and rad['municipality'] != k['municipality'])
                        or (k['county'] is not None and rad['county'] != k['county'])
                    )
                if not er_ny and not er_endra:
                    continue
                try:
                    conn.execute(
                        """INSERT INTO locations (ao_id, name, lat, lon, is_private, is_super, parent_id, municipality, county, source)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                           ON CONFLICT(ao_id) DO UPDATE SET
                               name=excluded.name,
                               lat=excluded.lat,
                               lon=excluded.lon,
                               is_private=excluded.is_private,
                               is_super=excluded.is_super,
                               parent_id=excluded.parent_id,
                               municipality=COALESCE(excluded.municipality, municipality),
                               county=COALESCE(excluded.county, county),
                               updated_at=datetime('now')""",
                        (
                            k['id'],
                            k['name'],
                            k['lat'],
                            k['lon'],
                            is_priv_i,
                            is_super_i,
                            k['parentId'],
                            k['municipality'],
                            k['county'],
                            source,
                        ),
                    )
                    endra.append({
                        'id': k['id'],
                        'name': k['name'],
                        'lat': k['lat'],
                        'lon': k['lon'],
                        'isPrivate': k['isPrivate'],
                        'isSuper': k['isSuper'],
                        'parentId': k['parentId'],
                        'municipality': k['municipality'] if k['municipality'] is not None else (rad['municipality'] if rad else None),
                        'county': k['county'] if k['county'] is not None else (rad['county'] if rad else None),
                        '_source': 'local_db',
                    })
                except (ValueError, TypeError, sqlite3.Error) as e:
                    logger.debug(f'LocationDB upsert_diff feila for site {k["id"]}: {e}')
        return endra

    def search_nearby(self, lat, lon, radius_m=600, include_raw=False):
        """Finn lokasjoner innenfor radius.

        Bruker bounding box for grovfiltrering, deretter haversine for nøyaktighet.
        Med `include_raw=True` vert rådata (polygon/nøyaktigheit) henta på same
        SQLite-tilkopling.

        Returns:
            Liste med site-dicts.
        """
        lat_delta = radius_m / 111_320.0
        lon_delta = radius_m / (111_320.0 * math.cos(math.radians(lat)))

        with self._connect() as conn:
            rows = conn.execute(
                """SELECT ao_id, name, lat, lon, is_private, is_super, parent_id,
                          municipality, county, source
                   FROM locations
                   WHERE lat BETWEEN ? AND ?
                     AND lon BETWEEN ? AND ?""",
                (lat - lat_delta, lat + lat_delta, lon - lon_delta, lon + lon_delta)
            ).fetchall()

            results = []
            for row in rows:
                dist = _haversine(lat, lon, row['lat'], row['lon'])
                if dist <= radius_m:
                    results.append({
                        'id': row['ao_id'],
                        'name': row['name'],
                        'lat': row['lat'],
                        'lon': row['lon'],
                        'isPrivate': bool(row['is_private']),
                        'isSuper': bool(row['is_super']),
                        'parentId': row['parent_id'],
                        'municipality': row['municipality'],
                        'county': row['county'],
                        '_source': 'local_db',
                        '_distance': dist,
                    })
            if include_raw and results:
                raw_map = self._raw_for_conn(conn, [s['id'] for s in results])
                for s in results:
                    if s['id'] in raw_map:
                        s['raw'] = raw_map[s['id']]
        results.sort(key=lambda s: s['_distance'])
        return results

    def search_in_bbox(self, south, north, west, east, include_raw=False):
        """Finn lokasjoner innenfor en eksplisitt geografisk bounding box.

        Med `include_raw=True` vert rådata henta på same SQLite-tilkopling.
        """
        with self._connect() as conn:
            rows = conn.execute(
                """SELECT ao_id, name, lat, lon, is_private, is_super, parent_id,
                          municipality, county, source
                   FROM locations
                   WHERE lat BETWEEN ? AND ?
                     AND lon BETWEEN ? AND ?""",
                (float(south), float(north), float(west), float(east))
            ).fetchall()

            results = []
            for row in rows:
                results.append({
                    'id': row['ao_id'],
                    'name': row['name'],
                    'lat': row['lat'],
                    'lon': row['lon'],
                    'isPrivate': bool(row['is_private']),
                    'isSuper': bool(row['is_super']),
                    'parentId': row['parent_id'],
                    'municipality': row['municipality'],
                    'county': row['county'],
                    '_source': 'local_db',
                })
            if include_raw and results:
                raw_map = self._raw_for_conn(conn, [s['id'] for s in results])
                for s in results:
                    if s['id'] in raw_map:
                        s['raw'] = raw_map[s['id']]
        return results

    def search_by_name(self, query, limit=50, lat=None, lon=None):
        """Søk lokasjoner på navn (case-insensitive LIKE).

        Hvis lat/lon er oppgitt, sorteres resultatene etter avstand og
        _distance (meter) inkluderes i hvert resultat.

        Returns:
            Liste med site-dicts.
        """
        fetch_limit = limit * 5 if (lat is not None and lon is not None) else limit
        with self._connect() as conn:
            rows = conn.execute(
                """SELECT ao_id, name, lat, lon, is_private, is_super, parent_id, municipality, county, source
                   FROM locations
                   WHERE name LIKE ?
                     AND is_private = 0
                   LIMIT ?""",
                (f'%{query}%', fetch_limit)
            ).fetchall()

        results = []
        for row in rows:
            entry = {
                'id': row['ao_id'],
                'name': row['name'],
                'lat': row['lat'],
                'lon': row['lon'],
                'isPrivate': bool(row['is_private']),
                'isSuper': bool(row['is_super']),
                'parentId': row['parent_id'],
                'municipality': row['municipality'],
                'county': row['county'],
                '_source': 'local_db',
            }
            if lat is not None and lon is not None and row['lat'] is not None and row['lon'] is not None:
                entry['_distance'] = _haversine(lat, lon, row['lat'], row['lon'])
            results.append(entry)

        if lat is not None and lon is not None:
            results.sort(key=lambda s: s.get('_distance', float('inf')))

        return results[:limit]

    def count(self):
        """Antall lokasjoner i databasen."""
        with self._connect() as conn:
            return conn.execute('SELECT COUNT(*) FROM locations').fetchone()[0]

    def _raw_for_conn(self, conn, ids):
        """Hent AO3-rådata over ei eksisterande SQLite-tilkopling."""
        int_ids = [int(i) for i in ids]
        raw = {}
        if not int_ids:
            return raw
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE name='location_metadata'").fetchone():
            return raw
        for start in range(0, len(int_ids), 500):
            chunk = int_ids[start:start + 500]
            for ao_id, raw_json in conn.execute(
                    f'SELECT ao_id, raw_json FROM location_metadata WHERE raw_json IS NOT NULL '
                    f'AND ao_id IN ({",".join("?" * len(chunk))})', chunk):
                raw[ao_id] = json.loads(raw_json)
        return raw

    def raw_for(self, ids):
        """AO3-rådata per ID fra location_metadata (lokalitetsuttrekket): polygon, nøyaktighet osv.
        Tom dict i baser uten den tabellen."""
        with self._connect() as conn:
            return self._raw_for_conn(conn, ids)

    def koordinater_for(self, ids):
        """{ao_id: (lat, lon)} for ID-ane som finst i basen med koordinatar.
        Vert brukt til å gi autocomplete-treff frå AO ein posisjon kartet kan gå til."""
        ider = []
        for i in ids:
            try:
                ider.append(int(i))
            except (TypeError, ValueError):
                continue
        funnet = {}
        with self._connect() as conn:
            for start in range(0, len(ider), 500):
                chunk = ider[start:start + 500]
                for ao_id, lat, lon in conn.execute(
                        f'SELECT ao_id, lat, lon FROM locations WHERE lat IS NOT NULL AND lon IS NOT NULL '
                        f'AND ao_id IN ({",".join("?" * len(chunk))})', chunk):
                    funnet[ao_id] = (lat, lon)
        return funnet

    def known_ids(self, ids):
        """De av ID-ene som finnes i basen. Basen er fuglebasen fra lokalitetsuttrekket."""
        ids = [int(i) for i in ids]
        found = set()
        with self._connect() as conn:
            for start in range(0, len(ids), 500):
                chunk = ids[start:start + 500]
                found.update(row[0] for row in conn.execute(
                    f'SELECT ao_id FROM locations WHERE ao_id IN ({",".join("?" * len(chunk))})', chunk))
        return found

    def get_cached_areas(self, site_id):
        """Hent cachede AO Areas-ID-er (fylke/kommune) for en lokalitet.

        Returns:
            Kommaseparert streng med area-ID-er, eller None hvis ikke
            cachet eller eldre enn AREAS_CACHE_TTL_DAYS.
        """
        try:
            site_id = int(site_id)
        except (TypeError, ValueError):
            return None
        with self._connect() as conn:
            row = conn.execute(
                'SELECT areas, areas_updated_at FROM locations WHERE ao_id = ?',
                (site_id,)
            ).fetchone()
        if not row or not row['areas'] or not row['areas_updated_at']:
            return None
        try:
            updated = datetime.fromisoformat(row['areas_updated_at'])
        except ValueError:
            return None
        if datetime.now(timezone.utc) - updated > timedelta(days=AREAS_CACHE_TTL_DAYS):
            return None
        return row['areas']

    def set_areas(self, site_id, areas_str):
        """Cache Areas-ID-er for en lokalitet som allerede finnes i DB-en.

        En helt ny AO-lokalitet (ikke importert fra før) hoppes stille over —
        å sette inn en rad uten kjent navn ville forurenset navnesøket.
        Cachen mister da bare effekten for akkurat den lokaliteten.
        """
        try:
            site_id = int(site_id)
        except (TypeError, ValueError):
            return False
        with self._connect() as conn:
            cur = conn.execute(
                'UPDATE locations SET areas = ?, areas_updated_at = ? WHERE ao_id = ?',
                (areas_str, datetime.now(timezone.utc).isoformat(), site_id)
            )
            return cur.rowcount > 0

    def get_site_rarity_context(self, site_id):
        """Hent area_key (normalisert kommunenivå) og eventuell fersk areas_csv for ein lokalitet."""
        try:
            sid = int(site_id)
        except (TypeError, ValueError):
            return None
        with self._connect() as conn:
            row = conn.execute(
                'SELECT lat, lon, municipality, county, areas, areas_updated_at FROM locations WHERE ao_id = ?',
                (sid,)
            ).fetchone()
        if not row:
            return None
        fresh_areas = None
        if row['areas'] and row['areas_updated_at']:
            try:
                updated = datetime.fromisoformat(row['areas_updated_at'])
                if datetime.now(timezone.utc) - updated <= timedelta(days=AREAS_CACHE_TTL_DAYS):
                    fresh_areas = row['areas']
            except ValueError:
                pass
        area_key = normalise_area_key(
            areas_csv=fresh_areas or row['areas'],
            municipality=row['municipality'],
            county=row['county'],
        )
        return {
            'area_key': area_key,
            'areas_csv': fresh_areas,
            'municipality': row['municipality'],
            'county': row['county'],
            'lat': row['lat'],
            'lon': row['lon'],
        }

    def get_sites_area_map(self, site_ids):
        """Hent kommune og fylke for fleire lokalitetar i eitt lokalt SQLite-kall."""
        ids = []
        sett = set()
        for raw in (site_ids or []):
            try:
                sid = int(raw)
            except (TypeError, ValueError):
                continue
            if sid > 0 and sid not in sett:
                sett.add(sid)
                ids.append(sid)
        if not ids:
            return {}
        ut = {}
        # SQLite har grense på 999 parametrar per spørring; del i bolkar på 400.
        with self._connect() as conn:
            for start in range(0, len(ids), 400):
                bolk = ids[start:start + 400]
                placeholders = ','.join('?' for _ in bolk)
                rows = conn.execute(
                    f'SELECT ao_id, municipality, county FROM locations WHERE ao_id IN ({placeholders})',
                    bolk,
                ).fetchall()
                for row in rows:
                    ut[int(row['ao_id'])] = {
                        'municipality': row['municipality'],
                        'county': row['county'],
                    }
        return ut

    def get_rarity_for_area_week(self, area_key, week_no, taxon_ids=None):
        """Hent gyldige oppføringar (inkl. negativ cache) frå ao_rarity_cache for kommune og veke."""
        if not area_key:
            return {}
        try:
            wk = int(week_no)
        except (TypeError, ValueError):
            return {}
        cutoff = time.time() - RARITY_CACHE_TTL_DAYS * 86400
        rows = []
        with self._connect() as conn:
            if taxon_ids is not None:
                clean_ids = []
                for tid in taxon_ids:
                    try:
                        clean_ids.append(int(tid))
                    except (TypeError, ValueError):
                        continue
                if not clean_ids:
                    return {}
                for start in range(0, len(clean_ids), 500):
                    chunk = clean_ids[start:start + 500]
                    placeholders = ','.join('?' * len(chunk))
                    rows.extend(conn.execute(
                        f'''SELECT taxon_id, warning, information FROM ao_rarity_cache
                            WHERE area_key = ? AND week_no = ? AND updated_at >= ?
                              AND taxon_id IN ({placeholders})''',
                        [area_key, wk, cutoff] + chunk
                    ).fetchall())
            else:
                rows = conn.execute(
                    '''SELECT taxon_id, warning, information FROM ao_rarity_cache
                       WHERE area_key = ? AND week_no = ? AND updated_at >= ?''',
                    (area_key, wk, cutoff)
                ).fetchall()

        result = {}
        for r in rows:
            w = None
            info = None
            if r['warning']:
                try:
                    w = json.loads(r['warning'])
                except (ValueError, TypeError):
                    w = None
            if r['information']:
                try:
                    info = json.loads(r['information'])
                except (ValueError, TypeError):
                    info = None
            result[str(r['taxon_id'])] = {'warning': w, 'information': info}
        return result

    def set_rarity_entries(self, area_key, week_no, entries):
        """Lagre éi eller fleire oppføringar (inkl. tomme svar for negativ cache) i ao_rarity_cache."""
        if not area_key or not entries:
            return 0
        try:
            wk = int(week_no)
        except (TypeError, ValueError):
            return 0
        now = time.time()
        rows_to_write = []
        for taxon_id, warning, information in entries:
            try:
                tid = int(taxon_id)
            except (TypeError, ValueError):
                continue
            w_json = json.dumps(warning, ensure_ascii=False) if warning else None
            i_json = json.dumps(information, ensure_ascii=False) if information else None
            rows_to_write.append((area_key, tid, wk, w_json, i_json, now))
        if not rows_to_write:
            return 0
        with self._connect() as conn:
            conn.executemany(
                '''INSERT INTO ao_rarity_cache (area_key, taxon_id, week_no, warning, information, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?)
                   ON CONFLICT(area_key, taxon_id, week_no) DO UPDATE SET
                       warning = excluded.warning,
                       information = excluded.information,
                       updated_at = excluded.updated_at''',
                rows_to_write
            )
        return len(rows_to_write)


def _haversine(lat1, lon1, lat2, lon2):
    """Beregn avstand i meter mellom to koordinater."""
    R = 6_371_000
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
