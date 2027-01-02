import json
import os
import sys

import httpx
import pytest

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

from src import ao3_import


@pytest.mark.parametrize('utfall', ['publisert', 'feil_sted', 'avbrutt', 'uten_kvittering',
                                    'med_bilde', 'mangler_observatør', 'mangler_bruker_id'])
def test_ao3_publiserer_bare_verifiserte_utkast(monkeypatch, utfall):
    opprettet = []
    opplastet_bilde = []
    publisert = []

    def svar(request):
        url = request.url.path
        if url == '/bff/login':
            return httpx.Response(302, headers={'Location': ao3_import.AO3_LOGIN + '/Account/Login'})
        if url == '/Account/Login' and request.method == 'GET':
            return httpx.Response(200, text='<form method="post"><input name="username" type="email">'
                                            '<input name="password" type="password"></form>')
        if url == '/Account/Login' and request.method == 'POST':
            assert request.url.host == 'login.artsobservasjoner.no'
            return httpx.Response(303, headers={'Location': ao3_import.AO3 + '/contribute/submit-sightings'})
        if url == '/contribute/submit-sightings':
            return httpx.Response(200)
        if url == '/bff/user':
            krav = [{'type': 'user_account_id', 'value': '4'}]
            if utfall != 'mangler_bruker_id':
                krav.append({'type': 'user_id', 'value': '17'})
            return httpx.Response(200, json=krav)
        if url == '/core/Sightings':
            if opprettet and utfall == 'avbrutt':
                raise httpx.ReadTimeout('Avbrutt', request=request)
            felt = json.loads(request.content)
            assert felt['startDate'] == '2026-11-13T23:00:00.000Z'
            assert felt['activityId'] == 23
            assert felt['observerIds'] == [17]
            assert 'stageId' not in felt and 'genderId' not in felt
            opprettet.append(felt)
            return httpx.Response(201, json={'id': 100 + len(opprettet)})
        if url == '/core/MediaFiles/UploadImages':
            sid = int(request.url.params['sightingId'])
            body = request.content.decode('latin-1', errors='replace')
            assert f'name="sightingId"\r\n\r\n{sid}' in body
            assert 'MediaFiles[0].ImageLicense' in body
            assert 'CC_BY_4' in body
            opplastet_bilde.append(sid)
            return httpx.Response(200, json=[{'id': 900 + sid}])
        if url == '/core/Sightings/Publish':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        nr = int(url.rsplit('/', 1)[-1])
        return httpx.Response(200, json={
            'id': nr,
            'site': {'id': 349566 if utfall != 'feil_sted' else 2},
            'taxon': {'id': 4372},
            'quantity': 1,
            'observers': [] if utfall == 'mangler_observatør' else [{'id': 17}],
            'sightingStateType': 'Published' if nr in publisert and utfall != 'uten_kvittering' else 'Unpublished',
        })

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))
    funn = {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': 'Stasjonær',
            'placeId': 349566, 'count': 1, 'timestamp': '2026-11-14T08:00:00',
            'coObservers': [''] * 10}
    if utfall == 'med_bilde':
        funn['photo'] = 'data:image/jpeg;base64,YQ=='
    resultat = ao3_import.send_via_ao3('test@example.org', 'testpassord', [funn, dict(funn)], media_license='CC-BY 4.0')

    if utfall in ('publisert', 'med_bilde'):
        assert resultat == {'success': True, 'published': True, 'count': 2, 'via': 'ao3'}
        assert publisert == [101, 102]
        assert opplastet_bilde == ([101, 102] if utfall == 'med_bilde' else [])
    elif utfall == 'mangler_bruker_id':
        assert resultat['code'] == 'ao3_manual'
        assert opprettet == publisert == []
    else:
        assert resultat['code'] == 'ao3_unconfirmed'
        assert publisert == ([101, 102] if utfall == 'uten_kvittering' else [])


