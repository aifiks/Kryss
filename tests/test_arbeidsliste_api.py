from http.server import ThreadingHTTPServer
import threading
from unittest.mock import Mock

import pytest
import requests

import server
from src import arbeidsliste_auth
from src.arbeidsliste_store import ArbeidslisteLager


STI = '/api/arbeidsliste-overforing'
LISTE = {'schemaVersion': 1, 'observations': [{'species': {'taxonName': 'Tjeld'}, 'count': 2}]}


@pytest.fixture
def api(tmp_path, monkeypatch):
    lager = ArbeidslisteLager(tmp_path / 'stats.db')
    lager.init_db()
    monkeypatch.setattr(server, '_arbeidsliste_lager', lager)
    monkeypatch.setattr(server, '_arbeidsliste_aktiv', True)
    for treff in (server._ao_login_hits, server._arbeidsliste_ip_hits, server._arbeidsliste_skrive_hits):
        treff.clear()
    login = Mock(side_effect=lambda bruker, *args, **kwargs: {
        'authCookie': f'mock:{bruker}', 'loginToken': 'mock-token', 'userId': 'ustabilt-prefiks',
    })
    profil = Mock(side_effect=lambda cookie, **_: ('ao:1', 'A') if cookie == 'mock:A' else ('ao:2', 'B'))
    monkeypatch.setattr(server, 'login_to_ao', login)
    monkeypatch.setattr(server, 'hent_ao_konto', profil)
    with ThreadingHTTPServer(('127.0.0.1', 0), server.Handler) as tjeneste:
        tråd = threading.Thread(target=tjeneste.serve_forever, daemon=True)
        tråd.start()
        try:
            yield f'http://127.0.0.1:{tjeneste.server_port}{STI}', lager, login, profil
        finally:
            tjeneste.shutdown()
            tråd.join()


def logg_inn(url, navn):
    svar = requests.post(url + '/innlogging', json={'username': navn, 'password': 'testpassord'}, timeout=5)
    assert svar.ok
    assert svar.headers['Cache-Control'] == 'no-store'
    assert 'Access-Control-Allow-Origin' not in svar.headers
    sesjon = svar.json()['sesjon']
    return {'Authorization': f"Bearer {sesjon['token']}"}, sesjon


def test_to_enheter_og_separat_konto(api):
    url, _, login, profil = api
    mobil, sesjon = logg_inn(url, 'A')
    mac, samme = logg_inn(url, 'A')
    annen, _ = logg_inn(url, 'B')
    assert sesjon['eier'] == samme['eier']
    assert sesjon['token'] != samme['token']
    assert login.call_count == profil.call_count == 3
    assert login.call_args.kwargs == {'bind_token': False, 'diskret': True}

    lagring = {'liste': LISTE, 'kilde': 'Mobil', 'forsok': '1234567890123456', 'erstatter': None}
    svar = requests.post(url, headers=mobil, json=lagring, timeout=5)
    assert svar.ok
    kopi = svar.json()['kopi']
    assert requests.get(url, headers=mac, timeout=5).json() == {'kopi': kopi}
    hent = {'X-Arbeidsliste-Kopi': kopi['id']}
    svar = requests.get(url + '/innhold', headers={**mac, **hent}, timeout=5)
    assert svar.json() == {'kopi': kopi, 'liste': LISTE}
    assert svar.headers['Cache-Control'] == 'no-store'
    assert 'Access-Control-Allow-Origin' not in svar.headers

    feil_eier = {**annen, **hent, 'X-AO-User-Id': '1', 'X-AO-Username': 'A'}
    assert requests.get(url, headers=feil_eier, timeout=5).json() == {'kopi': None}
    assert requests.get(url + '/innhold', headers=feil_eier, timeout=5).status_code == 404
    assert requests.post(url + '/slett', headers=feil_eier, json={'id': kopi['id']}, timeout=5).status_code == 409
    assert requests.post(url + '/slett', headers=mac, json={'id': kopi['id']}, timeout=5).ok
    assert requests.get(url + '/innhold', headers={**mobil, **hent}, timeout=5).status_code == 404
    assert login.call_count == profil.call_count == 3


