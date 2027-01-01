import base64
import json
import os
import sys

import httpx
import pytest

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

from src import ao3_api

_OPPRINNELIG_KLIENT = httpx.Client


def _mock_klient(monkeypatch, handler):
    monkeypatch.setattr(
        ao3_api.httpx,
        'Client',
        lambda **kwargs: _OPPRINNELIG_KLIENT(transport=httpx.MockTransport(handler), **kwargs),
    )


def test_valider_ao3_cookies_og_header():
    gyldige = {'.AspNetCore.Cookies': 'abc123', 'bff_session': 'xyz'}
    assert ao3_api.valider_ao3_cookies(gyldige) == gyldige
    assert ao3_api.valider_ao3_cookies({}) is None
    assert ao3_api.valider_ao3_cookies({'bad;name': 'x'}) is None
    assert ao3_api.valider_ao3_cookies({'ok': 'verdi;injeksjon'}) is None
    assert ao3_api.valider_ao3_cookies({'ok': 'linjeskift\r\n'}) is None

    koda = base64.b64encode(json.dumps(gyldige).encode('utf-8')).decode('ascii')
    assert ao3_api.les_ao3_cookies_fra_header(koda) == gyldige
    assert ao3_api.les_ao3_cookies_fra_header('ikkje-base64!!!') is None


def test_gyldig_positiv_id():
    assert ao3_api.gyldig_positiv_id(42) == 42
    assert ao3_api.gyldig_positiv_id(' 123 ') == 123
    assert ao3_api.gyldig_positiv_id(0) is None
    assert ao3_api.gyldig_positiv_id(-5) is None
    assert ao3_api.gyldig_positiv_id(True) is None
    assert ao3_api.gyldig_positiv_id('12x') is None


def test_hent_ao3_private_lokaliteter_paginering_og_degradering(monkeypatch):
    def handler(req):
        if req.url.path == '/core/Sites/ByUser':
            page = req.url.params.get('pageNumber')
            if page == '1':
                return httpx.Response(200, json={
                    'totalPages': 2,
                    'data': [
                        {'id': 1, 'name': 'Hagen', 'latitude': 60.1, 'longitude': 5.2, 'isPrivate': True, 'accuracy': 25},
                        {'id': 2, 'name': 'Offentleg', 'latitude': 60.2, 'longitude': 5.3, 'isPrivate': False},
                    ],
                })
            return httpx.Response(200, json={
                'totalPages': 2,
                'data': [{'id': 3, 'name': 'Hytta', 'latitude': 60.3, 'longitude': 5.4, 'isPrivate': True}],
            })
        return httpx.Response(404)

    _mock_klient(monkeypatch, handler)
    res = ao3_api.hent_ao3_private_lokaliteter({'s': 'ok'})
    assert res['via'] == 'ao3'
    assert [s['id'] for s in res['sites']] == [1, 3]

    _mock_klient(monkeypatch, lambda req: httpx.Response(401))
    assert ao3_api.hent_ao3_private_lokaliteter({'s': 'utloept'}) == {'sites': [], 'needsLogin': True}
    assert ao3_api.valider_ao3_cookies({'s': 'utløpt'}) is None


def test_hent_ao3_koe_artstall_og_artsliste(monkeypatch):
    def handler(req):
        if req.url.path == '/core/Sightings/ByUser/Unpublished':
            return httpx.Response(200, json={'totalCount': 4})
        if req.url.path == '/statistics/TopList/SpeciesPerSpeciesGroupCount':
            return httpx.Response(200, json=[{'speciesGroup': {'id': 8}, 'totalSpeciesCount': 187}])
        if req.url.path == '/statistics/TopList/SpeciesList':
            if 'year' in req.url.params:
                return httpx.Response(200, json={'totalCount': 92, 'result': []})
            return httpx.Response(200, json={
                'totalCount': 2,
                'result': [
                    {'taxonId': 4617, 'vernacularName': 'løvsanger', 'scientificName': 'Phylloscopus trochilus', 'startDate': '2026-05-01T00:00:00Z'},
                    {'taxonId': 4600, 'vernacularName': 'kjøttmeis', 'scientificName': 'Parus major', 'startDate': '2026-06-10T00:00:00Z'},
                ],
            })
        return httpx.Response(404)

    _mock_klient(monkeypatch, handler)
    assert ao3_api.hent_ao3_koe_antall({'s': 'ok'}) == {'count': 4, 'via': 'ao3'}
    assert ao3_api.hent_ao3_artstall({'s': 'ok'}, 17) == {'fuglerTotalt': 2, 'fuglerIAr': 92, 'via': 'ao3'}
    liste = ao3_api.hent_ao3_artsliste({'s': 'ok'}, 17)
    assert liste['via'] == 'ao3'
    assert [a['taxonId'] for a in liste['arter']] == [4600, 4617]


