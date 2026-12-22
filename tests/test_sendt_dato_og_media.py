"""Testar for datofiltrering, områdeberiking og dagsbilete på Tidlegare sende."""

from unittest.mock import patch

import httpx

from src import ao3_api
from src.ao_sightings import fetch_sightings_media
from src.location_db import LocationDB


def test_hent_ao3_mine_funn_med_eksakt_dato_sender_fromdate_og_filtrerer(monkeypatch):
    """Når `date` er sett skal SearchAsList bruka fromDate/toDate og berre returnera funn frå den datoen."""
    sendt_payloads = []

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == '/core/SightingSearch/SearchAsList':
            import json
            sendt_payloads.append(json.loads(req.content.decode('utf-8')))
            return httpx.Response(200, json={
                'totalCount': 2,
                'sightings': [
                    {
                        'sightingId': 501,
                        'taxon': {'id': 4600, 'speciesGroupId': 8, 'vernacularName': {'name': 'kjøttmeis'}, 'scientificName': {'name': 'Parus major'}},
                        'site': {'id': 123, 'name': 'Herdla', 'municipalityName': 'Askøy', 'countyName': 'Vestland'},
                        'startDate': '2026-05-17T08:00:00Z',
                        'startTime': '10:00',
                        'quantity': 2,
                        'hasImages': True,
                        'reporter': {'id': 42, 'userAlias': 'espen'},
                        'observers': [{'id': 42}],
                    },
                    {
                        'sightingId': 502,
                        'taxon': {'id': 4617, 'speciesGroupId': 8, 'vernacularName': {'name': 'løvsanger'}, 'scientificName': {'name': 'Phylloscopus trochilus'}},
                        'site': {'id': 123, 'name': 'Herdla'},
                        'startDate': '2026-05-16T08:00:00Z',
                        'quantity': 1,
                        'hasImages': False,
                        'reporter': {'id': 42, 'userAlias': 'espen'},
                        'observers': [{'id': 42}],
                    },
                ],
            })
        return httpx.Response(404)

    monkeypatch.setattr(
        ao3_api,
        '_klient',
        lambda cookies, timeout=20: httpx.Client(transport=httpx.MockTransport(handler)),
    )

    res = ao3_api.hent_ao3_mine_funn({'cookie': 'ok'}, 42, date='2026-05-17')
    assert res['via'] == 'ao3'
    assert res['date'] == '2026-05-17'
    assert len(res['sightings']) == 1
    assert res['sightings'][0]['sightingId'] == 501
    assert res['sightings'][0]['municipality'] == 'Askøy'
    assert res['sightings'][0]['county'] == 'Vestland'
    assert res['sightings'][0]['speciesGroupId'] == 8
    sp = sendt_payloads[0]['searchParameters']
    assert sp['fromDate'] == '2026-05-17T00:00:00'
    assert sp['toDate'] == '2026-05-17T23:59:59'
    assert 'lastNumberOfDays' not in sp


def test_hent_ao3_funn_media_returnerer_smabilete_og_hoppar_over_lyd(monkeypatch):
    """hent_ao3_funn_media byggjer medialibrary-URL-ar frå AO3 sitt fileId-felt og hoppar over lyd."""
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == '/core/MediaFiles/BySightingId/501':
            return httpx.Response(200, json=[
                {
                    'id': 9001,
                    'fileId': '7df72830-2077-470f-a0e8-c73842a2fa15',
                    'name': 'kjottmeis.jpg',
                    'description': 'Herdla i morgonsol',
                },
                {
                    'id': 9002,
                    'mediaType': 'Audio',
                    'fileId': '11111111-2222-3333-4444-555555555555',
                },
                {
                    'id': 9003,
                    'fileId': '../ugyldig',
                },
            ])
        return httpx.Response(404)

    monkeypatch.setattr(
        ao3_api,
        '_klient',
        lambda cookies, timeout=15: httpx.Client(transport=httpx.MockTransport(handler)),
    )

    res = ao3_api.hent_ao3_funn_media({'cookie': 'ok'}, [501, 501, 'ugyldig'])
    assert res['via'] == 'ao3'
    assert len(res['images']) == 1
    assert res['images'][0]['id'] == 9001
    assert res['images'][0]['thumbUrl'] == 'https://mobil.artsobservasjoner.no/medialibrary/7df72830-2077-470f-a0e8-c73842a2fa15?preset=small'
    assert res['images'][0]['fullUrl'] == 'https://mobil.artsobservasjoner.no/medialibrary/7df72830-2077-470f-a0e8-c73842a2fa15?preset=large'
    assert res['images'][0]['caption'] == 'Herdla i morgonsol'


