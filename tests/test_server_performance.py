"""Testar for ytelsesforbetringar i server.py (HTTP/1.1 Keep-Alive, gzip, CSS-samanslåing og immutable cache)."""
import gzip
import http.client
import os
import sys
import threading
import time

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

import server as server_module
from server import Handler, KryssServer


def _start_threaded_server():
    srv = KryssServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    time.sleep(0.02)
    return srv, srv.server_address[1]


def test_kryss_server_stottar_http11_keep_alive_og_gjenbruk_av_tilkopling():
    srv, port = _start_threaded_server()
    versjon = server_module._les_app_versjon()
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        conn.request('GET', f'/style.css?v={versjon}', headers={'Accept-Encoding': 'gzip'})
        r1 = conn.getresponse()
        body1 = r1.read()
        assert r1.status == 200
        assert r1.version == 11
        assert r1.getheader('Content-Encoding') == 'gzip'
        assert 'Accept-Encoding' in (r1.getheader('Vary') or '')
        assert 'immutable' in (r1.getheader('Cache-Control') or '')
        sock_fileno_1 = conn.sock.fileno()

        # Andre førespurnad over same HTTP/1.1 Keep-Alive-tilkopling
        conn.request('GET', f'/js/main.js?v={versjon}', headers={'Accept-Encoding': 'gzip'})
        r2 = conn.getresponse()
        body2 = r2.read()
        assert r2.status == 200
        assert r2.version == 11
        assert r2.getheader('Content-Encoding') == 'gzip'
        assert 'immutable' in (r2.getheader('Cache-Control') or '')
        assert conn.sock.fileno() == sock_fileno_1

        assert len(gzip.decompress(body1)) > len(body1)
        assert len(gzip.decompress(body2)) > len(body2)
    finally:
        conn.close()
        srv.shutdown()
        srv.server_close()


def test_style_css_blir_slatt_saman_utan_import_og_held_versjonerte_kommentarar():
    srv, port = _start_threaded_server()
    versjon = server_module._les_app_versjon()
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        # Uversjonert /style.css skal halda no-cache og ikkje innehalda @import-linjer
        conn.request('GET', '/style.css', headers={'Accept-Encoding': 'gzip'})
        resp = conn.getresponse()
        raw = gzip.decompress(resp.read()).decode('utf-8')
        assert resp.status == 200
        assert 'no-cache' in (resp.getheader('Cache-Control') or '')
        assert 'immutable' not in (resp.getheader('Cache-Control') or '')
        assert '@import' not in raw
        assert f'css/1-tokens.css?v={versjon}' in raw
        assert f'css/8-felt-layout.css?v={versjon}' in raw
        assert '--accent:' in raw or ':root' in raw
    finally:
        conn.close()
        srv.shutdown()
        srv.server_close()


def test_sw_og_html_cache_reglar_samt_breach_vern_mot_gzip_pa_sensitive_endepunkt(monkeypatch):
    monkeypatch.setenv('ADMIN_STI', 'ytelse-admin-sti')
    srv, port = _start_threaded_server()
    versjon = server_module._les_app_versjon()
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    try:
        # /sw.js skal aldri få immutable sjølv med ?v=
        conn.request('GET', f'/sw.js?v={versjon}', headers={'Accept-Encoding': 'gzip'})
        r_sw = conn.getresponse()
        r_sw.read()
        assert r_sw.status == 200
        cc_sw = r_sw.getheader('Cache-Control') or ''
        assert 'no-store' in cc_sw
        assert 'immutable' not in cc_sw

        # HTML-framside blir gzip-komprimert, men held no-cache
        conn.request('GET', '/', headers={'Accept-Encoding': 'gzip'})
        r_idx = conn.getresponse()
        idx_html = gzip.decompress(r_idx.read()).decode('utf-8')
        assert r_idx.status == 200
        assert r_idx.getheader('Content-Encoding') == 'gzip'
        assert 'no-cache' in (r_idx.getheader('Cache-Control') or '')
        assert '<!doctype html>' in idx_html.lower()

        # Admin-side (no-store) skal aldri komprimerast med gzip (BREACH-vern)
        conn.request('GET', '/s/ytelse-admin-sti', headers={'Accept-Encoding': 'gzip'})
        r_adm = conn.getresponse()
        r_adm.read()
        assert r_adm.status == 200
        assert r_adm.getheader('Content-Encoding') is None
        assert r_adm.getheader('Cache-Control') == 'no-store'
    finally:
        conn.close()
        srv.shutdown()
        srv.server_close()
