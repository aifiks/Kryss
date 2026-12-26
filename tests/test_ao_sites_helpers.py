"""Tester for refaktorerte hjelpefunksjoner i api_handlers."""
import json
import math
import os
import sys
import tempfile

import pytest

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

from src.api_handlers import (
    _wgs84_to_mercator,
    _compute_bbox,
    _normalize_site,
    _resolve_super_sites,
    _mark_env_owned_sites,
    _ensure_auth,
)


# --- _wgs84_to_mercator ---

def test_wgs84_to_mercator_oslo():
    """Test konvertering av Oslo-koordinater."""
    x, y = _wgs84_to_mercator(59.9139, 10.7522)
    # Oslo i Web Mercator: x ~ 1196900, y ~ 8388600
    assert 1_190_000 < x < 1_200_000
    assert 8_380_000 < y < 8_400_000


def test_wgs84_to_mercator_equator():
    """Test at ekvator gir y=0."""
    x, y = _wgs84_to_mercator(0.0, 0.0)
    assert abs(x) < 1
    assert abs(y) < 1


def test_wgs84_to_mercator_negative():
    """Test negative koordinater (sørlig halvkule)."""
    x, y = _wgs84_to_mercator(-33.8688, 151.2093)  # Sydney
    assert x > 0
    assert y < 0


# --- _compute_bbox ---

def test_compute_bbox_symmetry():
    """Test at bbox er symmetrisk rundt senterpunktet."""
    bbox = _compute_bbox(60.0, 10.0, 1000)
    assert bbox['min_y'] < 60.0 < bbox['max_y']
    assert bbox['min_x'] < 10.0 < bbox['max_x']
    # Sjekk symmetri
    assert abs((bbox['max_y'] - 60.0) - (60.0 - bbox['min_y'])) < 1e-10
    assert abs((bbox['max_x'] - 10.0) - (10.0 - bbox['min_x'])) < 1e-10


def test_compute_bbox_size_proportional():
    """Test at større size gir større bbox."""
    small = _compute_bbox(60.0, 10.0, 100)
    large = _compute_bbox(60.0, 10.0, 10000)
    assert (large['max_y'] - large['min_y']) > (small['max_y'] - small['min_y'])
    assert (large['max_x'] - large['min_x']) > (small['max_x'] - small['min_x'])


def test_compute_bbox_minimum_size():
    """Test at bbox har minimum størrelse selv med size=0."""
    bbox = _compute_bbox(60.0, 10.0, 0)
    # size clampes til 1.0, så bbox bør være > 0
    assert bbox['max_y'] > bbox['min_y']
    assert bbox['max_x'] > bbox['min_x']


def test_compute_bbox_covers_full_radius():
    """Bbox skal dekke full søkeradius — ikke bare halvparten.

    search_nearby() bruker haversine-radius = size_m. _compute_bbox() må strekke
    seg minst size_m meter i hver kardinalretning slik at AO-resultater og lokal
    DB-treff er konsistente (ingen sites havner i lokal DB men utenfor AO-bbox).
    """
    import math
    size_m = 1000
    bbox = _compute_bbox(60.0, 10.0, size_m)
    meters_per_deg_lat = 111_320.0
    half_lat_m = (bbox['max_y'] - bbox['min_y']) / 2 * meters_per_deg_lat
    assert half_lat_m >= size_m * 0.99, (
        f'Bbox dekker bare {half_lat_m:.0f}m nord/sør, forventet minst {size_m}m'
    )


# --- _normalize_site ---

def test_normalize_site_standard():
    """Test normalisering med standard feltnavn."""
    raw = {'id': 42, 'name': 'Østensjøvannet', 'latitude': 59.91, 'longitude': 10.81}
    site = _normalize_site(raw, set())
    assert site['id'] == 42
    assert site['name'] == 'Østensjøvannet'
    assert site['lat'] == 59.91
    assert site['lon'] == 10.81


def test_normalize_site_alternate_keys():
    """Test normalisering med alternative feltnavn."""
    raw = {'Id': 5, 'Name': 'Sognsvann', 'Lat': 59.97, 'Lon': 10.73}
    site = _normalize_site(raw, set())
    assert site['id'] == 5
    assert site['name'] == 'Sognsvann'


