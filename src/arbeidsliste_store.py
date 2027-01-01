"""Privat, tidsbegrenset kopi av en arbeidsliste i SQLite."""

import base64
import binascii
from contextlib import closing, contextmanager
from datetime import date
import hashlib
import json
import logging
import math
from pathlib import Path
import re
import secrets
import sqlite3
import time
import uuid


logger = logging.getLogger('kryss')

SKJEMAVERSJON = 1
LEVETID_SEKUNDER = 7 * 24 * 60 * 60
SESJON_SEKUNDER = 24 * 60 * 60
MAKS_BODY_BYTES = 8 * 1024 * 1024
MAKS_OBSERVASJONER = 2_000
MAKS_TEKST_BYTES = 2 * 1024 * 1024
MAKS_BILDE_BASE64 = 4 * 1024 * 1024
MAKS_LAGER_BYTES = 256 * 1024 * 1024
_JPEG_PREFIKS = 'data:image/jpeg;base64,'
_JPEG_RAMMER = frozenset({0xC0, 0xC1, 0xC2})
_MAKS_BILDESIDE = 4096
_FORSOK_RE = re.compile(r'[A-Za-z0-9_-]{16,80}')
_KOPI_RE = re.compile(r'[a-f0-9]{32}')
_SESJON_RE = re.compile(r'[A-Za-z0-9_-]{43}')

_TEKSTFELT = frozenset({
    'activity', 'age', 'gender', 'unit', 'discoveryMethod', 'mediaLicense',
    'placeName', 'visitId', 'timestamp', 'tilKlokkeslett', 'hideUntil',
    'obsId', 'comment', 'privateComment',
})
_FLAGGFELT = frozenset({
    'visitLocked', 'uncertain', 'notSpontaneous', 'interesting', 'notRefound',
    'notFound', 'secondhand', 'hadPhoto', 'ao3PendingConfirm',
    'estimated', 'countUnknown', 'excludeReporter',
})
_ART_TEKST = frozenset({
    'taxonName', 'scientificNameHtml', 'scientificName', 'latin', 'latinName',
    'norwegian', 'norwegianName', 'nynorsk', 'nameNno', 'nameNob', 'aoNavn',
    'displayName', 'label', 'navn', 'parentNameNno', 'parentNameNob',
    'source', 'gruppeType', '_groupIcon', '_groupName',
})
_ART_ID = frozenset({
    'id', 'taxonId', 'parentId', 'speciesGroupId', 'protectionLevelId',
    'taxonGroupId', 'validScientificNameId',
})
_ART_FLAGG = frozenset({'leaf', 'isSub', 'isSubspecies', 'erGruppe', '_showGroupIcon'})
_ART_TALL = frozenset({'antallFunn', '_taleConfidence'})
_ART_NAVN = _ART_TEKST - {'source', 'gruppeType', '_groupIcon', '_groupName', 'parentNameNno', 'parentNameNob'}
_POSISJON_TALL = frozenset({
    'lat', 'lon', 'accuracy', 'acc', 'timestamp',
    'altitude', 'altitudeAccuracy', 'heading', 'speed',
})
_POSISJON_IKKJE_NEGATIV = frozenset({'accuracy', 'acc', 'altitudeAccuracy', 'speed'})
_POSISJON_FLAGG = frozenset({'isFallback', 'isLastKnown', 'isMine', 'isPrivate', 'isSuper'})
_NY_LOKALITET_FELT = frozenset({
    'siteName', 'latitude', 'longitude', 'isPolygon', 'polygonCoordinates', 'accuracy',
})


class _ArbeidslisteFeil(Exception):
    """Grunnklasse for brukarretta feil med stabil feilkode til i18n."""

    def __init__(self, melding, kode=None, **params):
        super().__init__(melding)
        self.kode = kode
        self.params = params


class UgyldigListe(_ArbeidslisteFeil, ValueError):
    """Ein kopi eller eit endringsvilkår kan ikkje brukast."""


class Listekonflikt(_ArbeidslisteFeil):
    """Tenarkopien eller lagringsforsøket har endra seg."""


