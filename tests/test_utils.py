"""Tester for hjelpefunksjoner: mask_token, parse_user_agent, CORS."""
import threading
import time
import os
import sys
from http.server import HTTPServer
import requests

import pytest

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)


# --- mask_token ---

def test_mask_token_normal():
    """Test masking av vanlig token."""
    import hashlib
    from src.utils import mask_token
    expected_hash = hashlib.sha256(b'abcdefghijk').hexdigest()[:8]
    assert mask_token('abcdefghijk') == f'abcdef***#{expected_hash}'


def test_mask_token_short():
    """Test masking av kort token."""
    import hashlib
    from src.utils import mask_token
    expected_hash = hashlib.sha256(b'abc').hexdigest()[:8]
    assert mask_token('abc') == f'abc***#{expected_hash}'


def test_mask_token_none():
    """Test masking av None-verdi."""
    from src.utils import mask_token
    assert mask_token(None) == 'None'


def test_mask_token_empty():
    """Test masking av tom streng."""
    from src.utils import mask_token
    assert mask_token('') == 'None'


def test_mask_token_custom_visible():
    """Test masking med egendefinert antall synlige tegn."""
    import hashlib
    from src.utils import mask_token
    expected_hash = hashlib.sha256(b'abcdefghijk').hexdigest()[:8]
    assert mask_token('abcdefghijk', visible=3) == f'abc***#{expected_hash}'


# --- parse_user_agent ---

def test_parse_user_agent_mobile():
    """Test parsing av mobil user agent."""
    from src.utils import parse_user_agent
    ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    result = parse_user_agent(ua)
    assert result['device_type'] == 'mobile'
    assert result['os'] == 'iOS'
    assert result['browser'] == 'Mobile Safari'


def test_parse_user_agent_desktop():
    """Test parsing av desktop user agent."""
    from src.utils import parse_user_agent
    ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    result = parse_user_agent(ua)
    assert result['device_type'] == 'desktop'
    assert 'Windows' in result['os']
    assert result['browser'] == 'Chrome'


def test_parse_user_agent_bot():
    """Test parsing av bot user agent."""
    from src.utils import parse_user_agent
    ua = 'Googlebot/2.1 (+http://www.google.com/bot.html)'
    result = parse_user_agent(ua)
    assert result['device_type'] == 'bot'


def test_parse_user_agent_empty():
    """Test parsing av tom user agent."""
    from src.utils import parse_user_agent
    result = parse_user_agent('')
    assert result['device_type'] == 'unknown'
    assert result['os'] == 'unknown'
    assert result['browser'] == 'unknown'


def test_parse_user_agent_none():
    """Test parsing av None user agent."""
    from src.utils import parse_user_agent
    result = parse_user_agent(None)
    assert result['device_type'] == 'unknown'


def test_parse_user_agent_android():
    """Test parsing av Android user agent."""
    from src.utils import parse_user_agent
    ua = 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
    result = parse_user_agent(ua)
    assert result['device_type'] == 'mobile'
    assert result['os'] == 'Android'
    assert result['browser'] == 'Chrome Mobile'


# --- CORS (OPTIONS) og tryggingsheadere ---

def test_cors_preflight(monkeypatch):
    """Test at OPTIONS ikkje sender wildcard-* og berre godtek kvitlista opphav."""
    monkeypatch.delenv('APPLET_ID', raising=False)
    monkeypatch.delenv('CSP_HEADER_VALUE', raising=False)
    import server as server_mod
    from server import Handler

    port = 38080
    srv = HTTPServer(('', port), Handler)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    time.sleep(0.05)

    try:
        r = requests.options(
            f'http://127.0.0.1:{port}/api/logview',
            headers={'Origin': 'https://evil.example'},
        )
        assert r.status_code == 200
        assert r.headers.get('Access-Control-Allow-Origin') is None
        assert 'POST' in r.headers.get('Access-Control-Allow-Methods', '')
        assert 'X-AO-Login-Token' in r.headers.get('Access-Control-Allow-Headers', '')
        assert r.headers.get('X-Content-Type-Options') == 'nosniff'
        assert r.headers.get('X-Frame-Options') == 'DENY'
        assert r.headers.get('Referrer-Policy') == 'strict-origin-when-cross-origin'
        assert "frame-ancestors 'none'" in r.headers.get('Content-Security-Policy', '')

        monkeypatch.setattr(server_mod, '_CORS_OPPHAV', frozenset({'https://kryss.ifix.no'}))
        r2 = requests.options(
            f'http://127.0.0.1:{port}/api/logview',
            headers={'Origin': 'https://kryss.ifix.no'},
        )
        assert r2.status_code == 200
        assert r2.headers.get('Access-Control-Allow-Origin') == 'https://kryss.ifix.no'
        assert r2.headers.get('Vary') == 'Origin'
    finally:
        srv.shutdown()


def test_brukarfeil_skjuler_interne_unntak():
    """Uventa unntak skal ikkje lekka interne detaljar til klienten."""
    from server import _brukarfeil
    from src.ao_edit import AoEditError

    assert _brukarfeil(ValueError('Ugyldig dato'), 'Standard') == 'Ugyldig dato'
    assert _brukarfeil(AoEditError('Køen er ikkje tom'), 'Standard') == 'Køen er ikkje tom'
    assert _brukarfeil(RuntimeError('/data/stats.db locked'), 'Standard') == 'Standard'


def test_rate_limit_proxy_og_skriv(monkeypatch):
    """Tunge skrive- og proxy-endepunkt skal svara 429 når kvoten er brukt opp."""
    import server as server_mod
    from server import Handler

    monkeypatch.setattr(server_mod, '_ao_skriv_hits', {})
    monkeypatch.setattr(server_mod, '_proxy_hits', {})
    monkeypatch.setattr(server_mod, 'AO_SKRIV_MAX_PER_WINDOW', 1)
    monkeypatch.setattr(server_mod, 'PROXY_MAX_PER_WINDOW', 1)

    port = 38082
    srv = HTTPServer(('', port), Handler)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    time.sleep(0.05)

    try:
        r1 = requests.post(f'http://127.0.0.1:{port}/api/ao-import', json={})
        assert r1.status_code == 400
        r2 = requests.post(f'http://127.0.0.1:{port}/api/ao-import', json={})
        assert r2.status_code == 429

        g1 = requests.get(f'http://127.0.0.1:{port}/api/ao-areas?search=a')
        assert g1.status_code == 200
        g2 = requests.get(f'http://127.0.0.1:{port}/api/ao-areas?search=a')
        assert g2.status_code == 429
    finally:
        srv.shutdown()


# --- POST til ukjent endepunkt ---

def test_post_unknown_endpoint():
    """Test at POST til ukjent endepunkt gir 404."""
    from server import Handler

    port = 38081
    server = HTTPServer(('', port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    time.sleep(0.05)

    r = requests.post(f'http://127.0.0.1:{port}/api/nonexistent')
    assert r.status_code == 404

    server.shutdown()