def test_normalize_site_mine():
    """Test at site markeres som min."""
    raw = {'id': 42, 'name': 'Min lokasjon', 'lat': 60.0, 'lon': 10.0}
    site = _normalize_site(raw, {42})
    assert site.get('isMine') is True


def test_normalize_site_not_mine():
    """Test at andre sites ikke markeres som mine."""
    raw = {'id': 42, 'name': 'Andres lokasjon', 'lat': 60.0, 'lon': 10.0}
    site = _normalize_site(raw, {99, 100})
    assert 'isMine' not in site


def test_normalize_site_issuper_true():
    """Test superlokasjon-deteksjon fra eksplisitt flagg."""
    raw = {'id': 1, 'name': 'Super', 'lat': 60.0, 'lon': 10.0, 'isSuper': True}
    site = _normalize_site(raw, set())
    assert site['isSuper'] is True


def test_normalize_site_issuper_false():
    """Test at isSuper=false bevares."""
    raw = {'id': 1, 'name': 'Normal', 'lat': 60.0, 'lon': 10.0, 'isSuper': False}
    site = _normalize_site(raw, set())
    assert site['isSuper'] is False


def test_normalize_site_parent_implies_not_super():
    """Test at site med parentSiteId ikke er superlokasjon."""
    raw = {'id': 2, 'name': 'Sub', 'lat': 60.0, 'lon': 10.0, 'parentSiteId': 1}
    site = _normalize_site(raw, set())
    assert site['isSuper'] is False
    assert site['parentId'] == 1


def test_normalize_site_municipality():
    """Test at kommune og fylke fra AO tas med."""
    raw = {'id': 3, 'name': 'Storevatnet', 'lat': 60.0, 'lon': 10.0,
           'municipalityName': 'Bergen', 'countyName': 'Vestland'}
    site = _normalize_site(raw, set())
    assert site['municipality'] == 'Bergen'
    assert site['county'] == 'Vestland'


def test_normalize_site_without_municipality():
    """Test at manglende kommune ikke gir tomme felt."""
    raw = {'id': 4, 'name': 'Uten kommune', 'lat': 60.0, 'lon': 10.0}
    site = _normalize_site(raw, set())
    assert 'municipality' not in site
    assert 'county' not in site


# --- _resolve_super_sites ---

def test_resolve_super_sites():
    """Test at parent-referanser utleder superlokasjoner."""
    sites = [
        {'id': 1, 'name': 'Parent', 'raw': {'id': 1}},
        {'id': 2, 'name': 'Child', 'raw': {'id': 2, 'parentSiteId': 1}},
    ]
    _resolve_super_sites(sites)
    assert sites[0].get('isSuper') is True
    assert sites[1].get('isSuper') is False


def test_resolve_super_sites_no_parents():
    """Test at sites uten parent-referanser ikke endres."""
    sites = [
        {'id': 1, 'name': 'A', 'raw': {'id': 1}},
        {'id': 2, 'name': 'B', 'raw': {'id': 2}},
    ]
    _resolve_super_sites(sites)
    assert 'isSuper' not in sites[0]
    assert 'isSuper' not in sites[1]


def test_resolve_super_sites_orphan_parent():
    """Test at child med parent utenfor listen håndteres."""
    sites = [
        {'id': 2, 'name': 'Child', 'raw': {'id': 2, 'parentSiteId': 99}},
    ]
    _resolve_super_sites(sites)
    assert sites[0].get('isSuper') is False
    assert sites[0].get('parentId') == 99


def test_resolve_super_sites_string_vs_int_id():
    """Test at int site-ID og string parentSiteId (eller omvendt) matches korrekt."""
    # AO returnerer noen ganger id som int men parentSiteId som string
    sites = [
        {'id': 1, 'name': 'Parent', 'raw': {'id': 1}},
        {'id': 2, 'name': 'Child', 'raw': {'id': 2, 'parentSiteId': '1'}},
    ]
    _resolve_super_sites(sites)
    assert sites[0].get('isSuper') is True
    assert sites[1].get('isSuper') is False


def test_resolve_super_sites_pascal_case_parent():
    """Test at PascalCase ParentSiteId gjenkjennes."""
    sites = [
        {'id': 10, 'name': 'Parent', 'raw': {'id': 10}},
        {'id': 20, 'name': 'Child', 'raw': {'id': 20, 'ParentSiteId': 10}},
    ]
    _resolve_super_sites(sites)
    assert sites[0].get('isSuper') is True
    assert sites[1].get('isSuper') is False