def test_prepare_avviser_ukjent_antall_i_stedet_for_a_krasje(monkeypatch):
    # count=None (ukjent antall, se docs/ukjent-antall-og-uoppgitt-aktivitet.md)
    # skal gi den uttrykte _KanIkkeSende-grenen for antall<1, ALDRI en ufanget
    # TypeError fra int(None) — regresjonsvern for ao3_import.py sin _prepare().
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))
    funn = {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': '',
            'placeId': 349566, 'count': None, 'timestamp': '2026-11-14T08:00:00'}

    with pytest.raises(ao3_import._KanIkkeSende, match='antall'):
        ao3_import._prepare(funn)


def test_prepare_tillater_ukjent_antall_ved_ikke_gjenfunnet(monkeypatch):
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))
    funn = {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': '',
            'placeId': 349566, 'count': None, 'notRefound': True, 'timestamp': '2026-11-14T08:00:00'}

    felter = ao3_import._prepare(funn)
    assert felter['quantity'] is None
    assert felter['notRecovered'] is True


def test_prepare_tillater_tom_aktivitet(monkeypatch):
    # Et tomt aktivitetsfelt («Ikke oppgitt») skal ikke sette activityId i det
    # hele tatt — ikke kaste på et manglende oppslag i aktivitetslista.
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))
    funn = {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': '',
            'placeId': 349566, 'count': 1, 'timestamp': '2026-11-14T08:00:00'}

    felter = ao3_import._prepare(funn)
    assert 'activityId' not in felter


def test_prepare_avviser_ao2_spesifikke_felt(monkeypatch):
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))
    basis = {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': '',
             'placeId': 349566, 'count': 1, 'timestamp': '2026-11-14T08:00:00'}

    for ekstra in (
        {'interesting': True},
        {'notSpontaneous': True},
        {'comment': 'Offentleg', 'privateComment': 'Privat'},
    ):
        with pytest.raises(ao3_import._KanIkkeSende):
            ao3_import._prepare({**basis, **ekstra})


def test_ao3_stotter_medobservator_prosjekt_og_skjul_til_dato(monkeypatch):
    opprettet = []
    publisert = []

    def svar(request):
        url = request.url.path
        if url == '/bff/login':
            return httpx.Response(302, headers={'Location': ao3_import.AO3_LOGIN + '/Account/Login'})
        if url == '/Account/Login' and request.method == 'GET':
            return httpx.Response(200, text='<form method="post"><input name="username" type="email"><input name="password" type="password"></form>')
        if url == '/Account/Login' and request.method == 'POST':
            return httpx.Response(303, headers={'Location': ao3_import.AO3 + '/contribute/submit-sightings'})
        if url == '/contribute/submit-sightings':
            return httpx.Response(200)
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Users/Search':
            q = request.url.params['searchRequest']
            assert q == 'kari@alias'
            return httpx.Response(200, json=[{'id': 88, 'name': 'Kari Nordmann', 'userAlias': 'kari@alias'}])
        if url == '/core/Sightings':
            felt = json.loads(request.content)
            opprettet.append(felt)
            return httpx.Response(201, json={'id': 201})
        if url == '/core/Sightings/Publish':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        return httpx.Response(200, json={
            'id': 201,
            'site': {'id': 349566},
            'taxon': {'id': 4372},
            'quantity': 1,
            'observers': [{'id': 17}, {'id': 88}, {'id': 99}],
            'sightingStateType': 'Published' if 201 in publisert else 'Unpublished',
        })

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = {
        'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'},
        'activity': 'Stasjonær',
        'placeId': 349566,
        'count': 1,
        'timestamp': '2026-11-14T08:00:00',
        'hideUntil': '2027-03-01',
        'project': {'id': 512, 'name': 'Atlasprosjekt'},
        'coObservers': [
            {'name': 'Kari Nordmann', 'alias': 'kari@alias'},
            {'name': 'Ola Hansen', 'ao3Id': 99},
        ],
    }
    resultat = ao3_import.send_via_ao3('test@example.org', 'testpassord', [funn])
    assert resultat == {'success': True, 'published': True, 'count': 1, 'via': 'ao3'}
    assert opprettet[0]['observerIds'] == [17, 88, 99]
    assert opprettet[0]['projectIds'] == [512]
    assert opprettet[0]['hiddenByProvider'] == '2027-02-28T23:00:00.000Z'
    assert publisert == [201]


