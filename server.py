#!/usr/bin/env python3
"""
HTTP-server for Kryss.

Handterer ruting og HTTP-førespurnader, og delegerer API-logikk til separate modular.
"""

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

import gzip
import hashlib
import ipaddress
import json
import logging
import math
import os
import re
import select
import socket
import sqlite3
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from socketserver import ThreadingMixIn
from urllib.parse import urlparse, parse_qs, quote

import httpx

_HOST_RE = re.compile(r'^[A-Za-z0-9.-]+(?::\d{1,5})?$')
_TRUSTED_PROXY_NETS = (
    ipaddress.ip_network('127.0.0.0/8'),
    ipaddress.ip_network('10.0.0.0/8'),
    ipaddress.ip_network('172.16.0.0/12'),
    ipaddress.ip_network('192.168.0.0/16'),
    ipaddress.ip_network('169.254.0.0/16'),
    ipaddress.ip_network('::1/128'),
    ipaddress.ip_network('fc00::/7'),
    ipaddress.ip_network('fe80::/10'),
)

# Konfigurerbart log-nivå via miljøvariabel (DEBUG, INFO, WARNING, ERROR)
LOG_LEVEL = os.environ.get('LOG_LEVEL', 'INFO').upper()

# Loggen skrives alltid til konsollen (Docker/Dozzle live-visning).
_log_handlers = [logging.StreamHandler()]

# Persistent logg: hvis LOG_DIR er satt, skrives loggen i tillegg til en roterende
# fil. På Pi peker LOG_DIR til det varige /data-volumet, slik at logghistorikken
# overlever container-rebuild og restart (Docker json-file-loggen gjør ikke det).
# Uten LOG_DIR (lokal utvikling) logges kun til konsoll — ingen atferdsendring.
LOG_DIR = os.environ.get('LOG_DIR')
if LOG_DIR:
    try:
        from logging.handlers import RotatingFileHandler
        os.makedirs(LOG_DIR, exist_ok=True)
        _log_handlers.append(RotatingFileHandler(
            os.path.join(LOG_DIR, 'kryss.log'),
            maxBytes=10 * 1024 * 1024,  # 10 MB per fil
            backupCount=5,              # behold 5 gamle filer (~60 MB totalt)
            encoding='utf-8',
        ))
    except Exception as e:
        # Fil-logging er en bonus – aldri la det stoppe oppstart.
        logging.getLogger('kryss').warning(f'Kunne ikke sette opp fil-logging til {LOG_DIR}: {e}')

logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S',
    handlers=_log_handlers,
)
logging.getLogger('httpx').setLevel(logging.WARNING)
logging.getLogger('httpcore').setLevel(logging.WARNING)
logger = logging.getLogger('kryss')

from src.api_handlers import handle_species_search, handle_reverse_geocoding, handle_stedsnavn_naer, handle_ao_sites_search, login_to_ao, mask_token
from src.html_templates import (generate_stats_page, generate_error_page,
                                generate_feedback_admin_page, generate_share_page,
                                generate_share_missing_page)
from src import stats_store
from src import adminsti
from src import feedback_store
from src import medobs_store
from src import push_varsel
from src import ao_meldingsvakt
from src import share_store
from src import fellestur_store
from src import fellestur_peer
from src import email_notify
from src.utils import parse_user_agent
from src.ao_import_httpx import (AO2_DRIFTSFEIL, Ao2ImportUavklart, Ao2UtilgjengeligForInnsending,
                                 post_with_curl, number_of_sightings_submitted,
                                 upload_photo_to_published_sighting, fetch_new_notifications,
                                 fetch_ao_inbox_preview, fetch_ao_conversation_latest_message,
                                 fetch_ao_notifications_preview)
from src.ao3_import import logg_inn_pa_ao3, send_via_ao3
from src import ao3_api
from src.ao_sightings import fetch_my_sightings, fetch_raw_row, fetch_sightings_media
from src.ao_species_stats import hent_mine_artstall, hent_mine_arter
from src.ao_projects import hent_prosjekter
from src import ao_edit
from src.ao_coobserver import fjern_meg
from src.ao_observers import observer_setup, observere_fra_rad, slaa_opp_alias, valider_aliaser
from src.ao_delete import slett_funn, er_rapportor, gjelder_gruppe
from src.ao_delete_site import slett_privat_lokalitet
from src import arbeidsliste_store
from src import tale_tekstpar_store
from src.arbeidsliste_auth import (
    hent_ao_konto,
    hent_ao_konto_ao3,
    hent_ao_konto_ao3_sesjon,
    hent_ao_konto_detaljer,
    hent_ao_konto_detaljer_ao3_sesjon,
)

# Lokal lokasjons-database (feature toggle via LOCATION_DB_PATH)
_location_db = None
_location_db_path = os.environ.get('LOCATION_DB_PATH')
if _location_db_path:
    try:
        from src.location_db import LocationDB
        _location_db = LocationDB(_location_db_path)
    except Exception as e:
        logging.getLogger('kryss').error(f'Kunne ikke initialisere LocationDB: {e}')

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(BASE_DIR, 'public')

_ARBEIDSLISTE_API = '/api/arbeidsliste-overforing'
_arbeidsliste_aktiv = os.environ.get('ARBEIDSLISTE_OVERFORING', '1') != '0'
_arbeidsliste_lager = arbeidsliste_store.ArbeidslisteLager(os.environ.get('DB_PATH', '/data/stats.db'))
_arbeidsliste_overforinger = threading.BoundedSemaphore(3)
_arbeidsliste_innlogginger = threading.BoundedSemaphore(2)

_TALE_TEKSTPAR_API = '/api/tale-tekstpar'
_tale_tekstpar_lager = tale_tekstpar_store.TaleTekstparLager(os.environ.get('DB_PATH', '/data/stats.db'))
_tale_tekstpar_kapasitet = threading.BoundedSemaphore(6)


def _er_arbeidsliste_api(path):
    return path == _ARBEIDSLISTE_API or path.startswith(_ARBEIDSLISTE_API + '/')


def _er_tale_tekstpar_api(path):
    return path == _TALE_TEKSTPAR_API or path.startswith(_TALE_TEKSTPAR_API + '/')

# Miljømerking av snarveien på hjemskjermen. Staging og prod serverer identiske
# filer, så uten dette får begge navnet «Kryss» og samme ikon — umulig å se
# hvilken app man faktisk registrerer funn i. Tom verdi = produksjon, og da
# serveres manifest.json og index.html helt statisk som før (null ekstra arbeid
# i den varme stien).
APP_ENV = os.environ.get('APP_ENV', '').strip().lower()
APP_NAME_SUFFIX = '-S' if APP_ENV == 'staging' else ''

# Nedtonede (gråtonede) ikonvarianter — se public/*-staging*.png.
STAGING_ICON_MAP = {
    '/favicon.png': '/favicon-staging.png',
    '/icon-192.png': '/icon-staging-192.png',
    '/icon-512.png': '/icon-staging-512.png',
    '/apple-touch-icon.png': '/apple-touch-icon-staging.png',
}

_APP_VERSJON_RE = re.compile(r"""export\s+const\s+VERSION\s*=\s*['"]([^'"]+)['"]""")
_I18N_IMPORT_RE = re.compile(r"""(i18n(?:/(?:nb|nn))?\.js\?v=[A-Za-z0-9._-]+)""")
_HEAD_SEK_RE = re.compile(r'<head\b[^>]*>(.*?)</head>', re.IGNORECASE | re.DOTALL)
_MODULE_SCRIPT_RE = re.compile(r'<script\b[^>]*type\s*=\s*["\']module["\']', re.IGNORECASE)
_IMPORTMAP_SCRIPT_RE = re.compile(r'<script\b[^>]*type\s*=\s*["\']importmap["\']', re.IGNORECASE)
_HTML_LOCAL_ASSET_RE = re.compile(
    r"""(<(?:script|link)\b[^>]*?\b(?:src|href)=["'])(/?(?:\./)?(?:js/[^"'?#\s]+\.js|style\.css|css/[^"'?#\s]+\.css))(["'])""",
    re.IGNORECASE,
)
_CSS_LOCAL_IMPORT_RE = re.compile(
    r"""(@import\s+url\(["']?)(css/[^"'?#)\s]+\.css)(["']?\))""",
    re.IGNORECASE,
)
_CSS_IMPORT_FULL_RE = re.compile(
    r"""@import\s+url\(["']?(css/[^"'?#)\s]+\.css)(?:\?[^"')]*)?["']?\)\s*;""",
    re.IGNORECASE,
)
_VERSIONED_QUERY_RE = re.compile(r'(?:^|&)v=v?\d+\.\d+\.\d+(?:&|$)')
_GZIP_MIN_BYTES = 1024
_GZIP_EXTS = ('.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.xml', '.webmanifest')
_GZIP_STATIC_CACHE_MAX = 128
_STANDARD_I18N_STIER = (
    '/js/i18n.js',
    '/js/i18n.js?v=v1.75.5',
    '/js/i18n.js?v=v1.75.27',
    '/js/i18n.js?v=v1.60.30',
    '/js/i18n.js?v=0.15.1',
    '/js/i18n/nb.js',
    '/js/i18n/nn.js',
    '/js/i18n/nb.js?v=0.15.1',
    '/js/i18n/nn.js?v=0.15.1',
)
_i18n_importmap_cache = {}
_i18n_importmap_lock = threading.Lock()
_style_css_cache = {}
_style_css_lock = threading.Lock()
_static_gzip_cache = {}
_static_gzip_lock = threading.Lock()


def _fil_mtime_ns(filsti):
    """Returner modifikasjonstid i nanosekund, eller 0 om fila manglar."""
    try:
        return os.stat(filsti).st_mtime_ns
    except OSError:
        return 0


def _les_app_versjon(public_dir=None):
    """Les aktiv appversjon frå public/js/version.js (fungerer òg i Docker-imaget)."""
    rot = public_dir or PUBLIC_DIR
    versjon_sti = os.path.join(rot, 'js', 'version.js')
    try:
        with open(versjon_sti, encoding='utf-8') as f:
            treff = _APP_VERSJON_RE.search(f.read())
            if treff:
                return treff.group(1).strip()
    except OSError:
        pass
    return ''


def _bygg_i18n_importmap_tag(public_dir=None):
    """Bygg ein <script type="importmap">-tagg som versjonerer lokale JS-modular.

    Kjeldefilene i public/js/ kan dermed halda reine importar utan hardkoda
    ?v=X.Y.Z, medan nettlesaren i produksjon alltid får versjonerte URL-ar
    frå public/js/version.js (både for Cloudflare og for éin modulinstans).

    Me mellomlagrar resultatet på (rot, versjon, mtime) så HTML-leveringa ikkje
    skannar disken på kvar einaste førespurnad, medan testar som endrar
    PUBLIC_DIR eller version.js alltid får ferskt innhald.
    """
    rot = os.path.realpath(public_dir or PUBLIC_DIR)
    versjon = _les_app_versjon(rot)
    if not versjon:
        return ''

    js_dir = os.path.join(rot, 'js')
    i18n_dir = os.path.join(js_dir, 'i18n')
    cache_nokkel = (
        rot,
        versjon,
        _fil_mtime_ns(os.path.join(rot, 'js', 'version.js')),
        _fil_mtime_ns(os.path.join(rot, 'js', 'i18n.js')),
        _fil_mtime_ns(js_dir),
        _fil_mtime_ns(i18n_dir),
    )
    with _i18n_importmap_lock:
        lagra = _i18n_importmap_cache.get(cache_nokkel)
        if lagra is not None:
            return lagra

    stiar = set(_STANDARD_I18N_STIER)
    try:
        for namn in os.listdir(rot):
            if namn.endswith('.html'):
                with open(os.path.join(rot, namn), encoding='utf-8', errors='ignore') as f:
                    for treff in _I18N_IMPORT_RE.findall(f.read()):
                        stiar.add(f'/js/{treff}')
    except OSError:
        pass

    imports = {}
    try:
        for dirpath, _, filnamn in os.walk(js_dir):
            for namn in filnamn:
                if not namn.endswith('.js'):
                    continue
                full_sti = os.path.join(dirpath, namn)
                rel = os.path.relpath(full_sti, rot).replace(os.sep, '/')
                url_sti = f'/{rel}'
                imports[url_sti] = f'{url_sti}?v={versjon}'
                if namn == 'i18n.js' or dirpath == i18n_dir:
                    with open(full_sti, encoding='utf-8', errors='ignore') as f:
                        for treff in _I18N_IMPORT_RE.findall(f.read()):
                            stiar.add(f'/js/{treff}')
    except OSError:
        pass

    for sti in sorted(stiar):
        if sti.startswith('/js/i18n/nb.js'):
            maal = f'/js/i18n/nb.js?v={versjon}'
        elif sti.startswith('/js/i18n/nn.js'):
            maal = f'/js/i18n/nn.js?v={versjon}'
        else:
            maal = f'/js/i18n.js?v={versjon}'
        if sti != maal:
            imports[sti] = maal

    if not imports:
        tag = ''
    else:
        json_tekst = json.dumps(
            {'imports': imports},
            ensure_ascii=False,
            separators=(',', ':'),
            sort_keys=True,
        ).replace('</', '<\\/')
        tag = f'<script type="importmap">{json_tekst}</script>'

    with _i18n_importmap_lock:
        _i18n_importmap_cache.clear()
        _i18n_importmap_cache[cache_nokkel] = tag
    return tag


def _style_css_mtime_hash(public_dir=None):
    """Kort hash basert på mtime for style.css og lokale @import-modular."""
    rot = os.path.realpath(public_dir or PUBLIC_DIR)
    style_sti = os.path.join(rot, 'style.css')
    if not os.path.isfile(style_sti):
        return ''
    try:
        with open(style_sti, encoding='utf-8') as f:
            hovud = f.read()
    except OSError:
        return ''
    delar = [f'style.css:{_fil_mtime_ns(style_sti)}']
    for rel in _CSS_IMPORT_FULL_RE.findall(hovud):
        kandidat = os.path.realpath(os.path.join(rot, rel))
        if kandidat.startswith(rot + os.sep) and os.path.isfile(kandidat):
            delar.append(f'{rel}:{_fil_mtime_ns(kandidat)}')
    return hashlib.sha1('|'.join(delar).encode('utf-8')).hexdigest()[:8]


def _versjoner_html_ressurser(html_tekst, versjon, public_dir=None):
    """Legg ?v=<versjon> på uversjonerte lokale <script src> og <link href>.

    For style.css legg me òg på &amp;h=<mtime-hash> når fila finst på disk,
    slik at nettlesaren aldri vert sitjande fast på gammal immutable CSS når
    ein CSS-fil blir endra utan å auka appversjonen.
    """
    if not versjon:
        return html_tekst
    css_hash = _style_css_mtime_hash(public_dir)

    def _erstatt(match):
        prefix, sti, quote = match.group(1), match.group(2), match.group(3)
        if css_hash and (sti.endswith('/style.css') or sti == 'style.css' or sti == './style.css'):
            return f'{prefix}{sti}?v={versjon}&amp;h={css_hash}{quote}'
        return f'{prefix}{sti}?v={versjon}{quote}'

    return _HTML_LOCAL_ASSET_RE.sub(_erstatt, html_tekst)


def _versjoner_style_css(css_tekst, versjon):
    """Legg ?v=<versjon> på lokale @import url('css/...') i style.css."""
    if not versjon:
        return css_tekst
    return _CSS_LOCAL_IMPORT_RE.sub(rf'\1\2?v={versjon}\3', css_tekst)


def _bygg_samla_style_css(style_fil, versjon, public_dir=None):
    """Slå saman lokale @import-modular i style.css og mellomlagre rå + gzip.

    Reduserer CSS-fossefallet (1 + 9 førespurnader) til éi HTTP-førespurnad utan
    byggsteg. Kvar innbaka modul får ein versjonert kommentar som merkjer kjelda.
    """
    rot = os.path.realpath(public_dir or PUBLIC_DIR)
    style_real = os.path.realpath(style_fil)
    with open(style_real, encoding='utf-8') as f:
        hovud = f.read()

    rel_filer = _CSS_IMPORT_FULL_RE.findall(hovud)
    mtimes = [(_fil_mtime_ns(style_real),)]
    godkjende = []
    for rel in rel_filer:
        kandidat = os.path.realpath(os.path.join(rot, rel))
        if kandidat.startswith(rot + os.sep) and os.path.isfile(kandidat):
            godkjende.append((rel, kandidat))
            mtimes.append((rel, _fil_mtime_ns(kandidat)))
        else:
            godkjende.append((rel, None))

    cache_nokkel = (style_real, versjon, tuple(mtimes))
    with _style_css_lock:
        lagra = _style_css_cache.get(cache_nokkel)
        if lagra is not None:
            return lagra

    innhald_map = {}
    for rel, full_sti in godkjende:
        if full_sti is None:
            continue
        try:
            with open(full_sti, encoding='utf-8') as f:
                kommentar = f'/* {rel}?v={versjon} */\n' if versjon else f'/* {rel} */\n'
                innhald_map[rel] = kommentar + f.read().rstrip() + '\n'
        except OSError:
            pass

    def _erstatt(treff):
        rel = treff.group(1)
        if rel in innhald_map:
            return innhald_map[rel]
        if versjon:
            return f"@import url('{rel}?v={versjon}');"
        return treff.group(0)

    samla = _CSS_IMPORT_FULL_RE.sub(_erstatt, hovud)
    raw_bytes = samla.encode('utf-8')
    gz_bytes = gzip.compress(raw_bytes, compresslevel=6) if len(raw_bytes) >= _GZIP_MIN_BYTES else None
    resultat = (raw_bytes, gz_bytes)
    with _style_css_lock:
        _style_css_cache.clear()
        _style_css_cache[cache_nokkel] = resultat
    return resultat


def _les_og_gzip_statisk(filsti):
    """Les og mellomlagre statisk tekstfil med ferdig gzip-variant i minne."""
    try:
        st = os.stat(filsti)
    except OSError:
        return None, None
    nokkel = os.path.realpath(filsti)
    signatur = (st.st_mtime_ns, st.st_size)
    with _static_gzip_lock:
        lagra = _static_gzip_cache.get(nokkel)
        if lagra is not None and lagra[0] == signatur:
            return lagra[1], lagra[2]
    try:
        with open(nokkel, 'rb') as f:
            raw_bytes = f.read()
    except OSError:
        return None, None
    gz_bytes = gzip.compress(raw_bytes, compresslevel=6) if len(raw_bytes) >= _GZIP_MIN_BYTES else None
    if gz_bytes is not None and len(gz_bytes) >= len(raw_bytes):
        gz_bytes = None
    with _static_gzip_lock:
        if len(_static_gzip_cache) >= _GZIP_STATIC_CACHE_MAX:
            _static_gzip_cache.clear()
        _static_gzip_cache[nokkel] = (signatur, raw_bytes, gz_bytes)
    return raw_bytes, gz_bytes


def _injiser_i18n_importmap(html_tekst, public_dir=None):
    """Set inn importmap i <head> og versjoner lokale script/link-ressursar."""
    versjon = _les_app_versjon(public_dir)
    if versjon:
        html_tekst = _versjoner_html_ressurser(html_tekst, versjon, public_dir)
    if _IMPORTMAP_SCRIPT_RE.search(html_tekst):
        return html_tekst
    tag = _bygg_i18n_importmap_tag(public_dir)
    if not tag:
        return html_tekst

    head_treff = _HEAD_SEK_RE.search(html_tekst)
    if not head_treff:
        return html_tekst

    head_innhald = head_treff.group(1)
    modul_treff = _MODULE_SCRIPT_RE.search(head_innhald)
    if modul_treff:
        innsett_pos = head_treff.start(1) + modul_treff.start()
        return html_tekst[:innsett_pos] + tag + '\n    ' + html_tekst[innsett_pos:]

    slutt_pos = head_treff.end(1)
    return html_tekst[:slutt_pos] + f'    {tag}\n  ' + html_tekst[slutt_pos:]


# Enkel in-memory statistikk (beskyttet av lock)
_stats_lock = threading.Lock()
_stats = {
    'total': 0,
    'per_ip': {},
    'per_ua': {},
    'devices': set(),
}

# Enkel throttling av tilbakemeldinger per IP (anonymt endepunkt → spam-vern).
# Maks FEEDBACK_MAX_PER_WINDOW innmeldinger per FEEDBACK_WINDOW_SEC sekunder.
_feedback_lock = threading.Lock()
_feedback_hits = {}  # ip -> liste av unix-tidsstempler
FEEDBACK_MAX_PER_WINDOW = 5
FEEDBACK_WINDOW_SEC = 600

# Deling har egen kvote — den som deler flere turlister skal ikke miste
# muligheten til å melde fra om en feil, og omvendt.
_share_hits = {}
SHARE_MAX_PER_WINDOW = 10
SHARE_WINDOW_SEC = 600

# Fellestur er skrive-tung av natur (flere personer legger inn og retter
# fortløpende gjennom en hel feltøkt, hver +/- 1-endring er ett synk-kall) —
# og flere deltakere deler ofte samme WiFi/mobilnett og dermed samme IP mot
# denne kvoten. 60/10 min viste seg i praksis for stramt for to enheter som
# testet sammen (ingen server-feil i loggen, bare stille 429 — den avvisningen
# logges ikke). Romsligere kvote enn deling/tilbakemelding.
_fellestur_hits = {}
FELLESTUR_MAX_PER_WINDOW = 600
FELLESTUR_WINDOW_SEC = 600

# Fellestur-peer er internett-eksponert uten kontoer (kun bearer-token) —
# egen, strammere kvote enn den vanlige fellestur-trafikken siden dette kun
# skal treffes av konfigurerte servere, ikke ekte brukere.
_fellestur_peer_hits = {}
FELLESTUR_PEER_MAX_PER_WINDOW = 200
FELLESTUR_PEER_WINDOW_SEC = 600

# Fellestur-koden er kun 5 sifre (100 000 mulige, src/fellestur_store.py), og
# GET (polling) var tidligere HELT uten kvote — en gjettbar kode uten brems på
# oppslag er ingen reell hemmelighet. Egen bøtte, ikke delt med skrive-kvoten
# over: polling skjer kontinuerlig (hvert 12. sek per deltaker, se
# public/js/fellestur.js POLL_MS) og skal ikke spise skrivekvoten til de som
# faktisk registrerer. Samme størrelsesorden som skrive-kvoten (romslig nok
# for flere deltakere på samme IP, se begrunnelsen over), men likevel et tak.
_fellestur_poll_hits = {}
FELLESTUR_POLL_MAX_PER_WINDOW = 600
FELLESTUR_POLL_WINDOW_SEC = 600

# AO-login er en innloggingsproxy mot et ekte AO-brukernavn/passord — uten
# kvote kan serveren brukes til å brute force/credential-stuffe AO-kontoer
# gratis for angriperen, bak vår IP. Strammere enn tilbakemelding: en ekte
# bruker som har tastet feil passord trenger noen få nye forsøk, ikke hundre.
_ao_login_hits = {}
_ao3_private_sites_hits = {}
AO_LOGIN_MAX_PER_WINDOW = 10
AO_LOGIN_WINDOW_SEC = 600
_aktive_ao3_sendinger = set()
_ao3_sending_laas = threading.Lock()

# Samme proxy-resonnement for søk i AOs brukerregister (FindUsersByName) —
# romsligere enn login siden det er debouncet fritekstsøk (400 ms) under
# normal bruk, men fortsatt et tak mot skraping av AOs register via vår IP.
_ao_search_observers_hits = {}
AO_SEARCH_OBSERVERS_MAX_PER_WINDOW = 100
AO_SEARCH_OBSERVERS_WINDOW_SEC = 600

# Medobs-backupen er egen database (ikke en AO-proxy), men fortsatt anonymt
# nøklet kun på et selvvalgt brukernavn — en kvote hindrer at endepunktet
# brukes til å fylle databasen med useriøse rader.
_medobs_hits = {}
_medobs_auth_cache = {}
_medobs_auth_lock = threading.Lock()
MEDOBS_MAX_PER_WINDOW = 100
MEDOBS_WINDOW_SEC = 600

# Push-abonnementer: et ekte abonnement registreres én gang per enhet, pluss en
# idempotent fornyelse når Innstillinger åpnes. Taket hindrer bare søppelrader.
_push_hits = {}
PUSH_MAX_PER_WINDOW = 30
PUSH_WINDOW_SEC = 600

# Rent opplysende statistikk-endepunkter, men fortsatt anonyme og ubeskyttet —
# uten tak kan de spammes for å forurense /stats og eksport-tellerne.
_logview_hits = {}
LOGVIEW_MAX_PER_WINDOW = 120
LOGVIEW_WINDOW_SEC = 600

_log_export_hits = {}
LOG_EXPORT_MAX_PER_WINDOW = 120
LOG_EXPORT_WINDOW_SEC = 600

_arbeidsliste_ip_hits = {}
_arbeidsliste_skrive_hits = {}

# Rate-limiting for synkronisering av tale-tekstpar (/api/tale-tekstpar*):
# Tydelege konstanter per IP og per autentisert brukar (time + døgn).
TALE_TEKSTPAR_IP_MAX_PER_HOUR = 120
TALE_TEKSTPAR_IP_WINDOW_SEC = 3600
TALE_TEKSTPAR_USER_SYNC_MAX_PER_HOUR = 60
TALE_TEKSTPAR_USER_SYNC_MAX_PER_DAY = 300
TALE_TEKSTPAR_USER_WRITE_MAX_PER_HOUR = 45
TALE_TEKSTPAR_USER_WRITE_MAX_PER_DAY = 200
TALE_TEKSTPAR_HOUR_WINDOW_SEC = 3600
TALE_TEKSTPAR_DAY_WINDOW_SEC = 86400

_tale_tekstpar_ip_hits = {}
_tale_tekstpar_user_hour_hits = {}
_tale_tekstpar_user_day_hits = {}
_tale_tekstpar_write_hour_hits = {}
_tale_tekstpar_write_day_hits = {}

# Talekommandoer (POC): hvert kall koster et Gemini-kall
_tale_hits = {}
TALE_MAX_PER_WINDOW = 60
TALE_WINDOW_SEC = 600

# Tunge skriveoperasjonar mot AO (import på inntil 100 MB, bilete, redigering,
# ny lokalitet, sletting) hadde ingen kvote. Éin IP kunne difor senda mange
# store førespurnader samstundes og fylla minnet, eller få IP-en vår stengd
# hjå AO. Taket er romsleg: å leggja bilete på mange funn etterpå (inntil 10
# per funn) skal ikkje stoppa nokon.
_ao_skriv_hits = {}
AO_SKRIV_MAX_PER_WINDOW = 120
AO_SKRIV_WINDOW_SEC = 600
_AO_SKRIV_STIAR = frozenset({
    '/api/ao-import', '/api/ao-import-stream', '/api/ao3-import', '/api/ao-upload-image',
    '/api/ao-sighting-save', '/api/ao-create-site', '/api/ao-delete-sighting',
    '/api/ao-delete-site', '/api/ao-remove-me',
})

# Opne proxy-oppslag mot AO, Nominatim og Kartverket. Kvar førespurnad her blir
# eit kall mot ei gratisteneste me er gjester hjå. Taket (2/s i snitt over ti
# minutt) er høgt nok for kartpanorering og søk i felt, også når fleire på same
# tur deler IP, men stoppar skraping via oss.
_proxy_hits = {}
PROXY_MAX_PER_WINDOW = 1200
PROXY_WINDOW_SEC = 600
_PROXY_STIAR = frozenset({
    '/api/species', '/api/reverse', '/api/stedsnavn', '/api/ao-sites',
    '/api/ao-private-sites', '/api/private-site-shapes', '/api/ao-areas',
    '/api/ao-autocomplete', '/api/ao-rarity',
})