# --- _mark_env_owned_sites ---

def test_mark_env_owned_sites(monkeypatch):
    """Test at sites merkes fra MY_AO_SITE_IDS."""
    monkeypatch.setenv('MY_AO_SITE_IDS', '42, 99')
    sites = [
        {'id': 42, 'name': 'Min'},
        {'id': 1, 'name': 'Andres'},
        {'id': 99, 'name': 'Min også'},
    ]
    _mark_env_owned_sites(sites)
    assert sites[0].get('isMine') is True
    assert 'isMine' not in sites[1]
    assert sites[2].get('isMine') is True


def test_mark_env_owned_sites_empty(monkeypatch):
    """Test at tom MY_AO_SITE_IDS ikke markerer noe."""
    monkeypatch.delenv('MY_AO_SITE_IDS', raising=False)
    sites = [{'id': 42, 'name': 'Test'}]
    _mark_env_owned_sites(sites)
    assert 'isMine' not in sites[0]


# --- _ensure_auth ---

def test_ensure_auth_no_credentials():
    """Test at _ensure_auth returnerer uendret uten credentials."""
    auth, refreshed, refreshed_login = _ensure_auth(None, None, None)
    assert auth is None
    assert refreshed is None
    assert refreshed_login is None


def test_ensure_auth_sliding_returns_new_cookie(monkeypatch):
    """Test at sliding expiration returnerer ny cookie. Sliding expiration rører
    aldri logintoken (se docs/ao-token-autentisering.md korreksjon 5)."""
    monkeypatch.setattr(
        'src.api_handlers._sliding_expiration',
        lambda auth, user_id, login: 'new-cookie'
    )
    auth, refreshed, refreshed_login = _ensure_auth('old-cookie', '12345', '12345:abc')
    assert auth == 'new-cookie'
    assert refreshed == 'new-cookie'
    assert refreshed_login is None


def test_ensure_auth_full_relogin_fallback(monkeypatch):
    """Test at full relogin brukes når sliding feiler og cookie er utløpt, og at
    et eventuelt rotert logintoken fra _full_relogin føres videre."""
    monkeypatch.setattr(
        'src.api_handlers._sliding_expiration',
        lambda auth, user_id, login: None
    )
    monkeypatch.setattr(
        'src.api_handlers._is_cookie_expired',
        lambda auth, user_id, login: True
    )
    monkeypatch.setattr(
        'src.api_handlers._full_relogin',
        lambda user_id, login, username=None, client_ip=None: ("relogin-cookie", "rotert-token")
    )
    auth, refreshed, refreshed_login = _ensure_auth('old-cookie', '12345', '12345:abc')
    assert auth == 'relogin-cookie'
    assert refreshed == 'relogin-cookie'
    assert refreshed_login == 'rotert-token'


def test_ensure_auth_no_refresh_needed(monkeypatch):
    """Test at auth beholdes når sliding ikke gir ny cookie og cookie er gyldig."""
    monkeypatch.setattr(
        'src.api_handlers._sliding_expiration',
        lambda auth, user_id, login: None
    )
    monkeypatch.setattr(
        'src.api_handlers._is_cookie_expired',
        lambda auth, user_id, login: False
    )
    auth, refreshed, refreshed_login = _ensure_auth('valid-cookie', '12345', '12345:abc')
    assert auth == 'valid-cookie'
    assert refreshed is None
    assert refreshed_login is None


# Passordfallback på server ble fjernet (korreksjon 9): serveren lagrer aldri passord
# og fornyer kun via brukerens logintoken.


def test_full_relogin_logintoken_first(monkeypatch):
    """Test at logintoken-refresh prøves, og at et eventuelt
    rotert logintoken fra revivalen føres videre (se korreksjon 6)."""
    from src.api_handlers import _full_relogin

    monkeypatch.setattr(
        'src.api_handlers._refresh_with_logintoken',
        lambda login_token, user_id: ('logintoken-cookie', 'rotert-logintoken')
    )
    result = _full_relogin('12345', '12345:abc')
    assert result == ('logintoken-cookie', 'rotert-logintoken')