def test_ao3_avviser_tvitydig_medobservator_for_utkast(monkeypatch):
    opprettet = []

    def svar(request):
        url = request.url.path
        if url == '/bff/login':
            return httpx.Response(302, headers={'Location': ao3_import.AO3_LOGIN + '/Account/Login'})
        if url == '/Account/Login' and request.method == 'GET':
            return httpx.Response(200, text='<form method="post"><input name="username" type="email"><input name="password" type="password"></form>')
        if url == '/Account/Login' and request.method == 'POST':
            return httpx.Response(303, headers={'Location': ao3_import.AO3 + '/contribute/submit-sightings'})
        if url == '/contribute/submit-sightings':
            return httpx.Response(200)
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Users/Search':
            return httpx.Response(200, json=[
                {'id': 88, 'name': 'Terje Hansen', 'userName': 'th1'},
                {'id': 89, 'name': 'Terje Hansen', 'userName': 'th2'},
            ])
        if url == '/core/Sightings':
            opprettet.append(request)
            return httpx.Response(201, json={'id': 300})
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = {
        'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'},
        'activity': 'Stasjonær',
        'placeId': 349566,
        'count': 1,
        'timestamp': '2026-11-14T08:00:00',
        'coObservers': ['Terje Hansen'],
    }
    resultat = ao3_import.send_via_ao3('test@example.org', 'testpassord', [funn])
    assert resultat['code'] == 'ao3_manual'
    assert opprettet == []


def test_private_ao3_lokaliteter_hentes_paginert_fra_innlogget_konto():
    def svar(request):
        assert request.url.path == '/core/Sites/ByUser'
        side = int(request.url.params['pageNumber'])
        return httpx.Response(200, json={'totalPages': 2, 'data': [
            {'id': side, 'name': f'Min lokalitet {side}', 'latitude': 60.0, 'longitude': 5.0,
             'isPrivate': True, 'accuracy': 25, 'municipalityName': 'Bergen'},
            {'id': 10, 'name': 'Offentlig lokalitet', 'isPrivate': False},
        ]})

    with httpx.Client(transport=httpx.MockTransport(svar)) as klient:
        assert ao3_import._private_lokaliteter(klient) == [
            {'id': side, 'name': f'Min lokalitet {side}', 'lat': 60.0, 'lon': 5.0,
             'acc': 25, 'municipality': 'Bergen'}
            for side in (1, 2)
        ]


def test_ao3_opprettar_ny_privat_lokalitet_ein_gong_og_gjenbrukar_site_id(monkeypatch):
    import json
    sende_payloads = []
    publisert = {'ok': False}

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings' and request.method == 'POST':
            sende_payloads.append(json.loads(request.content))
            return httpx.Response(201, json={'id': 300 + len(sende_payloads)})
        if url.startswith('/core/Sightings/') and request.method == 'GET':
            nr = int(url.rsplit('/', 1)[-1])
            p = sende_payloads[nr - 301]
            return httpx.Response(200, json={
                'id': nr,
                'site': {'id': 98765, 'name': 'Hiskhovet'},
                'taxon': {'id': p['taxonId']},
                'quantity': p['quantity'],
                'observers': [{'id': 17}],
                'startDate': p['startDate'],
                'sightingStateType': 'Published' if publisert['ok'] else 'Unpublished',
            })
        if url == '/core/Sightings/Publish':
            publisert['ok'] = True
            return httpx.Response(200, json={'publishedCount': 2})
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    new_site = {
        'siteName': 'Hiskhovet',
        'longitude': 5.130101130367111,
        'latitude': 59.721529068990975,
        'isPolygon': False,
        'polygonCoordinates': None,
        'accuracy': 25,
    }
    funn = [
        {
            'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'},
            'activity': 'Stasjonær',
            'placeId': -1700000,
            'newSiteInfo': new_site,
            'count': 1,
            'timestamp': '2026-12-13T08:00:00',
        },
        {
            'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'},
            'activity': 'Stasjonær',
            'placeId': -1700000,
            'newSiteInfo': new_site,
            'count': 2,
            'timestamp': '2026-12-13T08:05:00',
        },
    ]
    resultat = ao3_import.send_via_ao3(
        None, None, funn, ao3_cookies={'s': 'ok'},
    )
    assert resultat['success'] is True
    assert resultat['count'] == 2
    assert resultat['createdSites'] == {'-1700000': 98765}
    assert len(sende_payloads) == 2
    assert sende_payloads[0]['siteId'] == 0
    assert sende_payloads[0]['newSiteInfo'] == new_site
    assert sende_payloads[1]['siteId'] == 98765
    assert sende_payloads[1]['newSiteInfo']['siteName'] == ''