def test_hent_ao3_innboks_samtale_og_varsler(monkeypatch):
    def handler(req):
        p = req.url.path
        if p == '/core/Inbox/UnreadCount':
            return httpx.Response(200, json={'unreadConversationCount': 2, 'unreadNotificationCount': 1})
        if p == '/core/Inbox/Conversations':
            return httpx.Response(200, json={'data': [
                {'conversationId': 55, 'isRead': False, 'subject': 'Testmelding', 'users': [{'name': 'Kari'}], 'updatedTime': '2026-06-01T10:00:00Z'},
            ]})
        if p == '/core/Inbox/Conversations/55':
            return httpx.Response(200, json={'messages': [
                {'userFrom': {'name': 'Kari'}, 'message': 'Hei!', 'creationTime': '2026-06-01T10:05:00Z'},
            ]})
        if p == '/core/Inbox/Notifications':
            return httpx.Response(200, json={'data': [
                {'notificationTypeId': 1, 'isRead': False, 'taxon': {'vernacularName': {'name': 'kongeørn'}}, 'comment': 'Flott', 'userFromPresentationName': 'Validator', 'creationTime': '2026-06-01T08:00:00Z'},
            ]})
        return httpx.Response(404)

    _mock_klient(monkeypatch, handler)
    assert ao3_api.hent_ao3_uleste_meldinger({'s': 'ok'}) == {'nyeMeldinger': 2, 'nyeVarsler': 1, 'via': 'ao3'}
    innboks = ao3_api.hent_ao3_innboks({'s': 'ok'})
    assert innboks['via'] == 'ao3'
    assert innboks['meldinger'][0]['samtaleId'] == 55
    assert innboks['meldinger'][0]['href'] == f'{ao3_api.AO3}/conversations/55'

    samtale = ao3_api.hent_ao3_samtale_siste({'s': 'ok'}, 55)
    assert samtale['via'] == 'ao3'
    assert samtale['melding']['tekst'] == 'Hei!'

    varsler = ao3_api.hent_ao3_varsler({'s': 'ok'})
    assert varsler['via'] == 'ao3'
    assert 'kongeørn' in varsler['meldinger'][0]['tekst']


def test_hent_ao3_prosjekter_observator_og_sjeldenhet(monkeypatch):
    def handler(req):
        p = req.url.path
        if p == '/core/Projects':
            if req.url.params.get('onlyUserProjects') == 'true':
                return httpx.Response(200, json=[{'projects': [{'id': 10, 'projectName': 'Eige prosjekt'}]}])
            return httpx.Response(200, json=[{'projects': [
                {'id': 10, 'projectName': 'Eige prosjekt'},
                {'id': 20, 'projectName': 'Anna fugleprosjekt'},
            ]}])
        if p == '/core/Users/Search':
            return httpx.Response(200, json=[{'id': 77, 'name': 'Ola Nordmann', 'userAlias': 'olan', 'city': 'Bergen'}])
        if p == '/core/Sites/300':
            return httpx.Response(200, json={'latitude': 60.4, 'longitude': 5.3})
        if p == '/core/ValidationRules/ValidateSighting':
            return httpx.Response(200, json={'messages': [
                {'warningLevel': 'Warning', 'header': 'Sjelden art', 'body': 'Krev dokumentasjon'},
                {'warningLevel': 'Information', 'header': '=Shared_TaxonInformation_Forvekslingsart', 'body': 'Sjekk nebb'},
            ]})
        return httpx.Response(404)

    _mock_klient(monkeypatch, handler)
    prosjekter = ao3_api.hent_ao3_prosjekter({'s': 'ok'}, sok='prosjekt')
    assert prosjekter['via'] == 'ao3'
    assert [p['id'] for p in prosjekter['projects']] == ['10', '20']
    assert prosjekter['projects'][0]['mine'] is True
    assert prosjekter['projects'][1]['mine'] is False

    obs = ao3_api.sok_ao3_observatorer({'s': 'ok'}, 'ola')
    assert obs['via'] == 'ao3'
    assert obs['results'][0]['alias'] == 'olan'

    sjeld = ao3_api.sjekk_ao3_sjeldenhet({'s': 'ok'}, 4617, 300, '2026-06-01')
    assert sjeld['via'] == 'ao3'
    assert sjeld['warning'] == {'Header': 'Sjelden art', 'Body': 'Krev dokumentasjon'}
    assert sjeld['information'] == {'Header': 'Forvekslingsart', 'Body': 'Sjekk nebb'}


