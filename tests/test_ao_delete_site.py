import httpx
import pytest

from src import ao3_api, ao_delete_site


class _FakeClient:
    def __init__(self, handler):
        self._handler = handler

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def post(self, url, json=None, headers=None):
        return self._handler(url, json, headers)


def test_slett_privat_lokalitet_krev_ao2_og_ao3():
    res = ao_delete_site.slett_privat_lokalitet(None, None, 3681451, {'s': 'ok'}, 17)
    assert res['ok'] is False
    assert res['requiresAo2'] is True

    res2 = ao_delete_site.slett_privat_lokalitet('tok', 'auth', 3681451, None, None)
    assert res2['ok'] is False
    assert res2['requiresAo3'] is True

    res3 = ao_delete_site.slett_privat_lokalitet('tok', 'auth', 'abc', {'s': 'ok'}, 17)
    assert res3['ok'] is False


def test_slett_privat_lokalitet_nektar_ikkje_tom_eller_framand(monkeypatch):
    kall = []

    monkeypatch.setattr(ao3_api, 'hent_ao3_private_lokaliteter', lambda c: {
        'sites': [{'id': 3681451, 'name': 'Tom'}], 'via': 'ao3',
    })
    monkeypatch.setattr(ao3_api, 'hent_ao3_funn_pa_lokalitet', lambda c, u, s, page=1, page_size=1: {
        'sightings': [], 'total': 5, 'via': 'ao3',
    })
    monkeypatch.setattr(ao_delete_site.httpx, 'Client', lambda **kw: _FakeClient(lambda *a: kall.append(a)))

    # Har 5 funn -> skal ikkje sletta
    r1 = ao_delete_site.slett_privat_lokalitet('tok', 'auth', 3681451, {'s': 'ok'}, 17)
    assert r1['ok'] is False
    assert r1['notEmpty'] is True
    assert kall == []

    # Ikkje eigd av brukaren -> skal ikkje sletta
    r2 = ao_delete_site.slett_privat_lokalitet('tok', 'auth', 9999999, {'s': 'ok'}, 17)
    assert r2['ok'] is False
    assert kall == []


def test_slett_privat_lokalitet_sender_delete_site_naar_tom(monkeypatch):
    sendt = []

    monkeypatch.setattr(ao3_api, 'hent_ao3_private_lokaliteter', lambda c: {
        'sites': [{'id': 3681451, 'name': 'Testtom'}], 'via': 'ao3',
    })
    monkeypatch.setattr(ao3_api, 'hent_ao3_funn_pa_lokalitet', lambda c, u, s, page=1, page_size=1: {
        'sightings': [], 'total': 0, 'via': 'ao3',
    })

    def handler(url, body, headers):
        sendt.append((url, body, headers))
        req = httpx.Request('POST', url, json=body, headers=headers)
        return httpx.Response(200, request=req, content=b'')

    monkeypatch.setattr(ao_delete_site.httpx, 'Client', lambda **kw: _FakeClient(handler))

    res = ao_delete_site.slett_privat_lokalitet('tok', 'auth', 3681451, {'s': 'ok'}, 17)
    assert res == {'ok': True, 'siteId': 3681451}
    assert len(sendt) == 1
    url, body, headers = sendt[0]
    assert url == 'https://www.artsobservasjoner.no/Site/DeleteSite'
    assert body == {'siteId': '3681451'}
    assert headers['X-Requested-With'] == 'XMLHttpRequest'
    assert headers['Referer'] == 'https://www.artsobservasjoner.no/Site/Site'


def test_slett_privat_lokalitet_handterer_utlopt_ao2(monkeypatch):
    monkeypatch.setattr(ao3_api, 'hent_ao3_private_lokaliteter', lambda c: {
        'sites': [{'id': 3681451, 'name': 'Testtom'}], 'via': 'ao3',
    })
    monkeypatch.setattr(ao3_api, 'hent_ao3_funn_pa_lokalitet', lambda c, u, s, page=1, page_size=1: {
        'sightings': [], 'total': 0, 'via': 'ao3',
    })

    def handler(url, body, headers):
        req = httpx.Request('POST', url, json=body, headers=headers)
        return httpx.Response(200, request=req, headers={'REQUIRES_AUTH': '1'}, content=b'')

    monkeypatch.setattr(ao_delete_site.httpx, 'Client', lambda **kw: _FakeClient(handler))

    res = ao_delete_site.slett_privat_lokalitet('tok', 'auth', 3681451, {'s': 'ok'}, 17)
    assert res['ok'] is False
    assert res['needsLogin'] is True
    assert res['requiresAo2'] is True


def test_slett_privat_lokalitet_melder_ao2_nede_ved_502(monkeypatch):
    from src import ao_status
    ao_status._ao2_cache.update({'ts': 0.0, 'svar': None})
    monkeypatch.setattr(ao3_api, 'hent_ao3_private_lokaliteter', lambda c: {
        'sites': [{'id': 3681451, 'name': 'Testtom'}], 'via': 'ao3',
    })
    monkeypatch.setattr(ao3_api, 'hent_ao3_funn_pa_lokalitet', lambda c, u, s, page=1, page_size=1: {
        'sightings': [], 'total': 0, 'via': 'ao3',
    })

    def handler(url, body, headers):
        req = httpx.Request('POST', url, json=body, headers=headers)
        return httpx.Response(502, request=req, content=b'Bad Gateway')

    monkeypatch.setattr(ao_delete_site.httpx, 'Client', lambda **kw: _FakeClient(handler))

    res = ao_delete_site.slett_privat_lokalitet('tok', 'auth', 3681451, {'s': 'ok'}, 17)
    assert res['ok'] is False
    assert res['ao2Unavailable'] is True
    assert 'AO2' in res['error']
    assert ao_status._ao2_cache['svar']['nede'] is True