def test_ao3_exclude_reporter_sender_berre_medobservator_pa_avhaka_funn(monkeypatch):
    opprettet = []
    publisert = []

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Users/Search':
            q = request.url.params['searchRequest']
            if q == 'Gunnar Nordmann':
                return httpx.Response(200, json=[{'id': 88, 'name': 'Gunnar Nordmann', 'userAlias': 'gunnar'}])
            return httpx.Response(200, json=[])
        if url == '/core/Sightings' and request.method == 'POST':
            felt = json.loads(request.content)
            opprettet.append(felt)
            return httpx.Response(201, json={'id': 400 + len(opprettet)})
        if url.startswith('/core/Sightings/') and request.method == 'GET':
            nr = int(url.rsplit('/', 1)[-1])
            p = opprettet[nr - 401]
            return httpx.Response(200, json={
                'id': nr,
                'site': {'id': p['siteId']},
                'taxon': {'id': p['taxonId']},
                'quantity': p['quantity'],
                'observers': [{'id': oid} for oid in p['observerIds']],
                'sightingStateType': 'Published' if nr in publisert else 'Unpublished',
            })
        if url == '/core/Sightings/Publish':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(
        ao3_import,
        '_ao3_art',
        lambda tid: {
            4370: {'vernacularName': {'name': 'blåmeis'}, 'speciesGroupId': 8},
            4371: {'vernacularName': {'name': 'kråke'}, 'speciesGroupId': 8},
        }[tid],
    )
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = [
        {
            'species': {'taxonId': 4370, 'taxonName': 'Blåmeis'},
            'activity': 'Stasjonær',
            'placeId': 349566,
            'count': 1,
            'timestamp': '2026-12-23T10:00:00',
            'coObservers': ['Gunnar Nordmann'],
            'excludeReporter': True,
        },
        {
            'species': {'taxonId': 4371, 'taxonName': 'Kråke'},
            'activity': 'Stasjonær',
            'placeId': 349566,
            'count': 2,
            'timestamp': '2026-12-23T10:05:00',
            'coObservers': ['Gunnar Nordmann'],
            'excludeReporter': False,
        },
    ]

    resultat = ao3_import.send_via_ao3(None, None, funn, ao3_cookies={'s': 'ok'})
    assert resultat == {'success': True, 'published': True, 'count': 2, 'via': 'ao3'}
    assert opprettet[0]['observerIds'] == [88]
    assert opprettet[1]['observerIds'] == [17, 88]
    assert publisert == [401, 402]