# Alle rate-limit-bøttene over, kun for den periodiske oppryddingen i _rate_ok:
# uten den vokser hver dict med én nøkkel per unike IP noen gang sett, for alltid.
_ALLE_RATE_HITS = (
    _tale_hits,
    _feedback_hits, _share_hits, _fellestur_hits, _fellestur_peer_hits,
    _fellestur_poll_hits, _ao_login_hits, _ao3_private_sites_hits, _ao_search_observers_hits,
    _logview_hits, _log_export_hits, _medobs_hits, _push_hits,
    _arbeidsliste_ip_hits, _arbeidsliste_skrive_hits,
    _tale_tekstpar_ip_hits, _tale_tekstpar_user_hour_hits, _tale_tekstpar_write_hour_hits,
    _ao_skriv_hits, _proxy_hits,
)
_DOGN_RATE_HITS = (
    _tale_tekstpar_user_day_hits,
    _tale_tekstpar_write_day_hits,
)

# Opphav som får lesa API-svar på tvers av domene (CORS). Appen kallar API-et
# frå same opphav, og då treng nettlesaren ingen CORS-header i det heile.
# Tidlegare sende me `Access-Control-Allow-Origin: *`, som lét kva nettstad som
# helst bruka besøkjaren sin nettlesar mot AO-proxyen og lesa svara.
# Kommaseparert, t.d. `https://kryss.ifix.no,https://staging.ifix.no`. Tom = berre
# same opphav.
_CORS_OPPHAV = frozenset(
    o.strip().rstrip('/').lower()
    for o in os.environ.get('CORS_ALLOWED_ORIGINS', '').split(',')
    if o.strip()
)

# Tryggingsheadere på alle svar. CSP-en er med vilje smal: ho stengjer
# innramming (clickjacking), kapring av <base>, plugins og skjemainnsending til
# andre domene, men avgrensar ikkje script/connect. Appen hentar kartfliser,
# talemodell og WASM frå fleire kjelder, og ei streng script-src må prøvast i
# felt (offline, tale, kart) før ho kan slåast på.
# HSTS utan includeSubDomains, så andre tenester under same domene ikkje blir
# tvinga over på HTTPS. Nettlesarar ignorerer headeren over vanleg HTTP.
_TRYGGINGSHEADERE = (
    ('X-Content-Type-Options', 'nosniff'),
    ('X-Frame-Options', 'DENY'),
    ('Referrer-Policy', 'strict-origin-when-cross-origin'),
    ('Cross-Origin-Opener-Policy', 'same-origin'),
    ('Cross-Origin-Embedder-Policy', 'credentialless'),
    ('Content-Security-Policy',
     "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'"),
    ('Strict-Transport-Security', 'max-age=15552000'),
)
_CSP_FRAME_ANCESTORS_RE = re.compile(r"frame-ancestors\s+[^\r\n;]+")


def _bygg_tryggingsheadere():
    """Returner tryggingsheadere for gjeldande køyre-miljø.

    I AI Studio si førehandsvising (der både ``APPLET_ID`` og
    ``CSP_HEADER_VALUE`` er sette av rammemiljøet) opnar me ``frame-ancestors``
    til dei godkjende førehandsvisingsvertane slik at appen kan visast i
    iframen. I produksjon og lokal drift elles er ``X-Frame-Options: DENY`` og
    ``frame-ancestors 'none'`` alltid på.
    """
    csp_env = os.environ.get('CSP_HEADER_VALUE', '').strip()
    if os.environ.get('APPLET_ID') and csp_env:
        treff = _CSP_FRAME_ANCESTORS_RE.search(csp_env)
        if treff:
            frame_ancestors = treff.group(0).strip()
            return (
                ('X-Content-Type-Options', 'nosniff'),
                ('Referrer-Policy', 'strict-origin-when-cross-origin'),
                ('Content-Security-Policy',
                 f"{frame_ancestors}; base-uri 'self'; object-src 'none'; form-action 'self'"),
                ('Strict-Transport-Security', 'max-age=15552000'),
            )
    return _TRYGGINGSHEADERE
_siste_rate_opprydding = [0.0]
_RATE_OPPRYDDING_INTERVALL_SEC = 3600

# Tak for ett enkelt bilde som lastes opp til et publisert AO-funn, målt i tegn i
# data-URL-en. Klienten skalerer til maks 1600 px (samme grense AO selv bruker), så
# et reelt bilde lander typisk under 1 MB. Taket er en ren minnebeskyttelse mot en
# vilt stor body, ikke en kvalitetsgrense — AO komprimerer uansett selv.
MAX_UPLOAD_PHOTO_CHARS = 12 * 1024 * 1024

# Samme tak, men på hele request-bodyen, håndhevet på Content-Length før noe leses.
# Litt romsligere enn bildet selv, siden JSON-en har litt omkringliggende felt.
MAX_UPLOAD_BODY_BYTES = 13 * 1024 * 1024


# Største lovlige request-body per POST-endepunkt, håndhevet på Content-Length
# FØR noe leses. Uten tak leste hvert endepunkt hele lengden klienten oppga rett
# inn i minnet: ett kall på 300 MB mot /api/feedback tok serveren fra 60 til
# 646 MB, og minnet ble ikke gitt tilbake. Pi-en har 4 GB.
#
# Tallene er satt etter det største en ekte klient sender, ikke stramt:
# - import: mange funn med hvert sitt bilde på inntil 1600 px. Satt lik
#   Cloudflares egen grense (100 MB), så ingen sending som kom fram før, stoppes nå
# - deling: inntil 2,5 MB bilder (share_store) som base64, pluss tekst
# - fellestur-sync: inntil 300 funn à 20 KB (fellestur_store)
# - lagring av redigert funn: AOs skjema-HTML følger med
_MAX_BODY_DEFAULT = 1 * 1024 * 1024
_MAX_BODY_PER_PATH = {
    '/api/ao-import': 100 * 1024 * 1024,
    '/api/ao-import-stream': 100 * 1024 * 1024,
    '/api/ao3-import': 100 * 1024 * 1024,
    '/api/ao-upload-image': MAX_UPLOAD_BODY_BYTES,
    '/api/share': 5 * 1024 * 1024,
    '/api/share-update': 5 * 1024 * 1024,
    # Normal bruk sender bare sightingId+endringer (noen hundre bytes) — den
    # ekstra takhøyden er kun for dryRun-feilsøkingsveien, der et utvikler-limt
    # AO-skjema (opptil ~312 KB) følger med i bodyen.
    '/api/ao-sighting-save': 5 * 1024 * 1024,
    '/api/fellestur-sync': 8 * 1024 * 1024,
    # Talekommando: noen sekunder lyd som base64 (src/tale.py, MAKS_LYD_BYTES)
    '/api/tale-kommando': 5 * 1024 * 1024,
    # Maks 50 rader à navn (200 tegn) + aktiv-flagg + AO3-sesjonscookies
    '/api/medobs-save': 64 * 1024,
    '/api/medobs-load': 32 * 1024,
    # Et PushSubscription-objekt er et endepunkt (<1 KB) og to korte nøkler
    '/api/push-subscribe': 4 * 1024,
    '/api/push-unsubscribe': 4 * 1024,
    '/api/ao-meldingsvakt-paa': 4 * 1024,
    '/api/ao-meldingsvakt-av': 4 * 1024,
    '/api/ao-meldingsvakt-status': 4 * 1024,
    _ARBEIDSLISTE_API: arbeidsliste_store.MAKS_BODY_BYTES + 1024,
    _ARBEIDSLISTE_API + '/innlogging': 4096,
    _ARBEIDSLISTE_API + '/sesjon': 32 * 1024,
    _ARBEIDSLISTE_API + '/slett': 1024,
    _ARBEIDSLISTE_API + '/logg-ut': 1024,
    _TALE_TEKSTPAR_API + '/sync': tale_tekstpar_store.MAX_BODY_BYTES,
    _TALE_TEKSTPAR_API + '/slett-alle': 1024,
    _TALE_TEKSTPAR_API + '/sesjon': 32 * 1024,
}
_MAX_BODY_FELLESTUR_PEER = 2 * 1024 * 1024  # inntil 50 events à 20 KB
_MAX_BODY_NYTTAAR = 64 * 1024

# Nyttårskryss (standard https://nx.ifix.no; kan overstyrast med NYTTAAR_UPSTREAM_URL)
NYTTAAR_UPSTREAM_URL = os.environ.get('NYTTAAR_UPSTREAM_URL', 'https://nx.ifix.no').rstrip('/')
NYTTAAR_CF_ACCESS_CLIENT_ID = os.environ.get('NYTTAAR_CF_ACCESS_CLIENT_ID', '').strip()
NYTTAAR_CF_ACCESS_CLIENT_SECRET = os.environ.get('NYTTAAR_CF_ACCESS_CLIENT_SECRET', '').strip()
_NYTTAAR_STATUS_CACHE_TTL = 15.0


def _nx_upstream_headers(extra=None):
    """Bygg HTTP-headere til Nyttårs-X oppstraums, inkl. valfritt Cloudflare Access-token."""
    headers = dict(extra or {})
    if NYTTAAR_CF_ACCESS_CLIENT_ID and NYTTAAR_CF_ACCESS_CLIENT_SECRET:
        headers['CF-Access-Client-Id'] = NYTTAAR_CF_ACCESS_CLIENT_ID
        headers['CF-Access-Client-Secret'] = NYTTAAR_CF_ACCESS_CLIENT_SECRET
    return headers
_nyttaar_status_lock = threading.Lock()
_nyttaar_status_cache = {'ts': 0.0, 'data': None}
_NX_ASSET_CACHE_TTL = 300.0
_NX_ASSET_CACHE_MAX = 128
_nx_asset_lock = threading.Lock()
_nx_asset_cache = {}
_NX_ROOT_PROXY_PATHS = frozenset((
    '/img/nyttaar-logo.svg',
    '/img/fuglekonge-krone.png',
    '/data/nyttaar_historikk.json',
    '/data/nyttaar_season.json',
    '/nyttaar-icon-192.png',
    '/nyttaar-favicon.png',
    '/nyttaar-favicon.ico',
))


def _max_body_bytes(path):
    if path.startswith('/api/fellestur-peer/'):
        return _MAX_BODY_FELLESTUR_PEER
    if path.startswith('/api/nyttars-x/') or path.startswith('/api/nyttaar-'):
        return _MAX_BODY_NYTTAAR
    return _MAX_BODY_PER_PATH.get(path, _MAX_BODY_DEFAULT)


def _rydd_stale_rate_entries(now):
    """Fjern IP-/brukarnøklar utan ferske tidsstempel i vindauget."""
    for hits in _ALLE_RATE_HITS:
        for ip in [ip for ip, ts in hits.items() if not ts or now - ts[-1] > _RATE_OPPRYDDING_INTERVALL_SEC]:
            del hits[ip]
    for hits in _DOGN_RATE_HITS:
        for nokkel in [k for k, ts in hits.items() if not ts or now - ts[-1] > TALE_TEKSTPAR_DAY_WINDOW_SEC]:
            del hits[nokkel]


def _rate_ok(hits, ip, max_per_window, window_sec):
    """Vindusbasert throttling for anonyme skrive-endepunkter."""
    import time
    now = time.time()
    with _feedback_lock:
        if now - _siste_rate_opprydding[0] > _RATE_OPPRYDDING_INTERVALL_SEC:
            _siste_rate_opprydding[0] = now
            _rydd_stale_rate_entries(now)
        nylige = [t for t in hits.get(ip, []) if now - t < window_sec]
        if len(nylige) >= max_per_window:
            hits[ip] = nylige
            return False
        nylige.append(now)
        hits[ip] = nylige
        return True


def _sjekk_rate_bøtter(sjekkar, *, now=None):
    """Sjekk fleire rate-limit-bøtter atomisk og returner `(ok, retry_after_sec)`."""
    import time
    naa = float(time.time() if now is None else now)
    with _feedback_lock:
        if naa - _siste_rate_opprydding[0] > _RATE_OPPRYDDING_INTERVALL_SEC:
            _siste_rate_opprydding[0] = naa
            _rydd_stale_rate_entries(naa)

        filtrerte = []
        maks_vent = 0
        for hits, nokkel, grense, vindu in sjekkar:
            nylige = [t for t in hits.get(nokkel, []) if naa - t < vindu]
            hits[nokkel] = nylige
            if len(nylige) >= grense:
                vent = max(1, int(math.ceil(vindu - (naa - nylige[0]))))
                if vent > maks_vent:
                    maks_vent = vent
            filtrerte.append((hits, nokkel, nylige))

        if maks_vent > 0:
            return False, maks_vent

        for hits, nokkel, nylige in filtrerte:
            nylige.append(naa)
            hits[nokkel] = nylige
        return True, 0


def _tell_bilder_ved_sending(observations, result):
    """
    Tell bilder som fulgte med selve sendingen til AO.

    Bare bilder som FAKTISK kom fram telles: `imagesFailed` trekkes fra. Et
    forsøk som endte i ingenting er ikke en opplasting, og skal ikke se ut som
    en i statistikken.

    Egen hendelse fra `BILDE_ETTERPA`, slik at vi kan se om folk legger bilder
    på med én gang eller når de kommer hjem — det er to ganske ulike vaner.
    """
    try:
        med_bilde = sum(1 for o in observations if o.get('photo'))
        if not med_bilde:
            return
        feilet = len(result.get('imagesFailed') or [])
        for _ in range(max(0, med_bilde - feilet)):
            stats_store.log_export(stats_store.BILDE_VED_SENDING)
    except Exception as e:
        logger.warning(f'[stats] Kunne ikke telle bilder ved sending: {e}')


def _brukarfeil(feil, standard):
    """Feiltekst som er trygg å senda til klienten.

    Eigne valideringsfeil (`ValueError`, `ao_edit.AoEditError`) er skrivne for
    brukaren og blir sende vidare. Alle andre unntak kan innehalda filstiar,
    biblioteksdetaljar eller AO-svar, og blir berre loggførte; klienten får
    `standard`.
    """
    if isinstance(feil, (ValueError, ao_edit.AoEditError)):
        return str(feil)
    return standard


def _ao2_reserveinfo(status, fase):
    logger.warning('[AO3-RESERVE] AO2 svarte HTTP %s under %s. AO3-import kan tilbys.', status, fase)
    return {'code': 'ao2_unavailable_before_import', 'error': 'Artsobservasjoner svarer ikke akkurat nå.'}


def _innlogging_avvist(feil):
    """
    Svar når AO avviser innlogginga. Andre feil frå AO (t.d. sperra konto) blir sende uendra.
    """
    if not re.search(r'(feil|kontroller|ugyldig) (epost|e-post|brukernavn|passord)', feil, re.IGNORECASE):
        return {'error': feil}
    return {'code': 'ao_innlogging_avvist', 'error': (
        'Artsobservasjoner godtok ikke e-posten eller passordet. Bruk det samme som på '
        'artsobservasjoner.no. Der kan du også velge «Glemt passord?». '
        'Har du ikke konto der, må du lage en først. Det er gratis.')}


class KryssServer(ThreadingHTTPServer):
    """Gi innkommende forbindelser plass når appfiler hentes parallelt."""

    request_queue_size = 128