class LagerFullt(_ArbeidslisteFeil):
    """Summen av aktive kopiar har nådd grensa for lageret."""


def _tekst(verdi, maks=512):
    return verdi is None or (isinstance(verdi, str) and len(verdi) <= maks)


def _tall(verdi):
    return type(verdi) in (int, float) and -1e15 <= verdi <= 1e15 and math.isfinite(verdi)


def _id(verdi):
    return _tekst(verdi) or (type(verdi) is int and _tall(verdi))


def _flagg(verdi):
    return verdi is None or type(verdi) is bool


def _objekt(verdi, felter):
    return isinstance(verdi, dict) and verdi.keys() <= felter


def _trygge_noklar(noklar):
    """Formater nøkkelnamn trygt til logg (berre nøklar, aldri verdiar)."""
    return sorted(str(k)[:40] for k in noklar)[:12]


def _art(verdi):
    tillatne = _ART_TEKST | _ART_ID | _ART_FLAGG | _ART_TALL
    if not isinstance(verdi, dict):
        return False
    ukjende = verdi.keys() - tillatne
    if ukjende:
        logger.warning('Avviste observasjon i listeoverføring: ukjende artsfelt %s', _trygge_noklar(ukjende))
        return False
    return (
        all(_tekst(verdi[felt]) for felt in verdi.keys() & _ART_TEKST)
        and any(verdi.get(felt) and verdi[felt].strip() for felt in _ART_NAVN)
        and all(_id(verdi[felt]) for felt in verdi.keys() & _ART_ID)
        and all(_flagg(verdi[felt]) for felt in verdi.keys() & _ART_FLAGG)
        and all(verdi[felt] is None or _tall(verdi[felt]) for felt in verdi.keys() & _ART_TALL)
    )


def _posisjon(verdi):
    if verdi is None:
        return True
    tillatne = _POSISJON_TALL | _POSISJON_FLAGG
    if not isinstance(verdi, dict):
        return False
    ukjende = verdi.keys() - tillatne
    if ukjende:
        logger.warning('Avviste observasjon i listeoverføring: ukjende posisjonsfelt %s', _trygge_noklar(ukjende))
        return False
    lat, lon = verdi.get('lat'), verdi.get('lon')
    tid = verdi.get('timestamp')
    return (
        _tall(lat) and -90 <= lat <= 90 and _tall(lon) and -180 <= lon <= 180
        and all(
            verdi[felt] is None or (_tall(verdi[felt]) and verdi[felt] >= 0)
            for felt in verdi.keys() & _POSISJON_IKKJE_NEGATIV
        )
        and all(
            verdi[felt] is None or _tall(verdi[felt])
            for felt in (verdi.keys() & {'altitude', 'heading'})
        )
        and (tid is None or _tall(tid) or _tekst(tid, 64))
        and all(_flagg(verdi[felt]) for felt in verdi.keys() & _POSISJON_FLAGG)
    )


def _medobservator(verdi):
    if _tekst(verdi):
        return True
    if not _objekt(verdi, {'name', 'alias', 'ao3Id', 'active'}) or not isinstance(verdi.get('name'), str):
        return False
    return (
        _tekst(verdi.get('name'))
        and _tekst(verdi.get('alias'))
        and _id(verdi.get('ao3Id'))
        and _flagg(verdi.get('active'))
    )


def _prosjekt(verdi):
    if verdi is None:
        return True
    return (
        _objekt(verdi, {'id', 'name'})
        and _id(verdi.get('id'))
        and isinstance(verdi.get('name'), str)
        and _tekst(verdi.get('name'))
    )


def _polygonpunkt(punkt):
    return (
        isinstance(punkt, list) and len(punkt) == 2
        and _tall(punkt[0]) and -180 <= punkt[0] <= 180
        and _tall(punkt[1]) and -90 <= punkt[1] <= 90
    )