def test_full_relogin_uten_passordfallback(monkeypatch):
    """Test at _full_relogin returnerer (None, None) når logintoken-refresh feiler
    (ingen passordfallback på server — korreksjon 9)."""
    from src.api_handlers import _full_relogin

    forsok = []
    monkeypatch.setattr(
        'src.api_handlers._refresh_with_logintoken',
        lambda login_token, user_id: (None, None)
    )
    monkeypatch.setattr(
        'src.api_handlers.login_to_ao',
        lambda *a, **kw: forsok.append(a) or {'authCookie': 'skal-ikke-skje'}
    )
    result = _full_relogin('12345', '12345:abc', username='testuser')
    assert result == (None, None)
    assert forsok == []


def test_full_relogin_no_credentials(monkeypatch):
    """Test at (None, None) returneres uten logintoken."""
    from src.api_handlers import _full_relogin

    result = _full_relogin('12345', None, username='testuser')
    assert result == (None, None)


def test_full_relogin_logger_klient_ip(monkeypatch, caplog):
    """IP-en må med i relogin-loggen. Det tydeligste tegnet på misbruk av
    passord-fallbacket er ÉN IP som relogger mange brukernavn — uten IP i
    linja er det mønsteret usynlig (se docs/ao-token-autentisering.md
    korreksjon 4). Lovet Vegard i svaret 09.11.2026."""
    import logging
    from src.api_handlers import _full_relogin

    monkeypatch.setattr('src.api_handlers._refresh_with_logintoken', lambda lt, uid: (None, None))

    with caplog.at_level(logging.INFO, logger='kryss'):
        # Uten brukernavn stopper den tidlig, men IP-en skal allerede være logget
        _full_relogin('12345', '12345:abc', username=None, client_ip='203.0.113.77')

    assert any('ip=203.0.113.77' in r.message for r in caplog.records), \
        'klient-IP mangler i relogin-loggen'


def test_handle_ao_sites_search_passes_through_rotated_login_token(monkeypatch):
    """Et rotert logintoken fra _ensure_auth (korreksjon 6) må nå frontend via
    handle_ao_sites_search, parallelt med den fornyede .ASPXAUTHNO."""
    from src import api_handlers
    from src.api_handlers import handle_ao_sites_search

    monkeypatch.setattr(
        api_handlers, '_ensure_auth',
        lambda auth, user_id, login_token, username=None, client_ip=None:
            ('ny-cookie', 'ny-cookie', 'nytt-rotert-logintoken')
    )

    class FakeResponse:
        status_code = 200
        def raise_for_status(self): pass
        def json(self): return []

    class FakeClient:
        def __init__(self, **kwargs): pass
        def get(self, url, **kwargs): return FakeResponse()
        def post(self, url, **kwargs): return FakeResponse()
        def __enter__(self): return self
        def __exit__(self, *args): pass

    monkeypatch.setattr('httpx.Client', FakeClient)

    sites, refreshed_auth, refreshed_login, auth_failed = handle_ao_sites_search(
        59.9, 10.7, user_id='123', login_token='123:abc', auth_cookie='gammel-cookie')

    assert refreshed_login == 'nytt-rotert-logintoken'


def test_fetch_ao_autocomplete_passes_through_rotated_login_token(monkeypatch):
    """Samme korreksjon 6-kontrakt som de andre AO-endepunktene: et rotert
    logintoken fra _ensure_auth skal med i svaret fra fetch_ao_autocomplete."""
    from src import api_handlers
    from src.api_handlers import fetch_ao_autocomplete

    monkeypatch.setattr(
        api_handlers, '_ensure_auth',
        lambda auth, user_id, login_token, username=None, client_ip=None:
            ('ny-cookie', 'ny-cookie', 'nytt-rotert-logintoken')
    )

    class FakeResponse:
        headers = {'content-type': 'application/json'}
        url = 'https://www.artsobservasjoner.no/Map/FindSitesByNameForAutocomplete'
        def raise_for_status(self): pass
        def json(self): return []

    class FakeClient:
        def __init__(self, **kwargs): pass
        def get(self, url, **kwargs): return FakeResponse()
        def __enter__(self): return self
        def __exit__(self, *args): pass

    monkeypatch.setattr('httpx.Client', FakeClient)

    data = fetch_ao_autocomplete('Hylkje', login_token='123:abc', auth_cookie='gammel-cookie', user_id='123')

    assert data['refreshed_login_token'] == 'nytt-rotert-logintoken'