class Handler(SimpleHTTPRequestHandler):
    """HTTP request handler med API-routing."""

    # HTTP/1.1 gir Keep-Alive på statiske filer og API-kall (færre TCP/TLS-oppsett).
    protocol_version = 'HTTP/1.1'

    # Tidsavbrot per socket-operasjon (ikkje på heile førespurnaden). Utan det
    # kunne ei treg eller daud tilkopling halda ein tråd oppteken i det
    # uendelege (slowloris). Lange AO-importar påverkast ikkje: dei ventar på
    # AO, ikkje på klientsocketen.
    timeout = 60

    def _klient_aksepterer_gzip(self):
        """Returner True dersom Accept-Encoding godtek gzip (med q > 0)."""
        header = self.headers.get('Accept-Encoding') or ''
        for del_str in header.lower().split(','):
            bitar = [b.strip() for b in del_str.split(';')]
            if not bitar or bitar[0] != 'gzip':
                continue
            kvalitet = 1.0
            for param in bitar[1:]:
                if param.startswith('q='):
                    try:
                        kvalitet = float(param[2:])
                    except ValueError:
                        kvalitet = 0.0
            return kvalitet > 0.0
        return False

    def _cors_header(self):
        """Send CORS-header berre til opphav i kvitlista (`CORS_ALLOWED_ORIGINS`)."""
        opphav = self.headers.get('Origin') or ''
        if opphav and opphav.rstrip('/').lower() in _CORS_OPPHAV:
            self.send_header('Access-Control-Allow-Origin', opphav)
            self.send_header('Vary', 'Origin')

    def do_OPTIONS(self):
        """Håndter CORS preflight requests."""
        sti = urlparse(self.path).path
        if _er_arbeidsliste_api(sti) or _er_tale_tekstpar_api(sti):
            self._send_json({'error': 'Dette API-et er berre for denne appen.'}, status=405)
            return
        self.send_response(200)
        self._cors_header()
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-AO-User-Id, X-AO-Login-Token, X-AO-Auth-Cookie, X-AO-Username, X-AO3-Cookies')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_DELETE(self):
        """Handter DELETE-førespurnader for tale-tekstpar."""
        parsed = urlparse(self.path)
        if _er_tale_tekstpar_api(parsed.path):
            self._handle_tale_tekstpar(parsed, None, metode='DELETE')
            return
        self._send_json({'error': 'Metode ikkje støtta.'}, status=405)

    def do_POST(self):
        """Håndter POST-forespørsler."""
        parsed = urlparse(self.path)

        # Negativ lengde ville gitt rfile.read(-1), som leser til forbindelsen lukkes.
        try:
            lengde = int(self.headers.get('Content-Length', 0) or 0)
        except ValueError:
            lengde = -1
        if lengde < 0 or lengde > _max_body_bytes(parsed.path):
            self._send_tidlig_avvisning({'ok': False, 'error': 'Innholdet er for stort til å sendes'}, status=413)
            return

        if parsed.path in _AO_SKRIV_STIAR and not _rate_ok(
                _ao_skriv_hits, self._client_ip(), AO_SKRIV_MAX_PER_WINDOW, AO_SKRIV_WINDOW_SEC):
            self._send_tidlig_avvisning({'ok': False, 'error': 'For mange forespørsler — vent litt og prøv igjen.'},
                                        status=429)
            return

        if _er_arbeidsliste_api(parsed.path):
            self._handle_arbeidsliste(parsed.path, lengde)
            return

        if _er_tale_tekstpar_api(parsed.path):
            self._handle_tale_tekstpar(parsed, lengde, metode='POST')
            return

        if parsed.path == '/api/logview':
            self._handle_logview_post()
            return

        if parsed.path == '/api/ao-import':
            self._handle_ao_import_post()
            return

        if parsed.path == '/api/ao-import-stream':
            self._handle_ao_import_stream_post()
            return

        if parsed.path == '/api/ao3-import':
            self._handle_ao3_import_post(lengde)
            return

        if parsed.path == '/api/ao-private-sites':
            self._handle_ao3_private_sites_post(lengde)
            return

        if parsed.path == '/api/ao-queue-count':
            self._handle_ao_queue_count_post()
            return

        if parsed.path == '/api/ao-my-species-stats':
            self._handle_ao_my_species_stats_post()
            return

        if parsed.path == '/api/ao-my-species-list':
            self._handle_ao_my_species_list_post()
            return

        if parsed.path == '/api/ao-projects':
            self._handle_ao_projects_post()
            return

        if parsed.path == '/api/ao-messages':
            self._handle_ao_messages_post()
            return

        if parsed.path == '/api/ao-messages-preview':
            self._handle_ao_messages_preview_post()
            return

        if parsed.path == '/api/ao-conversation-latest':
            self._handle_ao_conversation_latest_post()
            return

        if parsed.path == '/api/ao-notifications-preview':
            self._handle_ao_notifications_preview_post()
            return

        if parsed.path == '/api/ao-my-sightings':
            self._handle_ao_my_sightings_post()
            return

        if parsed.path == '/api/ao-sighting-media':
            self._handle_ao_sighting_media_post()
            return

        if parsed.path == '/api/ao-sighting-quantities':
            self._handle_ao_sighting_quantities_post()
            return

        if parsed.path == '/api/ao-site-sightings':
            self._handle_ao_site_sightings_post()
            return

        if parsed.path == '/api/ao-remove-me':
            self._handle_ao_remove_me_post()
            return

        if parsed.path == '/api/ao-coobserver-setup':
            self._handle_ao_coobserver_setup_post()
            return

        if parsed.path == '/api/ao-delete-sighting':
            self._handle_ao_delete_sighting_post()
            return

        if parsed.path == '/api/ao-delete-site':
            self._handle_ao_delete_site_post()
            return

        if parsed.path == '/api/ao-upload-image':
            self._handle_ao_upload_image_post()
            return

        if parsed.path == '/api/ao-sighting-details':
            self._handle_ao_sighting_details_post()
            return

        if parsed.path == '/api/ao-sighting-save':
            self._handle_ao_sighting_save_post()
            return

        if parsed.path == '/api/ao-login':
            self._handle_ao_login_post()
            return

        if parsed.path == '/api/ao-refresh':
            self._handle_ao_refresh_post()
            return

        if parsed.path == '/api/ao-rarity-batch':
            self._handle_ao_rarity_batch_post(lengde)
            return

        if parsed.path == '/api/ao-create-site':
            self._handle_ao_create_site_post()
            return

        if parsed.path == '/api/tale-kommando':
            self._handle_tale_kommando_post()
            return

        if parsed.path == '/api/log-export':
            self._handle_log_export_post()
            return

        if parsed.path == '/api/ao-search-observers':
            self._handle_ao_search_observers_post()
            return

        if parsed.path == '/api/share':
            self._handle_share_post()
            return

        if parsed.path == '/api/share-update':
            self._handle_share_update_post()
            return

        if parsed.path == '/api/share-delete':
            self._handle_share_delete_post()
            return

        if parsed.path == '/api/medobs-load':
            self._handle_medobs_load_post()
            return

        if parsed.path == '/api/medobs-save':
            self._handle_medobs_save_post()
            return

        if parsed.path == '/api/push-subscribe':
            self._handle_push_subscribe_post()
            return

        if parsed.path == '/api/push-unsubscribe':
            self._handle_push_unsubscribe_post()
            return

        if parsed.path.startswith('/api/nyttars-x/') or parsed.path.startswith('/api/nyttaar-'):
            self._handle_nyttars_x_post(parsed, lengde)
            return

        if parsed.path == '/api/ao-meldingsvakt-paa':
            self._handle_meldingsvakt_paa_post()
            return

        if parsed.path == '/api/ao-meldingsvakt-av':
            self._handle_meldingsvakt_av_post()
            return

        if parsed.path == '/api/ao-meldingsvakt-status':
            self._handle_meldingsvakt_status_post()
            return

        if parsed.path == '/api/feedback':
            self._handle_feedback_post()
            return

        if parsed.path == '/api/feedback-status':
            self._handle_feedback_status_post(parsed)
            return

        if parsed.path == '/api/fellestur':
            self._handle_fellestur_post()
            return

        if parsed.path == '/api/fellestur-bli-med':
            self._handle_fellestur_bli_med_post()
            return

        if parsed.path == '/api/fellestur-oppdater':
            self._handle_fellestur_oppdater_post()
            return

        if parsed.path == '/api/fellestur-sync':
            self._handle_fellestur_sync_post()
            return

        if parsed.path.startswith('/api/fellestur-peer/') and parsed.path.endswith('/events'):
            kode = parsed.path[len('/api/fellestur-peer/'):-len('/events')]
            self._handle_fellestur_peer_events_post(kode)
            return

        # For alt annet, returner 404
        self.send_response(404)
        self.send_header('Content-Length', '0')
        self.end_headers()
    
    def _handle_log_export_post(self):
        """Håndter logging av eksport-hendelse."""
        if not _rate_ok(_log_export_hits, self._client_ip(), LOG_EXPORT_MAX_PER_WINDOW, LOG_EXPORT_WINDOW_SEC):
            self._send_json({'ok': False}, status=429)
            return
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = json.loads(self.rfile.read(content_length)) if content_length else {}
            export_type = body.get('type', 'unknown')
            if export_type == 'copy_ao3':
                logger.info('[AO3-RESERVE] Brukeren kopierte funn til AO3-import.')
            else:
                if export_type not in stats_store.KJENTE_HENDELSER:
                    export_type = 'unknown'
                stats_store.log_export(export_type)
        except Exception as e:
            logger.warning(f"[log-export] Feil: {e}")
        self._send_json({'ok': True})

    def _les_ao3_auth(self, data=None):
        """Hent og valider `(ao3_cookies, ao3_user_id)` frå JSON-body eller headerar."""
        cookies = None
        uid = None
        if isinstance(data, dict):
            cookies = ao3_api.valider_ao3_cookies(data.get('ao3Cookies'))
            uid = ao3_api.gyldig_positiv_id(data.get('ao3UserId'))
        headers = getattr(self, 'headers', None)
        if cookies is None and headers is not None:
            cookies = ao3_api.les_ao3_cookies_fra_header(headers.get('X-AO3-Cookies'))
        if uid is None and headers is not None:
            uid = ao3_api.gyldig_positiv_id(headers.get('X-AO-User-Id'))
        return cookies, uid

    def _handle_ao_search_observers_post(self):
        """Proxy for å søke etter medobservatører på AO (AO3 først, AO2 som reserve)."""
        import httpx

        if not _rate_ok(_ao_search_observers_hits, self._client_ip(),
                         AO_SEARCH_OBSERVERS_MAX_PER_WINDOW, AO_SEARCH_OBSERVERS_WINDOW_SEC):
            self._send_json([], status=429)
            return

        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = json.loads(self.rfile.read(content_length)) if content_length else {}
            search = body.get('search', '').strip()

            ao3_cookies, _ = self._les_ao3_auth(body)
            login_token = str(body.get('loginToken') or '').strip()
            auth_cookie = str(body.get('authCookie') or '').strip()
            har_ao2 = bool(login_token and auth_cookie)

            if not ao3_cookies and not har_ao2:
                self._send_json({'error': 'Ikke innlogget'}, status=401)
                return

            if len(search) < 3:
                self._send_json([])
                return

            if ao3_cookies:
                ao3_res = ao3_api.sok_ao3_observatorer(ao3_cookies, search)
                if ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res['results'])
                    return
                if not har_ao2:
                    self._send_json([])
                    return

            # Normaliser auth cookie
            auth_val = auth_cookie
            if auth_val.startswith('.ASPXAUTHNO='):
                auth_val = auth_val.split('=', 1)[1]

            cookies = {
                'logintoken': login_token,
                'logintoken_ssl': '1',
                '.ASPXAUTHNO': auth_val,
                'AcceptCookies': '1',
            }

            ao_payload = {
                'Search': search,
                'FilterByHasCollection': False,
                'IncludeAccountsFromOldPortals': False,
                'IncludeCurrentUserInResult': False,
                'includeDeletedUsersInResult': False,
                'TopListUsers': False,
            }

            with httpx.Client(cookies=cookies) as client:
                resp = client.post(
                    'https://www.artsobservasjoner.no/User/FindUsersByName',
                    json=ao_payload,
                    headers={
                        'Content-Type': 'application/json; charset=UTF-8',
                        'X-Requested-With': 'XMLHttpRequest',
                        'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)',
                    },
                    timeout=10,
                )
                resp.raise_for_status()
                data = resp.json()

            # alias (AOs UserAlias) er unik, i motsetning til PresentationName — flere
            # kontoer kan hete nøyaktig det samme (verifisert: 4 "Terje Hansen" 10.11.2026).
            # Frontend lagrer alias sammen med navnet slik at eksporten kan sende alias i
            # Medobservatør-kolonnen og unngå å gjette blant likelydende navn.
            results = []
            for user in data:
                results.append({
                    'id': user.get('Id'),
                    'name': user.get('PresentationName', '').strip(),
                    'alias': user.get('UserAlias', ''),
                    'city': user.get('City', ''),
                    'isCoObserver': user.get('IsCoObserver', False),
                })

            self._send_json(results)

        except Exception as e:
            logger.error(f'[AO-SEARCH-OBSERVERS] Feil: {e}')
            self._send_json([], status=200)

    def _handle_logview_post(self):
        """Håndter logging av sidevisning."""
        import uuid
        from http.cookies import SimpleCookie

        real_ip = self._client_ip()

        if not _rate_ok(_logview_hits, real_ip, LOGVIEW_MAX_PER_WINDOW, LOGVIEW_WINDOW_SEC):
            self._send_json({'ok': False}, status=429)
            return

        user_agent = self.headers.get('User-Agent', '-')

        # Les eller generer device_id fra cookie
        device_id = ''
        cookie_header = self.headers.get('Cookie', '')
        if 'device_id=' in cookie_header:
            c = SimpleCookie(cookie_header)
            if 'device_id' in c:
                device_id = c['device_id'].value

        set_cookie = False
        if not device_id:
            device_id = str(uuid.uuid4())
            set_cookie = True

        logger.debug(f"[LOGVIEW] IP: {real_ip} | UA: {user_agent} | Device: {device_id[:8]}...")

        # Oppdater in-memory statistikk
        with _stats_lock:
            _stats['total'] += 1
            _stats['per_ip'][real_ip] = _stats['per_ip'].get(real_ip, 0) + 1
            _stats['per_ua'][user_agent] = _stats['per_ua'].get(user_agent, 0) + 1
            _stats['devices'].add(device_id)

        # Logg til SQLite via statistikk-fasaden
        stats_store.log_view(real_ip, user_agent, device_id=device_id)

        # Sett cookie hvis ny enhet (2 år levetid)
        if set_cookie:
            kropp = b'{"ok":true}'
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(kropp)))
            er_https = self.headers.get('X-Forwarded-Proto', '').lower() == 'https'
            cookie_flagg = '; Path=/; Max-Age=63072000; SameSite=Lax; HttpOnly'
            if er_https:
                cookie_flagg += '; Secure'
            self.send_header('Set-Cookie', f'device_id={device_id}{cookie_flagg}')
            self.send_header('Cache-Control', 'no-store')
            self._cache_header_set = True
            self.end_headers()
            self.wfile.write(kropp)
        else:
            self._send_json({'ok': True})

    def _feedback_rate_ok(self, ip):
        """True hvis IP-en ikke har oversteget throttlegrensen for tilbakemeldinger."""
        return _rate_ok(_feedback_hits, ip, FEEDBACK_MAX_PER_WINDOW, FEEDBACK_WINDOW_SEC)

    @staticmethod
    def _parse_ip(verdi):
        """Returner normalisert IP-streng dersom `verdi` er ei gyldig IPv4/IPv6-adresse."""
        kandidat = str(verdi or '').strip()
        if not kandidat:
            return None
        try:
            return str(ipaddress.ip_address(kandidat))
        except ValueError:
            return None

    def _client_ip(self):
        """Klientens IP, berre frå proxy-headere når tilkoplinga kjem via privat/lokal proxy.

        Bak Cloudflare Tunnel eller lokal reverse proxy (loopback/privat nett)
        er `CF-Connecting-IP` eller siste ledd i `X-Forwarded-For` fasiten. Ved
        direkte tilkopling frå offentleg IP blir desse headerane ignorerte, slik
        at ingen kan forfalska IP for å omgå rate-limit eller forureina loggar.
        """
        peer = (self.client_address[0] or '').strip()
        try:
            peer_obj = ipaddress.ip_address(peer)
            tiltrudd_proxy = any(peer_obj in nett for nett in _TRUSTED_PROXY_NETS)
        except ValueError:
            tiltrudd_proxy = False

        if tiltrudd_proxy:
            cf = self._parse_ip(self.headers.get('CF-Connecting-IP'))
            if cf:
                return cf
            xff = self.headers.get('X-Forwarded-For')
            if xff:
                siste = self._parse_ip(xff.split(',')[-1])
                if siste:
                    return siste
        return peer

    def _handle_share_post(self):
        """Lag en delbar lenke av observasjonene brukeren har valgt."""
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8') if content_length else '{}'
            data = json.loads(body)

            if not _rate_ok(_share_hits, self._client_ip(), SHARE_MAX_PER_WINDOW, SHARE_WINDOW_SEC):
                self._send_json({'error': 'For mange delinger — prøv igjen om litt.'}, status=429)
                return

            result = share_store.create_share(
                data.get('observations', []),
                display_name=data.get('displayName', ''),
                email=data.get('email', ''),
            )
            if not result:
                self._send_json({'error': 'Ingen observasjoner å dele'}, status=400)
                return

            logger.info(f"[SHARE] Ny deling {result['slug']}")
            self._send_json({
                'ok': True,
                'slug': result['slug'],
                'url': f"/d/{result['slug']}",
                'deleteKey': result['deleteKey'],
                'expiresTs': result['expiresTs'],
                'photosDropped': result.get('photosDropped', 0),
            })
        except Exception as e:
            logger.error(f'[SHARE] Feil ved oppretting: {e}')
            self._send_json({'error': 'Kunne ikke lage deling'}, status=500)

    def _handle_share_update_post(self):
        """Oppdater innholdet i en eksisterende deling — samme lenke, ferske funn."""
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8') if content_length else '{}'
            data = json.loads(body)

            if not _rate_ok(_share_hits, self._client_ip(), SHARE_MAX_PER_WINDOW, SHARE_WINDOW_SEC):
                self._send_json({'error': 'For mange delinger — prøv igjen om litt.'}, status=429)
                return

            result = share_store.update_share(
                data.get('slug', ''),
                data.get('deleteKey', ''),
                data.get('observations', []),
                display_name=data.get('displayName', ''),
                email=data.get('email', ''),
            )
            if not result:
                self._send_json({'error': 'Fant ikke delingen, eller feil nøkkel'}, status=404)
                return

            logger.info(f"[SHARE] Oppdatert {result['slug']}")
            self._send_json({
                'ok': True,
                'slug': result['slug'],
                'expiresTs': result['expiresTs'],
                'photosDropped': result.get('photosDropped', 0),
            })
        except Exception as e:
            logger.error(f'[SHARE] Feil ved oppdatering: {e}')
            self._send_json({'error': 'Kunne ikke oppdatere deling'}, status=500)

    def _handle_share_delete_post(self):
        """Trekk tilbake en deling. Krever nøkkelen som ble utstedt ved oppretting."""
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8') if content_length else '{}'
            data = json.loads(body)

            ok = share_store.delete_share(data.get('slug', ''), data.get('deleteKey', ''))
            self._send_json({'ok': ok}, status=200 if ok else 404)
        except Exception as e:
            logger.error(f'[SHARE] Feil ved sletting: {e}')
            self._send_json({'error': 'Kunne ikke slette deling'}, status=500)

    def _verifiser_medobs_sesjon(self, data, username):
        """Stadfest at kallaren har ein gyldig AO-sesjon (AO3 fyrst, AO2 som reserve) for `username`.

        Returnerer `(status_code, refreshed_cookie, refreshed_token, refreshed_ao3_cookies)`.
        `status_code == 200` tyder godkjent; elles 400, 401 eller 403.
        """
        import hashlib
        import time

        if not isinstance(username, str) or not username.strip():
            return 400, None, None, None

        ao3_cookies, _ = self._les_ao3_auth(data)
        login_token = str(data.get('loginToken') or self.headers.get('X-AO-Login-Token') or '').strip()
        auth_cookie = str(data.get('authCookie') or self.headers.get('X-AO-Auth-Cookie') or '').strip()
        har_ao2 = bool(login_token and auth_cookie)
        if not ao3_cookies and not har_ao2:
            return 401, None, None, None

        oppgitt = username.strip().casefold()
        naa = time.time()

        def _sjekk_eigar(detaljer):
            _, alias, epost = detaljer
            gyldige = set()
            if alias:
                gyldige.add(alias.strip().casefold())
            if epost:
                gyldige.add(epost.strip().casefold())
            return oppgitt in gyldige

        nye_ao3_cookies = None
        if ao3_cookies:
            ao3_key = 'ao3:' + hashlib.sha256(
                json.dumps(ao3_cookies, sort_keys=True).encode('utf-8')
            ).hexdigest()
            with _medobs_auth_lock:
                treff = _medobs_auth_cache.get(ao3_key)
                if treff and treff[1] > naa:
                    ao3_detaljer = treff[0]
                else:
                    _medobs_auth_cache.pop(ao3_key, None)
                    ao3_detaljer = None
            if ao3_detaljer is None:
                ao3_detaljer, nye_ao3_cookies = hent_ao_konto_detaljer_ao3_sesjon(ao3_cookies)
                if ao3_detaljer is not None:
                    aktiv_ao3 = nye_ao3_cookies or ao3_cookies
                    aktiv_key = 'ao3:' + hashlib.sha256(
                        json.dumps(aktiv_ao3, sort_keys=True).encode('utf-8')
                    ).hexdigest()
                    with _medobs_auth_lock:
                        for k in [k for k, v in _medobs_auth_cache.items() if v[1] <= naa]:
                            del _medobs_auth_cache[k]
                        _medobs_auth_cache[aktiv_key] = (ao3_detaljer, naa + 300)
            if ao3_detaljer is not None:
                if _sjekk_eigar(ao3_detaljer):
                    return 200, None, None, nye_ao3_cookies
                # Dersom brukaren har alias som ao_username medan AO3 berre gav e-post/ID,
                # la AO2-reserven stadfesta om tilgjengeleg, elles 403.
                if not har_ao2:
                    return 403, None, None, nye_ao3_cookies

        if not har_ao2:
            return 401, None, None, None

        cache_key = hashlib.sha256(auth_cookie.encode('utf-8')).hexdigest()
        with _medobs_auth_lock:
            treff = _medobs_auth_cache.get(cache_key)
            if treff and treff[1] > naa:
                detaljer = treff[0]
            else:
                _medobs_auth_cache.pop(cache_key, None)
                detaljer = None

        ny_cookie = None
        nytt_token = None
        if detaljer is None:
            def _hent(ac):
                d = hent_ao_konto_detaljer(ac)
                return {'detaljer': d} if d is not None else {'needsLogin': True}

            res, ny_cookie, nytt_token = self._med_ao_fornyelse(login_token, auth_cookie, _hent)
            detaljer = res.get('detaljer') if isinstance(res, dict) else None
            if detaljer is None:
                return 401, None, nytt_token, nye_ao3_cookies

            aktiv_cookie = ny_cookie or auth_cookie
            aktiv_key = hashlib.sha256(aktiv_cookie.encode('utf-8')).hexdigest()
            with _medobs_auth_lock:
                for k in [k for k, v in _medobs_auth_cache.items() if v[1] <= naa]:
                    del _medobs_auth_cache[k]
                _medobs_auth_cache[aktiv_key] = (detaljer, naa + 300)

        if not _sjekk_eigar(detaljer):
            return 403, ny_cookie, nytt_token, nye_ao3_cookies

        return 200, ny_cookie, nytt_token, nye_ao3_cookies

    def _handle_medobs_load_post(self):
        """Backup-henting: medobs-lista for en AO-bruker (se src/medobs_store.py)."""
        try:
            if not _rate_ok(_medobs_hits, self._client_ip(), MEDOBS_MAX_PER_WINDOW, MEDOBS_WINDOW_SEC):
                self._send_json({'list': []}, status=429)
                return
            data = self._read_json_body()
            username = data.get('username', '')
            if not isinstance(username, str) or not username.strip():
                self._send_json({'list': [], 'error': 'Mangler brukernavn'}, status=400)
                return
            status_kode, ny_cookie, nytt_token, nye_ao3 = self._verifiser_medobs_sesjon(data, username)
            if status_kode != 200:
                svar = {'list': [], 'error': 'Krever gyldig AO-innlogging' if status_kode == 401 else 'Ingen tilgang'}
                if status_kode == 400:
                    svar['error'] = 'Mangler brukernavn'
                if nye_ao3:
                    svar['refreshedAo3Cookies'] = nye_ao3
                self._send_json(self._legg_til_fornyelse(svar, ny_cookie, nytt_token), status=status_kode)
                return
            svar = {'list': medobs_store.load_list(username)}
            if nye_ao3:
                svar['refreshedAo3Cookies'] = nye_ao3
            self._send_json(self._legg_til_fornyelse(svar, ny_cookie, nytt_token))
        except Exception as e:
            logger.warning(f'[medobs] Feil ved henting: {e}')
            self._send_json({'list': []}, status=500)

    def _handle_medobs_save_post(self):
        """Backup-lagring: medobs-lista for en AO-bruker (se src/medobs_store.py)."""
        try:
            if not _rate_ok(_medobs_hits, self._client_ip(), MEDOBS_MAX_PER_WINDOW, MEDOBS_WINDOW_SEC):
                self._send_json({'ok': False}, status=429)
                return
            data = self._read_json_body()
            username = data.get('username', '')
            raw_list = data.get('list', [])
            if not isinstance(username, str) or not username.strip() or not isinstance(raw_list, list):
                self._send_json({'ok': False, 'error': 'Mangler brukernavn eller ugyldig liste'}, status=400)
                return
            status_kode, ny_cookie, nytt_token, nye_ao3 = self._verifiser_medobs_sesjon(data, username)
            if status_kode != 200:
                svar = {'ok': False, 'error': 'Krever gyldig AO-innlogging' if status_kode == 401 else 'Ingen tilgang'}
                if nye_ao3:
                    svar['refreshedAo3Cookies'] = nye_ao3
                self._send_json(self._legg_til_fornyelse(svar, ny_cookie, nytt_token), status=status_kode)
                return
            ok = medobs_store.save_list(username, raw_list)
            svar = {'ok': ok}
            if nye_ao3:
                svar['refreshedAo3Cookies'] = nye_ao3
            self._send_json(self._legg_til_fornyelse(svar, ny_cookie, nytt_token), status=200 if ok else 500)
        except Exception as e:
            logger.warning(f'[medobs] Feil ved lagring: {e}')
            self._send_json({'ok': False, 'error': 'Kunne ikke lagre'}, status=500)

    def _handle_push_subscribe_post(self):
        """Lagre et push-abonnement (se src/push_varsel.py). Sender aldri noe selv."""
        try:
            if not _rate_ok(_push_hits, self._client_ip(), PUSH_MAX_PER_WINDOW, PUSH_WINDOW_SEC):
                self._send_json({'ok': False}, status=429)
                return
            data = self._read_json_body()
            if not push_varsel.lagre_abonnement(data.get('subscription'), data.get('emner')):
                self._send_json({'ok': False, 'error': 'Ugyldig abonnement'}, status=400)
                return
            self._send_json({'ok': True})
        except Exception as e:
            logger.warning(f'[PUSH] Feil ved lagring av abonnement: {e}')
            self._send_json({'ok': False, 'error': 'Kunne ikke lagre'}, status=500)

    def _handle_push_unsubscribe_post(self):
        """Fjern et push-abonnement. Ukjent endepunkt er ikke en feil."""
        try:
            if not _rate_ok(_push_hits, self._client_ip(), PUSH_MAX_PER_WINDOW, PUSH_WINDOW_SEC):
                self._send_json({'ok': False}, status=429)
                return
            data = self._read_json_body()
            push_varsel.slett_abonnement(data.get('endpoint'))
            self._send_json({'ok': True})
        except Exception as e:
            logger.warning(f'[PUSH] Feil ved sletting av abonnement: {e}')
            self._send_json({'ok': False, 'error': 'Kunne ikke slette'}, status=500)

    def _read_json_body(self):
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length).decode('utf-8') if content_length else '{}'
        return json.loads(body)

    def _handle_fellestur_post(self):
        """Opprett en ny fellestur — delt kladdebok for en gruppe på samme tur."""
        try:
            data = self._read_json_body()

            if not _rate_ok(_fellestur_hits, self._client_ip(), FELLESTUR_MAX_PER_WINDOW, FELLESTUR_WINDOW_SEC):
                self._send_json({'error': 'For mange forespørsler — prøv igjen om litt.'}, status=429)
                return

            result = fellestur_store.create_fellestur(
                navn=data.get('navn', ''),
                medobservatorer=data.get('medobservatorer', []),
            )
            if not result:
                self._send_json({'error': 'Kunne ikke opprette fellestur'}, status=500)
                return

            logger.info(f"[FELLESTUR] Ny fellestur {result['kode']}")
            self._send_json({'ok': True, 'kode': result['kode'], 'expiresTs': result['expiresTs']})
        except Exception as e:
            logger.error(f'[FELLESTUR] Feil ved oppretting: {e}')
            self._send_json({'error': 'Kunne ikke opprette fellestur'}, status=500)

    def _handle_fellestur_bli_med_post(self):
        """Bli med via kode; ukjent ekstern tur krever uttrykkelig bekreftelse."""
        try:
            data = self._read_json_body()
            if not isinstance(data, dict):
                self._send_json({'error': 'Ugyldig forespørsel'}, status=400)
                return
            if not _rate_ok(_fellestur_hits, self._client_ip(), FELLESTUR_MAX_PER_WINDOW, FELLESTUR_WINDOW_SEC):
                self._send_json({'error': 'For mange forespørsler — prøv igjen om litt.'}, status=429)
                return
            kode = data.get('kode')
            if not fellestur_store._gyldig_kode_format(kode):
                self._send_json({'error': 'Koden skal være 5 siffer.'}, status=400)
                return
            tur = fellestur_store.get_fellestur(kode)
            ubekreftet = not tur or (tur['opprinnelse'] == 'ekstern' and not tur['eksternBekreftet'])
            if ubekreftet and data.get('godtaUbekreftet') is not True:
                self._send_json({'error': 'Turen er ikke bekreftet. Kontroller koden med turfølget.'}, status=409)
                return
            if not tur:
                tur = fellestur_store.ensure_external_fellestur(kode)
            if not tur:
                self._send_json({'error': 'Kunne ikke koble til turen — prøv igjen.'}, status=500)
                return
            self._send_json({'ok': True, **tur})
        except json.JSONDecodeError:
            self._send_json({'error': 'Ugyldig forespørsel'}, status=400)
        except Exception as e:
            logger.error(f'[FELLESTUR] Feil ved påmelding med kode: {e}')
            self._send_json({'error': 'Kunne ikke koble til turen — prøv igjen.'}, status=500)

    def _handle_fellestur_oppdater_post(self):
        """Oppdater turnavn, medobservatører og/eller avsluttet-varsel — alle med koden kan gjøre dette."""
        try:
            data = self._read_json_body()

            if not _rate_ok(_fellestur_hits, self._client_ip(), FELLESTUR_MAX_PER_WINDOW, FELLESTUR_WINDOW_SEC):
                self._send_json({'error': 'For mange forespørsler — prøv igjen om litt.'}, status=429)
                return

            ok = fellestur_store.update_fellestur(
                data.get('kode', ''),
                navn=data.get('navn'),
                medobservatorer=data.get('medobservatorer'),
                avsluttet_av=data.get('avsluttetAv'),
            )
            self._send_json({'ok': ok}, status=200 if ok else 404)
        except Exception as e:
            logger.error(f'[FELLESTUR] Feil ved oppdatering av tur: {e}')
            self._send_json({'error': 'Kunne ikke oppdatere fellesturen'}, status=500)

    def _handle_fellestur_sync_post(self):
        """
        Anvend en batch med endringer (upserts + deletes) mot den delte
        loggen og returner hele turen. Erstatter de tidligere per-rad-
        endepunktene (fellestur-obs/-oppdater/-slett) — klienten sender nå
        en diff mot sist bekreftede server-tilstand i stedet.
        """
        try:
            data = self._read_json_body()

            if not _rate_ok(_fellestur_hits, self._client_ip(), FELLESTUR_MAX_PER_WINDOW, FELLESTUR_WINDOW_SEC):
                # Logges eksplisitt — i motsetning til andre feil her skrives denne
                # ALDRI til logger andre steder, og var usynlig da vi feilsøkte den
                # første gangen kvoten faktisk ble truffet i praksis.
                logger.warning(f"[FELLESTUR] Rate-limit truffet for {self._client_ip()} på fellestur-sync")
                self._send_json({'error': 'For mange forespørsler — prøv igjen om litt.'}, status=429)
                return

            kode = data.get('kode', '')
            registrert_av = data.get('registrertAv', '')
            peer_endringer = []
            resultat = fellestur_store.apply_sync(
                kode,
                upserts=data.get('upserts', []),
                deletes=data.get('deletes', []),
                registrert_av=registrert_av,
                on_event=lambda t, oid, obs: peer_endringer.append((t, oid, obs)),
            )
            if not resultat:
                self._send_json({'error': 'Fant ikke fellesturen, eller den er utløpt'}, status=404)
                return

            # Forwarding til konfigurerte providere (Feltlogg m.fl.) — no-op
            # uten providers-fil, kjører uansett på egen bakgrunnstråd og
            # blokkerer aldri dette svaret. Se src/fellestur_peer.py.
            if peer_endringer:
                try:
                    fellestur_peer.fan_out(kode, peer_endringer, resultat, registrert_av)
                except Exception as e:
                    logger.warning(f'[FELLESTUR-PEER] Feil ved fan-out: {e}')

            self._send_json({'ok': True, **resultat})
        except Exception as e:
            logger.error(f'[FELLESTUR] Feil ved synk: {e}')
            self._send_json({'error': 'Kunne ikke synke fellesturen'}, status=500)

    def _handle_fellestur_peer_events_post(self, kode):
        """
        Motta en batch federasjons-events fra en peer-server (f.eks.
        Feltlogg). Se src/fellestur_peer.py for kontraktsdetaljer.
        """
        logger.info('[FELLESTUR-PEER] Innkommende kall kode=%r ip=%r', kode[:64], self._client_ip()[:64])
        try:
            if not _rate_ok(_fellestur_peer_hits, self._client_ip(), FELLESTUR_PEER_MAX_PER_WINDOW, FELLESTUR_PEER_WINDOW_SEC):
                logger.warning('[FELLESTUR-PEER] Avvist kode=%r status=429: For mange forespørsler', kode[:64])
                self._send_json({'error': 'For mange forespørsler'}, status=429)
                return

            if not fellestur_peer.verify_inbound_token(self.headers.get('Authorization', '')):
                logger.warning('[FELLESTUR-PEER] Avvist kode=%r status=401: Ugyldig eller manglende token', kode[:64])
                self._send_json({'error': 'Ugyldig eller manglende token'}, status=401)
                return

            data = self._read_json_body()
            body, status = fellestur_peer.apply_peer_batch(kode, data.get('events'))
            events = data.get('events')
            logger.info(
                '[FELLESTUR-PEER] Resultat kode=%r status=%s hendelser=%s godtatt=%s seq=%s feil=%r',
                kode[:64], status, len(events) if isinstance(events, list) else '-',
                len(body.get('accepted', [])), body.get('seq', '-'), body.get('error', ''),
            )
            self._send_json(body, status=status)
        except json.JSONDecodeError:
            logger.warning('[FELLESTUR-PEER] Avvist kode=%r status=400: Ugyldig JSON', kode[:64])
            self._send_json({'error': 'Ugyldig JSON'}, status=400)
        except Exception as e:
            logger.error('[FELLESTUR-PEER] Feil ved mottak kode=%r status=500: %s', kode[:64], e)
            self._send_json({'error': 'Intern feil'}, status=500)

    def _handle_fellestur_get(self, parsed):
        """Hent turnavn, medobservatører og alle oppføringer — brukes til polling.

        Koden er bare 5 sifre (100 000 mulige) — uten kvote her er den ingen
        reell hemmelighet, bare en forsinkelse på millisekunder for noen som
        vil brute-force seg til en fremmed, aktiv fellestur.
        """
        if not _rate_ok(_fellestur_poll_hits, self._client_ip(), FELLESTUR_POLL_MAX_PER_WINDOW, FELLESTUR_POLL_WINDOW_SEC):
            self._send_json({'error': 'For mange forespørsler — prøv igjen senere.'}, status=429)
            return
        qs = parse_qs(parsed.query)
        kode = qs.get('kode', [''])[0].upper()
        tur = fellestur_store.get_fellestur(kode)
        if not tur:
            self._send_json({'error': 'Fant ikke fellesturen, eller den er utløpt'}, status=404)
            return
        self._send_json({'ok': True, **tur})

    def _handle_share_page(self, parsed):
        """Vis en delt observasjonsliste. Ukjent og utløpt lenke gir samme side."""
        slug = parsed.path[len('/d/'):].strip('/')
        share = share_store.get_share(slug)
        if not share:
            self._send_html_response(generate_share_missing_page(), status=404, no_store=True)
            return

        raw_host = (self.headers.get('Host') or '').strip()
        base_url = f'https://{raw_host}' if raw_host and _HOST_RE.match(raw_host) else ''
        self._send_html_response(generate_share_page(share, base_url=base_url), no_store=True)

    def _handle_feedback_post(self):
        """Ta imot en brukertilbakemelding (feil/ønske) fra anonym bruker."""
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8') if content_length else '{}'
            data = json.loads(body)

            # Honeypot: skjult felt som bare bots fyller ut. Later som alt gikk bra,
            # men lagrer ingenting.
            if (data.get('website') or '').strip():
                self._send_json({'ok': True, 'caseNo': feedback_store._generate_case_no()})
                return

            real_ip = self._client_ip()

            if not self._feedback_rate_ok(real_ip):
                self._send_json({'error': 'For mange innsendinger — prøv igjen senere.'}, status=429)
                return

            message = data.get('message', '')
            if not (message or '').strip():
                self._send_json({'error': 'Melding er påkrevd'}, status=400)
                return

            case_no = feedback_store.create_feedback(
                message=message,
                fb_type=data.get('type', 'annet'),
                email=data.get('email', ''),
                app_version=data.get('appVersion', ''),
                user_agent=self.headers.get('User-Agent', ''),
                ip=real_ip,
            )
            if not case_no:
                self._send_json({'error': 'Kunne ikke lagre tilbakemeldingen'}, status=500)
                return

            logger.info(f'[FEEDBACK] Ny sak {case_no} (type={data.get("type", "annet")})')

            # Send eier-varsel i bakgrunnen (best effort, no-op hvis ukonfigurert)
            # slik at brukerens svar ikke forsinkes av epost-utsending.
            ua_info = parse_user_agent(self.headers.get('User-Agent', ''))
            device = ' / '.join(v for v in (
                ua_info['device_type'], ua_info['os'], ua_info['browser']) if v and v != 'unknown')
            threading.Thread(
                target=email_notify.send_feedback_notification,
                kwargs={
                    'case_no': case_no,
                    'fb_type': data.get('type', 'annet'),
                    'message': (message or '').strip(),
                    'email': (data.get('email') or '').strip(),
                    'app_version': (data.get('appVersion') or '').strip(),
                    'device': device,
                },
                daemon=True,
            ).start()

            self._send_json({'ok': True, 'caseNo': case_no})
        except (json.JSONDecodeError, ValueError) as e:
            self._send_json({'error': f'Ugyldig forespørsel: {e}'}, status=400)
        except Exception as e:
            logger.error(f'[FEEDBACK] Feil: {e}')
            self._send_json({'error': 'Server-feil'}, status=500)

    def _handle_feedback_status_post(self, parsed):
        """Oppdater status på en sak (key-beskyttet admin-handling)."""
        qs = parse_qs(parsed.query)
        if not adminsti.sti_stemmer(qs.get('s', [''])[0]):
            self._send_json({'error': 'Ugyldig adresse'}, status=404)
            return
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(content_length).decode('utf-8')) if content_length else {}
            ok = feedback_store.set_status(data.get('caseNo', ''), data.get('status', ''))
            self._send_json({'ok': ok}, status=200 if ok else 400)
        except Exception as e:
            self._send_json({'error': f'Ugyldig forespørsel: {e}'}, status=400)

    def _handle_ao_queue_count_post(self):
        """Hvor mange funn ligger allerede til gjennomgang («Kontroller funn») hos AO?"""
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(content_length).decode('utf-8')) if content_length else {}
            ao3_cookies, _ = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)

            if ao3_cookies:
                res = ao3_api.hent_ao3_koe_antall(ao3_cookies)
                if res.get('count') is not None:
                    self._send_json(res, status=200)
                    return
                if not har_ao2:
                    self._send_json(res, status=200)
                    return

            if not har_ao2:
                self._send_json({'count': None}, status=200)
                return

            count = number_of_sightings_submitted(login_token, auth_cookie)
            self._send_json({'count': count}, status=200)
        except Exception as e:
            logger.error(f'[AO-QUEUE] Kunne ikke hente kø-antall: {e}')
            self._send_json({'count': None}, status=200)

    def _handle_ao_projects_post(self):
        """Prosjekter brukeren kan knytte et funn til (AO3 først, AO2 som reserve)."""
        try:
            data = self._read_json_body()
            ao3_cookies, _ = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)
            sok = str(data.get('search') or '')

            if ao3_cookies:
                res = ao3_api.hent_ao3_prosjekter(ao3_cookies, sok)
                if res.get('via') == 'ao3':
                    self._send_json(res, status=200)
                    return
                if not har_ao2:
                    self._send_json({'projects': [], 'needsLogin': bool(res.get('needsLogin'))}, status=200)
                    return

            if not har_ao2:
                self._send_json({'projects': [], 'needsLogin': True}, status=200)
                return
            self._send_json(hent_prosjekter(login_token, auth_cookie, sok), status=200)
        except Exception as e:
            logger.error(f'[AO-PROSJEKT] Kunne ikke hente prosjekter: {e}')
            self._send_json({'projects': [], 'needsLogin': False}, status=200)

    def _med_ao_fornyelse(self, login_token, auth_cookie, hent):
        """
        Kjør `hent(auth_cookie)`. Svarer den needsLogin (død sesjon), fornyes sesjonen
        ÉN gang med logintokenet (`_full_relogin`, med gjenbruks-cachen) og kallet
        prøves på nytt. Returnerer `(resultat, fornyet_cookie, fornyet_token)`;
        de to siste sendes til klienten så den lagrer dem.
        """
        resultat = hent(auth_cookie)
        if not (isinstance(resultat, dict) and resultat.get('needsLogin')) or not login_token:
            return resultat, None, None
        from src.api_handlers import _full_relogin
        user_id = login_token.split(':')[0] if ':' in login_token else None
        ny_cookie, nytt_token = _full_relogin(user_id, login_token, client_ip=self._client_ip())
        if not ny_cookie:
            return {'needsLogin': True}, None, nytt_token
        return hent(ny_cookie), ny_cookie, nytt_token

    @staticmethod
    def _legg_til_fornyelse(svar, cookie, token):
        if cookie:
            svar['refreshedAuthCookie'] = cookie
        if token:
            svar['refreshedLoginToken'] = token
        return svar

    def _handle_ao_my_species_stats_post(self):
        """Brukerens egne arts-tall hos AO (kun Fugler denne runden)."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)

            if ao3_cookies and ao3_uid:
                ao3_res = ao3_api.hent_ao3_artstall(ao3_cookies, ao3_uid)
                if isinstance(ao3_res, dict) and ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res, status=200)
                    return
                if not har_ao2:
                    if isinstance(ao3_res, dict) and ao3_res.get('needsLogin'):
                        self._send_json({'fuglerTotalt': None, 'fuglerIAr': None, 'needsLogin': True}, status=200)
                    else:
                        self._send_json({'fuglerTotalt': None, 'fuglerIAr': None}, status=200)
                    return

            if not har_ao2:
                self._send_json({'fuglerTotalt': None, 'fuglerIAr': None}, status=200)
                return

            result, cookie, token = self._med_ao_fornyelse(
                login_token, auth_cookie, lambda ac: hent_mine_artstall(login_token, ac))
            if result is None:
                result = {'fuglerTotalt': None, 'fuglerIAr': None}
            elif result.get('needsLogin'):
                result = {'fuglerTotalt': None, 'fuglerIAr': None, 'needsLogin': True}
            self._send_json(self._legg_til_fornyelse(result, cookie, token), status=200)
        except Exception as e:
            logger.error(f'[ARTSTALL] Kunne ikke hente arts-tall: {e}')
            self._send_json({'fuglerTotalt': None, 'fuglerIAr': None}, status=200)

    def _handle_ao_my_species_list_post(self):
        """Brukerens fuglearter hos AO, alle år eller ett år (`aar`)."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)
            aar = data.get('aar')
            if aar is not None and not (isinstance(aar, int) and not isinstance(aar, bool) and 2000 <= aar <= 2100):
                self._send_json({'arter': None, 'error': 'Ugyldig år'}, status=400)
                return

            if ao3_cookies and ao3_uid:
                ao3_res = ao3_api.hent_ao3_artsliste(ao3_cookies, ao3_uid, aar=aar)
                if isinstance(ao3_res, dict) and ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res, status=200)
                    return
                if not har_ao2:
                    if isinstance(ao3_res, dict) and ao3_res.get('needsLogin'):
                        self._send_json({'arter': [], 'needsLogin': True}, status=200)
                    else:
                        self._send_json({'arter': None}, status=200)
                    return

            if not har_ao2:
                self._send_json({'arter': [], 'needsLogin': True}, status=200)
                return
            result, cookie, token = self._med_ao_fornyelse(
                login_token, auth_cookie, lambda ac: hent_mine_arter(login_token, ac, aar=aar))
            if result is None:
                result = {'arter': None}
            elif result.get('needsLogin'):
                result = {'arter': [], 'needsLogin': True}
            self._send_json(self._legg_til_fornyelse(result, cookie, token), status=200)
        except Exception as e:
            logger.error(f'[ARTSLISTE] Kunne ikke hente arter: {e}')
            self._send_json({'arter': None}, status=200)

    def _handle_ao_messages_post(self):
        """Hvor mange uleste meldinger og driftsvarsler brukeren har hos AO."""
        try:
            data = self._read_json_body()
            ao3_cookies, _ = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)

            if ao3_cookies:
                ao3_res = ao3_api.hent_ao3_uleste_meldinger(ao3_cookies)
                if isinstance(ao3_res, dict) and ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res, status=200)
                    return
                if not har_ao2:
                    if isinstance(ao3_res, dict) and ao3_res.get('needsLogin'):
                        self._send_json({'nyeMeldinger': None, 'nyeVarsler': None, 'needsLogin': True}, status=200)
                    else:
                        self._send_json({'nyeMeldinger': None, 'nyeVarsler': None}, status=200)
                    return

            if not har_ao2:
                self._send_json({'nyeMeldinger': None, 'nyeVarsler': None}, status=200)
                return

            result, cookie, token = self._med_ao_fornyelse(
                login_token, auth_cookie, lambda ac: fetch_new_notifications(login_token, ac))
            if result is None:
                result = {'nyeMeldinger': None, 'nyeVarsler': None}
            elif result.get('needsLogin'):
                result = {'nyeMeldinger': None, 'nyeVarsler': None, 'needsLogin': True}
            self._send_json(self._legg_til_fornyelse(result, cookie, token), status=200)
        except Exception as e:
            logger.error(f'[AO-MELDINGER] Kunne ikke hente meldingstall: {e}')
            self._send_json({'nyeMeldinger': None, 'nyeVarsler': None}, status=200)

    def _handle_meldingsvakt_paa_post(self):
        """Slå på push ved nye AO-meldinger for denne enheten (se src/ao_meldingsvakt.py)."""
        if not ao_meldingsvakt.AKTIV:
            self._send_json({'ok': False, 'error': 'Varsler om meldinger er ikke tilgjengelig ennå.'})
            return
        if not _rate_ok(_ao_login_hits, self._client_ip(), AO_LOGIN_MAX_PER_WINDOW, AO_LOGIN_WINDOW_SEC):
            self._send_json({'ok': False, 'error': 'For mange forsøk. Vent litt og prøv igjen.'}, status=429)
            return
        try:
            data = self._read_json_body()
            brukernavn = data.get('username')
            passord = data.get('password')
            endepunkt = data.get('endpoint')
            if not all(isinstance(v, str) for v in (brukernavn, passord, endepunkt)):
                self._send_json({'ok': False, 'error': 'Mangler brukernavn, passord eller enhet.'}, status=400)
                return
            ao_meldingsvakt.slaa_paa(brukernavn, passord, endepunkt)
            self._send_json({'ok': True})
        except ValueError as e:
            self._send_json({'ok': False, 'error': str(e)})
        except Exception as e:
            logger.warning(f'[MELDINGSVAKT] Påslag feilet: {type(e).__name__}')
            self._send_json({'ok': False, 'error': 'Fikk ikke kontakt med Artsobservasjoner. Prøv igjen senere.'})

    def _handle_meldingsvakt_av_post(self):
        """Slå av for denne enheten. Uten flere enheter slettes vaktens innlogging."""
        try:
            if not _rate_ok(_push_hits, self._client_ip(), PUSH_MAX_PER_WINDOW, PUSH_WINDOW_SEC):
                self._send_json({'ok': False}, status=429)
                return
            data = self._read_json_body()
            ao_meldingsvakt.slaa_av(data.get('endpoint'))
            self._send_json({'ok': True})
        except Exception as e:
            logger.warning(f'[MELDINGSVAKT] Avslag feilet: {e}')
            self._send_json({'ok': False, 'error': 'Kunne ikke slå av'}, status=500)

    def _handle_meldingsvakt_status_post(self):
        """`{aktiv, pause}` for denne enheten."""
        try:
            if not _rate_ok(_push_hits, self._client_ip(), PUSH_MAX_PER_WINDOW, PUSH_WINDOW_SEC):
                self._send_json({'aktiv': False, 'pause': False}, status=429)
                return
            data = self._read_json_body()
            endepunkt = data.get('endpoint')
            if not isinstance(endepunkt, str):
                self._send_json({'aktiv': False, 'pause': False})
                return
            self._send_json(ao_meldingsvakt.status_for(endepunkt))
        except Exception as e:
            logger.warning(f'[MELDINGSVAKT] Status feilet: {e}')
            self._send_json({'aktiv': False, 'pause': False})

    def _handle_ao_messages_preview_post(self):
        """Kort forhåndsvisning av de nyeste radene i AOs Innboks."""
        try:
            data = self._read_json_body()
            ao3_cookies, _ = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)

            if ao3_cookies:
                ao3_res = ao3_api.hent_ao3_innboks(ao3_cookies)
                if ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res, status=200)
                    return
                if not har_ao2:
                    self._send_json(ao3_res, status=200)
                    return

            if not har_ao2:
                self._send_json({'meldinger': None}, status=200)
                return

            meldinger = fetch_ao_inbox_preview(login_token, auth_cookie)
            self._send_json({'meldinger': meldinger}, status=200)
        except Exception as e:
            logger.error(f'[AO-MELDINGER] Kunne ikke hente forhåndsvisning: {e}')
            self._send_json({'meldinger': None}, status=200)

    def _handle_ao_conversation_latest_post(self):
        """Siste innlegg i én AO-samtaletråd (`samtaleId` valideres som positivt heltall)."""
        try:
            data = self._read_json_body()
            ao3_cookies, _ = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)
            samtale_id = data.get('samtaleId')

            if (not isinstance(samtale_id, int) or isinstance(samtale_id, bool)
                    or samtale_id < 1):
                self._send_json({'melding': None}, status=200)
                return

            if ao3_cookies:
                ao3_res = ao3_api.hent_ao3_samtale_siste(ao3_cookies, samtale_id)
                if ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res, status=200)
                    return
                if not har_ao2:
                    self._send_json(ao3_res, status=200)
                    return

            if not har_ao2:
                self._send_json({'melding': None}, status=200)
                return

            melding = fetch_ao_conversation_latest_message(login_token, auth_cookie, samtale_id)
            self._send_json({'melding': melding}, status=200)
        except Exception as e:
            logger.error(f'[AO-MELDINGER] Kunne ikke hente samtaleinnhold: {e}')
            self._send_json({'melding': None}, status=200)

    def _handle_ao_notifications_preview_post(self):
        """Kort forhåndsvisning av AOs Driftsmeldinger."""
        try:
            data = self._read_json_body()
            ao3_cookies, _ = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            har_ao2 = bool(login_token and auth_cookie)

            if ao3_cookies:
                ao3_res = ao3_api.hent_ao3_varsler(ao3_cookies)
                if ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res, status=200)
                    return
                if not har_ao2:
                    self._send_json(ao3_res, status=200)
                    return

            if not har_ao2:
                self._send_json({'meldinger': None}, status=200)
                return

            meldinger = fetch_ao_notifications_preview(login_token, auth_cookie)
            self._send_json({'meldinger': meldinger}, status=200)
        except Exception as e:
            logger.error(f'[AO-MELDINGER] Kunne ikke hente driftsmelding-forhåndsvisning: {e}')
            self._send_json({'meldinger': None}, status=200)

    def _berik_funn_med_omrade(self, sightings):
        """Fyll inn kommune/fylke frå lokal LocationDB utan eksterne API-kall."""
        if not (_location_db and isinstance(sightings, list) and sightings):
            return
        mangler = [
            f.get('siteId') for f in sightings
            if isinstance(f, dict) and f.get('siteId') and not (f.get('municipality') and f.get('county'))
        ]
        if not mangler:
            return
        try:
            area_map = _location_db.get_sites_area_map(mangler)
        except Exception:
            return
        for f in sightings:
            if not isinstance(f, dict) or not f.get('siteId'):
                continue
            try:
                sid = int(f['siteId'])
            except (TypeError, ValueError):
                continue
            info = area_map.get(sid)
            if not info:
                continue
            if not f.get('municipality') and info.get('municipality'):
                f['municipality'] = info['municipality']
            if not f.get('county') and info.get('county'):
                f['county'] = info['county']

    def _handle_ao_my_sightings_post(self):
        """Brukerens EGNE publiserte funn hos AO, nyeste først (AO3 først, AO2 som reserve)."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')

            try:
                days = int(data.get('days') or 14)
            except (TypeError, ValueError):
                days = 14

            raw_date = str(data.get('date') or '').strip()
            target_date = raw_date if re.match(r'^\d{4}-\d{2}-\d{2}$', raw_date) else None

            if ao3_cookies and ao3_uid:
                ao3_res = (
                    ao3_api.hent_ao3_mine_funn(ao3_cookies, ao3_uid, days=days, date=target_date)
                    if target_date
                    else ao3_api.hent_ao3_mine_funn(ao3_cookies, ao3_uid, days=days)
                )
                if ao3_res.get('via') == 'ao3':
                    self._berik_funn_med_omrade(ao3_res.get('sightings'))
                    logger.info(f'[AO3-FUNN] Hentet {len(ao3_res.get("sightings", []))} egne funn fra AO3')
                    self._send_json(ao3_res, status=200)
                    return
                if not login_token:
                    self._send_json(ao3_res, status=200)
                    return

            if not login_token:
                self._send_json({'sightings': [], 'total': 0, 'truncated': False,
                                 'needsLogin': True}, status=200)
                return

            result, cookie, token = self._med_ao_fornyelse(
                login_token, auth_cookie,
                lambda ac: (
                    fetch_my_sightings(login_token, ac, days=days, date=target_date)
                    if target_date
                    else fetch_my_sightings(login_token, ac, days=days)
                ))
            if result is None:
                result = {'sightings': [], 'total': 0, 'truncated': False, 'error': True}
            elif result.get('needsLogin'):
                result = {'sightings': [], 'total': 0, 'truncated': False, 'needsLogin': True}
            else:
                self._berik_funn_med_omrade(result.get('sightings'))
            logger.info(f'[AO-FUNN] Hentet {len(result.get("sightings", []))} egne funn fra AO')
            self._send_json(self._legg_til_fornyelse(result, cookie, token), status=200)
        except Exception as e:
            logger.error(f'[AO-FUNN] Kunne ikke hente egne funn: {e}')
            self._send_json({'sightings': [], 'total': 0, 'truncated': False, 'error': True}, status=200)

    def _handle_ao_sighting_media_post(self):
        """Hent små og store bilete til publiserte funn (AO3 først, AO2 som reserve)."""
        try:
            data = self._read_json_body()
            ao3_cookies, _ao3_uid = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            sighting_ids = data.get('sightingIds')
            if not isinstance(sighting_ids, list):
                sighting_ids = []

            if ao3_cookies:
                ao3_res = ao3_api.hent_ao3_funn_media(ao3_cookies, sighting_ids)
                if ao3_res.get('via') == 'ao3' or not login_token:
                    self._send_json(ao3_res, status=200)
                    return

            if not login_token:
                self._send_json({'images': [], 'needsLogin': True}, status=200)
                return

            result, cookie, token = self._med_ao_fornyelse(
                login_token, auth_cookie,
                lambda ac: fetch_sightings_media(login_token, ac, sighting_ids))
            if result is None:
                result = {'images': [], 'error': True}
            self._send_json(self._legg_til_fornyelse(result, cookie, token), status=200)
        except Exception as e:
            logger.error(f'[AO-MEDIA] Kunne ikkje henta bilete: {e}')
            self._send_json({'images': [], 'error': True}, status=200)

    def _handle_ao_sighting_quantities_post(self):
        """Hent antal (quantity) til publiserte AO3-funn når listesøket manglar talet."""
        try:
            data = self._read_json_body()
            ao3_cookies, _ao3_uid = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            sighting_ids = data.get('sightingIds')
            if not isinstance(sighting_ids, list):
                sighting_ids = []

            if ao3_cookies:
                ao3_res = ao3_api.hent_ao3_funn_antall(ao3_cookies, sighting_ids)
                self._send_json(ao3_res, status=200)
                return

            if not login_token:
                self._send_json({'quantities': {}, 'needsLogin': True}, status=200)
                return

            self._send_json({'quantities': {}, 'via': 'ao2'}, status=200)
        except Exception as e:
            logger.error(f'[AO-ANTALL] Kunne ikkje henta antal: {e}')
            self._send_json({'quantities': {}, 'error': True}, status=200)

    def _handle_ao_site_sightings_post(self):
        """Funn registrerte på éin lokalitet via AO3 SearchAsList (rein lesing, på førespurnad)."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            if not (ao3_cookies and ao3_uid):
                self._send_json({
                    'sightings': [], 'total': 0, 'page': 1, 'pageSize': 20,
                    'hasMore': False, 'needsLogin': True, 'requiresAo3': True,
                }, status=200)
                return

            site_id = data.get('siteId')
            page = data.get('page') or 1
            page_size = data.get('pageSize') or 20
            res = ao3_api.hent_ao3_funn_pa_lokalitet(
                ao3_cookies, ao3_uid, site_id=site_id, page=page, page_size=page_size,
            )
            self._send_json(res, status=200)
        except Exception as e:
            logger.error(f'[AO3-LOKALITET-FUNN] Feil ved henting av funn på lokalitet: {type(e).__name__}')
            self._send_json({
                'sightings': [], 'total': 0, 'page': 1, 'pageSize': 20,
                'hasMore': False, 'error': True,
            }, status=200)

    def _handle_ao_remove_me_post(self):
        """Fjern gjeldende bruker som medobservatør, aldri rapportøren."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            valg = {'expected_group': data['expectedGroup']} if 'expectedGroup' in data else {}
            if ao3_cookies and ao3_uid:
                res = ao3_api.fjern_meg_ao3(ao3_cookies, ao3_uid, data.get('sightingId'), **valg)
                if not (res.get('needsLogin') and data.get('loginToken') and data.get('authCookie')):
                    self._send_json(res, status=200)
                    return
            self._send_json(fjern_meg(data.get('loginToken'), data.get('authCookie'),
                                      data.get('sightingId'), **valg), status=200)
        except Exception as exc:
            logger.warning('[AO-OBSERVATOER] Forespørselen feilet: %s', type(exc).__name__)
            self._send_json({'ok': False, 'error': 'Kunne ikke behandle forespørselen.'},
                            status=200)

    def _handle_ao_coobserver_setup_post(self):
        """Les observatører uten å åpne eksisterende funn for redigering."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            if ao3_cookies and ao3_uid:
                res = ao3_api.ao3_observator_oppsett(
                    ao3_cookies, ao3_uid, data.get('sightingId'), data.get('expectedGroup'))
                if not (res.get('needsLogin') and data.get('loginToken') and data.get('authCookie')):
                    self._send_json(res, status=200)
                    return
            self._send_json(observer_setup(data.get('loginToken'), data.get('authCookie'),
                                           data.get('sightingId'), data.get('expectedGroup')),
                            status=200)
        except Exception:
            self._send_json({'ok': False, 'error': 'Kunne ikke lese observatørvalgene.'}, status=200)

    def _handle_ao_delete_sighting_post(self):
        """Slett bare egne funn; rolle og tillatelse kontrolleres hos AO."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            valg = {'expected_group': data['expectedGroup']} if 'expectedGroup' in data else {}
            if ao3_cookies and ao3_uid:
                res = ao3_api.slett_ao3_funn(ao3_cookies, ao3_uid, data.get('sightingId'), **valg)
                if not (res.get('needsLogin') and data.get('loginToken') and data.get('authCookie')):
                    self._send_json(res, status=200)
                    return
            self._send_json(slett_funn(data.get('loginToken'), data.get('authCookie'),
                                       data.get('sightingId'), **valg), status=200)
        except Exception as exc:
            logger.warning('[AO-SLETT] Forespørselen feilet: %s', type(exc).__name__)
            self._send_json({'ok': False, 'error': 'Kunne ikke behandle forespørselen.'},
                            status=200)

    def _handle_ao_delete_site_post(self):
        """Slett ein tom privat lokalitet via AO2 etter eigarskaps- og nullfunnsjekk."""
        try:
            data = self._read_json_body()
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            res = slett_privat_lokalitet(
                data.get('loginToken'),
                data.get('authCookie'),
                data.get('siteId'),
                ao3_cookies=ao3_cookies,
                ao3_user_id=ao3_uid,
            )
            self._send_json(res, status=200)
        except Exception as exc:
            logger.warning('[AO-SLETT-LOK] Førespurnaden feila: %s', type(exc).__name__)
            self._send_json({'ok': False, 'error': 'Kunne ikkje behandla førespurnaden.'}, status=200)

    # ---------------------------------------------------------------
    # Endring av et publisert funn hos AO
    # ---------------------------------------------------------------
    # Å ÅPNE redigeringsskjemaet gjør funnet UPUBLISERT med én gang hos AO —
    # det er usynlig for alle andre inntil det publiseres igjen. Det kan vi
    # ikke gjøre noe med (det er AOs egen oppførsel), men VI bestemmer NÅR det
    # skjer: `/api/ao-sighting-details` er rent lesende og åpner ALDRI
    # skjemaet, mens `/api/ao-sighting-save` gjør åpning+lagring+publisering i
    # ÉTT sammenhengende kall (`ao_edit.rediger_atomisk()`) — funnet er aldri
    # upublisert mens en bruker sitter og venter i et grensesnitt, bare i
    # millisekundene et serverkall tar. Det fjerner behovet for et eget
    # «avbryt åpningen»-endepunkt: det finnes ingen åpen, upublisert
    # mellomtilstand å angre fra klientens side lenger.
    #
    # Full bakgrunn: docs/ao-rediger-maling-2026-10-26.md

    def _ao_edit_legitimasjon(self, data):
        """Hent tokens fra bodyen, eller svar needsLogin. Returnerer None hvis ikke OK."""
        login_token = data.get('loginToken')
        auth_cookie = data.get('authCookie')
        if not login_token or not auth_cookie:
            self._send_json({'ok': False, 'needsLogin': True}, status=200)
            return None
        return login_token, auth_cookie

    def _handle_ao_sighting_details_post(self):
        """
        Les funnets nåværende detaljer — rent lesende, åpner ALDRI AOs skjema.
        """
        try:
            data = self._read_json_body()
            sighting_id = data.get('sightingId')
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            if ao3_cookies and ao3_uid:
                if not sighting_id:
                    self._send_json({'ok': False, 'error': 'sightingId mangler'}, status=200)
                    return
                res = ao3_api.hent_ao3_funn_detaljer(ao3_cookies, ao3_uid, sighting_id)
                if not (res.get('needsLogin') and data.get('loginToken') and data.get('authCookie')):
                    self._send_json(res, status=200)
                    return

            cred = self._ao_edit_legitimasjon(data)
            if not cred:
                return
            login_token, auth_cookie = cred

            if not sighting_id:
                self._send_json({'ok': False, 'error': 'sightingId mangler'}, status=200)
                return

            sighting_date = data.get('sightingDate')
            if isinstance(sighting_date, str) and len(sighting_date) == 10 and sighting_date.count('-') == 2:
                rad = fetch_raw_row(login_token, auth_cookie, sighting_id, date=sighting_date)
                if not rad:
                    rad = fetch_raw_row(login_token, auth_cookie, sighting_id)
            else:
                rad = fetch_raw_row(login_token, auth_cookie, sighting_id)
            if not rad:
                self._send_json({'ok': False,
                                 'error': 'Fant ikke funnet blant dine egne funn hos AO.'},
                                status=200)
                return

            rapportor = str(rad.get('ReporterUserAlias') or '').casefold()
            self._send_json({'ok': True, 'funn': ao_edit.funn_fra_rad(rad),
                             'coobservers': [o for o in observere_fra_rad(rad)
                                             if o['alias'].casefold() != rapportor]},
                            status=200)
        except ao_edit.AoSessionExpired:
            self._send_json({'ok': False, 'needsLogin': True,
                             'error': 'Sesjonen mot Artsobservasjoner er utløpt.'},
                            status=200)
        except Exception as e:
            logger.error(f'[AO-EDIT] Kunne ikke hente funnets detaljer: {e}')
            self._send_json({'ok': False, 'error': _brukarfeil(e, 'Kunne ikke hente funnet fra Artsobservasjoner.')},
                            status=200)

    def _handle_ao_sighting_save_post(self):
        """
        Åpne, lagre og publiser funnet — i ett sammenhengende kall.

        Funnet er upublisert KUN innenfor dette kallet (se `ao_edit.rediger_atomisk()`),
        aldri mens en bruker venter i et grensesnitt. `bekreftet` er AOs eget
        svar på om endringen tok — ikke vår antakelse. Den har tre tilstander:
        `True`, `False`, og `None` for «vet ikke».
        """
        try:
            data = self._read_json_body()

            # Bygg bodyen og rapporter den uten å poste — rent lokalt, ingen
            # AO-kontakt. For feilsøking av HTML-rekonstruksjonen mot et
            # skjema utvikleren selv limer inn, der et avvik ellers bare viser
            # seg som en HTTP 500 fra Save uten noen forklaring.
            if data.get('dryRun'):
                form_html = data.get('formHtml')
                if not form_html:
                    self._send_json({'ok': False, 'error': 'formHtml mangler for dryRun'},
                                    status=200)
                    return
                endringer = {k: v for k, v in (data.get('endringer') or {}).items()
                             if v is not None}
                body = ao_edit.bygg_save_body(form_html, data.get('funn') or {}, endringer)
                self._send_json({
                    'ok': True, 'dryRun': True,
                    'entries': len(body),
                    'unike': len({n for n, _ in body}),
                    'navn': [n for n, _ in body],
                    'dubletter': sorted(
                        n for n in {k for k, _ in body}
                        if sum(1 for k, _ in body if k == n) > 1),
                    'noekkelverdier': {
                        kort: [v for n, v in body if n == fullt]
                        for kort, fullt in [
                            ('Quantity', ao_edit._S + 'Quantity'),
                            ('Activity', ao_edit._S + 'Activity'),
                            ('Taxon', ao_edit._S + 'Taxon'),
                            ('StartDate', ao_edit._S + 'StartDate'),
                            ('SiteId', ao_edit._V + 'SelectedSite.Id'),
                            ('TempSightings', ao_edit._V + 'SelectedTempSightings'),
                            ('siteName', 'selectedSiteName'),
                        ]},
                }, status=200)
                return

            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            if ao3_cookies and ao3_uid:
                sighting_id = data.get('sightingId')
                if not sighting_id:
                    self._send_json({'ok': False, 'error': 'sightingId mangler'}, status=200)
                    return
                res = ao3_api.lagre_ao3_funn(
                    ao3_cookies, ao3_uid, sighting_id,
                    data.get('endringer'), expected_group=data.get('expectedGroup'))
                if not (res.get('needsLogin') and data.get('loginToken') and data.get('authCookie')):
                    if res.get('ok'):
                        logger.info(f'[AO3-EDIT] Lagret funn {sighting_id}, bekreftet={res.get("bekreftet")}')
                    self._send_json(res, status=200)
                    return

            cred = self._ao_edit_legitimasjon(data)
            if not cred:
                return
            login_token, auth_cookie = cred

            sighting_id = data.get('sightingId')
            if not sighting_id:
                self._send_json({'ok': False, 'error': 'sightingId mangler'}, status=200)
                return

            endringer = {k: v for k, v in (data.get('endringer') or {}).items()
                         if v is not None}

            # Funnets egne data hentes FRISKT her, ikke gjenbrukt fra en
            # tidligere /api/ao-sighting-details-respons klienten måtte ha
            # mellomlagret — unngår å bygge videre på noe som kan ha blitt
            # utdatert mens brukeren så på modalen.
            sighting_date = data.get('sightingDate')
            if isinstance(sighting_date, str) and len(sighting_date) == 10 and sighting_date.count('-') == 2:
                rad = fetch_raw_row(login_token, auth_cookie, sighting_id, date=sighting_date)
                if not rad:
                    rad = fetch_raw_row(login_token, auth_cookie, sighting_id)
            else:
                rad = fetch_raw_row(login_token, auth_cookie, sighting_id)
            if not rad:
                self._send_json({'ok': False,
                                 'error': 'Fant ikke funnet blant dine egne funn hos AO.'},
                                status=200)
                return
            if not er_rapportor(rad):
                self._send_json({'ok': False,
                                 'error': 'Bare rapportøren kan endre dette funnet.'},
                                status=200)
                return
            if not gjelder_gruppe(rad, data.get('expectedGroup')):
                self._send_json({'ok': False,
                                 'error': 'Funnet tilhører ikke lenger valgt sted og dato. Ingen endring er sendt.'},
                                status=200)
                return
            funn = ao_edit.funn_fra_rad(rad)

            with ao_edit.ny_klient(login_token, auth_cookie) as client:
                kø = ao_edit.ko_rader(client)
                if kø:
                    self._send_json({
                        'ok': False, 'queueNotEmpty': True, 'queueCount': len(kø),
                        'error': (f'Du har {len(kø)} funn som venter på publisering hos '
                                  'Artsobservasjoner. Publiser dem først — ellers kan '
                                  'redigering her påvirke dem.')}, status=200)
                    return

                if 'coobservers' in endringer:
                    # Bruker-ID-ene slås opp HER, før funnet åpnes: bygg_save_body()
                    # gjør ingen nettverkskall. Dicten bygges på nytt, så klienten
                    # aldri kan sende egne ID-er.
                    ao_edit.valider_medobs_endring(endringer['coobservers'])
                    aliaser = valider_aliaser(endringer['coobservers']['aliases'])
                    rapportor = str(rad.get('ReporterUserAlias') or '').casefold()
                    treff = [slaa_opp_alias(client, a) for a in aliaser
                             if a.casefold() != rapportor]
                    endringer['coobservers'] = {
                        'mode': endringer['coobservers']['mode'],
                        'aliases': [t['alias'] for t in treff],
                        'ids': [t['id'] for t in treff],
                    }

                bekreft_dato = endringer.get('date') or (
                    sighting_date if isinstance(sighting_date, str) and len(sighting_date) == 10 and sighting_date.count('-') == 2 else None
                )
                hent_rad_fn = (
                    (lambda sid: fetch_raw_row(login_token, auth_cookie, sid, date=bekreft_dato))
                    if bekreft_dato
                    else (lambda sid: fetch_raw_row(login_token, auth_cookie, sid))
                )
                res = ao_edit.rediger_atomisk(
                    client, sighting_id, funn, endringer,
                    hent_rad=hent_rad_fn)

            logger.info(f'[AO-EDIT] Lagret funn {sighting_id}, '
                        f'bekreftet={res.get("bekreftet")}')
            self._send_json(res, status=200)
        except ao_edit.AoSessionExpired:
            self._send_json({'ok': False, 'needsLogin': True,
                             'error': 'Sesjonen mot Artsobservasjoner er utløpt.'},
                            status=200)
        except Exception as e:
            logger.error(f'[AO-EDIT] Lagring feilet: {e}')
            self._send_json({'ok': False, 'error': _brukarfeil(e, 'Kunne ikke lagre endringen hos Artsobservasjoner.')},
                            status=200)

    def _handle_ao_upload_image_post(self):
        """
        Legg et bilde på et funn som allerede er publisert hos AO.

        Brukes fra «Tidligere sendt» når brukeren kommer hjem med bilder fra kamera
        til funn som ble rapportert fra mobilen i felt. Egen flyt fra bildene som
        følger med selve sendingen (`post_with_curl`), som må skje mens funnet ligger
        i gjennomgangskøen.

        Svarer alltid 200 med `{'ok': bool}` — en feil her er brukerens å forholde seg
        til, ikke en serverfeil, og skal vises som tekst i grensesnittet.
        """
        try:
            # Taket på hele bodyen (MAX_UPLOAD_BODY_BYTES) håndheves i do_POST før
            # noe leses, se _MAX_BODY_PER_PATH.
            data = self._read_json_body()
            sighting_id = data.get('sightingId')
            photo = data.get('photo')
            ao3_cookies, _ = self._les_ao3_auth(data)
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            media_license = str(data.get('mediaLicense') or '10')

            if not ao3_cookies and (not login_token or not auth_cookie):
                self._send_json({'ok': False, 'error': 'Du må være innlogget på Artsobservasjoner'})
                return

            if not sighting_id or not photo:
                self._send_json({'ok': False, 'error': 'Mangler funn-ID eller bilde'})
                return

            if len(photo) > MAX_UPLOAD_PHOTO_CHARS:
                self._send_json({'ok': False, 'error': 'Bildet er for stort'})
                return

            if ao3_cookies:
                result = ao3_api.last_opp_bilde_ao3(
                    ao3_cookies, sighting_id, photo, media_license=media_license)
                if not (result.get('needsLogin') and login_token and auth_cookie):
                    if result.get('ok'):
                        logger.info(f'[AO3-BILDE] Bilde lagt på funn {sighting_id}')
                        stats_store.log_export(stats_store.BILDE_ETTERPA)
                    else:
                        logger.warning(f'[AO3-BILDE] Funn {sighting_id}: {result.get("error")}')
                    self._send_json(result)
                    return

            if not login_token or not auth_cookie:
                self._send_json({'ok': False, 'error': 'Du må være innlogget på Artsobservasjoner'})
                return

            result = upload_photo_to_published_sighting(
                sighting_id, photo, login_token, auth_cookie, media_license=media_license)

            if result.get('ok'):
                logger.info(f'[AO-BILDE] Bilde lagt på funn {sighting_id}')
                # Telles serverside, ikke i frontend: da er det faktiske opplastinger
                # til AO som telles, ikke knappetrykk som kanskje feilet.
                stats_store.log_export(stats_store.BILDE_ETTERPA)
            else:
                logger.warning(f'[AO-BILDE] Funn {sighting_id}: {result.get("error")}')
            self._send_json(result)
        except Exception as e:
            logger.error(f'[AO-BILDE] Uventet feil ved bildeopplasting: {e}')
            self._send_json({'ok': False, 'error': 'Kunne ikke laste opp bildet'})

    def _handle_ao3_import_post(self, lengde):
        """Send direkte til AO3 med lagra økt-cookies eller e-post/passord."""
        try:
            data = json.loads(self.rfile.read(lengde))
            if not isinstance(data, dict):
                raise ValueError
            observasjoner = data['observations']
            media_license = data.get('mediaLicense')
            ao3_cookies, ao3_uid = self._les_ao3_auth(data)
            epost = str(data.get('username') or '').strip()
            passord = data.get('password')
            har_passord = bool('@' in epost and isinstance(passord, str) and passord)
            if not isinstance(observasjoner, list) or not observasjoner:
                raise ValueError
            if not ao3_cookies and not har_passord:
                raise ValueError
        except (ValueError, TypeError, KeyError, AttributeError):
            self._send_json({'success': False, 'code': 'ao3_manual'}, status=400)
            return

        if not ao3_cookies and not _rate_ok(_ao_login_hits, self._client_ip(), AO_LOGIN_MAX_PER_WINDOW, AO_LOGIN_WINDOW_SEC):
            self._send_json({'success': False, 'code': 'ao3_manual'}, status=429)
            return

        konto = f'uid:{ao3_uid}' if (ao3_cookies and ao3_uid) else (
            epost.casefold() if epost else f'ip:{self._client_ip()}'
        )
        with _ao3_sending_laas:
            sender_allerede = konto in _aktive_ao3_sendinger
            if not sender_allerede:
                _aktive_ao3_sendinger.add(konto)
        if sender_allerede:
            self._send_json({'success': False, 'code': 'ao3_unconfirmed'}, status=409)
            return
        wants_stream = 'text/event-stream' in (self.headers.get('Accept') or '').lower()
        if wants_stream:
            self.protocol_version = 'HTTP/1.1'
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
            self.send_header('Cache-Control', 'no-cache, no-transform')
            self.send_header('X-Accel-Buffering', 'no')
            self._cors_header()
            self.send_header('Transfer-Encoding', 'chunked')
            self.send_header('Connection', 'close')
            self.close_connection = True
            self.end_headers()

            cancel_event = threading.Event()

            def emit(event):
                try:
                    payload = f'data: {json.dumps(event)}\n\n'.encode('utf-8')
                    chunk_header = f'{len(payload):X}\r\n'.encode('ascii')
                    self.wfile.write(chunk_header + payload + b'\r\n')
                    self.wfile.flush()
                except Exception:
                    # Klienten kopla frå (t.d. trykte Avbryt) — stopp før publisering.
                    cancel_event.set()

            try:
                resultat = send_via_ao3(
                    epost, passord, observasjoner,
                    media_license=media_license, ao3_cookies=ao3_cookies,
                    progress_cb=emit, cancel_event=cancel_event,
                )
                if resultat.get('success'):
                    logger.info('[AO3-IMPORT] AO3 stadfeste publisering av %d funn.', resultat['count'])
                    _tell_bilder_ved_sending(observasjoner, resultat)
                    emit({'phase': 'done', **resultat})
                else:
                    logger.warning('[AO3-IMPORT] Direkte AO3-sending: %s.', resultat.get('code'))
                    emit({'phase': 'error', **resultat})
            finally:
                with _ao3_sending_laas:
                    _aktive_ao3_sendinger.remove(konto)
                try:
                    self.wfile.write(b'0\r\n\r\n')
                    self.wfile.flush()
                except Exception:
                    pass
            return

        try:
            resultat = send_via_ao3(
                epost, passord, observasjoner,
                media_license=media_license, ao3_cookies=ao3_cookies,
            )
        finally:
            with _ao3_sending_laas:
                _aktive_ao3_sendinger.remove(konto)
        if resultat['success']:
            logger.info('[AO3-IMPORT] AO3 stadfeste publisering av %d funn.', resultat['count'])
        else:
            logger.warning('[AO3-IMPORT] Direkte AO3-sending: %s.', resultat['code'])
        self._send_json(resultat)

    def _handle_ao_import_post(self):
        """Håndter direkte posting av observasjoner til AO (AO3-først, AO2 som reserve)."""
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8')
            data = json.loads(body)
            observations = data.get('observations', [])
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            ao3_cookies, _ = self._les_ao3_auth(data)
            media_license = data.get('mediaLicense')
            area_id = data.get('areaId', '')

            if not observations:
                self._send_json({'error': 'Ingen observasjoner å importere'}, status=400)
                return

            if not ao3_cookies and (not login_token or not auth_cookie):
                self._send_json({'error': 'Mangler innlogging (AO3 eller loginToken/authCookie)'}, status=400)
                return

            logger.info(f'[AO-IMPORT] Mottatt {len(observations)} observasjoner, area={area_id}, har_ao3={ao3_cookies is not None}')

            if ao3_cookies:
                ao3_res = send_via_ao3(None, None, observations, media_license=media_license, ao3_cookies=ao3_cookies)
                if ao3_res.get('success'):
                    logger.info(f'[AO3-IMPORT] Suksess via /api/ao-import: {ao3_res}')
                    _tell_bilder_ved_sending(observations, ao3_res)
                    self._send_json(ao3_res)
                    return
                if ao3_res.get('code') == 'ao3_unconfirmed':
                    self._send_json(ao3_res, status=502)
                    return
                if not (login_token and auth_cookie):
                    status = 401 if ao3_res.get('needsLogin') else 503
                    self._send_json(ao3_res, status=status)
                    return
                logger.warning(f'[AO3-IMPORT] AO3 feila før sending ({ao3_res.get("code")}), fell tilbake til AO2')

            result = post_with_curl(observations, login_token, auth_cookie, area_id=area_id)

            logger.info(f'[AO-IMPORT] Suksess: {result}')
            _tell_bilder_ved_sending(observations, result)
            self._send_json(result)

        except Ao2UtilgjengeligForInnsending as e:
            self._send_json(_ao2_reserveinfo(e.status, e.fase), status=503)
        except Ao2ImportUavklart as e:
            self._send_json({'code': 'ao2_import_unconfirmed', 'error': str(e)}, status=502)
        except ValueError as e:
            logger.error(f'[AO-IMPORT] Feil: {e}')
            self._send_json({'error': str(e)}, status=400)
        except Exception as e:
            logger.error(f'[AO-IMPORT] Uventet feil: {e}')
            self._send_json({'error': 'Server-feil — prøv igjen senere.'}, status=500)

    def _handle_ao_import_stream_post(self):
        """
        Som _handle_ao_import_post, men streamer fremdrift til klienten via SSE.

        Brukar AO3-først når ao3Cookies finst, med AO2-fallback berre ved manglande
        AO3-økt eller feil før sending starta.
        """
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8')
            data = json.loads(body)
            observations = data.get('observations', [])
            login_token = data.get('loginToken')
            auth_cookie = data.get('authCookie')
            ao3_cookies, _ = self._les_ao3_auth(data)
            media_license = data.get('mediaLicense')
            area_id = data.get('areaId', '')

            if not observations:
                self._send_json({'error': 'Ingen observasjoner å importere'}, status=400)
                return
            if not ao3_cookies and (not login_token or not auth_cookie):
                self._send_json({'error': 'Mangler loginToken eller authCookie'}, status=400)
                return
        except Exception:
            self._send_json({'error': 'Ugyldig forespørsel'}, status=400)
            return

        # Start SSE-strøm med HTTP/1.1 chunked transfer encoding
        self.protocol_version = 'HTTP/1.1'
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Cache-Control', 'no-cache, no-transform')
        self.send_header('X-Accel-Buffering', 'no')
        self._cors_header()
        self.send_header('Transfer-Encoding', 'chunked')
        self.send_header('Connection', 'close')
        self.close_connection = True
        self.end_headers()

        cancel_event = threading.Event()

        def emit(event):
            try:
                payload = f'data: {json.dumps(event)}\n\n'.encode('utf-8')
                chunk_header = f'{len(payload):X}\r\n'.encode('ascii')
                self.wfile.write(chunk_header + payload + b'\r\n')
                self.wfile.flush()
            except Exception:
                cancel_event.set()  # Klienten kopla frå

        logger.info(f'[AO-IMPORT-STREAM] Mottatt {len(observations)} observasjoner, area={area_id}, har_ao3={ao3_cookies is not None}')
        try:
            if ao3_cookies:
                emit({'phase': 'importing', 'done': 0, 'total': len(observations), 'remaining': len(observations)})
                ao3_res = send_via_ao3(
                    None, None, observations, media_license=media_license, ao3_cookies=ao3_cookies,
                    progress_cb=emit, cancel_event=cancel_event,
                )
                if ao3_res.get('success'):
                    _tell_bilder_ved_sending(observations, ao3_res)
                    emit({'phase': 'done', **ao3_res})
                    logger.info(f'[AO3-IMPORT-STREAM] Ferdig: {ao3_res}')
                    return
                if ao3_res.get('cancelled') or ao3_res.get('code') == 'ao3_unconfirmed' or not (login_token and auth_cookie):
                    emit({'phase': 'error', **ao3_res})
                    return
                logger.warning(f'[AO3-IMPORT-STREAM] AO3 feila før sending ({ao3_res.get("code")}), fell tilbake til AO2')

            result = post_with_curl(observations, login_token, auth_cookie,
                                    area_id=area_id, progress_cb=emit)
            if result.get('success'):
                _tell_bilder_ved_sending(observations, result)
                emit({'phase': 'done', **result})
            else:
                emit({'phase': 'error', **result})
            logger.info(f'[AO-IMPORT-STREAM] Ferdig: {result}')
        except Ao2UtilgjengeligForInnsending as e:
            emit({'phase': 'error', **_ao2_reserveinfo(e.status, e.fase)})
        except Ao2ImportUavklart as e:
            logger.warning('[AO-IMPORT-STREAM] %s', e)
            emit({'phase': 'error', 'code': 'ao2_import_unconfirmed', 'error': str(e)})
        except ValueError as e:
            logger.error(f'[AO-IMPORT-STREAM] Feil: {e}')
            emit({'phase': 'error', 'error': str(e)})
        except Exception as e:
            logger.error(f'[AO-IMPORT-STREAM] Uventet feil: {e}')
            emit({'phase': 'error', 'error': 'Server-feil — prøv igjen senere.'})
        finally:
            try:
                # Korrekt HTTP/1.1 chunked encoding terminering
                self.wfile.write(b'0\r\n\r\n')
                self.wfile.flush()
            except Exception:
                pass

    def _send_arbeidsliste_feil(self, melding, kode=None, *, status=400, params=None):
        svar = {'error': melding}
        if kode:
            svar['errorCode'] = kode
        if params:
            svar['errorParams'] = params
        self._send_json(svar, status=status)

    def _handle_arbeidsliste(self, sti, lengde=None):
        handling = sti.removeprefix(_ARBEIDSLISTE_API)
        if not self._arbeidsliste_samme_opprinnelse():
            self._send_arbeidsliste_feil(
                'Overførings-API-et er berre for denne appen.', 'origin_forbidden', status=403
            )
            return
        if handling == '/status' and lengde is None:
            self._send_json({'aktiv': _arbeidsliste_aktiv})
            return
        if not _arbeidsliste_aktiv:
            self._send_arbeidsliste_feil(
                'Listeoverføring er førebels utilgjengeleg.', 'unavailable', status=503
            )
            return
        if not _rate_ok(_arbeidsliste_ip_hits, self._client_ip(), 60, 600):
            self._send_arbeidsliste_feil(
                'For mange førespurnader. Prøv igjen seinare.', 'rate_limited', status=429
            )
            return
        kapasitet = _arbeidsliste_innlogginger if handling in ('/innlogging', '/sesjon') else _arbeidsliste_overforinger
        if not kapasitet.acquire(blocking=False):
            self._send_arbeidsliste_feil(
                'Overføring er oppteken. Prøv igjen om litt.', 'busy', status=503
            )
            return
        try:
            self.connection.settimeout(15)
            self._arbeidsliste_svar(handling, lengde)
        except arbeidsliste_store.UgyldigListe as feil:
            self._send_arbeidsliste_feil(str(feil), feil.kode, status=400, params=feil.params)
        except arbeidsliste_store.Listekonflikt as feil:
            self._send_arbeidsliste_feil(str(feil), feil.kode, status=409, params=feil.params)
        except arbeidsliste_store.LagerFullt as feil:
            self._send_arbeidsliste_feil(str(feil), feil.kode, status=507, params=feil.params)
        except (ValueError, RecursionError):
            self._send_arbeidsliste_feil(
                'Ugyldig førespurnad for listeoverføring.', 'invalid_request', status=400
            )
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except (sqlite3.Error, OSError):
            self._send_arbeidsliste_feil(
                'Overføring kunne ikkje fullførast. Prøv igjen om litt.', 'storage_error', status=503
            )
        finally:
            kapasitet.release()

    def _arbeidsliste_samme_opprinnelse(self):
        """Kom førespurnaden frå appen sjølv?

        `Sec-Fetch-Site` avgjer når nettlesaren oppgir han. Hovudet vert sett av
        nettlesaren og kan ikkje overstyrast av ei side, så `same-origin` (og
        `none`, altså adresselinja) ER appen sjølv.

        Origin mot Host er fallback for klientar utan `Sec-Fetch-*`, og kan
        IKKJE stå åleine: bak ein proxy er ikkje Host nødvendigvis den verten
        brukaren skreiv inn (t.d. intern proxy-vert medan nettlesaren sender
        `Origin: https://kryss.ifix.no`) — kvar einaste POST (innlogging, lagring,
        sletting) vart avvist med 403, medan GET-ane slapp gjennom fordi
        nettlesarar ikkje sender Origin på dei. Funksjonen såg difor levande ut
        heilt til ein trykte stadfestingsknappen.
        """
        sted = self.headers.get('Sec-Fetch-Site')
        if sted:
            return sted in ('same-origin', 'none')
        origin = self.headers.get('Origin')
        if origin is None:
            return True
        host = self.headers.get('Host', '').lower()
        return bool(host) and origin.lower() in (f'https://{host}', f'http://{host}')

    def _arbeidsliste_body(self, lengde):
        if self.headers.get_content_type() != 'application/json':
            raise ValueError('Innhaldstype')
        data = json.loads(self.rfile.read(lengde))
        if not isinstance(data, dict):
            raise ValueError('Førespurnaden må vera eit objekt')
        return data

    def _arbeidsliste_svar(self, handling, lengde):
        if handling == '/innlogging' and lengde is not None:
            self._arbeidsliste_innlogging(lengde)
            return
        if handling == '/sesjon' and lengde is not None:
            self._arbeidsliste_sesjon_fra_ao(lengde)
            return
        auth = self.headers.get('Authorization', '')
        token = auth.removeprefix('Bearer ') if auth.startswith('Bearer ') else None
        eier = _arbeidsliste_lager.hent_sesjonseier(token)
        if eier is None:
            self._send_arbeidsliste_feil(
                'Logg inn for å overføra arbeidslista.', 'login_required', status=401
            )
            return
        if lengde is None and handling == '':
            self._send_json({'kopi': _arbeidsliste_lager.siste_kopi(eier)})
        elif lengde is None and handling == '/innhold':
            kopi = _arbeidsliste_lager.hent_kopi(eier, self.headers.get('X-Arbeidsliste-Kopi'))
            if kopi is None:
                self._send_arbeidsliste_feil(
                    'Denne kopien er ikkje lenger tilgjengeleg.', 'copy_not_found', status=404
                )
            else:
                self._send_json(kopi)
        elif lengde is not None and handling == '/logg-ut':
            _arbeidsliste_lager.slett_sesjon(token)
            self._send_json({'ok': True})
        elif lengde is not None and handling in ('', '/slett'):
            if not (_rate_ok(_arbeidsliste_skrive_hits, eier, 15, 600)
                    and _rate_ok(_arbeidsliste_skrive_hits, 'global', 120, 600)):
                self._send_arbeidsliste_feil(
                    'For mange lagringar. Prøv igjen seinare.', 'write_rate_limited', status=429
                )
                return
            data = self._arbeidsliste_body(lengde)
            if handling == '/slett':
                if not isinstance(data.get('id'), str):
                    raise ValueError('Manglar kopi-ID')
                _arbeidsliste_lager.slett_kopi(eier, data['id'])
                self._send_json({'ok': True})
            else:
                if set(data) != {'liste', 'kilde', 'forsok', 'erstatter'}:
                    raise ValueError('Ugyldig lagringsførespurnad')
                kopi = _arbeidsliste_lager.lagre_kopi(eier, data['liste'], data['kilde'],
                                                        data['forsok'], data['erstatter'])
                self._send_json({'kopi': kopi})
        else:
            self._send_arbeidsliste_feil(
                'Overføringshandlinga finst ikkje.', 'action_not_found', status=404
            )

    def _arbeidsliste_innlogging(self, lengde):
        if not _rate_ok(_ao_login_hits, self._client_ip(), AO_LOGIN_MAX_PER_WINDOW, AO_LOGIN_WINDOW_SEC):
            self._send_arbeidsliste_feil(
                'For mange innloggingsforsøk. Prøv igjen seinare.', 'login_rate_limited', status=429
            )
            return
        data = self._arbeidsliste_body(lengde)
        brukernavn, passord = data.get('username'), data.get('password')
        if not isinstance(brukernavn, str) or not isinstance(passord, str) or not brukernavn.strip() or not passord:
            self._send_arbeidsliste_feil(
                'Brukarnamn og passord må fyllast ut.', 'credentials_required', status=400
            )
            return
        brukernavn_ren = brukernavn.strip()
        konto = None
        if '@' in brukernavn_ren:
            try:
                konto = hent_ao_konto_ao3(brukernavn_ren, passord)
            except Exception:
                konto = None
        if konto is None:
            try:
                resultat = login_to_ao(brukernavn_ren, passord, bind_token=False, diskret=True)
                konto = hent_ao_konto(resultat['authCookie'])
            except Exception:
                konto = None
        if konto is None:
            self._send_arbeidsliste_feil(
                'Kunne ikkje stadfesta AO-kontoen. Sjekk innlogginga og prøv igjen.',
                'account_verify_failed',
                status=200,
            )
            return
        eier, alias = konto
        sesjon = _arbeidsliste_lager.opprett_sesjon(eier)
        self._send_json({'sesjon': {**sesjon, 'alias': alias}})

    def _stadfest_ao_konto_fra_sesjon(self, data):
        """Stadfest AO-konto frå eksisterande sesjon — AO3 fyrst, AO2 som reserve.

        Returnerer `(konto, ny_cookie, nytt_token, nye_ao3_cookies, hadde_legitimasjon)`.
        """
        ao3_cookies, _ = self._les_ao3_auth(data)
        login_token = str(data.get('loginToken') or self.headers.get('X-AO-Login-Token') or '').strip()
        auth_cookie = str(data.get('authCookie') or self.headers.get('X-AO-Auth-Cookie') or '').strip()
        har_ao2 = bool(login_token and auth_cookie)
        if not ao3_cookies and not har_ao2:
            return None, None, None, None, False

        konto = None
        nye_ao3_cookies = None
        if ao3_cookies:
            konto, nye_ao3_cookies = hent_ao_konto_ao3_sesjon(ao3_cookies)

        ny_cookie = None
        nytt_token = None
        if konto is None and har_ao2:
            def _hent(ac):
                k = hent_ao_konto(ac)
                return {'konto': k} if k is not None else {'needsLogin': True}

            res, ny_cookie, nytt_token = self._med_ao_fornyelse(login_token, auth_cookie, _hent)
            konto = res.get('konto') if isinstance(res, dict) else None

        return konto, ny_cookie, nytt_token, nye_ao3_cookies, True

    def _arbeidsliste_sesjon_fra_ao(self, lengde):
        """Lag ny overføringssesjon frå gyldig AO-sesjon (AO3 fyrst, AO2 som reserve)."""
        if not _rate_ok(_ao_login_hits, self._client_ip(), AO_LOGIN_MAX_PER_WINDOW, AO_LOGIN_WINDOW_SEC):
            self._send_arbeidsliste_feil(
                'For mange innloggingsforsøk. Prøv igjen seinare.', 'login_rate_limited', status=429
            )
            return
        data = self._arbeidsliste_body(lengde)
        konto, ny_cookie, nytt_token, nye_ao3, hadde_legitimasjon = self._stadfest_ao_konto_fra_sesjon(data)
        if not hadde_legitimasjon:
            self._send_arbeidsliste_feil(
                'Logg inn for å overføra arbeidslista.', 'login_required', status=401
            )
            return
        if konto is None:
            self._send_arbeidsliste_feil(
                'Kunne ikkje stadfesta eksisterande AO-sesjon. Stadfest AO-kontoen med passord.',
                'login_required',
                status=401,
            )
            return

        eier, alias = konto
        sesjon = _arbeidsliste_lager.opprett_sesjon(eier)
        svar = {'sesjon': {**sesjon, 'alias': alias}}
        if nye_ao3:
            svar['refreshedAo3Cookies'] = nye_ao3
        self._send_json(self._legg_til_fornyelse(svar, ny_cookie, nytt_token))

    def _send_tale_tekstpar_feil(self, melding, kode=None, *, status=400, params=None, extra_headers=None):
        svar = {'error': melding}
        if kode:
            svar['errorCode'] = kode
        if params:
            svar['errorParams'] = params
        self._send_json(svar, status=status, extra_headers=extra_headers)

    @staticmethod
    def _etag_matcher(if_none_match, etag):
        if not if_none_match or not etag:
            return False
        maal = etag.strip()
        if maal.startswith('W/'):
            maal = maal[2:].strip()
        for del_tag in if_none_match.split(','):
            kandidat = del_tag.strip()
            if kandidat == '*':
                return True
            if kandidat.startswith('W/'):
                kandidat = kandidat[2:].strip()
            if kandidat == maal:
                return True
        return False

    def _tom_liten_body(self, lengde):
        """Tøm liten ulesen POST-body før tidleg feilsvar slik at TCP-koplinga ikkje sender RST."""
        if lengde and 0 < lengde <= tale_tekstpar_store.MAX_BODY_BYTES:
            try:
                _ = self.rfile.read(lengde)
            except OSError:
                pass

    def _handle_tale_tekstpar(self, parsed, lengde=None, *, metode='GET'):
        handling = parsed.path.removeprefix(_TALE_TEKSTPAR_API)
        if not self._arbeidsliste_samme_opprinnelse():
            self._tom_liten_body(lengde)
            self._send_tale_tekstpar_feil(
                'Synkroniserings-API-et er berre for denne appen.', 'origin_forbidden', status=403
            )
            return

        ip = self._client_ip()
        ok_ip, vent_ip = _sjekk_rate_bøtter([(
            _tale_tekstpar_ip_hits, ip,
            TALE_TEKSTPAR_IP_MAX_PER_HOUR, TALE_TEKSTPAR_IP_WINDOW_SEC,
        )])
        if not ok_ip:
            self._tom_liten_body(lengde)
            self._send_tale_tekstpar_feil(
                'For mange førespurnader frå denne IP-adressa. Prøv igjen seinare.',
                'rate_limited',
                status=429,
                params={'retryAfter': vent_ip},
                extra_headers={'Retry-After': str(vent_ip)},
            )
            return

        if not _tale_tekstpar_kapasitet.acquire(blocking=False):
            self._send_tale_tekstpar_feil(
                'Synkronisering er oppteken. Prøv igjen om litt.', 'busy', status=503
            )
            return
        try:
            self.connection.settimeout(15)
            self._tale_tekstpar_svar(parsed, handling, lengde, metode=metode)
        except tale_tekstpar_store.TaleTekstparFeil as feil:
            self._send_tale_tekstpar_feil(
                str(feil), feil.kode, status=feil.status, params=feil.params
            )
        except (ValueError, RecursionError):
            self._send_tale_tekstpar_feil(
                'Ugyldig førespurnad for synkronisering av tale-tekstpar.',
                'invalid_request',
                status=400,
            )
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except (sqlite3.Error, OSError):
            self._send_tale_tekstpar_feil(
                'Synkronisering kunne ikkje fullførast. Prøv igjen om litt.',
                'storage_error',
                status=503,
            )
        finally:
            _tale_tekstpar_kapasitet.release()

    def _tale_tekstpar_sesjon_fra_ao(self, lengde):
        """Lag ny overføringssesjon frå gyldig AO-sesjon (AO3 fyrst, AO2 som reserve)."""
        if not _rate_ok(_ao_login_hits, self._client_ip(), AO_LOGIN_MAX_PER_WINDOW, AO_LOGIN_WINDOW_SEC):
            self._send_tale_tekstpar_feil(
                'For mange innloggingsforsøk. Prøv igjen seinare.',
                'login_rate_limited',
                status=429,
                extra_headers={'Retry-After': str(AO_LOGIN_WINDOW_SEC)},
            )
            return
        data = self._arbeidsliste_body(lengde)
        konto, ny_cookie, nytt_token, nye_ao3, hadde_legitimasjon = self._stadfest_ao_konto_fra_sesjon(data)
        if not hadde_legitimasjon:
            self._send_tale_tekstpar_feil(
                'Logg inn og stadfest AO-kontoen for å synkronisera tale-tekstpar.',
                'login_required',
                status=401,
            )
            return
        if konto is None:
            self._send_tale_tekstpar_feil(
                'Kunne ikkje stadfesta eksisterande AO-sesjon. Stadfest AO-kontoen med passord.',
                'login_required',
                status=401,
            )
            return

        eier, alias = konto
        sesjon = _arbeidsliste_lager.opprett_sesjon(eier)
        svar = {'sesjon': {**sesjon, 'alias': alias}}
        if nye_ao3:
            svar['refreshedAo3Cookies'] = nye_ao3
        self._send_json(self._legg_til_fornyelse(svar, ny_cookie, nytt_token))

    def _tale_tekstpar_svar(self, parsed, handling, lengde, *, metode='GET'):
        if metode == 'POST' and handling == '/sesjon' and lengde is not None:
            self._tale_tekstpar_sesjon_fra_ao(lengde)
            return

        # Krev alltid server-verifisert Bearer-sesjon (aldri uverifisert brukarnamn).
        auth = self.headers.get('Authorization', '')
        token = auth.removeprefix('Bearer ').strip() if auth.startswith('Bearer ') else None
        eier = _arbeidsliste_lager.hent_sesjonseier(token)
        if eier is None:
            self._tom_liten_body(lengde)
            self._send_tale_tekstpar_feil(
                'Logg inn og stadfest AO-kontoen for å synkronisera tale-tekstpar.',
                'login_required',
                status=401,
            )
            return

        er_skriv = (
            (metode == 'POST' and handling in ('/sync', '/slett-alle'))
            or (metode == 'DELETE' and handling == '')
        )

        # Sjekk brukarbaserte rate-grenser (time + døgn, både samla og for skriving).
        bøtter = [
            (_tale_tekstpar_user_hour_hits, eier, TALE_TEKSTPAR_USER_SYNC_MAX_PER_HOUR, TALE_TEKSTPAR_HOUR_WINDOW_SEC),
            (_tale_tekstpar_user_day_hits, eier, TALE_TEKSTPAR_USER_SYNC_MAX_PER_DAY, TALE_TEKSTPAR_DAY_WINDOW_SEC),
        ]
        if er_skriv:
            bøtter.extend([
                (_tale_tekstpar_write_hour_hits, eier, TALE_TEKSTPAR_USER_WRITE_MAX_PER_HOUR, TALE_TEKSTPAR_HOUR_WINDOW_SEC),
                (_tale_tekstpar_write_day_hits, eier, TALE_TEKSTPAR_USER_WRITE_MAX_PER_DAY, TALE_TEKSTPAR_DAY_WINDOW_SEC),
            ])
        ok_brukar, vent_brukar = _sjekk_rate_bøtter(bøtter)
        if not ok_brukar:
            self._tom_liten_body(lengde)
            self._send_tale_tekstpar_feil(
                'For mange synkroniseringar. Prøv igjen seinare.',
                'rate_limited',
                status=429,
                params={'retryAfter': vent_brukar},
                extra_headers={'Retry-After': str(vent_brukar)},
            )
            return

        if metode == 'GET' and handling == '':
            params = parse_qs(parsed.query)
            since_raw = params.get('since', [None])[0]
            resultat = _tale_tekstpar_lager.hent_liste(eier, since=since_raw)
            etag = resultat['etag']
            if self._etag_matcher(self.headers.get('If-None-Match'), etag):
                self.send_response(304)
                self.send_header('ETag', etag)
                self.send_header('Cache-Control', 'no-store')
                self._cache_header_set = True
                self.end_headers()
                return
            self._send_json(resultat, status=200, extra_headers={'ETag': etag})
            return

        if metode == 'POST' and handling == '/sync' and lengde is not None:
            data = self._arbeidsliste_body(lengde)
            endringer = data.get('changes')
            since_raw = data.get('since')
            resultat = _tale_tekstpar_lager.synkroniser(eier, endringer, since=since_raw)
            self._send_json(resultat, status=200, extra_headers={'ETag': resultat['etag']})
            return

        if (metode == 'DELETE' and handling == '') or (metode == 'POST' and handling == '/slett-alle'):
            if lengde:
                _ = self.rfile.read(lengde)
            resultat = _tale_tekstpar_lager.slett_alle(eier)
            self._send_json(resultat, status=200)
            return

        self._send_tale_tekstpar_feil(
            'Synkroniseringshandlinga finst ikkje.', 'action_not_found', status=404
        )

    def _handle_ao_login_post(self):
        """Håndter innlogging til AO (AO3-først ved e-post med AO2 i bakgrunnen; AO2 ved alias)."""
        if not _rate_ok(_ao_login_hits, self._client_ip(), AO_LOGIN_MAX_PER_WINDOW, AO_LOGIN_WINDOW_SEC):
            self._send_json({'error': 'For mange innloggingsforsøk — prøv igjen senere.'}, status=429)
            return
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(content_length))
            username, password = data.get('username'), data.get('password')
            if not isinstance(username, str) or not isinstance(password, str) or not username.strip() or not password.strip():
                raise ValueError
        except (ValueError, AttributeError):
            self._send_json({'error': 'Brukernavn og passord er påkrevd'}, status=400)
            return

        username = username.strip()
        # `reason` kommer fra klienten og er KUN til logging (aldri sensitivt) — se
        # loggInnMedLagretLegitimasjon() i public/js/api.js. Måler hvor ofte brukere
        # ender opp med å levere passordet på nytt fordi et token ble avvist som
        # utløpt ('token-avvist'), mot "aldri hadde et token" ('mangler-token'),
        # mot et eksplisitt innloggingsskjema ('manuell', ingen reason sendt).
        reason = data.get('reason')
        if reason not in ('mangler-token', 'token-avvist', 'needs-login'):
            reason = 'manuell'
        kopi_eier = data.get('arbeidslisteEier')
        er_ao3_primar = data.get('allowAo3') is not False and kopi_eier is None and '@' in username

        if er_ao3_primar:
            # Berre start AO2 parallelt når klienten eksplisitt ber om begge øktene (includeAo2).
            # Elles kallar me AO2 berre som reserve dersom AO3 svarar None.
            vil_ha_begge = data.get('includeAo2') is True
            ao2_pool = ThreadPoolExecutor(max_workers=1) if vil_ha_begge else None
            ao2_future = ao2_pool.submit(login_to_ao, username, password) if ao2_pool else None
            try:
                ao3_res = logg_inn_pa_ao3(
                    username, password,
                    med_lokaliteter=data.get('includePrivateSites') is True,
                )
                if ao3_res is not None:
                    svar = dict(ao3_res)
                    har_ao2 = False
                    if vil_ha_begge and ao2_future is not None:
                        try:
                            ao2_res = ao2_future.result(timeout=8)
                            if (
                                isinstance(ao2_res, dict)
                                and ao2_res.get('authCookie')
                                and ao2_res.get('loginToken')
                            ):
                                svar['authCookie'] = ao2_res['authCookie']
                                svar['loginToken'] = ao2_res['loginToken']
                                if ao2_res.get('userId') and not svar.get('userId'):
                                    svar['userId'] = ao2_res['userId']
                                har_ao2 = True
                        except Exception as e:
                            ao2_status = e.response.status_code if isinstance(e, httpx.HTTPStatusError) else None
                            er_ao2_nede = (
                                ao2_status in AO2_DRIFTSFEIL
                                or isinstance(e, (httpx.RequestError, TimeoutError))
                            )
                            if er_ao2_nede:
                                svar['ao2Unavailable'] = True
                                from src import ao_status as _ao_status
                                _ao_status.marker_ao2_nede(ao2_status or type(e).__name__)
                            logger.warning(f'[AO-LOGIN] AO2 utilgjengeleg under samtidig innlogging ({type(e).__name__})')
                    logger.info(f'[AO3-LOGIN] Vellykket via AO3 (ao2={har_ao2}, reason={reason})')
                    self._send_json(svar)
                    return

                # AO3 svara None (feil passord eller AO3 nede) -> bruk AO2 som reserve.
                try:
                    result = ao2_future.result(timeout=15) if ao2_future is not None else login_to_ao(username, password)
                    logger.info(f'[AO-LOGIN] AO3 feila, fallback til AO2 vellykket (reason={reason})')
                    self._send_json({
                        'success': True,
                        'authCookie': result['authCookie'],
                        'loginToken': result['loginToken'],
                        'userId': result['userId'],
                    })
                    return
                except (httpx.HTTPError, ValueError) as e:
                    ao2_status = e.response.status_code if isinstance(e, httpx.HTTPStatusError) else None
                    driftsfeil = ao2_status in AO2_DRIFTSFEIL or isinstance(e, httpx.RequestError)
                    if driftsfeil:
                        self._send_json({'code': 'ao3_login_unconfirmed',
                                         'error': 'Kunne ikke bekrefte innloggingen hos AO3.'}, status=503)
                    elif isinstance(e, ValueError):
                        logger.warning(f'[AO-LOGIN] Innlogging avvist (reason={reason})')
                        self._send_json(_innlogging_avvist(str(e)), status=401)
                    else:
                        self._send_json({'error': 'Kunne ikke logge inn på Artsobservasjoner.'}, status=500)
                    return
            except Exception as e:
                logger.error(f'[AO-LOGIN] Uventet feil: {e}')
                self._send_json({'error': 'Kunne ikke logge inn på Artsobservasjoner.'}, status=500)
                return
            finally:
                if ao2_pool is not None:
                    ao2_pool.shutdown(wait=False)

        try:
            if kopi_eier is None:
                logger.info(f'[AO-LOGIN] Innloggingsforsøk (reason={reason})')
                result = login_to_ao(username, password)
                logger.info(f'[AO-LOGIN] Vellykket for user_id={result.get("userId")} (reason={reason})')
            else:
                # For en innhentet liste sjekkes eieren med sesjonen som skal sende til AO.
                try:
                    result = login_to_ao(username, password, bind_token=False, diskret=True)
                    konto = hent_ao_konto(result['authCookie'], forbereder_import=True)
                except httpx.HTTPStatusError as e:
                    if e.response.status_code in AO2_DRIFTSFEIL:
                        raise
                    konto = None
                except Exception:
                    konto = None
                if konto is None:
                    self._send_json({'error': 'Kunne ikke bekrefte AO-kontoen. Sjekk innloggingen og prøv igjen.'})
                    return
                if konto[0] != kopi_eier:
                    self._send_json({'error': 'Logg inn på AO-kontoen som eier den innhentede lista.'}, status=403)
                    return

            self._send_json({
                'success': True,
                'authCookie': result['authCookie'],
                'loginToken': result['loginToken'],
                'userId': result['userId'],
            })

        except (httpx.HTTPError, ValueError) as e:
            ao2_status = e.response.status_code if isinstance(e, httpx.HTTPStatusError) else None
            driftsfeil = ao2_status in AO2_DRIFTSFEIL or isinstance(e, httpx.RequestError)
            if driftsfeil:
                feil = _ao2_reserveinfo(ao2_status or 'uten svar', 'innlogging')
                self._send_json(feil, status=503)
            elif isinstance(e, ValueError):
                logger.warning(f'[AO-LOGIN] Innlogging avvist (reason={reason})')
                self._send_json(_innlogging_avvist(str(e)), status=401)
            else:
                logger.error('[AO-LOGIN] AO svarte HTTP %s', ao2_status)
                self._send_json({'error': 'Kunne ikke logge inn på Artsobservasjoner.'}, status=500)
        except Exception as e:
            logger.error(f'[AO-LOGIN] Uventet feil: {e}')
            self._send_json({'error': 'Kunne ikke logge inn på Artsobservasjoner.'}, status=500)

    def _handle_ao_refresh_post(self):
        """Håndter refresh av AO session token."""
        import httpx

        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8')
            data = json.loads(body)

            login_token = data.get('loginToken', '').strip()
            auth_cookie = data.get('authCookie', '').strip()
            user_id = data.get('userId', '').strip()

            logger.debug(f'[AO-REFRESH] Session refresh: loginToken={mask_token(login_token)}, authCookie={mask_token(auth_cookie)}, userId={user_id}')

            if not login_token:
                self._send_json({'error': 'loginToken er påkrevd'}, status=400)
                return

            # Går via _full_relogin, så knappen deler gjenbruks-cachen med resten av
            # appen og ikke brenner et token som et parallelt kall nettopp roterte.
            from src.api_handlers import _full_relogin
            refreshed_auth, refreshed_login_token = _full_relogin(
                user_id or None, login_token, client_ip=self._client_ip()
            )

            result = {}
            if refreshed_auth:
                result['refreshedAuthCookie'] = refreshed_auth
            if refreshed_login_token:
                result['refreshedLoginToken'] = refreshed_login_token

            if not result:
                # Ingen .ASPXAUTHNO fra revival = logintoken utløpt/ugyldig
                # (ble værende på /LogOn i stedet for å bli sendt videre til ReturnUrl).
                logger.info('[AO-REFRESH] Revival mislyktes - logintoken utløpt, krever ny innlogging')
                result['error'] = 'Token utløpt - krever ny innlogging'

            self._send_json(result)

        except Exception as e:
            logger.error(f'[AO-REFRESH] Feil: {e}')
            self._send_json({'error': 'Kunne ikke fornye innloggingen.'}, status=500)

    def _handle_tale_kommando_post(self):
        """Talekommando (POC): `{lyd: base64, mime, aktiviteter}` → `{hort, kommandoer}`.

        Serveren tolker bare. Klienten slår opp lokalitet og art og registrerer.
        Feil gir `{ok: false, error}` med 200, som ellers for eksterne API-er.
        """
        import base64
        import binascii
        from src import tale

        nokkel = os.environ.get('GEMINI_API_KEY', '').strip()
        if not nokkel:
            self._send_json({'ok': False, 'error': 'Tale er ikke satt opp på denne serveren'})
            return
        if not _rate_ok(_tale_hits, self._client_ip(), TALE_MAX_PER_WINDOW, TALE_WINDOW_SEC):
            self._send_json({'ok': False, 'error': 'For mange talekommandoer, vent litt'}, status=429)
            return
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            data = json.loads(self.rfile.read(content_length).decode('utf-8'))
            mime = str(data.get('mime') or '').split(';')[0].strip().lower()
            if mime not in tale.TILLATTE_MIME:
                self._send_json({'ok': False, 'error': f'Ukjent lydformat: {mime}'}, status=400)
                return
            lyd = base64.b64decode(str(data.get('lyd') or ''), validate=True)
            if not lyd or len(lyd) > tale.MAKS_LYD_BYTES:
                self._send_json({'ok': False, 'error': 'Tomt eller for langt opptak'}, status=400)
                return
            aktiviteter = [str(a)[:60] for a in (data.get('aktiviteter') or [])][:80]
            from src.api_handlers import _normaliser_artsgruppe
            species_group = _normaliser_artsgruppe(data.get('speciesGroup') or '8')
        except (ValueError, binascii.Error, TypeError):
            self._send_json({'ok': False, 'error': 'Ugyldig forespørsel'}, status=400)
            return
        try:
            svar = tale.tolk(lyd, mime, aktiviteter, nokkel, species_group=species_group)
        except RuntimeError as e:
            logger.warning(f"Talekommando feilet: {e}")
            self._send_json({'ok': False, 'error': 'Talegjenkjenningen svarte ikke'})
            return
        logger.info(f"Talekommando ({svar['modell']}): {[k.get('type') for k in svar['kommandoer']]}")
        self._send_json({'ok': True, **svar})

    def _handle_ao_create_site_post(self):
        """Håndter opprettelse av ny AO-lokasjon."""
        from src.ao_create_site import create_ao_site

        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length).decode('utf-8')
            data = json.loads(body)

            name = data.get('name', '').strip()
            lat = data.get('lat')
            lon = data.get('lon')
            accuracy = data.get('accuracy', 50)
            login_token = data.get('loginToken', '').strip()
            auth_cookie = data.get('authCookie', '').strip()
            ao3_cookies, _ = self._les_ao3_auth(data)

            if not name:
                self._send_json({'error': 'Navn er påkrevd'}, status=400)
                return

            if lat is None or lon is None:
                self._send_json({'error': 'Koordinater er påkrevd'}, status=400)
                return

            if not login_token or not auth_cookie:
                if ao3_cookies:
                    self._send_json({'error': 'Ny lokalitet på kartet krev AO2-innlogging.'}, status=400)
                    return
                self._send_json({'error': 'Mangler loginToken eller authCookie'}, status=401)
                return

            lat = float(lat)
            lon = float(lon)
            if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError('Ugyldige koordinater')
            accuracy = int(accuracy)
            if accuracy < 1 or accuracy > 100000:
                raise ValueError('Ugyldig nøyaktighet')

            logger.info(f'[AO-CREATE-SITE] Oppretter "{name}" ved {lat}, {lon} (±{accuracy}m)')

            result = create_ao_site(name, lat, lon, accuracy, login_token, auth_cookie)

            logger.info(f'[AO-CREATE-SITE] Resultat: {result}')
            self._send_json(result)

        except (ValueError, TypeError) as e:
            logger.error(f'[AO-CREATE-SITE] Valideringsfeil: {e}')
            self._send_json({'error': str(e)}, status=400)
        except Exception as e:
            logger.error(f'[AO-CREATE-SITE] Uventet feil: {e}')
            self._send_json({'error': 'Server-feil — prøv igjen senere.'}, status=500)

    def log_message(self, format, *args):
        """Overstyr BaseHTTPRequestHandler sin innebygde request-logging."""
        path = getattr(self, 'path', '').split('?', 1)[0].split('#', 1)[0]
        if _er_arbeidsliste_api(path):
            if format == '"%s" %s %s':
                logger.debug('[ARBEIDSLISTE-HTTP] status=%s', args[1])
            return
        if _er_tale_tekstpar_api(path):
            if format == '"%s" %s %s':
                logger.debug('[TALE-TEKSTPAR-HTTP] status=%s', args[1])
            return
        if path.startswith('/api/fellestur') and format == '"%s" %s %s':
            logger.info('[FELLESTUR-HTTP] metode=%s sti=%r status=%s ip=%r',
                        self.command, path[:160], args[1], self._client_ip()[:64])
            return
        logger.debug(f"{self.client_address[0]} - {format % args}")

    def do_GET(self):
        """Håndter GET-forespørsler."""
        parsed = urlparse(self.path)
        if _er_arbeidsliste_api(parsed.path):
            self._handle_arbeidsliste(parsed.path)
            return
        if _er_tale_tekstpar_api(parsed.path):
            self._handle_tale_tekstpar(parsed, None, metode='GET')
            return
        logger.debug(f"IP: {self.client_address[0]} | UA: {self.headers.get('User-Agent', '-')} | PATH: {self.path}")
        if parsed.path in _PROXY_STIAR and not _rate_ok(
                _proxy_hits, self._client_ip(), PROXY_MAX_PER_WINDOW, PROXY_WINDOW_SEC):
            self._send_json({'error': 'For mange forespørsler — vent litt og prøv igjen.'}, status=429)
            return
        
        # Route til riktig handler
        try:
            if parsed.path == '/api/ao-status':
                from src.ao_status import hent_samla_status
                self._send_json(hent_samla_status())
                return
            if parsed.path == '/health':
                import time
                self._send_json({'status': 'ok', 'timestamp': time.time()})
                return
            if parsed.path == '/manifest.json':
                self._handle_env_manifest()
                return
            # Admin-sidene ligger bak en hemmelig sti, ikke en nøkkel i query.
            # Se src/adminsti.py for hva det faktisk beskytter mot.
            if parsed.path.startswith('/s/'):
                self._handle_admin_side(parsed)
                return
            if parsed.path.startswith('/d/'):
                self._handle_share_page(parsed)
                return
            elif parsed.path == '/api/species':
                self._handle_species_api(parsed)
            elif parsed.path == '/api/reverse':
                self._handle_reverse_api(parsed)
            elif parsed.path == '/api/stedsnavn':
                self._handle_stedsnavn_api(parsed)
            elif parsed.path == '/api/ao-sites':
                self._handle_ao_sites_api(parsed)
            elif parsed.path == '/api/ao-sites-stream':
                self._handle_ao_sites_stream_api(parsed)
            elif parsed.path == '/api/ao-private-sites':
                self._handle_ao_private_sites_api()
            elif parsed.path == '/api/private-site-shapes':
                self._handle_private_site_shapes_api(parsed)
            elif parsed.path == '/api/ao-areas':
                self._handle_ao_areas_api(parsed)
            elif parsed.path == '/api/ao-autocomplete':
                self._handle_ao_autocomplete_api(parsed)
            elif parsed.path == '/api/ao-rarity':
                self._handle_ao_rarity_api(parsed)
            elif parsed.path == '/api/ao-rarity-kommune':
                self._handle_ao_rarity_kommune_api(parsed)
            elif parsed.path == '/api/fellestur':
                self._handle_fellestur_get(parsed)
            elif parsed.path == '/api/push-public-key':
                self._send_json({
                    'publicKey': push_varsel.hent_offentlig_nokkel(),
                    'aoMeldinger': ao_meldingsvakt.AKTIV,
                })
            elif parsed.path.startswith('/api/nyttars-x/') or parsed.path.startswith('/api/nyttaar-'):
                self._handle_nyttars_x_get(parsed)
            elif (
                parsed.path == '/nx'
                or parsed.path.startswith('/nx/')
                or parsed.path in ('/nyttaar', '/nyttars-x', '/nyttaar.html')
            ):
                self._handle_nx_proxy(parsed)
            elif parsed.path in _NX_ROOT_PROXY_PATHS:
                self._proxy_nx_upstream(parsed.path, parsed.query, is_html=False, cache_ttl=_NX_ASSET_CACHE_TTL)
            else:
                self._handle_static_files(parsed)
        except Exception as e:
            logger.error(f"Feil i {parsed.path}: {e}")
            self._send_error_response('Intern feil')
    
    def _handle_admin_side(self, parsed):
        """
        Ruter for admin-sidene bak den hemmelige stien.

        `/s/<hemmelighet>` → statistikk
        `/s/<hemmelighet>/tilbakemeldinger` → tilbakemeldinger

        Feil hemmelighet gir 404, ikke en innloggingsside: en 403 ville bekreftet
        at det finnes noe der, og det er hele poenget med en hemmelig adresse.
        """
        biter = [b for b in parsed.path.split('/') if b]   # ['s', '<hemmelighet>', ...]
        if len(biter) < 2 or not adminsti.sti_stemmer(biter[1]):
            self._send_error_response('Siden finnes ikke', status=404)
            return

        underside = biter[2] if len(biter) > 2 else ''
        if underside == 'tilbakemeldinger':
            self._handle_feedback_page(parsed, biter[1])
        elif underside:
            self._send_error_response('Siden finnes ikke', status=404)
        else:
            self._handle_stats_page(parsed)

    def _handle_stats_page(self, parsed):
        """Statistikk-siden. Tilgang er alt avgjort i _handle_admin_side."""
        # Hent data frå SQLite via statistikk-fasaden
        stats, source = stats_store.get_stats()
        if stats:
            html = generate_stats_page(
                stats["recent_ips"],
                {},
                stats["total"],
                {},
                per_os=stats["per_os"],
                per_browser=stats["per_browser"],
                total_unique_ips=stats["total_unique_ips"],
                source=source,
                total_unique_devices=stats["total_unique_devices"],
                exports=stats["exports"],
                trend_30d=stats.get("trend_30d"),
                unique_devices_per_day=stats.get("unique_devices_per_day"),
                unique_users_per_week=stats.get("unique_users_per_week"),
                exports_per_day=stats.get("exports_per_day"),
            )
        else:
            # Fallback til in-memory statistikk
            with _stats_lock:
                total = _stats['total']
                per_ip = dict(_stats['per_ip'])
                per_ua = dict(_stats['per_ua'])
                unique_devices = len(_stats['devices'])
            recent_ips = list(per_ip.items())[:10]
            html = generate_stats_page(
                recent_ips,
                per_ua,
                total,
                {},
                {},
                {},
                len(per_ip),
                source="In-memory (denne økt)",
                total_unique_devices=unique_devices,
            )
        self._send_html_response(html, no_store=True)

    def _handle_feedback_page(self, parsed, hemmelighet):
        """Admin-visning av innmeldte tilbakemeldinger. Tilgang alt avgjort."""
        qs = parse_qs(parsed.query)
        status_filter = qs.get('status', [''])[0]
        items = feedback_store.list_feedback(status=status_filter)
        counts = feedback_store.count_by_status()
        html = generate_feedback_admin_page(items, counts, hemmelighet, status_filter)
        self._send_html_response(html, no_store=True)

    def _read_ao_auth_headers(self):
        """Les AO-auth fra request-headers (sendt fra frontend).

        Kun loginToken trengs i praksis (userId ekstraheres derfra hvis
        ikke sendt separat); authCookie hentes automatisk server-side ved behov.

        `username` (X-AO-Username) er nøkkelen passord-fallback slås opp på —
        IKKE `user_id`, som viste seg IKKE å være stabilt per AO-konto (se
        src/api_handlers.py:_load_credentials).

        Returns:
            tuple: (login_token, auth_cookie, user_id, username) — hver None hvis ikke satt.
        """
        login_token = self.headers.get('X-AO-Login-Token', '').strip() or None
        auth_cookie = self.headers.get('X-AO-Auth-Cookie', '').strip() or None
        user_id = self.headers.get('X-AO-User-Id', '').strip() or None
        username = self.headers.get('X-AO-Username', '').strip() or None
        if login_token and not user_id and ':' in login_token:
            user_id = login_token.split(':')[0]
        return login_token, auth_cookie, user_id, username

    def _handle_species_api(self, parsed):
        """Håndter arts-søk API."""
        params = parse_qs(parsed.query)
        search = params.get('search', [''])[0].strip()
        dont_include_sub = params.get('dontIncludeSubSpecies', ['true'])[0]
        species_group = params.get('speciesGroup', ['8'])[0].strip()
        # Fra v1.59.0 søker frontend i den lokale artslista først, og kaller
        # hit bare når den ikke fant noe. SPECIES_SOURCE=local slår av også det
        # siste AO-kallet, uten at frontend må bygges på nytt - en bryter å vri
        # på om AO ligger nede eller vi må kutte trafikken dit raskt.
        # Tom liste og status 200, ikke 500: samme degraderte svar som resten
        # av de eksterne API-ene gir (se ekstern-API-konvensjonen i CLAUDE.md).
        if os.environ.get('SPECIES_SOURCE', 'auto').strip().lower() == 'local':
            self._send_json([])
            return

        ao_base = os.environ.get(
            'AO_URL', 'https://www.artsobservasjoner.no'
        )
        try:
            if species_group and species_group != '8':
                results = handle_species_search(search, dont_include_sub, ao_base, species_group=species_group)
            else:
                results = handle_species_search(search, dont_include_sub, ao_base)
            self._send_json(results)
        except Exception as e:
            self._send_json({'error': 'Feil ved henting fra Artsobservasjoner.'}, status=500)

    def _handle_reverse_api(self, parsed):
        """Håndter reverse geokoding API."""
        params = parse_qs(parsed.query)
        lat = params.get('lat', [''])[0].strip()
        lon = params.get('lon', [''])[0].strip()
        
        # Hent Nominatim URL fra miljøvariabler
        nominatim_base = os.environ.get(
            'NOMINATIM_URL', 'https://nominatim.openstreetmap.org/reverse'
        )
        
        try:
            name = handle_reverse_geocoding(lat, lon, nominatim_base)
            self._send_json({'name': name})
        except ValueError as e:
            self._send_json({'error': str(e)}, status=400)
        except Exception as e:
            self._send_json({'error': 'Feil ved henting av stedsnavn.'}, status=500)

    def _handle_stedsnavn_api(self, parsed):
        """Nærmeste stedsnavn fra AO3 (/core/Place/Name) og Kartverket (navneforslag til ny lokalitet)."""
        params = parse_qs(parsed.query)
        lat = params.get('lat', [''])[0].strip()
        lon = params.get('lon', [''])[0].strip()
        ao3_cookies, _ = self._les_ao3_auth()
        try:
            navn = handle_stedsnavn_naer(lat, lon)
        except ValueError as e:
            self._send_json({'error': str(e)}, status=400)
            return
        except Exception as e:
            logger.error(f'Feil ved stedsnavn-oppslag: {e}')
            navn = []

        if ao3_cookies:
            try:
                ao3_navn = ao3_api.hent_ao3_stadnamn(ao3_cookies, lat, lon)
                if ao3_navn:
                    eksisterande = {
                        str(n.get('navn') or n.get('skrivemate') or '').strip().casefold()
                        for n in navn if isinstance(n, dict)
                    }
                    if ao3_navn.casefold() not in eksisterande:
                        navn = [{'navn': ao3_navn, 'skrivemate': ao3_navn, 'avstandM': 0, 'kilde': 'ao3'}] + list(navn)
            except Exception as e:
                logger.warning(f'Feil ved AO3 stadnamn-oppslag: {e}')

        self._send_json({'navn': navn})
    
    def _handle_ao_sites_api(self, parsed):
        """Håndter AO-lokaliteter API."""
        params = parse_qs(parsed.query)
        lat_raw = params.get('lat', [''])[0].strip()
        lon_raw = params.get('lon', [''])[0].strip()
        size_raw = params.get('size', ['600'])[0].strip()
        north_raw = (params.get('north', [''])[0] or params.get('maxLat', [''])[0]).strip()
        south_raw = (params.get('south', [''])[0] or params.get('minLat', [''])[0]).strip()
        east_raw = (params.get('east', [''])[0] or params.get('maxLon', [''])[0]).strip()
        west_raw = (params.get('west', [''])[0] or params.get('minLon', [''])[0]).strip()
        
        # Hent bruker-auth fra headers (sendt fra frontend)
        ao3_cookies, _ = self._les_ao3_auth()
        login_token, auth_cookie, user_id, username = self._read_ao_auth_headers()
        logger.debug(f'ao-sites mottok auth: user_id={user_id is not None}, login_token={login_token is not None}, auth_cookie={auth_cookie is not None}, ao3={ao3_cookies is not None}')

        ao_mobile_base = os.environ.get(
            'AO_MOBILE_URL', 'https://mobil.artsobservasjoner.no'
        )
        try:
            bbox_kwargs = {}
            if north_raw and south_raw and east_raw and west_raw:
                bbox_kwargs = {
                    'north': north_raw,
                    'south': south_raw,
                    'east': east_raw,
                    'west': west_raw,
                }
            kun_egne = params.get('kilde', [''])[0] == 'egne'
            sites, refreshed_auth_cookie, refreshed_login_token, auth_failed = handle_ao_sites_search(
                lat_raw, lon_raw, size_raw, ao_mobile_base, user_id, login_token, auth_cookie,
                location_db=_location_db, username=username, client_ip=self._client_ip(),
                kun_egne=kun_egne, ao3_cookies=ao3_cookies, **bbox_kwargs
            )
            response_data = {'sites': sites}
            if _location_db and os.getenv('KART_FRA_LOKAL_DB') == '1' and not kun_egne:
                from src.location_updater import get_updater
                response_data['lokal'] = True  # nettleseren henter egne (med polygon) i bakgrunnen
                response_data['revision'] = get_updater().current_revision()
            logger.debug(f'ao-sites refresh: refreshed={refreshed_auth_cookie is not None}, auth_failed={auth_failed}')
            if refreshed_auth_cookie:
                response_data['refreshedAuthCookie'] = refreshed_auth_cookie
                logger.debug(f'Sender refreshed auth cookie til frontend: {mask_token(refreshed_auth_cookie)}')
            if refreshed_login_token:
                response_data['refreshedLoginToken'] = refreshed_login_token
                logger.debug(f'Sender rotert logintoken til frontend: {mask_token(refreshed_login_token)}')
            if auth_failed:
                response_data['authRequired'] = True
                logger.debug(f'Auth feilet - sender authRequired=true til frontend')
            self._send_json(response_data)
        except ValueError as e:
            self._send_json({'error': str(e)}, status=400)
        except Exception:
            # Ikke la dette knekke klienten – returner bare tom liste
            self._send_json({'sites': []})

    _ao_sites_stream_max_sec = 55.0
    _ao_sites_stream_wait_sec = 20.0

    def _handle_ao_sites_stream_api(self, parsed):
        """SSE-strøm for nye/oppdaterte offentlege lokalitetar frå bakgrunnssjekken."""
        import time as _time
        from src.location_updater import get_updater

        params = parse_qs(parsed.query)
        updater = get_updater()

        since_raw = params.get('since', [''])[0].strip()
        if since_raw:
            try:
                since_rev = max(0, int(since_raw))
            except ValueError:
                self._send_json({'error': 'Ugyldig since-parameter'}, status=400)
                return
        else:
            since_rev = updater.current_revision()

        north_raw = (params.get('north', [''])[0] or params.get('maxLat', [''])[0]).strip()
        south_raw = (params.get('south', [''])[0] or params.get('minLat', [''])[0]).strip()
        east_raw = (params.get('east', [''])[0] or params.get('maxLon', [''])[0]).strip()
        west_raw = (params.get('west', [''])[0] or params.get('minLon', [''])[0]).strip()
        bbox = None
        if any((north_raw, south_raw, east_raw, west_raw)):
            if not all((north_raw, south_raw, east_raw, west_raw)):
                self._send_json({'error': 'Ufullstendig bounding box'}, status=400)
                return
            try:
                north = float(north_raw)
                south = float(south_raw)
                east = float(east_raw)
                west = float(west_raw)
            except ValueError:
                self._send_json({'error': 'Ugyldig bounding box'}, status=400)
                return
            if not all(math.isfinite(v) for v in (north, south, east, west)) or south > north or west > east:
                self._send_json({'error': 'Ugyldig bounding box'}, status=400)
                return
            bbox = {'min_y': south, 'max_y': north, 'min_x': west, 'max_x': east}

        self.protocol_version = 'HTTP/1.1'
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
        self.send_header('Cache-Control', 'no-cache, no-transform')
        self.send_header('X-Accel-Buffering', 'no')
        self._cors_header()
        self.send_header('Transfer-Encoding', 'chunked')
        self.send_header('Connection', 'close')
        self.close_connection = True
        self.end_headers()

        def write_raw(text):
            payload = text.encode('utf-8')
            chunk_header = f'{len(payload):X}\r\n'.encode('ascii')
            self.wfile.write(chunk_header + payload + b'\r\n')
            self.wfile.flush()

        deadline = _time.monotonic() + float(self._ao_sites_stream_max_sec)
        wait_sec = float(self._ao_sites_stream_wait_sec)
        try:
            write_raw('retry: 15000\n\n: connected\n\n')
            while True:
                rev, sites = updater.changes_since(since_rev, bbox=bbox)
                if sites:
                    data = json.dumps({'revision': rev, 'sites': sites}, ensure_ascii=False)
                    write_raw(f'event: sites\ndata: {data}\n\n')
                    since_rev = rev
                else:
                    since_rev = rev

                remaining = deadline - _time.monotonic()
                if remaining <= 0:
                    break
                timeout = min(wait_sec, remaining)
                rev, sites = updater.wait_for_updates(since_rev, timeout=timeout, bbox=bbox)
                if sites:
                    data = json.dumps({'revision': rev, 'sites': sites}, ensure_ascii=False)
                    write_raw(f'event: sites\ndata: {data}\n\n')
                    since_rev = rev
                else:
                    since_rev = rev
                    write_raw(': keepalive\n\n')
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            try:
                self.wfile.write(b'0\r\n\r\n')
                self.wfile.flush()
            except Exception:
                pass

    def _handle_private_site_shapes_api(self, parsed):
        """Hent polygon/radius fra AO3 ByBoundingBox for oppgitte private lokalitets-ID-er."""
        from src.private_site_shapes import hent_private_site_former
        params = parse_qs(parsed.query)
        raw_ids = params.get('ids', [''])[0]
        ider = [x.strip() for x in raw_ids.split(',') if x.strip()]
        ao_mobile_base = os.environ.get('AO_MOBILE_URL', 'https://mobil.artsobservasjoner.no')
        former = hent_private_site_former(
            params.get('north', [None])[0],
            params.get('south', [None])[0],
            params.get('east', [None])[0],
            params.get('west', [None])[0],
            ider,
            ao_mobile_base,
        )
        self._send_json({'shapes': {str(k): v for k, v in former.items()}})

    def _handle_ao_private_sites_api(self):
        """Hent alle brukerens private lokasjoner (AO3 først, AO2 BindUserSitesGrid som reserve)."""
        from src.api_handlers import handle_ao_private_sites
        ao3_cookies, _ = self._les_ao3_auth()
        auth_cookie = self.headers.get('X-AO-Auth-Cookie', '').strip() or None
        login_token = self.headers.get('X-AO-Login-Token', '').strip() or None
        user_id = self.headers.get('X-AO-User-Id', '').strip() or None
        username = self.headers.get('X-AO-Username', '').strip() or None

        if ao3_cookies:
            ao3_res = ao3_api.hent_ao3_private_lokaliteter(ao3_cookies)
            if ao3_res.get('via') == 'ao3':
                self._send_json(ao3_res)
                return
            if not auth_cookie:
                self._send_json(ao3_res)
                return

        if not auth_cookie:
            self._send_json({'error': 'Ikke innlogget'}, status=401)
            return
        ao_base = os.environ.get('AO_URL', 'https://www.artsobservasjoner.no')
        try:
            sites, refreshed_auth_cookie, refreshed_login_token, auth_failed = handle_ao_private_sites(
                auth_cookie, ao_base, login_token=login_token, user_id=user_id, username=username,
                client_ip=self._client_ip())
            response_data = {'sites': sites}
            if refreshed_auth_cookie:
                response_data['refreshedAuthCookie'] = refreshed_auth_cookie
            if refreshed_login_token:
                response_data['refreshedLoginToken'] = refreshed_login_token
            # Skiller «ingen private lokaliteter» fra «sesjonen er død». Klienten
            # cacher svaret i 24 timer, og skal ALDRI cache et degradert svar.
            if auth_failed:
                response_data['needsLogin'] = True
            self._send_json(response_data)
        except Exception as e:
            logger.warning(f'[AO-PRIVATE-SITES] Feil: {e}')
            self._send_json({'sites': [], 'degradert': True})

    def _handle_ao3_private_sites_post(self, lengde):
        """Hent egne private lokaliteter via AO3 med sesjonscookies eller e-post/passord."""
        if not _rate_ok(_ao3_private_sites_hits, self._client_ip(), AO_LOGIN_MAX_PER_WINDOW, AO_LOGIN_WINDOW_SEC):
            self._send_json({'sites': [], 'degradert': True}, status=429)
            return
        try:
            data = json.loads(self.rfile.read(lengde))
            if not isinstance(data, dict):
                raise ValueError
            ao3_cookies, _ = self._les_ao3_auth(data)
            if ao3_cookies:
                self._send_json(ao3_api.hent_ao3_private_lokaliteter(ao3_cookies))
                return
            epost, passord = data.get('username'), data.get('password')
            if not isinstance(epost, str) or '@' not in epost or not isinstance(passord, str) or not passord:
                raise ValueError
        except (ValueError, AttributeError):
            self._send_json({'sites': [], 'needsLogin': True}, status=400)
            return

        resultat = logg_inn_pa_ao3(epost.strip(), passord, med_lokaliteter=True)
        if resultat is None:
            self._send_json({'sites': [], 'needsLogin': True})
            return
        if 'sites' in resultat:
            logger.info('[AO3-RESERVE] Hentet %d private lokaliteter via AO3.', len(resultat['sites']))
        self._send_json(resultat)

    def _handle_ao_areas_api(self, parsed):
        """Proxy for AO område-søk (politiske grenser). Åpent API med access-key."""
        import httpx

        params = parse_qs(parsed.query)
        search = params.get('search', [''])[0].strip()
        if not search or len(search) < 2:
            self._send_json([])
            return

        encoded_search = quote(search, safe='')
        ao_url = f'https://www.artsobservasjoner.no/Api/Areas/politicalboundary/{encoded_search}/'
        try:
            with httpx.Client() as client:
                response = client.get(
                    ao_url,
                    headers={
                        'access-key': '20a2d12937024a7391c10871d35bcc3a',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    timeout=10
                )
                response.raise_for_status()
                data = response.json()
            self._send_json(data)
        except Exception as e:
            logger.error(f'[AO-AREAS] Feil: {e}')
            self._send_json([])

    def _handle_ao_autocomplete_api(self, parsed):
        """Proxy for AO autocomplete-søk på lokaliteter."""
        from src.api_handlers import fetch_ao_autocomplete

        params = parse_qs(parsed.query)
        term = params.get('term', [''])[0].strip()
        species_group_id = params.get('speciesGroupId', ['8'])[0].strip()
        login_token = self.headers.get('X-AO-Login-Token', '').strip()
        auth_cookie = self.headers.get('X-AO-Auth-Cookie', '').strip()
        user_id = self.headers.get('X-AO-User-Id', '').strip()
        username = self.headers.get('X-AO-Username', '').strip()

        try:
            lat = float(params.get('lat', [None])[0]) if params.get('lat') else None
            lon = float(params.get('lon', [None])[0]) if params.get('lon') else None
        except (ValueError, TypeError):
            lat, lon = None, None

        if not term or len(term) < 2:
            self._send_json({'results': [], 'refreshed_auth_cookie': None, 'refreshed_login_token': None})
            return

        ao3_cookies, _ = self._les_ao3_auth()

        logger.debug(f'[AO-AUTOCOMPLETE] Søk: term={term}, speciesGroupId={species_group_id}, ao3={bool(ao3_cookies)}, autentisert={bool(login_token and auth_cookie)}, user_id={user_id}, pos={lat},{lon}')

        try:
            # Kall autocomplete med lokal DB + AO
            kwargs = dict(
                term=term,
                login_token=login_token if login_token else None,
                auth_cookie=auth_cookie if auth_cookie else None,
                user_id=user_id if user_id else None,
                location_db=_location_db,
                lat=lat,
                lon=lon,
                username=username if username else None,
                client_ip=self._client_ip(),
            )
            if ao3_cookies:
                kwargs['ao3_cookies'] = ao3_cookies
            if species_group_id and species_group_id != '8':
                kwargs['species_group_id'] = species_group_id
            data = fetch_ao_autocomplete(**kwargs)
            # data er nå {'results': [...], 'refreshed_auth_cookie': ..., 'refreshed_login_token': ...}
            self._send_json(data)
        except Exception as e:
            logger.error(f'[AO-AUTOCOMPLETE] Feil: {e}')
            self._send_json({'results': [], 'refreshed_auth_cookie': None, 'refreshed_login_token': None})

    def _handle_ao_rarity_api(self, parsed):
        """Sjeldenhetsvarsel: proxy for AOs sanntidsvalidering (art x lokalitet x dato).

        Stille no-op (tomt objekt) for uinnlogget bruker eller ved AO-feil —
        aldri en feil brukeren merker mens skjemaet fylles ut.
        """
        from src.api_handlers import get_ao_rarity

        params = parse_qs(parsed.query)
        taxon_id = params.get('taxonId', [''])[0].strip()
        site_id = params.get('siteId', [''])[0].strip()
        date_str = params.get('date', [''])[0].strip()

        ao3_cookies, _ = self._les_ao3_auth()
        login_token, auth_cookie, user_id, username = self._read_ao_auth_headers()

        if not taxon_id or not site_id or not date_str:
            self._send_json({})
            return

        try:
            if ao3_cookies:
                ao3_res = ao3_api.sjekk_ao3_sjeldenhet(
                    ao3_cookies, taxon_id, site_id, date_str, location_db=_location_db)
                if isinstance(ao3_res, dict) and ao3_res.get('via') == 'ao3':
                    self._send_json(ao3_res)
                    return
                if not login_token:
                    self._send_json(ao3_res if isinstance(ao3_res, dict) and ao3_res.get('needsLogin') else {})
                    return

            result, refreshed_auth_cookie, refreshed_login_token = get_ao_rarity(
                taxon_id, site_id, date_str,
                user_id=user_id, login_token=login_token, auth_cookie=auth_cookie,
                location_db=_location_db, username=username, client_ip=self._client_ip(),
            )
            response_data = result or {}
            if refreshed_auth_cookie:
                response_data['refreshedAuthCookie'] = refreshed_auth_cookie
            if refreshed_login_token:
                response_data['refreshedLoginToken'] = refreshed_login_token
            self._send_json(response_data)
        except Exception as e:
            logger.warning(f'[AO-RARITY] Feil: {e}')
            self._send_json({})

    def _handle_ao_rarity_kommune_api(self, parsed):
        """Hent cacha kommune-sjeldenheit utan krav til innlogga AO-sesjon."""
        from src.api_handlers import get_ao_rarity_kommune

        params = parse_qs(parsed.query)
        site_id = params.get('siteId', [''])[0].strip()
        date_str = params.get('date', [''])[0].strip()
        try:
            data = get_ao_rarity_kommune(site_id, date_str=date_str, location_db=_location_db)
            self._send_json(data)
        except Exception as e:
            logger.warning(f'[AO-RARITY-KOMMUNE] Feil: {e}')
            self._send_json({'areaKey': None, 'weekNo': None, 'entries': {}})

    def _handle_ao_rarity_batch_post(self, lengde):
        """Slå opp synlege artar i kommune-cachen og hent manglande frå AO når innlogga."""
        from src.api_handlers import get_ao_rarity_batch

        try:
            raw = self.rfile.read(lengde) if lengde > 0 else b'{}'
            body = json.loads(raw.decode('utf-8')) if raw else {}
        except Exception:
            self._send_json({'areaKey': None, 'weekNo': None, 'entries': {}})
            return

        if not isinstance(body, dict):
            self._send_json({'areaKey': None, 'weekNo': None, 'entries': {}})
            return

        site_id = str(body.get('siteId') or '').strip()
        date_str = str(body.get('date') or '').strip()
        taxon_ids = body.get('taxonIds') or []
        if not isinstance(taxon_ids, list):
            taxon_ids = []

        ao3_cookies, _ = self._les_ao3_auth()
        login_token, auth_cookie, user_id, username = self._read_ao_auth_headers()
        try:
            result, refreshed_auth_cookie, refreshed_login_token = get_ao_rarity_batch(
                site_id,
                taxon_ids,
                date_str=date_str,
                user_id=user_id,
                login_token=login_token,
                auth_cookie=auth_cookie,
                location_db=_location_db,
                username=username,
                client_ip=self._client_ip(),
                ao3_cookies=ao3_cookies,
            )
            response_data = result or {'areaKey': None, 'weekNo': None, 'entries': {}}
            if refreshed_auth_cookie:
                response_data['refreshedAuthCookie'] = refreshed_auth_cookie
            if refreshed_login_token:
                response_data['refreshedLoginToken'] = refreshed_login_token
            self._send_json(response_data)
        except Exception as e:
            logger.warning(f'[AO-RARITY-BATCH] Feil: {e}')
            self._send_json({'areaKey': None, 'weekNo': None, 'entries': {}})

    def _handle_env_manifest(self):
        """Serve manifest.json med miljøsuffiks i navnet og nedtonet ikon.

        Det er `short_name` som blir teksten under ikonet når appen legges til
        hjemskjermen, så navnet må inn i selve manifestet — en meta-tag i HTML
        holder ikke. Kalles kun når APP_NAME_SUFFIX er satt; feiler noe her,
        faller vi tilbake til den statiske filen (staging uten merking er bedre
        enn staging uten manifest).
        """
        try:
            with open(os.path.join(PUBLIC_DIR, 'manifest.json'), encoding='utf-8') as f:
                manifest = json.load(f)
        except Exception as e:
            logger.warning(f'[MANIFEST] Kunne ikke generere miljømanifest: {e}')
            self.path = '/public/manifest.json'
            super().do_GET()
            return

        if APP_NAME_SUFFIX:
            for key in ('name', 'short_name'):
                if manifest.get(key):
                    manifest[key] = f'{manifest[key]}{APP_NAME_SUFFIX}'
            if manifest.get('description'):
                manifest['description'] = f"TESTMILJØ — {manifest['description']}"
            for icon in manifest.get('icons', []):
                icon['src'] = STAGING_ICON_MAP.get(icon.get('src'), icon.get('src'))

        payload = json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'application/manifest+json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        # Cloudflare cacher ellers manifestet i en time (max-age=3600-grenen i
        # end_headers) — en endring i merkingen eller PWA-oppsettet skal slå inn med én gang.
        self.send_header('Cache-Control', 'no-cache, must-revalidate')
        self._cache_header_set = True
        self.end_headers()
        self.wfile.write(payload)

    def _send_html_file(self, filsti):
        """Send HTML-fil med i18n-importmap og eventuell staging-merking."""
        try:
            with open(filsti, encoding='utf-8') as f:
                html = f.read()
        except Exception as e:
            logger.warning(f'[HTML] Kunne ikkje lesa {filsti}: {e}')
            return False

        if APP_NAME_SUFFIX and os.path.realpath(filsti) == os.path.realpath(os.path.join(PUBLIC_DIR, 'index.html')):
            # Match hele meta-tagen: `content="Kryss"` alene treffer også
            # og:site_name lenger nede i head.
            html = html.replace(
                'name="apple-mobile-web-app-title" content="Kryss"',
                f'name="apple-mobile-web-app-title" content="Kryss{APP_NAME_SUFFIX}"',
            )
            for prod_icon, staging_icon in STAGING_ICON_MAP.items():
                html = html.replace(f'href="{prod_icon}"', f'href="{staging_icon}"')

        html = _injiser_i18n_importmap(html)
        self._send_html_response(html)
        return True

    def _send_env_index(self):
        """Serve index.html med miljømerket iOS-navn og nedtonede ikoner.

        iOS leser `apple-mobile-web-app-title` fra HTML-en, ikke manifestets
        `short_name`, så merkingen må inn begge steder. Returnerer False hvis
        noe gikk galt — da serveres filen statisk som vanlig.
        """
        return self._send_html_file(os.path.join(PUBLIC_DIR, 'index.html'))

    def _handle_static_files(self, parsed):
        """Håndter statiske filer."""
        if parsed.path == '/':
            self.path = '/public/index.html'
        elif parsed.path.startswith('/public/'):
            # La SimpleHTTPRequestHandler håndtere dette direkte
            pass
        else:
            # Prøv å mappe til public-katalogen
            candidate = os.path.join(PUBLIC_DIR, parsed.path.lstrip('/'))
            real_candidate = os.path.realpath(candidate)
            if (real_candidate.startswith(os.path.realpath(PUBLIC_DIR) + os.sep)
                    and os.path.isfile(real_candidate)):
                suffix = f'?{parsed.query}' if parsed.query else ''
                self.path = '/public/' + parsed.path.lstrip('/') + suffix
            else:
                # Filaktige stier (med filendelse) som ikke finnes skal gi ekte 404.
                # Index.html-fallback her ble liggende i Cloudflare-cachen (4 t):
                # et manglende bilde ble servert som appen uten CSS.
                _, ext = os.path.splitext(parsed.path)
                if ext:
                    self.send_response(404)
                    self.send_header('Content-Length', '0')
                    self.send_header('Cache-Control', 'no-store')
                    self._cache_header_set = True
                    self.end_headers()
                    return
                # Pene URL-er uten filendelse faller tilbake til index.html
                self.path = '/public/index.html'

        path_no_query = self.path.split('?', 1)[0]
        if path_no_query.endswith('.html'):
            fil = self.translate_path(self.path)
            if fil and os.path.isfile(fil) and self._send_html_file(fil):
                return
        if path_no_query == '/public/style.css':
            fil = self.translate_path(self.path)
            if fil and os.path.isfile(fil):
                try:
                    raw_bytes, gz_bytes = _bygg_samla_style_css(fil, _les_app_versjon())
                    self._send_bytes(
                        raw_bytes,
                        'text/css; charset=utf-8',
                        precompressed_gz=gz_bytes,
                    )
                    return
                except OSError:
                    pass
        if path_no_query.lower().endswith(_GZIP_EXTS):
            fil = self.translate_path(self.path)
            if fil and os.path.isfile(fil):
                raw_bytes, gz_bytes = _les_og_gzip_statisk(fil)
                if raw_bytes is not None:
                    ctype = self.guess_type(fil) or 'application/octet-stream'
                    if ctype.startswith('text/') or ctype in ('application/javascript', 'application/json', 'application/manifest+json'):
                        if 'charset=' not in ctype.lower():
                            ctype = f'{ctype}; charset=utf-8'
                    self._send_bytes(raw_bytes, ctype, precompressed_gz=gz_bytes)
                    return

        return super().do_GET()

    def translate_path(self, path):
        """Avgrens statisk filoppslag til public, også for HEAD og symlinker."""
        sti = urlparse(path).path
        if sti.startswith('/public/'):
            sti = sti[len('/public'):]
        relativ = os.path.relpath(super().translate_path(sti), self.directory)
        rot = os.path.realpath(PUBLIC_DIR)
        fil = os.path.realpath(os.path.join(rot, relativ))
        if fil != rot and not fil.startswith(rot + os.sep):
            return ''
        db = os.path.realpath(_arbeidsliste_lager.db_path)
        if fil in (db, db + '-wal', db + '-shm', db + '-journal'):
            return ''
        return fil

    def end_headers(self):
        """Legg til Cache-Control headers for å unngå aggressive mobilcache."""
        allow_sameorigin = getattr(self, '_allow_sameorigin_frame', False)
        if allow_sameorigin:
            self._allow_sameorigin_frame = False
        omit_coop_coep = getattr(self, '_omit_coop_coep', False)
        if omit_coop_coep:
            self._omit_coop_coep = False
        for namn, verdi in _bygg_tryggingsheadere():
            # Proksierte /nx/-sider treng ikkje SharedArrayBuffer, men embeds som of.ifix.no
            # manglar CORP/COEP og brukar innloggingsvindauge som vert blokkerte av COEP/COOP.
            if omit_coop_coep and namn in ('Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy'):
                continue
            if allow_sameorigin and namn == 'X-Frame-Options':
                self.send_header('X-Frame-Options', 'SAMEORIGIN')
            elif allow_sameorigin and namn == 'Content-Security-Policy':
                self.send_header(
                    'Content-Security-Policy',
                    verdi.replace("frame-ancestors 'none'", "frame-ancestors 'self'"),
                )
            else:
                self.send_header(namn, verdi)
        # Staging skal aldri havne i søkemotorer og konkurrere med prod
        if APP_NAME_SUFFIX:
            self.send_header('X-Robots-Tag', 'noindex, nofollow')
        # Respekter eksplisitt satt Cache-Control (f.eks. no-store på 404)
        if getattr(self, '_cache_header_set', False):
            self._cache_header_set = False
            self._krev_close_om_eintrada()
            super().end_headers()
            return
        parsed_url = urlparse(self.path)
        path_no_query = parsed_url.path
        er_versjonert = bool(_VERSIONED_QUERY_RE.search(parsed_url.query or ''))
        # Service Worker skal aldri mellomlagres av nettleser eller proxy
        if _er_arbeidsliste_api(path_no_query) or _er_tale_tekstpar_api(path_no_query):
            self.send_header('Cache-Control', 'no-store')
        elif path_no_query.endswith('/sw.js') or path_no_query == 'sw.js':
            self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
            self.send_header('Service-Worker-Allowed', '/')
        # Versjonerte JS/CSS-filer (?v=X.Y.Z) kan mellomlagrast permanent
        elif er_versjonert and path_no_query.endswith(('.js', '.css')):
            self.send_header('Cache-Control', 'public, max-age=31536000, immutable')
        # HTML, uversjonert JS/CSS og JSON: Alltid revalider med server slik at oppdateringer slår inn umiddelbart
        elif path_no_query.endswith(('.html', '.js', '.css', '.json')) or path_no_query == '/' or path_no_query == '/public/index.html':
            self.send_header('Cache-Control', 'no-cache, must-revalidate')
        # Andre filer: Standard 1-time cache
        else:
            self.send_header('Cache-Control', 'max-age=3600')

        self._krev_close_om_eintrada()
        super().end_headers()

    @staticmethod
    def _is_safe_nx_path(path):
        """Avvis path traversal og ugyldige teikn før proxying til nx.ifix.no."""
        if not path or not path.startswith('/'):
            return False
        lowered = path.lower()
        if '..' in path or '\\' in path or '\x00' in path or '%2e' in lowered or '%2f' in lowered or '%5c' in lowered:
            return False
        return True

    def _handle_nyttars_x_get(self, parsed):
        """Proxier GET /api/nyttars-x/* og /api/nyttaar-* mot nx.ifix.no."""
        if parsed.path in ('/api/nyttars-x/status', '/api/nyttaar-status'):
            self._handle_nyttaar_status_proxy(parsed.query)
            return
        if not self._is_safe_nx_path(parsed.path):
            self._send_json({'error': 'Ugyldig sti'}, status=400)
            return
        self._proxy_nx_upstream(parsed.path, parsed.query, is_html=False, cache_ttl=0)

    def _handle_nyttars_x_post(self, parsed, lengde):
        """Proxier POST /api/nyttars-x/* (t.d. push-abonnement) mot nx.ifix.no."""
        if not self._is_safe_nx_path(parsed.path):
            self._send_json({'error': 'Ugyldig sti'}, status=400)
            return
        body = self.rfile.read(lengde) if lengde > 0 else b''
        url = f'{NYTTAAR_UPSTREAM_URL}{parsed.path}'
        if parsed.query:
            url = f'{url}?{parsed.query}'
        try:
            ctype_in = self.headers.get('Content-Type') or 'application/json'
            resp = httpx.post(
                url,
                content=body,
                timeout=10.0,
                headers=_nx_upstream_headers({'Content-Type': ctype_in}),
            )
            ctype = resp.headers.get('content-type') or resp.headers.get('Content-Type') or 'application/json; charset=utf-8'
            self._send_proxied_bytes(resp.content, resp.status_code, ctype, cache_control='no-store')
        except Exception as e:
            logger.debug(f'[nyttaar] POST-proxy feila for {parsed.path}: {e}')
            self._send_json({'ok': False, 'error': 'Kunne ikkje kontakta Nyttårs-X akkurat no'}, status=502)

    def _handle_nx_push_sw(self):
        """Server dedikert isolert Service Worker for /nx/ pushvarsel."""
        sw_path = os.path.join(PUBLIC_DIR, 'nx-push-sw.js')
        try:
            with open(sw_path, 'rb') as f:
                raw = f.read()
        except OSError:
            self._send_error_response('Service worker manglar', status=404)
            return
        self._send_proxied_bytes(
            raw,
            200,
            'application/javascript; charset=utf-8',
            cache_control='no-cache, no-store, must-revalidate',
            omit_coop_coep=True,
            extra_headers={'Service-Worker-Allowed': '/nx/'},
        )

    def _handle_nx_proxy(self, parsed):
        """Server nx.ifix.no på same opphav under /nx/* og /nyttaar for saumlaus integrasjon."""
        if parsed.path == '/nx/sw.js':
            self._handle_nx_push_sw()
            return
        if parsed.path in ('/nx', '/nx/', '/nyttaar', '/nyttars-x', '/nyttaar.html'):
            self._proxy_nx_upstream('/', parsed.query, is_html=True, cache_ttl=0)
            return
        upstream_path = parsed.path[3:]  # strip '/nx'
        if not self._is_safe_nx_path(upstream_path):
            self._send_json({'error': 'Ugyldig sti'}, status=400)
            return
        _, ext = os.path.splitext(upstream_path)
        cache_ttl = _NX_ASSET_CACHE_TTL if ext.lower() in ('.css', '.js', '.png', '.svg', '.ico', '.jpg', '.jpeg', '.webp', '.json', '.woff2') else 0
        self._proxy_nx_upstream(upstream_path, parsed.query, is_html=(ext.lower() in ('', '.html')), cache_ttl=cache_ttl)

    @staticmethod
    def _rewrite_nx_html(html_text):
        """Tilpassar proksiert nx.ifix.no-HTML til å køyra saumlaust på same opphav i Kryss.

        Legg inn tre små bruer:
        1. Fetch-bru: rutar /data/nyttaar_*, /img/nyttaar-*, /css/nyttaar* og /js/nyttaar* til /nx/*.
        2. SW-scope-bru: rutar serviceWorker.getRegistration('/') og register('/sw.js') til
           det isolerte scope-et /nx/ (`/nx/sw.js`) så push frå nx.ifix.no aldri kolliderer
           med Kryss sin eigen Service Worker på `/`.
        3. Lukke- og synk-bru: knyter tilbakeknappen og Escape til Kryss-overlegget og
           synkroniserer tema/region ved endring.
        """
        html_text = re.sub(r'(href=["\'])/(css/|img/|nyttaar-|manifest\.json)', r'\1/nx/\2', html_text)
        html_text = re.sub(r'(src=["\'])/(js/|img/|nyttaar-)', r'\1/nx/\2', html_text)
        html_text = re.sub(r"(from\s+['\"])/js/", r"\1/nx/js/", html_text)

        fetch_and_sw_bridge = (
            '<script>(function(){'
            'var f=window.fetch;if(typeof f==="function"){'
            'window.fetch=function(input,init){'
            'try{var u=typeof input==="string"?input:(input&&input.url);'
            'if(typeof u==="string"&&/^\\/(data\\/nyttaar_|img\\/(nyttaar-|fuglekonge-krone\\.png)|css\\/nyttaar|js\\/nyttaar)/.test(u)){'
            'var r="/nx"+u;input=typeof input==="string"?r:new Request(r,input);'
            '}}catch(e){}return f.call(this,input,init);};}'
            'try{var sw=navigator.serviceWorker;if(sw){'
            'var origGet=typeof sw.getRegistration==="function"?sw.getRegistration.bind(sw):null;'
            'var origReg=typeof sw.register==="function"?sw.register.bind(sw):null;'
            'if(origGet){sw.getRegistration=function(scope){'
            'if(!scope||scope==="/"||scope===window.location.origin+"/"){return origGet("/nx/");}'
            'return origGet(scope);};}'
            'if(origReg){sw.register=function(url,opts){'
            'var s=String(url||"");'
            'if(s==="/sw.js"||s.indexOf("/sw.js?")===0||s==="/nx/sw.js"){'
            'return origReg("/nx/sw.js",{scope:"/nx/"});}'
            'return origReg(url,opts);};}'
            '}}catch(e){}'
            'try{var reg=localStorage.getItem("nyttaar_region_v1");'
            'if(reg==="Nordhordland"||reg==="Midthordland"||reg==="Indre Hordaland"||reg==="Sunnhordland"){'
            'localStorage.setItem("nyttaar_region_onboarded_v1","1");}'
            '}catch(e){}'
            '})();</script>'
        )
        close_bridge = (
            '<style>'
            '.back-link,.nyttaar-embed .back-link{display:inline-flex!important;}'
            '.nyttaar-page-shell{padding-top:max(16px,calc(10px + env(safe-area-inset-top,0px)))!important;}'
            '.nyttaar-embed .nyttaar-page-shell{padding-top:14px!important;}'
            '@media (min-width:768px){'
            '.nyttaar-page-shell{padding-top:max(20px,calc(10px + env(safe-area-inset-top,0px)))!important;}'
            '.nyttaar-embed .nyttaar-page-shell{padding-top:18px!important;}'
            '}'
            '</style>'
            '<script>(function(){'
            'function hasKryssParent(){'
            'try{'
            'if(window.self===window.top)return false;'
            'return Boolean(window.parent&&window.parent.location&&window.parent.location.origin===window.location.origin'
            '&&window.parent.document&&window.parent.document.getElementById("nyttaar-overlay"));'
            '}catch(e){return false;}'
            '}'
            'function closeParent(){if(hasKryssParent()){window.parent.postMessage({type:"kryss-nx-close"},window.location.origin);}}'
            'function resolveReturnHref(){'
            'try{'
            'var params=new URLSearchParams(window.location.search);'
            'var raw=params.get("return")||sessionStorage.getItem("nyttaar_return_url");'
            'if(!raw&&document.referrer){'
            'var ref=new URL(document.referrer);'
            'if(ref.origin===window.location.origin&&!/^\\/(nx(\\/|$)|nyttaar|nyttars-x)/.test(ref.pathname)){raw=ref.href;}'
            '}'
            'if(raw){'
            'var u=new URL(raw,window.location.origin);'
            'if(u.origin===window.location.origin){'
            'if(u.hash==="#nyttaar")u.hash="";'
            'return u.href;'
            '}'
            '}'
            '}catch(e){}'
            'return "/";'
            '}'
            'var btn=document.querySelector(".back-link");'
            'if(btn){'
            'btn.href=resolveReturnHref();'
            'btn.style.setProperty("display","inline-flex","important");'
            'btn.addEventListener("click",function(e){'
            'if(hasKryssParent()){e.preventDefault();closeParent();}'
            '});}'
            'document.addEventListener("keydown",function(e){'
            'if(e.key==="Escape"&&hasKryssParent()){'
            'var openModal=document.querySelector(".nyttaar-modal-backdrop.is-open,.nyttaar-lightbox-backdrop.is-open");'
            'if(!openModal){closeParent();}'
            '}});'
            'window.addEventListener("storage",function(){'
            'if(hasKryssParent()){window.parent.postMessage({type:"kryss-nx-sync"},window.location.origin);}'
            '});'
            '})();</script>'
        )
        if '<head>' in html_text:
            html_text = html_text.replace('<head>', '<head>' + fetch_and_sw_bridge, 1)
        elif '<head ' in html_text:
            html_text = re.sub(r'<head[^>]*>', lambda m: m.group(0) + fetch_and_sw_bridge, html_text, count=1)
        if '</body>' in html_text:
            html_text = html_text.replace('</body>', close_bridge + '</body>', 1)
        else:
            html_text += close_bridge
        return html_text

    def _send_proxied_bytes(
        self,
        raw_bytes,
        status,
        content_type,
        cache_control='no-cache',
        sameorigin_frame=False,
        omit_coop_coep=False,
        content_disposition=None,
        extra_headers=None,
    ):
        payload = raw_bytes
        compressible = any(t in content_type.lower() for t in ('text/', 'javascript', 'json', 'svg', 'xml'))
        use_gzip = compressible and len(payload) >= _GZIP_MIN_BYTES and self._klient_aksepterer_gzip()
        if use_gzip:
            payload = gzip.compress(payload, compresslevel=6)
        self._allow_sameorigin_frame = bool(sameorigin_frame)
        self._omit_coop_coep = bool(omit_coop_coep)
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        if use_gzip:
            self.send_header('Content-Encoding', 'gzip')
            self.send_header('Vary', 'Accept-Encoding')
        if content_disposition:
            self.send_header('Content-Disposition', content_disposition)
        if extra_headers:
            for h_namn, h_verdi in extra_headers.items():
                self.send_header(h_namn, str(h_verdi))
        self.send_header('Cache-Control', cache_control)
        self.send_header('Content-Length', str(len(payload)))
        self._cache_header_set = True
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(payload)

    def _proxy_nx_upstream(self, upstream_path, query='', is_html=False, cache_ttl=0):
        """Hentar side eller ressurs frå nx.ifix.no med valfri minnecache og degradert feilsvar."""
        cache_key = f'{upstream_path}?{query}' if query else upstream_path
        now = time.monotonic()
        if cache_ttl > 0:
            with _nx_asset_lock:
                hit = _nx_asset_cache.get(cache_key)
                if hit and (now - hit[0]) < cache_ttl:
                    self._send_proxied_bytes(
                        hit[1],
                        hit[2],
                        hit[3],
                        cache_control=f'public, max-age={int(cache_ttl)}',
                        omit_coop_coep=True,
                    )
                    return

        url = f'{NYTTAAR_UPSTREAM_URL}{upstream_path}'
        if query:
            url = f'{url}?{query}'
        try:
            resp = httpx.get(
                url,
                timeout=10.0,
                follow_redirects=True,
                headers=_nx_upstream_headers({'Accept': self.headers.get('Accept') or '*/*'}),
            )
            ctype = resp.headers.get('content-type') or resp.headers.get('Content-Type') or 'application/octet-stream'
            raw = resp.content
            if is_html and resp.status_code == 200 and 'text/html' in ctype.lower():
                html_text = raw.decode('utf-8', errors='replace')
                raw = self._rewrite_nx_html(html_text).encode('utf-8')
                ctype = 'text/html; charset=utf-8'
            if cache_ttl > 0 and resp.status_code == 200:
                with _nx_asset_lock:
                    if len(_nx_asset_cache) >= _NX_ASSET_CACHE_MAX:
                        _nx_asset_cache.clear()
                    _nx_asset_cache[cache_key] = (now, raw, resp.status_code, ctype)
            cc = f'public, max-age={int(cache_ttl)}' if cache_ttl > 0 else 'no-cache, must-revalidate'
            cdisp = resp.headers.get('content-disposition') or resp.headers.get('Content-Disposition')
            self._send_proxied_bytes(
                raw,
                resp.status_code,
                ctype,
                cache_control=cc,
                sameorigin_frame=is_html,
                omit_coop_coep=True,
                content_disposition=cdisp,
            )
        except Exception as e:
            logger.debug(f'[nyttaar] Kunne ikkje proxye {upstream_path} frå {NYTTAAR_UPSTREAM_URL}: {e}')
            if is_html:
                fallback = (
                    '<!doctype html><html lang="nn"><head><meta charset="utf-8">'
                    '<meta name="viewport" content="width=device-width,initial-scale=1">'
                    '<title>Nyttårs-X</title>'
                    '<style>body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;'
                    'background:#111110;color:#f4f3ef;font-family:system-ui,sans-serif;padding:24px;text-align:center;}'
                    'a{display:inline-block;margin-top:16px;padding:10px 18px;border-radius:10px;background:#f59e0b;'
                    'color:#111110;font-weight:700;text-decoration:none;}</style></head><body><div>'
                    '<h2>Kunne ikkje kontakta Nyttårs-X akkurat no</h2>'
                    '<p>Sjekk nettverkstilkoplinga og prøv igjen.</p>'
                    '<a href="/" id="back">Attende til Kryss</a></div>'
                    '<script>document.getElementById("back").addEventListener("click",function(e){'
                    'try{if(window.self!==window.top&&window.parent.location.origin===window.location.origin'
                    '&&window.parent.document.getElementById("nyttaar-overlay")){'
                    'e.preventDefault();window.parent.postMessage({type:"kryss-nx-close"},window.location.origin);'
                    '}}catch(err){}});</script>'
                    '</body></html>'
                )
                self._send_proxied_bytes(
                    fallback.encode('utf-8'),
                    200,
                    'text/html; charset=utf-8',
                    cache_control='no-store',
                    sameorigin_frame=True,
                    omit_coop_coep=True,
                )
            else:
                self._send_json({'error': 'Nyttårs-X-ressurs utilgjengeleg'}, status=502)

    def _handle_nyttaar_status_proxy(self, query=''):
        """Hentar status frå nx.ifix.no med 15s felles minnecache og degradert 200-fallback ved feil."""
        # Førespurnader med query-parametrar (t.d. ?compact=1 eller ?since=...) frå dashbordet
        # videresendast direkte så delta- og kompaktformat fungerer utan å blanda med hovudcachen.
        if query:
            self._proxy_nx_upstream('/api/nyttars-x/status', query, is_html=False, cache_ttl=0)
            return

        now = time.monotonic()
        with _nyttaar_status_lock:
            cached = _nyttaar_status_cache['data']
            if cached is not None and (now - _nyttaar_status_cache['ts']) < _NYTTAAR_STATUS_CACHE_TTL:
                self._send_json(cached)
                return

        data = None
        try:
            resp = httpx.get(
                f'{NYTTAAR_UPSTREAM_URL}/api/nyttars-x/status',
                timeout=8.0,
                follow_redirects=True,
                headers=_nx_upstream_headers(),
            )
            if resp.status_code == 200:
                parsed_json = resp.json()
                if isinstance(parsed_json, dict):
                    data = parsed_json
        except Exception as e:
            logger.debug(f'[nyttaar] Kunne ikkje henta status frå {NYTTAAR_UPSTREAM_URL}: {e}')

        with _nyttaar_status_lock:
            if data is not None:
                _nyttaar_status_cache['ts'] = now
                _nyttaar_status_cache['data'] = data
                payload = data
            elif _nyttaar_status_cache['data'] is not None:
                payload = _nyttaar_status_cache['data']
            else:
                payload = {'active': False}
        self._send_json(payload)

    def _krev_close_om_eintrada(self):
        """Lukk tilkoplinga etter eitt svar dersom serveren er eintråda (unngår deadlock)."""
        if not isinstance(getattr(self, 'server', None), ThreadingMixIn):
            self.close_connection = True
            buf = getattr(self, '_headers_buffer', None) or ()
            if not any(b'connection:' in h.lower() for h in buf):
                self.send_header('Connection', 'close')

    def _send_bytes(self, raw_bytes, content_type, status=200, extra_headers=None, no_store=False, precompressed_gz=None):
        """Send rå bytes med valfri gzip-komprimering.

        Svar med `no_store=True` (t.d. admin-sider og API-svar med tokens) blir
        aldri gzip-komprimerte, som vern mot BREACH-liknande sidekanalsangrep.
        """
        payload = raw_bytes
        bruk_gzip = False
        kan_komprimera = (not no_store) and len(raw_bytes) >= _GZIP_MIN_BYTES
        if kan_komprimera and self.command != 'HEAD' and self._klient_aksepterer_gzip():
            gz = precompressed_gz if precompressed_gz is not None else gzip.compress(raw_bytes, compresslevel=6)
            if len(gz) < len(raw_bytes):
                payload = gz
                bruk_gzip = True

        self.send_response(status)
        self.send_header('Content-Type', content_type)
        if kan_komprimera:
            self.send_header('Vary', 'Accept-Encoding')
        if bruk_gzip:
            self.send_header('Content-Encoding', 'gzip')
        self.send_header('Content-Length', str(len(payload)))
        if extra_headers:
            for h_namn, h_verdi in extra_headers.items():
                self.send_header(h_namn, str(h_verdi))
        if no_store:
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Pragma', 'no-cache')
            self.send_header('X-Robots-Tag', 'noindex, nofollow')
            self._cache_header_set = True
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(payload)

    def _send_json(self, data, status=200, extra_headers=None):
        """Send JSON-respons til klient.

        API-svar skal aldri lagres i nettleserens HTTP-cache — uten no-store
        her arver de end_headers() sin default (max-age=3600 for alt som ikke
        er .html/.js/.css), og et endepunkt som polles med identisk URL (f.eks.
        /api/fellestur?kode=X) ville da servert samme svar fra cache i en hel
        time uansett hva som faktisk skjer på serveren.
        """
        payload = json.dumps(data).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        sti = urlparse(self.path).path
        if not _er_arbeidsliste_api(sti) and not _er_tale_tekstpar_api(sti):
            self._cors_header()
        if extra_headers:
            for h_namn, h_verdi in extra_headers.items():
                self.send_header(h_namn, str(h_verdi))
        self.send_header('Cache-Control', 'no-store')
        self._cache_header_set = True
        self.end_headers()
        self.wfile.write(payload)

    def _send_tidlig_avvisning(self, data, status):
        """Send JSON-avvisning utan å lesa heile bodyen inn i minnet.

        Sender Connection: close og stenger skrivesida reint (FIN) etter flush,
        og tømer kort allereie mottekne bytes i kernel-bufferen slik at Linux
        ikkje sender TCP RST før klienten rekk å lesa sjølve feilmeldinga.
        """
        self.close_connection = True
        self._send_json(data, status=status, extra_headers={'Connection': 'close'})
        try:
            self.wfile.flush()
        except OSError:
            return
        try:
            self.connection.shutdown(socket.SHUT_WR)
        except OSError:
            pass
        tatt = 0
        maks_tatt = 24 * 1024 * 1024
        try:
            while tatt < maks_tatt:
                klar, _, _ = select.select([self.connection], [], [], 0.05)
                if not klar:
                    break
                bit = self.connection.recv(65536)
                if not bit:
                    break
                tatt += len(bit)
        except OSError:
            pass
    
    def _send_html_response(self, html, status=200, no_store=False):
        """Send HTML-respons til klient."""
        self._send_bytes(
            html.encode('utf-8'),
            'text/html; charset=utf-8',
            status=status,
            no_store=no_store,
        )
    
    def _send_error_response(self, error_msg, status=500):
        """Send feilrespons til klient."""
        error_data = {'error': error_msg}
        self._send_json(error_data, status=status)