def test_ao3_mine_funn_detaljer_lagre_bilde_fjern_og_slett(monkeypatch):
    tilstand = {
        'id': 9001,
        'sightingStateType': 'Published',
        'taxon': {'id': 4617, 'speciesGroupId': 8, 'vernacularName': {'name': 'løvsanger'}, 'scientificName': {'name': 'Phylloscopus trochilus'}},
        'site': {'id': 300, 'name': 'Melkevika'},
        'reporter': {'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'},
        'observers': [{'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'}, {'id': 99, 'userAlias': 'med1', 'name': 'Med'}],
        'quantity': 2,
        'activityId': 23,
        'stageId': None,
        'genderId': None,
        'startDate': '2026-06-01T00:00:00Z',
        'endDate': '2026-06-01T00:00:00Z',
        'startTime': '08:00',
        'endTime': '08:15',
        'comment': 'Syngjande',
    }
    bilder = []
    publisert = []

    def handler(req):
        p = req.url.path
        if p == '/core/SightingSearch/SearchAsList':
            return httpx.Response(200, json={'totalCount': 1, 'sightings': [{
                'sightingId': 9001,
                'taxon': tilstand['taxon'],
                'site': tilstand['site'],
                'reporter': tilstand['reporter'],
                'observers': tilstand['observers'],
                'quantity': tilstand['quantity'],
                'startDate': '2026-06-01',
                'startTime': '08:00',
                'endTime': '08:15',
                'hasImages': bool(bilder),
            }]})
        if p == '/core/Sightings/9001' and req.method == 'GET':
            if tilstand.get('sletta'):
                return httpx.Response(404)
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/9001/' and req.method == 'PUT':
            dto = json.loads(req.content)
            tilstand['quantity'] = dto['quantity']
            tilstand['comment'] = dto['comment']
            tilstand['observerIds'] = dto['observerIds']
            tilstand['observers'] = [{'id': i, 'userAlias': f'u{i}', 'name': f'B{i}'} for i in dto['observerIds']]
            tilstand['sightingStateType'] = 'Unpublished'
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/Publish' and req.method == 'PUT':
            publisert.extend(json.loads(req.content))
            tilstand['sightingStateType'] = 'Published'
            return httpx.Response(200)
        if p == '/core/MediaFiles/BySightingId/9001':
            return httpx.Response(200, json=[{'id': b} for b in bilder])
        if p == '/core/MediaFiles/UploadImages':
            bilder.append(501)
            return httpx.Response(200, json=[{'id': 501}])
        if p == '/core/Sightings/9001' and req.method == 'DELETE':
            tilstand['sletta'] = True
            return httpx.Response(204)
        return httpx.Response(404)

    _mock_klient(monkeypatch, handler)
    monkeypatch.setattr(ao3_api, '_omvende_verdilister', lambda gid=8: ({23: 'Stasjonær'}, {}, {}))
    monkeypatch.setattr(ao3_api, '_aktivitetsval_fra_liste', lambda gid=8: [{'id': '23', 'navn': 'Stasjonær'}])
    monkeypatch.setattr(ao3_api, '_verdilister', lambda gid=8: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    funn = ao3_api.hent_ao3_mine_funn({'s': 'ok'}, 17, days=7)
    assert funn['via'] == 'ao3'
    assert funn['sightings'][0]['isReporter'] is True
    assert funn['sightings'][0]['url'] == f'{ao3_api.AO3}/sighting/9001'

    det = ao3_api.hent_ao3_funn_detaljer({'s': 'ok'}, 17, 9001)
    assert det['ok'] is True
    assert det['via'] == 'ao3'
    assert det['coobservers'] == [{'alias': 'med1', 'name': 'Med', 'ao3Id': 99}]

    lagret = ao3_api.lagre_ao3_funn({'s': 'ok'}, 17, 9001, {'quantity': '5', 'comment': 'Ny'})
    assert lagret['ok'] is True
    assert lagret['bekreftet'] is True
    assert lagret['via'] == 'ao3'
    assert publisert == [9001]

    bilde = ao3_api.last_opp_bilde_ao3({'s': 'ok'}, 9001, 'data:image/jpeg;base64,YQ==')
    assert bilde == {'ok': True, 'verified': True, 'imageId': 501, 'imageCount': 1, 'via': 'ao3'}

    oppsett = ao3_api.ao3_observator_oppsett({'s': 'ok'}, 17, 9001)
    assert oppsett['ok'] is True
    assert oppsett['via'] == 'ao3'

    # Medobservatør (id=99) kan fjerna seg sjølv, men rapportør (id=17) blir avvist
    assert ao3_api.fjern_meg_ao3({'s': 'ok'}, 17, 9001)['ok'] is False
    fjerna = ao3_api.fjern_meg_ao3({'s': 'ok'}, 99, 9001)
    assert fjerna == {'ok': True, 'verified': True, 'via': 'ao3'}

    sletta = ao3_api.slett_ao3_funn({'s': 'ok'}, 17, 9001)
    assert sletta == {'ok': True, 'verified': True, 'via': 'ao3'}


def test_ao3_api_fanger_roterte_cookies(monkeypatch):
    def handter(req):
        return httpx.Response(
            200,
            json={'unreadConversationCount': 1, 'unreadNotificationCount': 2},
            headers={'Set-Cookie': 's=ny; Path=/; HttpOnly'},
        )

    orig_client = httpx.Client
    monkeypatch.setattr(ao3_api.httpx, 'Client',
                        lambda **kw: orig_client(transport=httpx.MockTransport(handter), **kw))
    svar = ao3_api.hent_ao3_uleste_meldinger({'s': 'gammal'})
    assert svar == {
        'nyeMeldinger': 1,
        'nyeVarsler': 2,
        'via': 'ao3',
        'refreshedAo3Cookies': {'s': 'ny'},
    }


def test_ao3_private_lokaliteter_ekstraherer_polygon(monkeypatch):
    def handter(req):
        return httpx.Response(200, json={
            'totalPages': 1,
            'data': [
                {
                    'id': 501,
                    'name': 'Mitt polygon',
                    'latitude': 60.1,
                    'longitude': 5.3,
                    'accuracy': 50,
                    'isPrivate': True,
                    'geometry': {
                        'type': 'Polygon',
                        'coordinates': [[[5.3, 60.1], [5.31, 60.1], [5.31, 60.11], [5.3, 60.1]]],
                    },
                },
            ],
        })

    orig_client = httpx.Client
    monkeypatch.setattr(ao3_api.httpx, 'Client',
                        lambda **kw: orig_client(transport=httpx.MockTransport(handter), **kw))
    svar = ao3_api.hent_ao3_private_lokaliteter({'s': 'ok'})
    assert svar['via'] == 'ao3'
    assert len(svar['sites']) == 1
    assert svar['sites'][0]['isPolygon'] is True
    assert len(svar['sites'][0]['polygonCoordinates']) == 4


def test_ao3_stadnamn_returnerer_streng(monkeypatch):
    def handter(req):
        assert req.url.path == '/core/Place/Name'
        assert req.url.params['longitude'] == '5.13'
        assert req.url.params['latitude'] == '59.72'
        return httpx.Response(200, json='Hiskhovet')

    orig_client = httpx.Client
    monkeypatch.setattr(ao3_api.httpx, 'Client',
                        lambda **kw: orig_client(transport=httpx.MockTransport(handter), **kw))
    assert ao3_api.hent_ao3_stadnamn({'s': 'ok'}, 59.72, 5.13) == 'Hiskhovet'


def test_fetch_ao_autocomplete_sjekkar_ao3_forst(monkeypatch):
    from src.api_handlers import fetch_ao_autocomplete

    monkeypatch.setattr(
        ao3_api,
        'hent_ao3_private_lokaliteter',
        lambda cookies: {
            'via': 'ao3',
            'sites': [
                {'id': 777, 'name': 'Hiskhovet', 'municipality': 'Bømlo'},
                {'id': 888, 'name': 'Annan stad', 'municipality': 'Stord'},
            ],
        },
    )
    res = fetch_ao_autocomplete('hisk', ao3_cookies='s=ok')
    assert len(res['results']) == 1
    assert res['results'][0]['id'] == 777
    assert res['results'][0]['value'] == 'Hiskhovet'
    assert res['results'][0]['isPrivate'] is True
    assert res['results'][0]['_source'] == 'ao3'


def test_ao3_funn_lenker_brukar_eintal_sighting():
    from pathlib import Path
    root = Path(__file__).resolve().parent.parent
    sendt_html = (root / 'public' / 'sendt.html').read_text(encoding='utf-8')
    ao3_api_py = (root / 'src' / 'ao3_api.py').read_text(encoding='utf-8')
    assert 'mobil.artsobservasjoner.no/sighting/' in sendt_html
    assert 'mobil.artsobservasjoner.no/sightings/' not in sendt_html
    assert "f'{AO3}/sighting/" in ao3_api_py
    assert "f'{AO3}/sightings/" not in ao3_api_py


def test_ao3_private_lokaliteter_hentar_koordinatar_fra_geometry(monkeypatch):
    def handter(req):
        return httpx.Response(200, json={
            'totalPages': 1,
            'data': [
                {
                    'id': 601,
                    'name': 'Ny AO3-lokalitet',
                    'latitude': None,
                    'longitude': None,
                    'accuracy': 25,
                    'isPrivate': True,
                    'geometry': {'type': 'Point', 'coordinates': [5.13, 59.72]},
                },
            ],
        })

    orig_client = httpx.Client
    monkeypatch.setattr(ao3_api.httpx, 'Client',
                        lambda **kw: orig_client(transport=httpx.MockTransport(handter), **kw))
    svar = ao3_api.hent_ao3_private_lokaliteter({'s': 'ok'})
    assert svar['via'] == 'ao3'
    assert len(svar['sites']) == 1
    assert svar['sites'][0]['id'] == 601
    assert svar['sites'][0]['lat'] == 59.72
    assert svar['sites'][0]['lon'] == 5.13


def test_ao3_mine_funn_brukar_last_number_of_days_og_norsk_dato(monkeypatch):
    """SearchAsList må senda lastNumberOfDays (ikkje startDate/endDate) og konvertera UTC-dato til norsk dato."""
    sendt_payloads = []

    def handter(req):
        if req.url.path == '/core/SightingSearch/SearchAsList':
            sendt_payloads.append(json.loads(req.content))
            return httpx.Response(200, json={
                'totalCount': 2,
                'sightings': [
                    {
                        'sightingId': 9101,
                        'taxon': {'id': 4372, 'vernacularName': {'name': 'kjøttmeis'}, 'scientificName': {'name': 'Parus major'}},
                        'site': {'id': 10, 'name': 'Byparken'},
                        'reporter': {'id': 17, 'userAlias': 'rep'},
                        'observers': [{'id': 17, 'userAlias': 'rep'}],
                        'quantity': 1,
                        # Vintertid (CET, UTC+1): 2026-12-14T23:00:00Z = 2026-12-15 i Noreg
                        'startDate': '2026-12-14T23:00:00Z',
                        'startTime': '09:00',
                        'hasImages': False,
                    },
                    {
                        'sightingId': 9102,
                        'taxon': {'id': 4372, 'vernacularName': {'name': 'kjøttmeis'}, 'scientificName': {'name': 'Parus major'}},
                        'site': {'id': 10, 'name': 'Byparken'},
                        'reporter': {'id': 17, 'userAlias': 'rep'},
                        'observers': [{'id': 17, 'userAlias': 'rep'}],
                        'quantity': 2,
                        # Sommartid (CEST, UTC+2): 2026-06-14T22:00:00Z = 2026-06-15 i Noreg
                        'startDate': '2026-06-14T22:00:00Z',
                        'startTime': '10:00',
                        'hasImages': False,
                    },
                ],
            })
        return httpx.Response(404)

    _mock_klient(monkeypatch, handter)
    res = ao3_api.hent_ao3_mine_funn({'s': 'ok'}, 17, days=2)

    assert len(sendt_payloads) == 1
    sp = sendt_payloads[0]['searchParameters']
    assert sp == {'myObservations': True, 'lastNumberOfDays': 2}
    assert 'startDate' not in sp
    assert 'endDate' not in sp
    assert 'speciesGroupIds' not in sp
    assert res['sightings'][0]['date'] == '2026-12-15'
    assert res['sightings'][1]['date'] == '2026-06-15'


def test_ao3_sjeldenhet_skjerming_blir_information(monkeypatch):
    def handler(req):
        if req.url.path == '/core/Sites/300':
            return httpx.Response(200, json={'latitude': 59.75, 'longitude': 5.25})
        if req.url.path == '/core/ValidationRules/ValidateSighting':
            tid = req.json if hasattr(req, 'json') else json.loads(req.content.decode())
            taxon = tid.get('taxonId')
            if taxon == 3853:
                return httpx.Response(200, json={'messages': [
                    {'warningLevel': 'Warning', 'header': 'Funn skjermes', 'body': 'Hønsehauk blir skjerma.'},
                ]})
            return httpx.Response(200, json={'messages': [
                {'warningLevel': 'Warning', 'header': 'Ekstremt sjelden', 'body': 'Krev LRSK-rapport'},
                {'warningLevel': 'Warning', 'header': 'Funn skjermes', 'body': 'Skjermes automatisk'},
            ]})
        return httpx.Response(404)

    _mock_klient(monkeypatch, handler)

    hauk = ao3_api.sjekk_ao3_sjeldenhet({'s': 'ok'}, 3853, 300, '2026-06-01')
    assert hauk['warning'] is None
    assert hauk['information'] == {'Header': 'Funn skjermes', 'Body': 'Hønsehauk blir skjerma.'}

    begge = ao3_api.sjekk_ao3_sjeldenhet({'s': 'ok'}, 3901, 300, '2026-06-01')
    assert begge['warning'] == {'Header': 'Ekstremt sjelden', 'Body': 'Krev LRSK-rapport'}
    assert begge['information'] == {'Header': 'Funn skjermes', 'Body': 'Skjermes automatisk'}


def test_ao3_funn_pa_lokalitet_sender_site_ids_utan_datofilter(monkeypatch):
    sendt_payloads = []

    def handter(req):
        if req.url.path == '/core/SightingSearch/SearchAsList':
            payload = json.loads(req.content)
            sendt_payloads.append(payload)
            site_ids = payload.get('searchParameters', {}).get('siteIds', [])
            if site_ids == [977924]:
                return httpx.Response(200, json={'totalCount': 0, 'sightings': []})
            return httpx.Response(200, json={
                'totalCount': 2778,
                'sightings': [
                    {
                        'sightingId': 42428032,
                        'taxon': {'id': 4372, 'vernacularName': {'name': 'kjøttmeis'}, 'scientificName': {'name': 'Parus major'}},
                        'site': {'id': 977934, 'name': 'Haugavegen'},
                        'reporter': {'id': 17, 'userAlias': 'rep'},
                        'observers': [{'id': 17, 'userAlias': 'rep'}],
                        'quantity': 3,
                        'startDate': '2026-12-16T23:00:00Z',
                        'startTime': '14:27',
                        'hasImages': False,
                    },
                ],
            })
        return httpx.Response(404)

    _mock_klient(monkeypatch, handter)

    tom = ao3_api.hent_ao3_funn_pa_lokalitet({'s': 'ok'}, 17, 977924, page=1, page_size=5)
    assert tom['total'] == 0
    assert tom['sightings'] == []
    assert tom['hasMore'] is False
    assert tom['via'] == 'ao3'

    full = ao3_api.hent_ao3_funn_pa_lokalitet({'s': 'ok'}, 17, 977934, page=1, page_size=5)
    assert sendt_payloads[1]['searchParameters'] == {'siteIds': [977934]}
    assert 'lastNumberOfDays' not in sendt_payloads[1]['searchParameters']
    assert 'myObservations' not in sendt_payloads[1]['searchParameters']
    assert sendt_payloads[1]['pagination'] == {'pageNumber': 1, 'pageSize': 5}
    assert full['total'] == 2778
    assert full['hasMore'] is True
    assert full['sightings'][0]['sightingId'] == 42428032
    assert full['sightings'][0]['date'] == '2026-12-17'

    ugyldig = ao3_api.hent_ao3_funn_pa_lokalitet({'s': 'ok'}, 17, 'abc')
    assert ugyldig['error'] is True
    assert len(sendt_payloads) == 2


def test_ao3_lagre_funn_endrar_dato_og_lokalitet_og_bekreftar(monkeypatch):
    tilstand = {
        'id': 9123,
        'sightingStateType': 'Published',
        'taxon': {'id': 4617, 'speciesGroupId': 8, 'vernacularName': {'name': 'løvsanger'}, 'scientificName': {'name': 'Phylloscopus trochilus'}},
        'site': {'id': 300, 'name': 'Melkevika'},
        'reporter': {'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'},
        'observers': [{'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'}],
        'quantity': 2,
        'activityId': 23,
        'stageId': None,
        'genderId': None,
        'startDate': '2026-06-01T00:00:00Z',
        'endDate': '2026-06-01T00:00:00Z',
        'startTime': '08:00',
        'endTime': '08:15',
        'comment': '',
    }
    sendt_dto = {}

    def handter(req):
        p = req.url.path
        if p == '/core/Sightings/9123' and req.method == 'GET':
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/9123/' and req.method == 'PUT':
            dto = json.loads(req.content)
            sendt_dto.clear()
            sendt_dto.update(dto)
            tilstand['startDate'] = dto['startDate']
            tilstand['endDate'] = dto['endDate']
            tilstand['site'] = {'id': dto['siteId'], 'name': 'Hiskholmen'}
            tilstand['sightingStateType'] = 'Unpublished'
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/Publish' and req.method == 'PUT':
            tilstand['sightingStateType'] = 'Published'
            return httpx.Response(200)
        return httpx.Response(404)

    _mock_klient(monkeypatch, handter)
    monkeypatch.setattr(ao3_api, '_omvende_verdilister', lambda gid=8: ({23: 'Stasjonær'}, {}, {}))
    monkeypatch.setattr(ao3_api, '_verdilister', lambda gid=8: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    res = ao3_api.lagre_ao3_funn(
        {'s': 'ok'}, 17, 9123,
        {'date': '2026-12-19', 'site_id': 977934, 'site_name': 'Hiskholmen'},
    )
    assert res['ok'] is True
    assert res['bekreftet'] is True
    assert sendt_dto['siteId'] == 977934
    assert sendt_dto['startDate'] == '2026-12-18T23:00:00.000Z'
    assert sendt_dto['endDate'] == '2026-12-18T23:00:00.000Z'
    assert res['ao']['UniversalDate'] == '2026-12-19'
    assert res['ao']['SiteId'] == 977934
    assert res['ao']['SiteName'] == 'Hiskholmen'

    # Avvik på tilbakelesing skal gi bekreftet=False
    tilstand_avvik = dict(tilstand, site={'id': 300, 'name': 'Melkevika'})
    def handter_avvik(req):
        if req.url.path == '/core/Sightings/9123' and req.method == 'GET':
            return httpx.Response(200, json=tilstand_avvik)
        if req.url.path == '/core/Sightings/9123/' and req.method == 'PUT':
            return httpx.Response(200, json=tilstand_avvik)
        if req.url.path == '/core/Sightings/Publish' and req.method == 'PUT':
            return httpx.Response(200)
        return httpx.Response(404)

    _mock_klient(monkeypatch, handter_avvik)
    avvik = ao3_api.lagre_ao3_funn({'s': 'ok'}, 17, 9123, {'site_id': 977934})
    assert avvik['ok'] is True
    assert avvik['bekreftet'] is False


def test_ao3_lagre_funn_endrar_klokkeslett_ogsaa_utan_end_date(monkeypatch):
    tilstand = {
        'id': 9124,
        'sightingStateType': 'Published',
        'taxon': {'id': 4617, 'speciesGroupId': 8, 'vernacularName': {'name': 'løvsanger'}, 'scientificName': {'name': 'Phylloscopus trochilus'}},
        'site': {'id': 300, 'name': 'Melkevika'},
        'reporter': {'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'},
        'observers': [{'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'}],
        'quantity': 1,
        'activityId': 23,
        'stageId': None,
        'genderId': None,
        'startDate': '2026-12-21T00:00:00Z',
        'endDate': None,
        'startTime': None,
        'endTime': None,
        'comment': '',
    }
    sendt_dto = {}

    def handter(req):
        p = req.url.path
        if p == '/core/Sightings/9124' and req.method == 'GET':
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/9124/' and req.method == 'PUT':
            dto = json.loads(req.content)
            sendt_dto.clear()
            sendt_dto.update(dto)
            tilstand['startTime'] = dto['startTime']
            # AO3 kan returnera endTime=None når startTime == endTime
            tilstand['endTime'] = None if dto['endTime'] == dto['startTime'] else dto['endTime']
            tilstand['sightingStateType'] = 'Unpublished'
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/Publish' and req.method == 'PUT':
            tilstand['sightingStateType'] = 'Published'
            return httpx.Response(200)
        return httpx.Response(404)

    _mock_klient(monkeypatch, handter)
    monkeypatch.setattr(ao3_api, '_omvende_verdilister', lambda gid=8: ({23: 'Stasjonær'}, {}, {}))
    monkeypatch.setattr(ao3_api, '_verdilister', lambda gid=8: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    enkelt = ao3_api.lagre_ao3_funn({'s': 'ok'}, 17, 9124, {'time_from': '09:15', 'time_to': '09:15'})
    assert enkelt['ok'] is True
    assert enkelt['bekreftet'] is True
    assert sendt_dto['startTime'] == '09:15'
    assert sendt_dto['endTime'] == '09:15'
    assert enkelt['ao']['FormattedTime'] == '09:15'

    intervall = ao3_api.lagre_ao3_funn({'s': 'ok'}, 17, 9124, {'time_from': '09:15', 'time_to': '11:30'})
    assert intervall['ok'] is True
    assert intervall['bekreftet'] is True
    assert intervall['ao']['FormattedTime'] == '09:15-11:30'


def test_ao3_medobservator_utan_useralias_og_lagring_med_ao3_id(monkeypatch):
    tilstand = {
        'id': 9125,
        'sightingStateType': 'Published',
        'taxon': {'id': 4617, 'speciesGroupId': 8, 'vernacularName': {'name': 'løvsanger'}, 'scientificName': {'name': 'Phylloscopus trochilus'}},
        'site': {'id': 300, 'name': 'Melkevika'},
        'reporter': {'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'},
        'observers': [{'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'}],
        'quantity': 1,
        'activityId': 23,
        'stageId': None,
        'genderId': None,
        'startDate': '2026-12-30T00:00:00Z',
        'endDate': None,
        'startTime': None,
        'endTime': None,
        'comment': '',
    }
    sok_kall = []

    def handter(req):
        p = req.url.path
        if p == '/core/Users/Search':
            q = req.url.params.get('searchRequest', '')
            sok_kall.append(q)
            if q in ('Marit dj', 'Marit Djønne'):
                # Realistisk AO3-svar utan userAlias
                return httpx.Response(200, json=[{'id': 4321, 'name': 'Marit Djønne', 'city': 'Bremnes'}])
            return httpx.Response(200, json=[])
        if p == '/core/Sightings/9125' and req.method == 'GET':
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/9125/' and req.method == 'PUT':
            dto = json.loads(req.content)
            tilstand['observers'] = [{'id': i, 'name': f'B{i}'} for i in dto['observerIds']]
            tilstand['sightingStateType'] = 'Unpublished'
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/Publish' and req.method == 'PUT':
            tilstand['sightingStateType'] = 'Published'
            return httpx.Response(200)
        return httpx.Response(404)

    _mock_klient(monkeypatch, handter)
    monkeypatch.setattr(ao3_api, '_omvende_verdilister', lambda gid=8: ({23: 'Stasjonær'}, {}, {}))
    monkeypatch.setattr(ao3_api, '_verdilister', lambda gid=8: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    # 1. Søket fell tilbake til namn som alias når AO3 manglar userAlias
    obs = ao3_api.sok_ao3_observatorer({'s': 'ok'}, 'Marit dj')
    assert obs['via'] == 'ao3'
    assert obs['results'] == [{
        'id': 4321,
        'name': 'Marit Djønne',
        'alias': 'Marit Djønne',
        'city': 'Bremnes',
        'isCoObserver': False,
    }]

    # 2. Lagring med ao3Id i ao3Members slepp ekstra brukaroppslag og lagrar rett ID
    sok_kall.clear()
    res_id = ao3_api.lagre_ao3_funn({'s': 'ok'}, 17, 9125, {
        'coobservers': {
            'mode': 'replace',
            'aliases': ['maritd'],
            'ao3Members': [{'ao3Id': 4321, 'alias': 'maritd', 'name': 'Marit Djønne'}],
        },
    })
    assert res_id['ok'] is True
    assert res_id['bekreftet'] is True
    assert [o['id'] for o in tilstand['observers']] == [17, 4321]
    assert sok_kall == []

    # 3. Gammalt AO2-alias utan ao3Id fell tilbake til namnesøk når alias-søk gir 0 treff
    tilstand['observers'] = [{'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'}]
    res_navn = ao3_api.lagre_ao3_funn({'s': 'ok'}, 17, 9125, {
        'coobservers': {
            'mode': 'replace',
            'aliases': ['gammalt-ao2-alias'],
            'ao3Members': [{'alias': 'gammalt-ao2-alias', 'name': 'Marit Djønne'}],
        },
    })
    assert res_navn['ok'] is True
    assert res_navn['bekreftet'] is True
    assert [o['id'] for o in tilstand['observers']] == [17, 4321]
    assert sok_kall == ['gammalt-ao2-alias', 'Marit Djønne']


@pytest.mark.parametrize('modus,ao3_id,alias,ventet', [
    ('add', 72, 'kari', [71, 72]),
    ('remove', 71, 'ola', []),
    ('replace', 72, 'kari', [72]),
])
def test_rapportoren_settes_ikke_inn_paa_andrehaandsopplysning(monkeypatch, modus, ao3_id, alias, ventet):
    tilstand = {
        'id': 9130,
        'sightingStateType': 'Published',
        'taxon': {'id': 4372, 'speciesGroupId': 8, 'vernacularName': {'name': 'kjøttmeis'}},
        'site': {'id': 349566, 'name': 'Test'},
        'reporter': {'id': 17, 'userAlias': 'rep', 'name': 'Rapportør'},
        'quantity': 1,
        'startDate': '2027-01-01T00:00:00',
        'endDate': '2027-01-01T00:00:00',
        'startTime': '10:00',
        'endTime': '10:00',
        'observers': [{'id': 71, 'userAlias': 'ola', 'name': 'Ola N'}],
        'observerIds': [71],
    }

    def handter(req):
        p = req.url.path
        if p == '/core/Sightings/9130' and req.method == 'GET':
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/9130/' and req.method == 'PUT':
            dto = json.loads(req.content)
            tilstand['observerIds'] = dto['observerIds']
            tilstand['observers'] = [{'id': i, 'userAlias': f'u{i}', 'name': f'B{i}'} for i in dto['observerIds']]
            tilstand['sightingStateType'] = 'Unpublished'
            return httpx.Response(200, json=tilstand)
        if p == '/core/Sightings/Publish' and req.method == 'PUT':
            tilstand['sightingStateType'] = 'Published'
            return httpx.Response(200)
        return httpx.Response(404)

    _mock_klient(monkeypatch, handter)
    monkeypatch.setattr(ao3_api, '_omvende_verdilister', lambda gid=8: ({23: 'Stasjonær'}, {}, {}))
    monkeypatch.setattr(ao3_api, '_verdilister', lambda gid=8: ({'stasjonær': 23}, {'': 0}, {'': 0}))

    res = ao3_api.lagre_ao3_funn({'s': 'ok'}, 17, 9130, {
        'coobservers': {
            'mode': modus,
            'aliases': [alias],
            'ao3Members': [{'ao3Id': ao3_id, 'alias': alias, 'name': alias.title()}],
        },
    })
    assert res['ok'] is True
    assert tilstand['observerIds'] == ventet




