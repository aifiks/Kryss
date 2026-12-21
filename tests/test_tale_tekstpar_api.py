"""API-testar for /api/tale-tekstpar (autentisering, ETag/304, konfliktar, tombstones, rate-limit)."""

from datetime import datetime, timedelta, timezone
from http.server import ThreadingHTTPServer
import threading
from unittest.mock import Mock

import pytest
import requests

import server
from src.arbeidsliste_store import ArbeidslisteLager
from src.tale_tekstpar_store import TaleTekstparLager


ARB_STI = '/api/arbeidsliste-overforing'
TALE_STI = '/api/tale-tekstpar'


@pytest.fixture
def api(tmp_path, monkeypatch):
    db_path = tmp_path / 'stats.db'
    arb_lager = ArbeidslisteLager(db_path)
    arb_lager.init_db()
    tale_lager = TaleTekstparLager(db_path)
    tale_lager.init_db()

    monkeypatch.setattr(server, '_arbeidsliste_lager', arb_lager)
    monkeypatch.setattr(server, '_tale_tekstpar_lager', tale_lager)
    monkeypatch.setattr(server, '_arbeidsliste_aktiv', True)
    for treff in (
        server._ao_login_hits,
        server._arbeidsliste_ip_hits,
        server._arbeidsliste_skrive_hits,
        server._tale_tekstpar_ip_hits,
        server._tale_tekstpar_user_hour_hits,
        server._tale_tekstpar_user_day_hits,
        server._tale_tekstpar_write_hour_hits,
        server._tale_tekstpar_write_day_hits,
    ):
        treff.clear()

    login = Mock(side_effect=lambda bruker, *args, **kwargs: {
        'authCookie': f'mock:{bruker}', 'loginToken': 'mock-token', 'userId': 'u',
    })
    profil = Mock(side_effect=lambda cookie, **_: ('ao:1', 'A') if cookie == 'mock:A' else (('ao:2', 'B') if cookie == 'mock:B' else None))
    monkeypatch.setattr(server, 'login_to_ao', login)
    monkeypatch.setattr(server, 'hent_ao_konto', profil)

    with ThreadingHTTPServer(('127.0.0.1', 0), server.Handler) as tjeneste:
        tråd = threading.Thread(target=tjeneste.serve_forever, daemon=True)
        tråd.start()
        try:
            base = f'http://127.0.0.1:{tjeneste.server_port}'
            yield base, tale_lager, arb_lager, profil
        finally:
            tjeneste.shutdown()
            tråd.join()


def _logg_inn(base, navn):
    svar = requests.post(
        base + ARB_STI + '/innlogging',
        json={'username': navn, 'password': 'testpassord'},
        timeout=5,
    )
    assert svar.ok
    sesjon = svar.json()['sesjon']
    return {'Authorization': f"Bearer {sesjon['token']}"}, sesjon


def test_autentisering_brukarisolasjon_og_kryssopprinnelse(api):
    base, _, arb_lager, _ = api
    url = base + TALE_STI

    # Manglande eller ugyldig token -> 401
    assert requests.get(url, timeout=5).status_code == 401
    assert requests.get(url, headers={'Authorization': 'Bearer ugyldig-token'}, timeout=5).status_code == 401
    assert requests.post(url + '/sync', json={'changes': []}, timeout=5).status_code == 401
    assert requests.post(url + '/slett-alle', json={}, timeout=5).status_code == 401
    assert requests.delete(url, timeout=5).status_code == 401

    # Kryssopprinnelse avvist med 403, OPTIONS med 405
    fremmed = {'Origin': 'https://ond.example'}
    assert requests.options(url, headers=fremmed, timeout=5).status_code == 405
    assert requests.get(url, headers=fremmed, timeout=5).status_code == 403
    assert requests.post(url + '/sync', headers=fremmed, json={'changes': []}, timeout=5).status_code == 403

    # Logg inn brukar A og B
    h_a, _ = _logg_inn(base, 'A')
    h_b, _ = _logg_inn(base, 'B')

    # Brukar A synkroniserer eit tekstpar
    svar_a = requests.post(
        url + '/sync',
        headers=h_a,
        json={'changes': [{'rawNormalized': 'harde ørn', 'speciesName': 'Havørn', 'taxonGroup': '8'}]},
        timeout=5,
    )
    assert svar_a.status_code == 200
    assert svar_a.headers['Cache-Control'] == 'no-store'
    assert 'Access-Control-Allow-Origin' not in svar_a.headers

    # Brukar B kan ikkje sjå eller sletta A sine data sjølv med forfalska hovud/felt
    falsk_b = {**h_b, 'X-AO-Username': 'A', 'X-AO-User-Id': '1'}
    svar_b = requests.get(url, headers=falsk_b, timeout=5)
    assert svar_b.status_code == 200
    assert svar_b.json()['pairs'] == []

    # Utløpt sesjon -> 401
    with arb_lager._tilkobling() as conn:
        conn.execute('UPDATE arbeidsliste_sesjoner SET utloper_ts = 0')
    assert requests.get(url, headers=h_a, timeout=5).status_code == 401


