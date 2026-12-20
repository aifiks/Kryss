"""Testar for automatisk importmap og ressurs-versjonering i server.py."""
import json
import os
import re
import shutil
import sys
import threading
import time
from http.server import HTTPServer

import requests

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

import server as server_module
from server import Handler


def _start_server():
    srv = HTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    time.sleep(0.02)
    return srv, srv.server_address[1]


def _extract_importmap(html):
    match = re.search(
        r'<script\b[^>]*type=["\']importmap["\'][^>]*>(.*?)</script>',
        html,
        re.IGNORECASE | re.DOTALL,
    )
    assert match is not None, 'Manglar <script type="importmap"> i HTML-svaret'
    head_close = re.search(r'</head>', html, re.IGNORECASE)
    assert head_close is not None
    assert match.end() < head_close.start(), 'importmap må liggja før </head>'
    return json.loads(match.group(1))


def test_html_sider_har_i18n_importmap_med_gjeldande_versjon(monkeypatch):
    monkeypatch.setattr(server_module, 'APP_NAME_SUFFIX', '')
    versjon = server_module._les_app_versjon()
    assert versjon

    srv, port = _start_server()
    try:
        for path in ('/', '/arter.html', '/mine-arter.html', '/settings.html', '/map.html'):
            resp = requests.get(f'http://127.0.0.1:{port}{path}', timeout=5)
            assert resp.status_code == 200
            assert 'no-cache' in resp.headers.get('Cache-Control', '')

            data = _extract_importmap(resp.text)
            imports = data.get('imports', {})
            assert imports.get('/js/i18n.js') == f'/js/i18n.js?v={versjon}'
            assert imports.get('/js/i18n.js?v=v1.75.5') == f'/js/i18n.js?v={versjon}'
            assert imports.get('/js/i18n.js?v=v1.75.27') == f'/js/i18n.js?v={versjon}'
            assert imports.get('/js/i18n.js?v=v1.60.30') == f'/js/i18n.js?v={versjon}'
            assert imports.get('/js/i18n.js?v=0.15.1') == f'/js/i18n.js?v={versjon}'
            assert imports.get('/js/i18n/nb.js') == f'/js/i18n/nb.js?v={versjon}'
            assert imports.get('/js/i18n/nn.js') == f'/js/i18n/nn.js?v={versjon}'
            assert imports.get('/js/storage.js') == f'/js/storage.js?v={versjon}'
            if path == '/map.html':
                assert f'/js/map.js?v={versjon}' in resp.text
            else:
                assert f'style.css?v={versjon}' in resp.text

        css_resp = requests.get(f'http://127.0.0.1:{port}/style.css', timeout=5)
        assert css_resp.status_code == 200
        assert f"css/1-tokens.css?v={versjon}" in css_resp.text
        assert f"css/8-felt-layout.css?v={versjon}" in css_resp.text
    finally:
        srv.shutdown()


def test_staging_index_held_pa_merking_og_far_importmap(monkeypatch):
    monkeypatch.setattr(server_module, 'APP_NAME_SUFFIX', '-S')
    versjon = server_module._les_app_versjon()
    srv, port = _start_server()
    try:
        resp = requests.get(f'http://127.0.0.1:{port}/', timeout=5)
        assert resp.status_code == 200
        assert 'name="apple-mobile-web-app-title" content="Kryss-S"' in resp.text
        assert 'href="/apple-touch-icon-staging.png"' in resp.text
        data = _extract_importmap(resp.text)
        assert data['imports']['/js/i18n.js?v=v1.75.5'] == f'/js/i18n.js?v={versjon}'
    finally:
        srv.shutdown()


def test_importmap_oppdaterer_seg_automatisk_nar_version_js_endrast(tmp_path, monkeypatch):
    pub_kopi = tmp_path / 'public'
    js_kopi = pub_kopi / 'js'
    i18n_kopi = js_kopi / 'i18n'
    i18n_kopi.mkdir(parents=True)

    shutil.copy2(os.path.join(REPO_ROOT, 'public', 'index.html'), pub_kopi / 'index.html')
    shutil.copy2(os.path.join(REPO_ROOT, 'public', 'js', 'i18n.js'), js_kopi / 'i18n.js')
    (pub_kopi / 'ekstra.html').write_text(
        '<!doctype html><html><head><title>Test</title>'
        '<link rel="stylesheet" href="style.css" />'
        '<script type="module" src="/js/main.js"></script></head>'
        '<body><script type="module">import { t } from "./js/i18n.js?v=0.17.1";</script></body></html>',
        encoding='utf-8',
    )
    (js_kopi / 'version.js').write_text("export const VERSION = '0.99.0';\nexport const APP_VERSION = VERSION;\n", encoding='utf-8')
    (js_kopi / 'storage.js').write_text('export const x = 1;\n', encoding='utf-8')
    (i18n_kopi / 'nb.js').write_text('export default {};\n', encoding='utf-8')
    (i18n_kopi / 'nn.js').write_text('export default {};\n', encoding='utf-8')

    monkeypatch.setattr(server_module, 'PUBLIC_DIR', str(pub_kopi))
    monkeypatch.setattr(server_module, 'APP_NAME_SUFFIX', '')

    srv, port = _start_server()
    try:
        resp = requests.get(f'http://127.0.0.1:{port}/ekstra.html', timeout=5)
        assert resp.status_code == 200
        assert 'href="style.css?v=0.99.0"' in resp.text
        assert 'src="/js/main.js?v=0.99.0"' in resp.text
        imports = _extract_importmap(resp.text)['imports']
        assert imports['/js/i18n.js?v=0.17.1'] == '/js/i18n.js?v=0.99.0'
        assert imports['/js/i18n.js?v=v1.75.5'] == '/js/i18n.js?v=0.99.0'
        assert imports['/js/i18n/nb.js'] == '/js/i18n/nb.js?v=0.99.0'
        assert imports['/js/i18n/nn.js'] == '/js/i18n/nn.js?v=0.99.0'
        assert imports['/js/storage.js'] == '/js/storage.js?v=0.99.0'

        # Manglande HTML-sti under /public/ skal framleis gi 404
        r404 = requests.get(f'http://127.0.0.1:{port}/public/finnes-ikke.html', timeout=5)
        assert r404.status_code == 404
    finally:
        srv.shutdown()
