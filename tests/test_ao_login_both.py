import json
import threading
import time
import urllib.request
from http.server import ThreadingHTTPServer

import server


def _start_test_server():
    srv = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv


def _post_login(port, payload):
    data = json.dumps(payload).encode('utf-8')
    req = urllib.request.Request(
        f'http://127.0.0.1:{port}/api/ao-login',
        data=data,
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.status, json.loads(resp.read().decode('utf-8'))


def test_ao_login_include_ao2_slar_saman_begge(monkeypatch):
    monkeypatch.setattr(server, '_ao_login_hits', {})
    monkeypatch.setattr(
        server,
        'logg_inn_pa_ao3',
        lambda *a, **kw: {'success': True, 'via': 'ao3', 'ao3Cookies': {'s': '1'}, 'ao3UserId': 42},
    )
    monkeypatch.setattr(
        server,
        'login_to_ao',
        lambda *a, **kw: {'authCookie': 'ao2-cookie', 'loginToken': 'ao2-token', 'userId': '99'},
    )
    srv = _start_test_server()
    try:
        status, body = _post_login(
            srv.server_port,
            {'username': 'test@example.org', 'password': 'secret', 'allowAo3': True, 'includeAo2': True},
        )
        assert status == 200
        assert body['success'] is True
        assert body['via'] == 'ao3'
        assert body['ao3Cookies'] == {'s': '1'}
        assert body['ao3UserId'] == 42
        assert body['authCookie'] == 'ao2-cookie'
        assert body['loginToken'] == 'ao2-token'
        assert body['userId'] == '99'
    finally:
        srv.shutdown()
        srv.server_close()


def test_ao_login_include_ao2_tolerar_at_ao2_er_nede(monkeypatch):
    monkeypatch.setattr(server, '_ao_login_hits', {})
    monkeypatch.setattr(
        server,
        'logg_inn_pa_ao3',
        lambda *a, **kw: {'success': True, 'via': 'ao3', 'ao3Cookies': {'s': '1'}, 'ao3UserId': 42},
    )

    def ao2_nede(*a, **kw):
        raise RuntimeError('AO2 nede')

    monkeypatch.setattr(server, 'login_to_ao', ao2_nede)
    srv = _start_test_server()
    try:
        status, body = _post_login(
            srv.server_port,
            {'username': 'test@example.org', 'password': 'secret', 'allowAo3': True, 'includeAo2': True},
        )
        assert status == 200
        assert body['success'] is True
        assert body['via'] == 'ao3'
        assert body['ao3UserId'] == 42
        assert 'authCookie' not in body
        assert 'loginToken' not in body
    finally:
        srv.shutdown()
        srv.server_close()


def test_ao_login_utan_include_ao2_blokkerer_ikkje(monkeypatch):
    ao2_kall = []
    monkeypatch.setattr(server, '_ao_login_hits', {})
    monkeypatch.setattr(
        server,
        'logg_inn_pa_ao3',
        lambda *a, **kw: {'success': True, 'via': 'ao3', 'ao3Cookies': {'s': '1'}, 'ao3UserId': 42},
    )

    def treg_ao2(*a, **kw):
        ao2_kall.append(1)
        return {'authCookie': 'late', 'loginToken': 'late', 'userId': '99'}

    monkeypatch.setattr(server, 'login_to_ao', treg_ao2)
    srv = _start_test_server()
    try:
        t0 = time.monotonic()
        status, body = _post_login(
            srv.server_port,
            {'username': 'test@example.org', 'password': 'secret', 'allowAo3': True},
        )
        assert status == 200
        assert body == {'success': True, 'via': 'ao3', 'ao3Cookies': {'s': '1'}, 'ao3UserId': 42}
        assert time.monotonic() - t0 < 1.0
        assert ao2_kall == []
    finally:
        srv.shutdown()
        srv.server_close()


def test_ao_login_include_ao2_melder_ao2_unavailable_ved_502(monkeypatch):
    import httpx
    monkeypatch.setattr(server, '_ao_login_hits', {})
    monkeypatch.setattr(
        server,
        'logg_inn_pa_ao3',
        lambda *a, **kw: {'success': True, 'via': 'ao3', 'ao3Cookies': {'s': '1'}, 'ao3UserId': 42},
    )

    def ao2_502(*a, **kw):
        req = httpx.Request('POST', 'https://www.artsobservasjoner.no/LogOn')
        resp = httpx.Response(502, request=req)
        raise httpx.HTTPStatusError('502', request=req, response=resp)

    monkeypatch.setattr(server, 'login_to_ao', ao2_502)
    srv = _start_test_server()
    try:
        status, body = _post_login(
            srv.server_port,
            {'username': 'test@example.org', 'password': 'secret', 'allowAo3': True, 'includeAo2': True},
        )
        assert status == 200
        assert body['success'] is True
        assert body['via'] == 'ao3'
        assert body['ao2Unavailable'] is True
    finally:
        srv.shutdown()
        srv.server_close()