def _ny_lokalitet(verdi):
    if verdi is None:
        return True
    if not _objekt(verdi, _NY_LOKALITET_FELT):
        return False
    lat, lon = verdi.get('latitude'), verdi.get('longitude')
    noyaktighet = verdi.get('accuracy')
    polygon = verdi.get('polygonCoordinates')
    return (
        _tekst(verdi.get('siteName'))
        and _tall(lat) and -90 <= lat <= 90
        and _tall(lon) and -180 <= lon <= 180
        and _flagg(verdi.get('isPolygon'))
        and (noyaktighet is None or (_tall(noyaktighet) and noyaktighet >= 0))
        and (polygon is None or (
            isinstance(polygon, list) and len(polygon) <= 1000
            and all(_polygonpunkt(p) for p in polygon)
        ))
    )


def _jpeg_med_bilde(data):
    """Sjekk ramme, dimensjonar og start av biletdata før nettlesaren dekodar."""
    if not data.startswith(b'\xff\xd8') or not data.endswith(b'\xff\xd9'):
        return False
    pos = 2
    har_ramme = False
    while pos < len(data) - 2 and data[pos] == 0xFF:
        while pos < len(data) and data[pos] == 0xFF:
            pos += 1
        if pos + 3 > len(data):
            return False
        markor = data[pos]
        pos += 1
        lengde = int.from_bytes(data[pos:pos + 2], 'big')
        if lengde < 2 or pos + lengde > len(data) - 2:
            return False
        if markor in _JPEG_RAMMER:
            if lengde < 8 or data[pos + 2] != 8:
                return False
            hoyde = int.from_bytes(data[pos + 3:pos + 5], 'big')
            bredde = int.from_bytes(data[pos + 5:pos + 7], 'big')
            komponenter = data[pos + 7]
            if not (0 < hoyde <= _MAKS_BILDESIDE and 0 < bredde <= _MAKS_BILDESIDE
                    and komponenter in (1, 3, 4) and lengde == 8 + 3 * komponenter):
                return False
            har_ramme = True
        if markor == 0xDA:
            return har_ramme and lengde >= 8 and pos + lengde < len(data) - 2
        pos += lengde
    return False


def _bilde(verdi):
    if verdi is None or verdi == '':
        return
    if not isinstance(verdi, str) or not verdi.startswith(_JPEG_PREFIKS):
        raise UgyldigListe('Lista inneheld eit bilete i eit format som ikkje er støtta.', 'image_unsupported')
    if len(verdi) > MAKS_BILDE_BASE64 + len(_JPEG_PREFIKS):
        raise UgyldigListe('Eit bilete i lista er for stort til å overføra.', 'image_too_large')
    try:
        data = base64.b64decode(verdi[len(_JPEG_PREFIKS):], validate=True)
    except (ValueError, binascii.Error):
        raise UgyldigListe('Lista inneheld eit ugyldig bilete.', 'image_invalid') from None
    if not _jpeg_med_bilde(data):
        raise UgyldigListe('Lista inneheld eit ugyldig eller for stort JPEG-bilete.', 'image_invalid_jpeg')


def _observasjon(obs):
    felter = _TEKSTFELT | _FLAGGFELT | {
        'id', 'species', 'speciesGroupId', 'count', 'position', 'placeId',
        'sentTs', 'coObservers', 'rarityWarning', 'photo', 'project', 'newSiteInfo',
    }
    if not isinstance(obs, dict):
        return False
    ukjende = obs.keys() - felter
    if ukjende:
        logger.warning('Avviste observasjon i listeoverføring: ukjende felt %s', _trygge_noklar(ukjende))
        return False
    medobs = obs.get('coObservers')
    varsel = obs.get('rarityWarning')
    antall = obs.get('count')
    sendt_ts = obs.get('sentTs')
    ok = (
        _id(obs.get('id'))
        and _art(obs.get('species'))
        and _id(obs.get('speciesGroupId'))
        and all(_tekst(obs[felt], 8192 if felt in {'comment', 'privateComment'} else 512)
                for felt in obs.keys() & _TEKSTFELT)
        and (_tekst(sendt_ts) or _tall(sendt_ts))
        and all(_flagg(obs[felt]) for felt in obs.keys() & _FLAGGFELT)
        and (_tall(antall) or _tekst(antall, 32))
        and _id(obs.get('placeId')) and _posisjon(obs.get('position'))
        and _prosjekt(obs.get('project'))
        and _ny_lokalitet(obs.get('newSiteInfo'))
        and (medobs is None or (isinstance(medobs, list) and len(medobs) <= 10
                                and all(_medobservator(v) for v in medobs)))
        and (varsel is None or (_objekt(varsel, {'header', 'body'})
                                and all(_tekst(v, 8192) for v in varsel.values())))
    )
    if not ok:
        logger.warning('Avviste observasjon i listeoverføring: ugyldig verdi i kjende felt')
    return ok