def test_sesjon_kan_trekkes_tilbake_og_utloper(api):
    url, lager, *_ = api
    mobil, sesjon = logg_inn(url, 'A')
    assert requests.post(url + '/logg-ut', headers=mobil, timeout=5).ok
    assert requests.get(url, headers=mobil, timeout=5).status_code == 401
    mobil, ny_sesjon = logg_inn(url, 'A')
    with lager._tilkobling() as conn:
        rader = conn.execute('SELECT token_hash FROM arbeidsliste_sesjoner').fetchall()
        assert len(rader) == 1
        assert rader[0]['token_hash'] not in (sesjon['token'], ny_sesjon['token'])
        conn.execute('UPDATE arbeidsliste_sesjoner SET utloper_ts = 0')
    assert requests.get(url, headers=mobil, timeout=5).status_code == 401


def test_ao_innlogging_kan_ikke_oppta_kapasiteten_for_lokal_henting(api):
    url, _, _, _ = api
    mobil, _ = logg_inn(url, 'A')
    kapasitet = server._arbeidsliste_innlogginger
    with kapasitet, kapasitet:
        svar = requests.post(url + '/innlogging', json={'username': 'A', 'password': 'testpassord'}, timeout=5)
        assert svar.status_code == 503
        assert requests.get(url, headers=mobil, timeout=5).json() == {'kopi': None}


def test_kryssopprinnelse_og_bodygrense(api, monkeypatch, caplog):
    url, _, login, _ = api
    fremmed = {'Origin': 'https://annen.example'}
    assert requests.options(url, headers=fremmed, timeout=5).status_code == 405
    assert requests.get(url, headers=fremmed, timeout=5).status_code == 403
    assert requests.post(url + '/innlogging', headers=fremmed, json={}, timeout=5).status_code == 403
    login.assert_not_called()
    assert requests.get(url + '?privat-testverdi', timeout=5).status_code == 401
    assert 'privat-testverdi' not in caplog.text

    mobil, _ = logg_inn(url, 'A')
    monkeypatch.setitem(server._MAX_BODY_PER_PATH, STI, 64)
    svar = requests.post(url, headers=mobil, json={'data': 'a' * 80}, timeout=5)
    assert svar.status_code == 413
    assert svar.headers['Cache-Control'] == 'no-store'
    assert 'Access-Control-Allow-Origin' not in svar.headers


def test_sec_fetch_site_avgjor_foran_omskrevet_host(api):
    """Bak en proxy kan Host være omskrevet, og da lyver Origin-mot-Host-sjekken.

    Bak Cloudflare/proxy kan serveren få eit anna `Host`-hovud medan nettlesaren
    sender `Origin: https://kryss.ifix.no`. Nettlesaren sin eigen
    `Sec-Fetch-Site` veit betre, og kan ikkje setjast av ei framand side.
    """
    url, _, login, _ = api
    bak_proxy = {'Origin': 'https://kryss.ifix.no', 'Sec-Fetch-Site': 'same-origin'}
    assert requests.post(url + '/innlogging', headers=bak_proxy,
                         json={'username': 'A', 'password': 'testpassord'}, timeout=5).ok
    assert login.called

    # En fremmed side når ikke inn selv om den forfalsker Origin til å matche Host.
    vert = url.split('/api/')[0].removeprefix('http://')
    for site in ('cross-site', 'same-site'):
        forfalsket = {'Origin': f'http://{vert}', 'Sec-Fetch-Site': site}
        assert requests.get(url, headers=forfalsket, timeout=5).status_code == 403


def test_brukerbeskjed_ved_ao_feil_og_lagerfeil(api, monkeypatch):
    url, lager, _, profil = api
    profil.side_effect = None
    profil.return_value = None
    svar = requests.post(url + '/innlogging', json={'username': 'A', 'password': 'testpassord'}, timeout=5)
    assert svar.status_code == 200
    assert 'sesjon' not in svar.json()
    profil.return_value = ('ao:1', 'A')
    mobil, _ = logg_inn(url, 'A')
    monkeypatch.setattr(lager, 'db_path', lager.db_path.parent / 'mangler' / 'stats.db')
    svar = requests.get(url, headers=mobil, timeout=5)
    assert svar.status_code == 503
    assert str(lager.db_path) not in svar.text