def test_ao3_exclude_reporter_avviser_funn_utan_gyldig_annan_observator(monkeypatch):
    opprettet = []

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings':
            opprettet.append(request)
            return httpx.Response(201, json={'id': 501})
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'blåmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    utan_medobs = {
        'species': {'taxonId': 4370, 'taxonName': 'Blåmeis'},
        'activity': 'Stasjonær',
        'placeId': 349566,
        'count': 1,
        'timestamp': '2026-12-23T10:00:00',
        'coObservers': [],
        'excludeReporter': True,
    }
    res1 = ao3_import.send_via_ao3(None, None, [utan_medobs], ao3_cookies={'s': 'ok'})
    assert res1['code'] == 'ao3_manual'
    assert opprettet == []

    berre_seg_sjolv = {
        **utan_medobs,
        'coObservers': [{'name': 'Meg Sjølv', 'ao3Id': 17}],
    }
    res2 = ao3_import.send_via_ao3(None, None, [berre_seg_sjolv], ao3_cookies={'s': 'ok'})
    assert res2['code'] == 'ao3_manual'
    assert opprettet == []


def test_ao3_exclude_reporter_stoppar_publisering_viss_utkast_har_rapportor(monkeypatch):
    publisert = []

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings' and request.method == 'POST':
            return httpx.Response(201, json={'id': 601})
        if url == '/core/Sightings/601' and request.method == 'GET':
            return httpx.Response(200, json={
                'id': 601,
                'site': {'id': 349566},
                'taxon': {'id': 4370},
                'quantity': 1,
                'observers': [{'id': 17}, {'id': 88}],
                'sightingStateType': 'Unpublished',
            })
        if url == '/core/Sightings/Publish':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'blåmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = {
        'species': {'taxonId': 4370, 'taxonName': 'Blåmeis'},
        'activity': 'Stasjonær',
        'placeId': 349566,
        'count': 1,
        'timestamp': '2026-12-23T10:00:00',
        'coObservers': [{'name': 'Gunnar Nordmann', 'ao3Id': 88}],
        'excludeReporter': True,
    }
    res = ao3_import.send_via_ao3(None, None, [funn], ao3_cookies={'s': 'ok'})
    assert res['code'] == 'ao3_unconfirmed'
    assert publisert == []


@pytest.mark.parametrize('medobs,ventet', [([], []), ([{'name': 'Ola N', 'ao3Id': 71}], [71])])
def test_andrehaands_sendes_uten_rapportoren_som_observator(monkeypatch, medobs, ventet):
    opprettet = []
    publisert = []

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings' and request.method == 'POST':
            felt = json.loads(request.content)
            fid = 701 + len(opprettet)
            opprettet.append((fid, felt))
            return httpx.Response(201, json={'id': fid})
        if url.startswith('/core/Sightings/') and request.method == 'GET':
            fid = int(url.rsplit('/', 1)[-1])
            felt = dict(opprettet)[fid]
            return httpx.Response(200, json={
                'id': fid,
                'site': {'id': 349566},
                'taxon': {'id': 4370},
                'quantity': 1,
                'observers': [{'id': i} for i in felt['observerIds']],
                'sightingStateType': 'Published' if fid in publisert else 'Unpublished',
            })
        if url == '/core/Sightings/Publish':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'blåmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    basis = {'species': {'taxonId': 4370, 'taxonName': 'Blåmeis'}, 'activity': 'Stasjonær',
             'placeId': 349566, 'count': 1, 'timestamp': '2027-01-01T10:00:00'}
    res = ao3_import.send_via_ao3(None, None, [
        {**basis, 'secondhand': True, 'coObservers': medobs},
        basis,
    ], ao3_cookies={'s': 'ok'})
    assert res['success'] is True
    assert [felt['observerIds'] for _, felt in opprettet] == [ventet, [17]]


def test_andrehaands_publiseres_ikke_naar_ao3_setter_inn_rapportoren(monkeypatch):
    publisert = []

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings' and request.method == 'POST':
            return httpx.Response(201, json={'id': 711})
        if url == '/core/Sightings/711' and request.method == 'GET':
            return httpx.Response(200, json={
                'id': 711,
                'site': {'id': 349566},
                'taxon': {'id': 4370},
                'quantity': 1,
                'observers': [{'id': 17}],
                'sightingStateType': 'Unpublished',
            })
        if url == '/core/Sightings/Publish':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'blåmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = {'species': {'taxonId': 4370, 'taxonName': 'Blåmeis'}, 'activity': 'Stasjonær',
            'placeId': 349566, 'count': 1, 'timestamp': '2027-01-01T10:00:00', 'secondhand': True}
    res = ao3_import.send_via_ao3(None, None, [funn], ao3_cookies={'s': 'ok'})
    assert res['code'] == 'ao3_unconfirmed'
    assert publisert == []