def _json_bytes(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def _dato(verdi):
    try:
        return date.fromisoformat(verdi[:10]).isoformat() if verdi else None
    except ValueError:
        return None


def _valider_liste(liste):
    if (not _objekt(liste, {'schemaVersion', 'observations'})
            or type(liste.get('schemaVersion')) is not int
            or liste['schemaVersion'] != SKJEMAVERSJON):
        raise UgyldigListe('Denne versjonen av lista kan ikkje overførast.', 'unsupported_schema')
    observasjoner = liste.get('observations')
    if not isinstance(observasjoner, list) or not observasjoner:
        raise UgyldigListe('Lista må innehalda minst éin observasjon.', 'empty_list')
    if len(observasjoner) > MAKS_OBSERVASJONER:
        raise UgyldigListe(
            f'Lista har meir enn {MAKS_OBSERVASJONER} observasjonar.',
            'too_many_observations',
            max=MAKS_OBSERVASJONER,
        )

    datoer = []
    tekst_bytes = 0
    try:
        for nummer, obs in enumerate(observasjoner, 1):
            if not _observasjon(obs):
                raise UgyldigListe(
                    f'Observasjon {nummer} har felt som ikkje kan overførast.',
                    'invalid_observation_fields',
                    n=nummer,
                )
            _bilde(obs.get('photo'))
            tekst_bytes += len(_json_bytes({felt: verdi for felt, verdi in obs.items() if felt != 'photo'}))
            if tekst_bytes > MAKS_TEKST_BYTES:
                raise UgyldigListe('Lista inneheld for mykje tekst til å overføra.', 'too_much_text')
            datoer.extend(dag for felt in ('timestamp', 'tilKlokkeslett')
                          if (dag := _dato(obs.get(felt))))
        payload = _json_bytes(liste)
    except UnicodeError:
        raise UgyldigListe('Lista inneheld tekst som ikkje kan overførast.', 'invalid_text') from None
    if len(payload) > MAKS_BODY_BYTES:
        raise UgyldigListe('Lista med bilete er for stor til å overføra.', 'list_too_large')
    return payload, len(observasjoner), min(datoer, default=None), max(datoer, default=None)


class ArbeidslisteLager:
    def __init__(self, db_path):
        self.db_path = Path(db_path)

    @contextmanager
    def _tilkobling(self):
        with closing(sqlite3.connect(self.db_path, timeout=30.0)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute('PRAGMA busy_timeout=30000;')
            conn.execute('PRAGMA journal_mode=WAL;')
            with conn:
                yield conn

    def init_db(self):
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._tilkobling() as conn:
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS arbeidsliste_kopier (
                    eier TEXT PRIMARY KEY,
                    kopi_id TEXT NOT NULL UNIQUE,
                    kilde TEXT NOT NULL,
                    lagret_ts REAL NOT NULL,
                    utloper_ts REAL NOT NULL,
                    antall INTEGER NOT NULL,
                    fra_dato TEXT,
                    til_dato TEXT,
                    payload BLOB NOT NULL
                );
                CREATE INDEX IF NOT EXISTS arbeidsliste_kopier_utloper
                    ON arbeidsliste_kopier(utloper_ts);
                CREATE TABLE IF NOT EXISTS arbeidsliste_kvitteringer (
                    eier TEXT NOT NULL,
                    forsok TEXT NOT NULL,
                    innhold_hash TEXT NOT NULL,
                    kvittering TEXT NOT NULL,
                    utloper_ts REAL NOT NULL,
                    PRIMARY KEY (eier, forsok)
                );
                CREATE INDEX IF NOT EXISTS arbeidsliste_kvitteringer_utloper
                    ON arbeidsliste_kvitteringer(utloper_ts);
                CREATE TABLE IF NOT EXISTS arbeidsliste_sesjoner (
                    token_hash TEXT PRIMARY KEY,
                    eier TEXT NOT NULL,
                    utloper_ts REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS arbeidsliste_sesjoner_utloper
                    ON arbeidsliste_sesjoner(utloper_ts);
            """)

    @staticmethod
    def _rydd(conn, naa):
        conn.execute('DELETE FROM arbeidsliste_kopier WHERE utloper_ts <= ?', (naa,))
        conn.execute('DELETE FROM arbeidsliste_kvitteringer WHERE utloper_ts <= ?', (naa,))
        conn.execute('DELETE FROM arbeidsliste_sesjoner WHERE utloper_ts <= ?', (naa,))

    def rydd_utlopte(self):
        with self._tilkobling() as conn:
            conn.execute('PRAGMA secure_delete = ON')
            self._rydd(conn, time.time())

    @staticmethod
    def _token_hash(token):
        if isinstance(token, str) and _SESJON_RE.fullmatch(token):
            return hashlib.sha256(token.encode('ascii')).hexdigest()
        return None

    def opprett_sesjon(self, eier):
        token = secrets.token_urlsafe(32)
        utlop = time.time() + SESJON_SEKUNDER
        with self._tilkobling() as conn:
            conn.execute('INSERT INTO arbeidsliste_sesjoner VALUES (?, ?, ?)',
                         (self._token_hash(token), eier, utlop))
        return {'token': token, 'eier': eier, 'utloperTs': utlop}

    def hent_sesjonseier(self, token):
        token_hash = self._token_hash(token)
        if token_hash is None:
            return None
        with self._tilkobling() as conn:
            rad = conn.execute('SELECT eier FROM arbeidsliste_sesjoner WHERE token_hash = ? AND utloper_ts > ?',
                               (token_hash, time.time())).fetchone()
        return rad['eier'] if rad else None

    def slett_sesjon(self, token):
        token_hash = self._token_hash(token)
        if token_hash is not None:
            with self._tilkobling() as conn:
                conn.execute('DELETE FROM arbeidsliste_sesjoner WHERE token_hash = ?', (token_hash,))

    @staticmethod
    def _metadata(rad):
        return {
            'id': rad['kopi_id'], 'kilde': rad['kilde'], 'lagretTs': rad['lagret_ts'],
            'utloperTs': rad['utloper_ts'], 'antall': rad['antall'],
            'fraDato': rad['fra_dato'], 'tilDato': rad['til_dato'],
        }

    def siste_kopi(self, eier):
        with self._tilkobling() as conn:
            rad = conn.execute("""
                SELECT kopi_id, kilde, lagret_ts, utloper_ts, antall, fra_dato, til_dato
                FROM arbeidsliste_kopier WHERE eier = ? AND utloper_ts > ?
            """, (eier, time.time())).fetchone()
        return self._metadata(rad) if rad else None

    def hent_kopi(self, eier, kopi_id):
        with self._tilkobling() as conn:
            rad = conn.execute("""
                SELECT * FROM arbeidsliste_kopier WHERE eier = ? AND kopi_id = ? AND utloper_ts > ?
            """, (eier, kopi_id, time.time())).fetchone()
        return {'kopi': self._metadata(rad), 'liste': json.loads(rad['payload'])} if rad else None

    def lagre_kopi(self, eier, liste, kilde, forsok, erstatter):
        if not isinstance(forsok, str) or not _FORSOK_RE.fullmatch(forsok):
            raise UgyldigListe('Lagringsforsøket har ein ugyldig identifikator.', 'invalid_attempt_id')
        if erstatter is not None and (not isinstance(erstatter, str) or not _KOPI_RE.fullmatch(erstatter)):
            raise UgyldigListe('Lista som skal erstattast, har ein ugyldig identifikator.', 'invalid_replace_id')
        if not isinstance(kilde, str) or len(kilde) > 60 or not kilde.strip():
            raise UgyldigListe('Vel eit einingsnamn på inntil 60 teikn.', 'invalid_device_name')
        kilde = kilde.strip()
        payload, antall, fra_dato, til_dato = _valider_liste(liste)
        innhold_hash = hashlib.sha256(payload)
        try:
            innhold_hash.update(_json_bytes([kilde, erstatter]))
        except UnicodeError:
            raise UgyldigListe('Einingsnamnet inneheld ugyldig tekst.', 'invalid_device_name_text') from None
        innhold_hash = innhold_hash.hexdigest()

        with self._tilkobling() as conn:
            conn.execute('PRAGMA secure_delete = ON')
            conn.execute('BEGIN IMMEDIATE')
            naa = time.time()
            self._rydd(conn, naa)
            kvittering = conn.execute("""
                SELECT innhold_hash, kvittering FROM arbeidsliste_kvitteringer
                WHERE eier = ? AND forsok = ?
            """, (eier, forsok)).fetchone()
            if kvittering:
                if kvittering['innhold_hash'] != innhold_hash:
                    raise Listekonflikt(
                        'Dette lagringsforsøket er allereie brukt for ei anna liste.',
                        'attempt_reused',
                    )
                return json.loads(kvittering['kvittering'])

            forrige = conn.execute('SELECT kopi_id FROM arbeidsliste_kopier WHERE eier = ?', (eier,)).fetchone()
            if (forrige['kopi_id'] if forrige else None) != erstatter:
                raise Listekonflikt(
                    'Tenarkopien har endra seg. Hent gjeldande kopi og prøv igjen.',
                    'copy_changed',
                )
            brukt = conn.execute('SELECT coalesce(sum(length(payload)), 0) FROM arbeidsliste_kopier WHERE eier <> ?',
                                 (eier,)).fetchone()[0]
            if brukt + len(payload) > MAKS_LAGER_BYTES:
                raise LagerFullt('Tenarlageret er fullt. Prøv igjen seinare.', 'storage_full')

            rad = {
                'kopi_id': uuid.uuid4().hex, 'kilde': kilde, 'lagret_ts': naa,
                'utloper_ts': naa + LEVETID_SEKUNDER, 'antall': antall,
                'fra_dato': fra_dato, 'til_dato': til_dato,
            }
            conn.execute("""
                INSERT INTO arbeidsliste_kopier
                    (eier, kopi_id, kilde, lagret_ts, utloper_ts, antall, fra_dato, til_dato, payload)
                VALUES (:eier, :kopi_id, :kilde, :lagret_ts, :utloper_ts, :antall, :fra_dato, :til_dato, :payload)
                ON CONFLICT(eier) DO UPDATE SET
                    kopi_id = excluded.kopi_id, kilde = excluded.kilde, lagret_ts = excluded.lagret_ts,
                    utloper_ts = excluded.utloper_ts, antall = excluded.antall, fra_dato = excluded.fra_dato,
                    til_dato = excluded.til_dato, payload = excluded.payload
            """, {'eier': eier, 'payload': payload, **rad})
            metadata = self._metadata(rad)
            conn.execute("""
                INSERT INTO arbeidsliste_kvitteringer (eier, forsok, innhold_hash, kvittering, utloper_ts)
                VALUES (?, ?, ?, ?, ?)
            """, (eier, forsok, innhold_hash, json.dumps(metadata), rad['utloper_ts']))
        return metadata

    def slett_kopi(self, eier, kopi_id):
        with self._tilkobling() as conn:
            conn.execute('PRAGMA secure_delete = ON')
            cursor = conn.execute("""
                DELETE FROM arbeidsliste_kopier WHERE eier = ? AND kopi_id = ? AND utloper_ts > ?
            """, (eier, kopi_id, time.time()))
            if cursor.rowcount != 1:
                raise Listekonflikt(
                    'Tenarkopien har endra seg eller er allereie borte.',
                    'copy_changed_or_gone',
                )