def test_publisering_krever_innhentet_listes_ao_konto(api):
    url, _, login, profil = api
    ao_login = url.removesuffix(STI) + '/api/ao-login'
    valg = {'username': 'B', 'password': 'testpassord', 'arbeidslisteEier': 'ao:1'}
    assert requests.post(ao_login, json=valg, timeout=5).status_code == 403
    valg['username'] = 'A'
    assert requests.post(ao_login, json=valg, timeout=5).json()['success']
    assert login.call_count == profil.call_count == 2


def test_verifisert_profil_leser_konto_fra_skjema(monkeypatch):
    profil_html = ('<ul id="usernavigation" data-useralias="testprofil"></ul>'
                   '<input name="EditUser.User.Id" type="hidden" value="71">')
    svar = Mock(status_code=200, text=profil_html)
    get = Mock(return_value=svar)
    monkeypatch.setattr(arbeidsliste_auth.httpx, 'get', get)
    assert arbeidsliste_auth.hent_ao_konto('mocket-sesjon') == ('ao:71', 'testprofil')
    assert get.call_args.kwargs['cookies']['.ASPXAUTHNO'] == 'mocket-sesjon'
    svar.text = profil_html + '<input name="EditUser.User.Id" type="hidden" value="99">'
    assert arbeidsliste_auth.hent_ao_konto('mocket-sesjon') is None
    svar.status_code = 302
    assert arbeidsliste_auth.hent_ao_konto('mocket-sesjon') is None


def test_arbeidsliste_epost_brukar_ao3_forst(api, monkeypatch):
    url, _, login, _ = api
    ao3_kall = Mock(return_value=('ao:88', 'kari@example.org'))
    monkeypatch.setattr(server, 'hent_ao_konto_ao3', ao3_kall)

    _, sesjon = logg_inn(url, 'kari@example.org')
    assert sesjon['eier'] == 'ao:88'
    assert sesjon['alias'] == 'kari@example.org'
    ao3_kall.assert_called_once_with('kari@example.org', 'testpassord')
    login.assert_not_called()


def test_feilsvar_har_feilkode_og_parametre_for_sprakomsetjing(api):
    url, _, _, _ = api
    mobil, _ = logg_inn(url, 'A')
    ugyldig = {
        'liste': {
            'schemaVersion': 1,
            'observations': [{'species': {'taxonName': 'Gråmåke'}, 'count': 1, 'ukjent': True}],
        },
        'kilde': 'Mobil',
        'forsok': '1234567890123456',
        'erstatter': None,
    }
    svar = requests.post(url, headers=mobil, json=ugyldig, timeout=5)
    assert svar.status_code == 400
    body = svar.json()
    assert body['errorCode'] == 'invalid_observation_fields'
    assert body['errorParams'] == {'n': 1}
    assert 'ikkje kan overførast' in body['error']