def _start_arbeidsliste_rydding():
    def rydd_og_vent():
        vent = threading.Event()
        while True:
            try:
                _arbeidsliste_lager.init_db()
                _arbeidsliste_lager.rydd_utlopte()
                _tale_tekstpar_lager.init_db()
                _tale_tekstpar_lager.rydd_gamle_tombstones()
            except (OSError, sqlite3.Error):
                logger.warning('[ARBEIDSLISTE] Kunne ikke rydde utløpte kopier/tombstones.')
            vent.wait(3600)

    # Rydd eksisterende kopier og gamle tale-tombstones ved oppstart.
    if _arbeidsliste_aktiv or _arbeidsliste_lager.db_path.is_file():
        try:
            _arbeidsliste_lager.init_db()
            _tale_tekstpar_lager.init_db()
        except (OSError, sqlite3.Error):
            logger.warning('[ARBEIDSLISTE] Kunne ikke åpne lageret ved oppstart.')
        threading.Thread(target=rydd_og_vent, daemon=True, name='arbeidsliste-rydding').start()


def run(port=3000):
    """Start HTTP-serveren."""
    os.chdir(BASE_DIR)
    server_address = ('', port)
    httpd = KryssServer(server_address, Handler)
    # Generer admin-stien allerede nå, ikke første gang noen treffer den.
    # Driftssiden leser fila for å bygge lenker, og den skal ikke måtte vente
    # på at noen tilfeldigvis poker en URL etter en deploy.
    adminsti.hent_admin_sti()
    _start_arbeidsliste_rydding()
    logger.info(f'Server kjører på port {port} (log_level={LOG_LEVEL}, forbindelseskø={httpd.request_queue_size})')
    ao_meldingsvakt.start()
    httpd.serve_forever()


if __name__ == '__main__':
    # Bruk PORT fra miljøvariabel dersom den er satt
    env_port = os.environ.get('PORT')
    try:
        port = int(env_port) if env_port else 3000
    except ValueError:
        port = 3000
    run(port)