def test_ao3_sender_og_verifiserer_mange_funn_parallelt_i_rett_rekkjefolgje(monkeypatch):
    import threading
    import time as time_mod

    laas = threading.Lock()
    aktiv_post = 0
    maks_samtidig_post = 0
    aktiv_get = 0
    maks_samtidig_get = 0
    oppretta = {}
    publisert = []
    hendingar = []
    neste_id = [800]

    def svar(request):
        nonlocal aktiv_post, maks_samtidig_post, aktiv_get, maks_samtidig_get
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings' and request.method == 'POST':
            with laas:
                aktiv_post += 1
                maks_samtidig_post = max(maks_samtidig_post, aktiv_post)
            time_mod.sleep(0.04)
            felt = json.loads(request.content)
            with laas:
                neste_id[0] += 1
                fid = neste_id[0]
                oppretta[fid] = felt
                aktiv_post -= 1
            return httpx.Response(201, json={'id': fid})
        if url == '/core/Sightings/Publish' and request.method == 'PUT':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        if url.startswith('/core/Sightings/') and request.method == 'GET':
            fid = int(url.rsplit('/', 1)[-1])
            with laas:
                aktiv_get += 1
                maks_samtidig_get = max(maks_samtidig_get, aktiv_get)
                er_pub = fid in publisert
                felt = oppretta[fid]
            time_mod.sleep(0.03)
            with laas:
                aktiv_get -= 1
            return httpx.Response(200, json={
                'id': fid,
                'site': {'id': felt['siteId']},
                'taxon': {'id': felt['taxonId']},
                'quantity': felt['quantity'],
                'observers': [{'id': 17}],
                'sightingStateType': 'Published' if er_pub else 'Unpublished',
            })
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = [
        {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': 'Stasjonær',
         'placeId': 349566, 'count': i + 1, 'timestamp': f'2027-01-02T09:{i:02d}:00'}
        for i in range(10)
    ]

    res = ao3_import.send_via_ao3(
        None, None, funn,
        ao3_cookies={'s': 'ok'},
        progress_cb=hendingar.append,
    )
    assert res == {'success': True, 'published': True, 'count': 10, 'via': 'ao3'}
    assert maks_samtidig_post >= 3
    assert maks_samtidig_get >= 3
    assert len(publisert) == 10
    # Rekkjefølgja i Publish skal samsvara med opphavleg liste (count 1..10)
    assert [oppretta[fid]['quantity'] for fid in publisert] == list(range(1, 11))
    import_done = [e['done'] for e in hendingar if e['phase'] == 'importing']
    assert import_done == list(range(0, 11))
    assert any(e['phase'] == 'publishing' and e['done'] == 10 for e in hendingar)