def test_sesjon_fra_ao_og_avvising_av_manglande_eller_ugyldige_token(api, monkeypatch):
    url, _, _, profil = api

    def fake_med_fornyelse(self, login_token, auth_cookie, fn):
        return fn(auth_cookie), None, None

    monkeypatch.setattr(server.Handler, '_med_ao_fornyelse', fake_med_fornyelse)

    # Manglande tokens blir avviste med 401.
    svar = requests.post(url + '/sesjon', json={}, timeout=5)
    assert svar.status_code == 401
    assert svar.json()['errorCode'] == 'login_required'

    # Ugyldige tokens blir avviste med 401.
    profil.side_effect = lambda cookie, **_: ('ao:1', 'A') if cookie == 'mock:A' else None
    svar = requests.post(
        url + '/sesjon',
        json={'loginToken': 'tok', 'authCookie': 'mock:ugyldig'},
        timeout=5,
    )
    assert svar.status_code == 401
    assert svar.json()['errorCode'] == 'login_required'

    # Gyldige tokens gir overføringssesjon utan passord og returnerer fornya token om tilgjengeleg.
    svar = requests.post(
        url + '/sesjon',
        json={'loginToken': 'tok', 'authCookie': 'mock:A'},
        timeout=5,
    )
    assert svar.ok
    assert svar.headers['Cache-Control'] == 'no-store'
    sesjon = svar.json()['sesjon']
    assert sesjon['eier'] == 'ao:1'
    assert sesjon['alias'] == 'A'
    headers = {'Authorization': f"Bearer {sesjon['token']}"}
    assert requests.get(url, headers=headers, timeout=5).ok

    # Same-origin-sperra gjeld òg for /sesjon.
    svar = requests.post(
        url + '/sesjon',
        headers={'Sec-Fetch-Site': 'cross-site'},
        json={'loginToken': 'tok', 'authCookie': 'mock:A'},
        timeout=5,
    )
    assert svar.status_code == 403
    assert svar.json()['errorCode'] == 'origin_forbidden'


def test_sesjon_brukar_ao3_forst_og_ao2_som_reserve(api, monkeypatch):
    url, _, _, profil = api
    ao3_mock = Mock(return_value=(('ao:42', 'kari@example.org'), {'.AspNetCore.Cookies': 'rotert'}))
    monkeypatch.setattr(server, 'hent_ao_konto_ao3_sesjon', ao3_mock)

    def fake_med_fornyelse(self, login_token, auth_cookie, fn):
        return fn(auth_cookie), None, None

    monkeypatch.setattr(server.Handler, '_med_ao_fornyelse', fake_med_fornyelse)

    # AO3-cookies åleine gir overføringssesjon utan AO2-tokens og utan å kalla AO2.
    svar = requests.post(
        url + '/sesjon',
        json={'ao3Cookies': {'.AspNetCore.Cookies': 'gyldig'}},
        timeout=5,
    )
    assert svar.ok
    assert svar.headers['Cache-Control'] == 'no-store'
    body = svar.json()
    assert body['sesjon']['eier'] == 'ao:42'
    assert body['sesjon']['alias'] == 'kari@example.org'
    assert body['refreshedAo3Cookies'] == {'.AspNetCore.Cookies': 'rotert'}
    profil.assert_not_called()

    # Når AO3-verifiseringa feilar, fell /sesjon tilbake til AO2 dersom AO2-tokens finst.
    ao3_mock.return_value = (None, None)
    svar_reserve = requests.post(
        url + '/sesjon',
        json={
            'ao3Cookies': {'.AspNetCore.Cookies': 'utlopt'},
            'loginToken': 'tok',
            'authCookie': 'mock:A',
        },
        timeout=5,
    )
    assert svar_reserve.ok
    assert svar_reserve.json()['sesjon']['eier'] == 'ao:1'
    assert profil.call_count == 1


def test_trekk_ut_ao3_brukar_validerer_user_id_og_alias():
    krav = [
        {'type': 'user_id', 'value': '12345'},
        {'type': 'email', 'value': 'kari@example.org'},
        {'type': 'preferred_username', 'value': 'Kari'},
    ]
    assert arbeidsliste_auth._trekk_ut_ao3_brukar(krav) == ('ao:12345', 'Kari', 'kari@example.org')
    uri_krav = [
        {'type': 'user_id', 'value': '99'},
        {'type': 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', 'value': 'ola@example.org'},
    ]
    assert arbeidsliste_auth._trekk_ut_ao3_brukar(uri_krav) == ('ao:99', 'ola@example.org', 'ola@example.org')
    assert arbeidsliste_auth._trekk_ut_ao3_brukar([{'type': 'user_id', 'value': '17'}]) == ('ao:17', 'AO #17', None)
    assert arbeidsliste_auth._trekk_ut_ao3_brukar([{'type': 'user_id', 'value': '0'}]) is None
    assert arbeidsliste_auth._trekk_ut_ao3_brukar([{'type': 'email', 'value': 'x@y.no'}]) is None