# --- _fetch_private_site_ids avkjøling ---

def _make_http_status_error(status_code):
    import httpx
    req = httpx.Request('POST', 'https://www.artsobservasjoner.no/Map/GetSitesGeoJson')
    resp = httpx.Response(status_code, request=req)
    return httpx.HTTPStatusError(f'Server error {status_code}', request=req, response=resp)


def test_fetch_private_site_ids_502_triggers_cooldown(monkeypatch, caplog):
    """Ein 502 frå GetSitesGeoJson skal setja avkjøling så neste kall ikkje hamrar AO."""
    import logging
    from src import api_handlers

    api_handlers._reset_get_sites_geojson_cooldown()
    try:
        clock = {'t': 100.0}
        csrf_calls = []
        post_calls = []

        monkeypatch.setattr(api_handlers.time, 'monotonic', lambda: clock['t'])
        monkeypatch.setattr(
            api_handlers, 'fetch_csrf_tokens',
            lambda ao_login, auth_val: csrf_calls.append(1) or ('form', 'cookie', None)
        )

        class FailingClient:
            def __init__(self, **kwargs): pass
            def post(self, url, **kwargs):
                post_calls.append(url)
                raise _make_http_status_error(502)
            def __enter__(self): return self
            def __exit__(self, *args): pass

        monkeypatch.setattr('httpx.Client', FailingClient)

        with caplog.at_level(logging.WARNING, logger='kryss'):
            ids1, _, auth_failed1 = api_handlers._fetch_private_site_ids(
                59.9, 10.7, 1000, '123:abc', 'auth-cookie', '123', None
            )
            clock['t'] += 1.0
            ids2, _, auth_failed2 = api_handlers._fetch_private_site_ids(
                59.9, 10.7, 1000, '123:abc', 'auth-cookie', '123', None
            )

        assert ids1 == set() and auth_failed1 is False
        assert ids2 == set() and auth_failed2 is False
        assert len(csrf_calls) == 1
        assert len(post_calls) == 1
        warnings = [r.message for r in caplog.records if r.levelno == logging.WARNING]
        assert len(warnings) == 1
        assert '502' in warnings[0]
        assert '60 s' in warnings[0]
    finally:
        api_handlers._reset_get_sites_geojson_cooldown()


def test_fetch_private_site_ids_backoff_and_reset_on_success(monkeypatch):
    """Eksponentiell avkjøling aukar ved gjentekne feil, stoppar på maks og nullstillast ved suksess."""
    from src import api_handlers

    api_handlers._reset_get_sites_geojson_cooldown()
    try:
        clock = {'t': 10.0}
        state = {'fail': True, 'posts': 0}

        monkeypatch.setattr(api_handlers.time, 'monotonic', lambda: clock['t'])
        monkeypatch.setattr(
            api_handlers, 'fetch_csrf_tokens',
            lambda ao_login, auth_val: ('form', 'cookie', None)
        )

        class ToggleResponse:
            text = '{"points":{"features":[{"properties":{"siteId":42,"isPrivate":true}}]}}'
            cookies = {}
            def raise_for_status(self): pass
            def json(self):
                return {'points': {'features': [{'properties': {'siteId': 42, 'isPrivate': True}}]}}

        class ToggleClient:
            def __init__(self, **kwargs): pass
            def post(self, url, **kwargs):
                state['posts'] += 1
                if state['fail']:
                    raise _make_http_status_error(502)
                return ToggleResponse()
            def __enter__(self): return self
            def __exit__(self, *args): pass

        monkeypatch.setattr('httpx.Client', ToggleClient)

        # 1. feil -> 60s pause
        api_handlers._fetch_private_site_ids(59.9, 10.7, 1000, '123:abc', 'auth', '123', None)
        assert state['posts'] == 1
        clock['t'] += 59.0
        api_handlers._fetch_private_site_ids(59.9, 10.7, 1000, '123:abc', 'auth', '123', None)
        assert state['posts'] == 1

        # 2. feil etter 60s -> 120s pause
        clock['t'] += 2.0
        api_handlers._fetch_private_site_ids(59.9, 10.7, 1000, '123:abc', 'auth', '123', None)
        assert state['posts'] == 2
        clock['t'] += 119.0
        api_handlers._fetch_private_site_ids(59.9, 10.7, 1000, '123:abc', 'auth', '123', None)
        assert state['posts'] == 2

        # Suksess etter utløpt pause nullstiller tellaren
        state['fail'] = False
        clock['t'] += 2.0
        ids, _, auth_failed = api_handlers._fetch_private_site_ids(
            59.9, 10.7, 1000, '123:abc', 'auth', '123', None
        )
        assert state['posts'] == 3
        assert ids == {42}
        assert auth_failed is False

        # Ny feil etter suksess startar att på 60s (ikkje 240s)
        state['fail'] = True
        api_handlers._fetch_private_site_ids(59.9, 10.7, 1000, '123:abc', 'auth', '123', None)
        assert state['posts'] == 4
        clock['t'] += 61.0
        state['fail'] = False
        ids, _, _ = api_handlers._fetch_private_site_ids(
            59.9, 10.7, 1000, '123:abc', 'auth', '123', None
        )
        assert state['posts'] == 5
        assert ids == {42}
    finally:
        api_handlers._reset_get_sites_geojson_cooldown()


