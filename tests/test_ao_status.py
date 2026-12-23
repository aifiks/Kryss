"""AO-status (gult banner): nede = 5xx eller ingen forbindelse, mellomlagret per server."""

import httpx

from src import ao_status


class _R:
    def __init__(self, status):
        self.status_code = status


def _nullstill():
    ao_status._cache.update({'ts': 0.0, 'svar': None})


def test_502_er_nede(monkeypatch):
    _nullstill()
    monkeypatch.setattr(httpx, 'get', lambda *a, **k: _R(502))
    assert ao_status.hent_status(1000)['nede'] is True


def test_200_og_404_er_oppe(monkeypatch):
    for kode in (200, 404):
        _nullstill()
        monkeypatch.setattr(httpx, 'get', lambda *a, kode=kode, **k: _R(kode))
        assert ao_status.hent_status(1000)['nede'] is False


def test_timeout_er_nede(monkeypatch):
    _nullstill()

    def feil(*a, **k):
        raise httpx.ConnectTimeout('treg')
    monkeypatch.setattr(httpx, 'get', feil)
    assert ao_status.hent_status(1000)['nede'] is True


def test_mellomlagres_kortere_naar_nede(monkeypatch):
    _nullstill()
    kall = []
    monkeypatch.setattr(httpx, 'get', lambda *a, **k: kall.append(1) or _R(502))
    ao_status.hent_status(1000)
    ao_status.hent_status(1010)
    assert len(kall) == 1
    ao_status.hent_status(1000 + ao_status.STATUS_TTL_NEDE + 1)
    assert len(kall) == 2


def test_mellomlagres_lenge_naar_oppe(monkeypatch):
    _nullstill()
    kall = []
    monkeypatch.setattr(httpx, 'get', lambda *a, **k: kall.append(1) or _R(200))
    ao_status.hent_status(1000)
    ao_status.hent_status(1030)
    assert len(kall) == 1
    ao_status.hent_status(1000 + ao_status.STATUS_TTL + 1)
    assert len(kall) == 2


def test_sjekker_ao3_url(monkeypatch):
    _nullstill()
    kall = []
    monkeypatch.setattr(httpx, 'get', lambda url, *a, **k: kall.append(url) or _R(200))
    ao_status.hent_status(1000)
    assert kall == ['https://mobil.artsobservasjoner.no/']


def test_samla_status_skil_mellom_ao3_oppe_og_ao2_nede(monkeypatch):
    _nullstill()
    ao_status._ao2_cache.update({'ts': 0.0, 'svar': None})

    def fake_get(url, *a, **k):
        if 'mobil.' in url:
            return _R(200)
        return _R(502)

    monkeypatch.setattr(httpx, 'get', fake_get)
    res = ao_status.hent_samla_status(2000)
    assert res['nede'] is False
    assert res['ao3Nede'] is False
    assert res['ao2Nede'] is True
    assert res['ao2Status'] == 502


def test_marker_ao2_nede_oppdaterer_cache_passivt(monkeypatch):
    ao_status._ao2_cache.update({'ts': 0.0, 'svar': None})
    kall = []
    monkeypatch.setattr(httpx, 'get', lambda url, *a, **k: kall.append(url) or _R(200))
    ao_status.marker_ao2_nede(502, naa=3000)
    res = ao_status.hent_ao2_status(3010)
    assert res['nede'] is True
    assert res['status'] == 502
    assert kall == []