def test_fetch_sightings_media_ao2_reserveloysing():
    """AO2-reserven plukkar ut faktiske MediaLibrary-bilete frå /Sighting/{id}."""
    html = (
        '<html><body><a href="/LogOff">Logg ut</a>'
        '<div class="thumbnailwrapper"><a href="/Image/3713154">'
        '<img src="/MediaLibrary/2026/12/xyz_thumbnail.jpg"></a></div>'
        '</body></html>'
    )

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == '/Sighting/777':
            return httpx.Response(200, text=html)
        return httpx.Response(404)

    orig_client = httpx.Client
    with patch('src.ao_sightings.httpx.Client', lambda **kw: orig_client(transport=httpx.MockTransport(handler))):
        res = fetch_sightings_media('tok', 'auth', [777])

    assert res['via'] == 'ao2'
    assert len(res['images']) == 1
    assert res['images'][0]['thumbUrl'] == 'https://www.artsobservasjoner.no/MediaLibrary/2026/12/xyz_thumbnail.jpg'
    assert res['images'][0]['fullUrl'] == 'https://www.artsobservasjoner.no/MediaLibrary/2026/12/xyz_image.jpg'


def test_location_db_get_sites_area_map(tmp_path):
    """LocationDB.get_sites_area_map returnerer kommune og fylke for fleire lokalitetar i eitt kall."""
    db = LocationDB(tmp_path / 'loc.db')
    db.upsert_locations([
        {'id': 1001, 'name': 'Herdla', 'lat': 60.57, 'lon': 4.95, 'municipality': 'Askøy', 'county': 'Vestland'},
        {'id': 1002, 'name': 'Stord', 'lat': 59.78, 'lon': 5.50, 'municipality': 'Stord', 'county': 'Vestland'},
    ])
    area_map = db.get_sites_area_map([1001, '1002', 'ugyldig', 9999])
    assert area_map == {
        1001: {'municipality': 'Askøy', 'county': 'Vestland'},
        1002: {'municipality': 'Stord', 'county': 'Vestland'},
    }


def test_hent_ao3_funn_antall_hentar_og_handterer_ukjent_og_feil(monkeypatch):
    """hent_ao3_funn_antall hentar quantity frå /core/Sightings/{id} og handterer None/404 gracefully."""
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == '/core/Sightings/501':
            return httpx.Response(200, json={'sightingId': 501, 'quantity': 7})
        if req.url.path == '/core/Sightings/502':
            return httpx.Response(200, json={'sightingId': 502, 'quantity': None})
        return httpx.Response(404)

    monkeypatch.setattr(
        ao3_api,
        '_klient',
        lambda cookies, timeout=15: httpx.Client(transport=httpx.MockTransport(handler)),
    )

    res = ao3_api.hent_ao3_funn_antall({'cookie': 'ok'}, [501, '501', 502, 999, 'ugyldig'])
    assert res == {
        'quantities': {'501': '7', '502': ''},
        'via': 'ao3',
    }


def test_hent_ao3_funn_antall_gir_needs_login_ved_401(monkeypatch):
    """401 frå AO3 gir needsLogin utan å krasja."""
    monkeypatch.setattr(
        ao3_api,
        '_klient',
        lambda cookies, timeout=15: httpx.Client(
            transport=httpx.MockTransport(lambda req: httpx.Response(401))
        ),
    )
    res = ao3_api.hent_ao3_funn_antall({'cookie': 'utlopt'}, [501])
    assert res == {'quantities': {}, 'needsLogin': True}