def test_fetch_private_site_ids_network_error_triggers_cooldown(monkeypatch):
    """Nettverksfeil/tidsavbrot mot GetSitesGeoJson skal òg aktivera avkjøling."""
    import httpx
    from src import api_handlers

    api_handlers._reset_get_sites_geojson_cooldown()
    try:
        clock = {'t': 50.0}
        posts = []

        monkeypatch.setattr(api_handlers.time, 'monotonic', lambda: clock['t'])
        monkeypatch.setattr(
            api_handlers, 'fetch_csrf_tokens',
            lambda ao_login, auth_val: ('form', 'cookie', None)
        )

        class TimeoutClient:
            def __init__(self, **kwargs): pass
            def post(self, url, **kwargs):
                posts.append(url)
                raise httpx.ConnectTimeout('timeout')
            def __enter__(self): return self
            def __exit__(self, *args): pass

        monkeypatch.setattr('httpx.Client', TimeoutClient)

        ids1, _, _ = api_handlers._fetch_private_site_ids(
            59.9, 10.7, 1000, '123:abc', 'auth', '123', None
        )
        clock['t'] += 5.0
        ids2, _, _ = api_handlers._fetch_private_site_ids(
            59.9, 10.7, 1000, '123:abc', 'auth', '123', None
        )
        assert ids1 == set()
        assert ids2 == set()
        assert len(posts) == 1
    finally:
        api_handlers._reset_get_sites_geojson_cooldown()


# --- _clamp_ao_bbox og _fetch_public_sites HTTP 400 ---

def test_clamp_ao_bbox_skips_outside_and_clamps_partial():
    """Utsnitt utanfor AO3 sine grenser (-13..35, 53..85) returnerer None; overlapp blir klampa."""
    from src.api_handlers import _clamp_ao_bbox

    # Heilt aust for 35°E (Russland/Barentshavet — gav tidlegare 400 Bad Request)
    assert _clamp_ao_bbox({'min_x': 35.162189, 'max_x': 35.326092, 'min_y': 70.774417, 'max_y': 70.828316}) is None
    assert _clamp_ao_bbox({'min_x': 45.197784, 'max_x': 45.329560, 'min_y': 65.829807, 'max_y': 65.883706}) is None
    # Sør for 53°N
    assert _clamp_ao_bbox({'min_x': 10.0, 'max_x': 11.0, 'min_y': 50.0, 'max_y': 52.5}) is None

    # Delvis overlapp over austgrensa (35°E) blir klampa til 35.0
    clamped = _clamp_ao_bbox({'min_x': 34.8, 'max_x': 35.3, 'min_y': 70.0, 'max_y': 70.2})
    assert clamped == {'min_x': 34.8, 'max_x': 35.0, 'min_y': 70.0, 'max_y': 70.2}