def test_stille_sesjon_frå_eksisterande_ao2_innlogging(api):
    base, _, _, profil = api
    url = base + TALE_STI

    # Manglande AO2-felt -> 401
    assert requests.post(url + '/sesjon', json={}, timeout=5).status_code == 401
    # Ugyldig authCookie -> 401
    assert requests.post(url + '/sesjon', json={'loginToken': 'tok', 'authCookie': 'mock:ukjent'}, timeout=5).status_code == 401

    # Gyldig AO2-cookie -> serveren verifiserer mot hent_ao_konto og utsteder Bearer-sesjon
    svar = requests.post(
        url + '/sesjon',
        json={'loginToken': 'tok', 'authCookie': 'mock:A'},
        timeout=5,
    )
    assert svar.status_code == 200
    sesjon = svar.json()['sesjon']
    assert sesjon['eier'] == 'ao:1'
    assert sesjon['token']
    assert profil.called

    # Tokenet fungerer direkte mot /api/tale-tekstpar
    hent = requests.get(url, headers={'Authorization': f"Bearer {sesjon['token']}"}, timeout=5)
    assert hent.status_code == 200


def test_to_einingar_etag_304_konflikt_tombstone_og_slett_alle(api):
    base, _, _, _ = api
    url = base + TALE_STI
    eining1, _ = _logg_inn(base, 'A')
    eining2, _ = _logg_inn(base, 'A')

    na_dt = datetime.now(timezone.utc)
    t1 = (na_dt - timedelta(minutes=10)).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    t2 = (na_dt - timedelta(minutes=5)).strftime('%Y-%m-%dT%H:%M:%S.000Z')

    # Ugyldig HTML-par i batch blir avvist med 400
    p_bad = requests.post(
        url + '/sync',
        headers=eining1,
        json={'changes': [{'rawNormalized': '<img src=x>', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': t1}]},
        timeout=5,
    )
    assert p_bad.status_code == 400
    assert p_bad.json()['errorCode'] == 'invalid_characters'

    # Eining 1 pushar to gyldige par (usortert + doble mellomrom) -> serveren normaliserer og sorterer alfabetisk
    p1 = requests.post(
        url + '/sync',
        headers=eining1,
        json={
            'changes': [
                {'rawNormalized': '  Kroke  ', 'speciesName': 'Kråke', 'taxonGroup': '8', 'updatedAt': t1},
                {'rawNormalized': 'Harde   ørn', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': t1},
            ],
        },
        timeout=5,
    )
    assert p1.status_code == 200
    body1 = p1.json()
    assert [p['rawNormalized'] for p in body1['pairs']] == ['harde ørn', 'kroke']
    etag1 = p1.headers['ETag']
    assert etag1

    # Eining 2 hentar lista og får same ETag
    g1 = requests.get(url, headers=eining2, timeout=5)
    assert g1.status_code == 200
    assert g1.headers['ETag'] == etag1
    assert [p['rawNormalized'] for p in g1.json()['pairs']] == ['harde ørn', 'kroke']

    # Eining 2 hentar att med If-None-Match -> 304 Not Modified
    g304 = requests.get(url, headers={**eining2, 'If-None-Match': etag1}, timeout=5)
    assert g304.status_code == 304
    assert g304.headers['ETag'] == etag1

    # Eining 2 slettar «kroke» med tombstone ved t2, og lastar samstundes opp eit
    # eldre lokalt par (frå 7 dagar før) slik som på ein ny eining (t.d. iPad)
    t_gammal = (na_dt - timedelta(days=7)).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    p2 = requests.post(
        url + '/sync',
        headers=eining2,
        json={
            'changes': [
                {'rawNormalized': 'kroke', 'speciesName': 'Kråke', 'taxonGroup': '8', 'updatedAt': t2, 'deletedAt': t2},
                {'rawNormalized': 'ipad par', 'speciesName': 'Tjeld', 'taxonGroup': '8', 'updatedAt': t_gammal},
            ],
        },
        timeout=5,
    )
    assert p2.status_code == 200
    etag2 = p2.headers['ETag']
    assert etag2 != etag1

    # Eining 1 hentar med ?since=serverTime frå førre synk og gammal ETag ->
    # får 200 med både tombstonen og det eldre paret frå eining 2
    delta = requests.get(
        url,
        params={'since': body1['serverTime']},
        headers={**eining1, 'If-None-Match': etag1},
        timeout=5,
    )
    assert delta.status_code == 200
    delta_par = delta.json()['pairs']
    assert [p['rawNormalized'] for p in delta_par] == ['ipad par', 'kroke']
    assert delta_par[0]['deletedAt'] is None
    assert delta_par[1]['deletedAt'] == t2

    # Slett alt frå serveren
    slett = requests.post(url + '/slett-alle', headers=eining1, json={}, timeout=5)
    assert slett.status_code == 200
    assert slett.json()['deletedCount'] == 3
    assert requests.get(url, headers=eining2, timeout=5).json()['pairs'] == []

    # DELETE /api/tale-tekstpar fungerer òg
    requests.post(
        url + '/sync',
        headers=eining1,
        json={'changes': [{'rawNormalized': 'harde ørn', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': t2}]},
        timeout=5,
    )
    slett2 = requests.delete(url, headers=eining1, timeout=5)
    assert slett2.status_code == 200
    assert slett2.json()['deletedCount'] == 1


def test_rate_limiting_og_body_grense(api, monkeypatch):
    base, _, _, _ = api
    url = base + TALE_STI
    h_a, _ = _logg_inn(base, 'A')

    # Body over 256 KB -> 413 Payload Too Large (avvist på Content-Length før lesing)
    import http.client
    from urllib.parse import urlparse
    parsed = urlparse(url + '/sync')
    conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
    try:
        conn.putrequest('POST', parsed.path)
        conn.putheader('Authorization', h_a['Authorization'])
        conn.putheader('Content-Type', 'application/json')
        conn.putheader('Content-Length', str(300_000))
        conn.endheaders()
        resp_stor = conn.getresponse()
        assert resp_stor.status == 413
    finally:
        conn.close()

    # Test per-brukar skrive-grense (time) -> 429 med Retry-After
    monkeypatch.setattr(server, 'TALE_TEKSTPAR_USER_WRITE_MAX_PER_HOUR', 2)
    monkeypatch.setattr(server, 'TALE_TEKSTPAR_USER_SYNC_MAX_PER_HOUR', 100)
    monkeypatch.setattr(server, 'TALE_TEKSTPAR_IP_MAX_PER_HOUR', 100)

    for i in range(2):
        r = requests.post(
            url + '/sync',
            headers=h_a,
            json={'changes': [{'rawNormalized': f'par {i}', 'speciesName': 'Havørn', 'taxonGroup': '8'}]},
            timeout=5,
        )
        assert r.status_code == 200

    r_limit = requests.post(
        url + '/sync',
        headers=h_a,
        json={'changes': [{'rawNormalized': 'par 3', 'speciesName': 'Havørn', 'taxonGroup': '8'}]},
        timeout=5,
    )
    assert r_limit.status_code == 429
    assert int(r_limit.headers['Retry-After']) >= 1
    assert r_limit.json()['errorCode'] == 'rate_limited'

    # Test IP-rate-limit på GET
    server._tale_tekstpar_ip_hits.clear()
    monkeypatch.setattr(server, 'TALE_TEKSTPAR_IP_MAX_PER_HOUR', 1)
    assert requests.get(url, headers=h_a, timeout=5).status_code == 200
    r_ip = requests.get(url, headers=h_a, timeout=5)
    assert r_ip.status_code == 429
    assert int(r_ip.headers['Retry-After']) >= 1
