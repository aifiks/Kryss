"""Testar for Nyttårskryss-proxy (/nx/*, /nx/sw.js og /api/nyttars-x/*) i server.py."""
import os
import sys
import threading
from http.server import HTTPServer
from unittest.mock import MagicMock

import requests

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

import server as server_module
from server import Handler


class _ReusableHTTPServer(HTTPServer):
    allow_reuse_address = True


def start_server():
    srv = _ReusableHTTPServer(('127.0.0.1', 0), Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def reset_nyttaar_cache():
    with server_module._nyttaar_status_lock:
        server_module._nyttaar_status_cache['ts'] = 0.0
        server_module._nyttaar_status_cache['data'] = None
    with server_module._nx_asset_lock:
        server_module._nx_asset_cache.clear()


def test_nx_proxy_rewriter_html_sw_bridge_og_tryggingsheadere(monkeypatch):
    """/nx/ proxier nx.ifix.no med SAMEORIGIN, SW-scope-bru og lukke-bru, medan / beheld DENY."""
    reset_nyttaar_cache()
    monkeypatch.delenv('APPLET_ID', raising=False)
    assert server_module.NYTTAAR_UPSTREAM_URL == 'https://nx.ifix.no'
    monkeypatch.setattr(server_module, 'NYTTAAR_CF_ACCESS_CLIENT_ID', 'cid-test')
    monkeypatch.setattr(server_module, 'NYTTAAR_CF_ACCESS_CLIENT_SECRET', 'csec-test')

    fake_html = (
        '<!doctype html><html><head>'
        '<link rel="stylesheet" href="/css/nyttaar.css">'
        '<script type="module" src="/js/nyttaar-dashboard.js"></script>'
        '</head><body>'
        '<a href="/" class="back-link">✕</a>'
        '<div>' + ('Nyttårs-X innhald ' * 40) + '</div>'
        '</body></html>'
    ).encode('utf-8')
    fake_js = b'export const nyttaarReady = true; // ' + (b'x' * 700)

    calls = []
    seen_headers = []

    def fake_get(url, **kwargs):
        calls.append(url)
        seen_headers.append(kwargs.get('headers') or {})
        resp = MagicMock()
        resp.status_code = 200
        if url.endswith('/js/nyttaar-dashboard.js'):
            resp.content = fake_js
            resp.headers = {'Content-Type': 'application/javascript; charset=utf-8'}
        else:
            resp.content = fake_html
            resp.headers = {'Content-Type': 'text/html; charset=utf-8'}
        return resp

    monkeypatch.setattr(server_module.httpx, 'get', fake_get)

    srv, port = start_server()
    try:
        # Hovudsida / skal framleis ha X-Frame-Options: DENY og frame-ancestors 'none'
        r_root = requests.get(f'http://127.0.0.1:{port}/')
        assert r_root.status_code == 200
        assert r_root.headers.get('X-Frame-Options') == 'DENY'
        assert "frame-ancestors 'none'" in (r_root.headers.get('Content-Security-Policy') or '')

        # /nx/ og alias får SAMEORIGIN + frame-ancestors 'self' + omskrivne ressursar + SW-bru
        for path in ('/nx/', '/nyttaar', '/nyttars-x', '/nyttaar.html'):
            r = requests.get(f'http://127.0.0.1:{port}{path}', headers={'Accept-Encoding': 'gzip'})
            assert r.status_code == 200
            assert r.headers.get('X-Frame-Options') == 'SAMEORIGIN'
            assert "frame-ancestors 'self'" in (r.headers.get('Content-Security-Policy') or '')
            assert r.headers.get('Content-Encoding') == 'gzip'
            assert 'href="/nx/css/nyttaar.css"' in r.text
            assert 'src="/nx/js/nyttaar-dashboard.js"' in r.text
            assert 'kryss-nx-close' in r.text
            assert '/nx/sw.js' in r.text

        assert seen_headers[0].get('CF-Access-Client-Id') == 'cid-test'
        assert seen_headers[0].get('CF-Access-Client-Secret') == 'csec-test'

        # Statiske JS-ressursar under /nx/ vert proksierte og mellomlagra
        calls.clear()
        js1 = requests.get(f'http://127.0.0.1:{port}/nx/js/nyttaar-dashboard.js')
        js2 = requests.get(f'http://127.0.0.1:{port}/nx/js/nyttaar-dashboard.js')
        assert js1.status_code == 200
        assert js2.status_code == 200
        assert b'nyttaarReady' in js1.content
        assert calls == ['https://nx.ifix.no/js/nyttaar-dashboard.js']

        # Path traversal vert avvist med 400
        bad = requests.get(f'http://127.0.0.1:{port}/nx/..%2Fetc%2Fpasswd')
        assert bad.status_code == 400

        # Oppstraumsfeil på /nx/ gir degradert 200 HTML med lukke-bru (aldri 500)
        def failing_get(url, **kwargs):
            raise RuntimeError('nx.ifix.no nede')

        monkeypatch.setattr(server_module.httpx, 'get', failing_get)
        r_down = requests.get(f'http://127.0.0.1:{port}/nx/')
        assert r_down.status_code == 200
        assert r_down.headers.get('X-Frame-Options') == 'SAMEORIGIN'
        assert 'kryss-nx-close' in r_down.text
        assert 'Kunne ikkje kontakta Nyttårs-X' in r_down.text
    finally:
        reset_nyttaar_cache()
        srv.shutdown()
        srv.server_close()


def test_nx_proxy_uteler_coop_og_coep_i_produksjon(monkeypatch):
    """I produksjon (utan APPLET_ID) skal / halda COOP/COEP, medan /nx/* uteler dei så of.ifix.no fungerer."""
    reset_nyttaar_cache()
    monkeypatch.delenv('APPLET_ID', raising=False)

    fake_html = (
        '<!doctype html><html><head></head><body>'
        '<a href="/" class="back-link">✕</a>'
        '</body></html>'
    ).encode('utf-8')
    fake_js = b'export const ok = true;'

    def fake_get(url, **kwargs):
        resp = MagicMock()
        resp.status_code = 200
        if url.endswith('/js/nyttaar-easter-egg.js'):
            resp.content = fake_js
            resp.headers = {'Content-Type': 'application/javascript; charset=utf-8'}
        else:
            resp.content = fake_html
            resp.headers = {'Content-Type': 'text/html; charset=utf-8'}
        return resp

    monkeypatch.setattr(server_module.httpx, 'get', fake_get)

    srv, port = start_server()
    try:
        # / skal halda på COOP + COEP for SharedArrayBuffer / Whisper WASM
        r_root = requests.get(f'http://127.0.0.1:{port}/')
        assert r_root.status_code == 200
        assert r_root.headers.get('Cross-Origin-Opener-Policy') == 'same-origin'
        assert r_root.headers.get('Cross-Origin-Embedder-Policy') == 'credentialless'

        # /nx/, statiske /nx/-ressursar og /nx/sw.js må ikkje ha COOP/COEP
        for path in ('/nx/', '/nyttaar', '/nx/js/nyttaar-easter-egg.js', '/nx/sw.js'):
            r_nx = requests.get(f'http://127.0.0.1:{port}{path}')
            assert r_nx.status_code == 200
            assert 'Cross-Origin-Opener-Policy' not in r_nx.headers
            assert 'Cross-Origin-Embedder-Policy' not in r_nx.headers

        r_nx_html = requests.get(f'http://127.0.0.1:{port}/nx/')
        assert 'resolveReturnHref' in r_nx_html.text
        assert 'hasKryssParent' in r_nx_html.text
        assert 'env(safe-area-inset-top' in r_nx_html.text
        assert 'nyttaar_region_onboarded_v1' in r_nx_html.text
    finally:
        reset_nyttaar_cache()
        srv.shutdown()
        srv.server_close()


def test_nx_push_sw_serveres_lokalt_med_eige_scope(monkeypatch):
    """/nx/sw.js skal servera Kryss sin isolerte push-SW med Service-Worker-Allowed: /nx/."""
    def fail_if_called(*args, **kwargs):
        raise AssertionError('Skal ikkje kontakta oppstraums for /nx/sw.js')

    monkeypatch.setattr(server_module.httpx, 'get', fail_if_called)
    srv, port = start_server()
    try:
        r = requests.get(f'http://127.0.0.1:{port}/nx/sw.js')
        assert r.status_code == 200
        assert 'javascript' in (r.headers.get('Content-Type') or '').lower()
        assert r.headers.get('Service-Worker-Allowed') == '/nx/'
        assert 'no-store' in (r.headers.get('Cache-Control') or '')
        assert 'kryss-nx-push' in r.text
    finally:
        srv.shutdown()
        srv.server_close()


def test_nyttaar_status_og_push_post_proxy(monkeypatch):
    """Status-proxyen cacher i 15s, degraderer til 200 ved feil, og videresender push-POST."""
    reset_nyttaar_cache()
    monkeypatch.setattr(server_module, 'NYTTAAR_UPSTREAM_URL', 'https://nx.ifix.no')

    fake_payload = {
        'active': True,
        'duel': {'midthordland': 85, 'resten': 73, 'diff': 12, 'leader': 'Midthordland'},
    }
    mock_get = MagicMock()
    mock_get.status_code = 200
    mock_get.json.return_value = fake_payload
    mock_get.content = b'{"publicKey":"TEST_VAPID_KEY"}'
    mock_get.headers = {'Content-Type': 'application/json'}

    get_calls = []

    def fake_get(url, **kwargs):
        get_calls.append(url)
        return mock_get

    post_calls = []

    def fake_post(url, **kwargs):
        post_calls.append((url, kwargs.get('content')))
        resp = MagicMock()
        resp.status_code = 200
        resp.content = b'{"ok":true}'
        resp.headers = {'Content-Type': 'application/json'}
        return resp

    monkeypatch.setattr(server_module.httpx, 'get', fake_get)
    monkeypatch.setattr(server_module.httpx, 'post', fake_post)

    srv, port = start_server()
    try:
        r1 = requests.get(f'http://127.0.0.1:{port}/api/nyttars-x/status')
        assert r1.status_code == 200
        assert r1.json() == fake_payload

        # Andre kall innan TTL treffer minnecachen
        r2 = requests.get(f'http://127.0.0.1:{port}/api/nyttaar-status')
        assert r2.status_code == 200
        assert r2.json() == fake_payload
        assert len(get_calls) == 1

        # Push-nøkkel videresendast
        r_key = requests.get(f'http://127.0.0.1:{port}/api/nyttars-x/push/key')
        assert r_key.status_code == 200
        assert r_key.json() == {'publicKey': 'TEST_VAPID_KEY'}

        # Push-subscribe POST videresendast
        r_sub = requests.post(
            f'http://127.0.0.1:{port}/api/nyttars-x/push/subscribe',
            json={'subscription': {'endpoint': 'https://push.example/1'}, 'region': 'Midthordland'},
        )
        assert r_sub.status_code == 200
        assert r_sub.json() == {'ok': True}
        assert post_calls[0][0] == 'https://nx.ifix.no/api/nyttars-x/push/subscribe'

        # For stor POST-body vert avvist med 413
        r_big = requests.post(
            f'http://127.0.0.1:{port}/api/nyttars-x/push/subscribe',
            data=b'x' * (70 * 1024),
            headers={'Content-Type': 'application/json'},
        )
        assert r_big.status_code == 413

        # Ved oppstraumsfeil og tom cache: degradert 200 med active=False
        reset_nyttaar_cache()

        def failing_get(url, **kwargs):
            raise RuntimeError('nx.ifix.no utilgjengeleg')

        monkeypatch.setattr(server_module.httpx, 'get', failing_get)
        r_err = requests.get(f'http://127.0.0.1:{port}/api/nyttars-x/status')
        assert r_err.status_code == 200
        assert r_err.json() == {'active': False}
    finally:
        reset_nyttaar_cache()
        srv.shutdown()
        srv.server_close()