def test_ao3_ny_privat_lokalitet_først_deretter_parallelt_gjenbruk(monkeypatch):
    import threading
    import time as time_mod

    laas = threading.Lock()
    sende_payloads = []
    oppretta = {}
    publisert = []

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings' and request.method == 'POST':
            time_mod.sleep(0.02)
            felt = json.loads(request.content)
            with laas:
                fid = 900 + len(sende_payloads) + 1
                sende_payloads.append(felt)
                oppretta[fid] = felt
            return httpx.Response(201, json={'id': fid})
        if url == '/core/Sightings/Publish' and request.method == 'PUT':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        if url.startswith('/core/Sightings/') and request.method == 'GET':
            fid = int(url.rsplit('/', 1)[-1])
            with laas:
                felt = oppretta[fid]
                er_pub = fid in publisert
            return httpx.Response(200, json={
                'id': fid,
                'site': {'id': 98765},
                'taxon': {'id': felt['taxonId']},
                'quantity': felt['quantity'],
                'observers': [{'id': 17}],
                'sightingStateType': 'Published' if er_pub else 'Unpublished',
            })
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    ny_lok = {
        'siteName': 'Nyvik', 'longitude': 5.1, 'latitude': 59.7,
        'isPolygon': False, 'polygonCoordinates': None, 'accuracy': 25,
    }
    funn = [
        {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': 'Stasjonær',
         'placeId': -555, 'newSiteInfo': ny_lok, 'count': i + 1, 'timestamp': f'2027-01-02T10:{i:02d}:00'}
        for i in range(6)
    ]
    res = ao3_import.send_via_ao3(None, None, funn, ao3_cookies={'s': 'ok'})
    assert res['success'] is True and res['count'] == 6
    assert res['createdSites'] == {'-555': 98765}
    assert sende_payloads[0]['siteId'] == 0
    assert sende_payloads[0]['newSiteInfo'] == ny_lok
    assert all(p['siteId'] == 98765 and p['newSiteInfo']['siteName'] == '' for p in sende_payloads[1:])


def test_ao3_avbryt_under_parallell_sending_slettar_utkast_og_publiserer_ikkje(monkeypatch):
    import threading
    import time as time_mod

    laas = threading.Lock()
    oppretta = {}
    sletta = []
    publisert = []
    avbryt = threading.Event()

    def svar(request):
        url = request.url.path
        if url == '/bff/user':
            return httpx.Response(200, json=[{'type': 'user_account_id', 'value': '4'}, {'type': 'user_id', 'value': '17'}])
        if url == '/core/Sightings' and request.method == 'POST':
            time_mod.sleep(0.02)
            felt = json.loads(request.content)
            with laas:
                fid = 1000 + len(oppretta) + 1
                oppretta[fid] = felt
                if len(oppretta) >= 2:
                    avbryt.set()
            return httpx.Response(201, json={'id': fid})
        if url.startswith('/core/Sightings/') and request.method == 'GET':
            fid = int(url.rsplit('/', 1)[-1])
            with laas:
                felt = oppretta[fid]
            return httpx.Response(200, json={
                'id': fid, 'site': {'id': felt['siteId']}, 'taxon': {'id': felt['taxonId']},
                'quantity': felt['quantity'], 'observers': [{'id': 17}],
                'sightingStateType': 'Unpublished',
            })
        if url.startswith('/core/Sightings/') and request.method == 'DELETE':
            with laas:
                sletta.append(int(url.rsplit('/', 1)[-1]))
            return httpx.Response(204)
        if url == '/core/Sightings/Publish':
            publisert.extend(json.loads(request.content))
            return httpx.Response(200)
        return httpx.Response(404)

    opprinnelig_klient = httpx.Client
    monkeypatch.setattr(ao3_import.httpx, 'Client',
                        lambda **kwargs: opprinnelig_klient(transport=httpx.MockTransport(svar), **kwargs))
    monkeypatch.setattr(ao3_import, '_ao3_art', lambda _: {'vernacularName': {'name': 'kjøttmeis'}, 'speciesGroupId': 8})
    monkeypatch.setattr(ao3_import, '_verdilister', lambda: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = [
        {'species': {'taxonId': 4372, 'taxonName': 'Kjøttmeis'}, 'activity': 'Stasjonær',
         'placeId': 349566, 'count': 1, 'timestamp': f'2027-01-02T11:{i:02d}:00'}
        for i in range(10)
    ]
    res = ao3_import.send_via_ao3(None, None, funn, ao3_cookies={'s': 'ok'}, cancel_event=avbryt)
    assert res['success'] is False and res.get('cancelled') is True
    assert publisert == []
    assert set(sletta) == set(oppretta.keys())
    assert len(oppretta) < 10