def test_fetch_public_sites_outside_ao_bounds_makes_no_http_call(monkeypatch, caplog):
    """Utsnitt utanfor AO3 sitt dekningsområde gir tom liste utan HTTP-kall eller ERROR-logg."""
    import logging
    from src import api_handlers

    calls = []
    monkeypatch.setattr(
        api_handlers,
        '_fetch_public_sites_once',
        lambda bbox, base_url: calls.append(bbox) or [],
    )

    with caplog.at_level(logging.ERROR, logger='kryss'):
        sites, _, _, _ = api_handlers.handle_ao_sites_search(
            north='70.828316', south='70.774417', east='35.326092', west='35.162189',
        )

    assert sites == []
    assert calls == []
    assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []


def test_fetch_public_sites_splits_on_400_too_large_and_returns_empty_on_other_400(monkeypatch, caplog):
    """HTTP 400 for stort utsnitt deler i 4; annan 400 gir tom liste utan ERROR-logg."""
    import logging
    import httpx
    from src import api_handlers

    req = httpx.Request('GET', 'https://mobil.artsobservasjoner.no/core/Sites/ByBoundingBox')
    seen_too_large = []

    def fake_once_too_large(bbox, base_url):
        seen_too_large.append(bbox)
        if len(seen_too_large) == 1:
            resp = httpx.Response(400, text='Bounding box is too large', request=req)
            raise httpx.HTTPStatusError('400', request=req, response=resp)
        return [{'id': len(seen_too_large), 'name': f'Stad {len(seen_too_large)}'}]

    monkeypatch.setattr(api_handlers, '_fetch_public_sites_once', fake_once_too_large)
    res = api_handlers._fetch_public_sites(
        {'min_x': 5.0, 'max_x': 6.0, 'min_y': 60.0, 'max_y': 61.0},
        'https://mobil.artsobservasjoner.no',
    )
    assert len(seen_too_large) == 5  # 1 feila + 4 kvadrantar
    assert len(res) == 4

    # Annan valideringsfeil (400 utan "too large") skal ikkje dela og ikkje logga ERROR
    seen_other = []

    def fake_once_validation_400(bbox, base_url):
        seen_other.append(bbox)
        resp = httpx.Response(400, text='{"errors":{"MinX":["invalid"]}}', request=req)
        raise httpx.HTTPStatusError('400', request=req, response=resp)

    monkeypatch.setattr(api_handlers, '_fetch_public_sites_once', fake_once_validation_400)
    with caplog.at_level(logging.ERROR, logger='kryss'):
        res_other = api_handlers._fetch_public_sites(
            {'min_x': 5.0, 'max_x': 5.1, 'min_y': 60.0, 'max_y': 60.1},
            'https://mobil.artsobservasjoner.no',
        )
    assert len(seen_other) == 1
    assert res_other == []
    assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []


def test_autocomplete_gir_treff_posisjon_fra_lokal_db(monkeypatch, tmp_path):
    """Kartsøket treng posisjon. AOs treff har ikkje det, så ho blir henta frå
    den lokale lokalitetsbasen; treff som ikkje finst der blir ståande utan."""
    from src import api_handlers
    from src.location_db import LocationDB

    db = LocationDB(str(tmp_path / 'fugl.db'))
    db.upsert_locations([{'id': 1, 'name': 'Hylkjebotn', 'lat': 60.5, 'lon': 5.3}])
    monkeypatch.setattr(
        api_handlers,
        '_ensure_auth',
        lambda auth, user_id, login_token, username=None, client_ip=None: (auth, None, None),
    )

    class FakeResponse:
        status_code = 200
        headers = {'content-type': 'application/json'}
        url = 'https://www.artsobservasjoner.no/Map/FindSitesByNameForAutocomplete'

        def raise_for_status(self):
            pass

        def json(self):
            return [{'id': 1, 'value': 'Hylkjebotn'}, {'id': 2, 'value': 'Hylkje ny'}]

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def get(self, url, **kwargs):
            return FakeResponse()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

    monkeypatch.setattr('httpx.Client', FakeClient)

    data = api_handlers.fetch_ao_autocomplete('Hylkje', login_token='1:a', auth_cookie='c', user_id='1', location_db=db)
    per_id = {r['id']: r for r in data['results']}
    assert (per_id[1]['lat'], per_id[1]['lon']) == (60.5, 5.3)
    assert 'lat' not in per_id[2]

    uinnlogget = api_handlers.fetch_ao_autocomplete('Hylkje', location_db=db)
    assert (uinnlogget['results'][0]['lat'], uinnlogget['results'][0]['lon']) == (60.5, 5.3)



