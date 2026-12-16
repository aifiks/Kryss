import threading
import time
import os
import sys
import json
from http.server import HTTPServer
import requests

import pytest

# Ensure repo root is importable
REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

from server import Handler, _stats


def start_server(port):
    server = HTTPServer(('', port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def test_species_parsing(monkeypatch):
    # Provide fake HTML with two span.itemjson entries
    item1 = json.dumps({'taxonid': 1, 'taxonname': 'House Sparrow', 'scientificname': 'Passer domesticus', 'leaf': 'true'})
    item2 = json.dumps({'taxonid': 2, 'taxonname': 'Rock Dove', 'scientificname': 'Columba livia', 'leaf': 'true'})
    fake_html = f'<span class="itemjson">{item1}</span><span class="itemjson">{item2}</span>'

    class FakeResponse:
        status_code = 200
        text = fake_html
        def raise_for_status(self):
            pass

    class FakeClient:
        def __init__(self, **kwargs):
            pass
        def get(self, url, **kwargs):
            return FakeResponse()
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass

    monkeypatch.setattr('httpx.Client', FakeClient)

    port = 38003
    srv = start_server(port)
    time.sleep(0.05)

    r = requests.get(f'http://127.0.0.1:{port}/api/species?search=sparrow')
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, list)
    assert any(d.get('taxonName') == 'House Sparrow' for d in data)

    srv.shutdown()


def test_logview_monkeypatch(monkeypatch):
    # Reset stats
    _stats['total'] = 0
    _stats['per_ip'] = {}
    _stats['per_ua'] = {}

    called = {'sqlite': False}

    def fake_log_view(ip, ua, device_id=''):
        called['sqlite'] = True

    from src import sqlite_log
    import server as server_mod
    monkeypatch.setattr(sqlite_log, 'log_view', fake_log_view)

    port = 38004
    srv = start_server(port)
    time.sleep(0.05)

    headers = {'User-Agent': 'pytest-agent/1.0'}
    r = requests.post(f'http://127.0.0.1:{port}/api/logview', headers=headers)
    assert r.status_code == 200
    assert r.json().get('ok') is True
    assert _stats['total'] == 1
    assert called['sqlite'] is True

    srv.shutdown()


def test_species_artskart2_reserve_filtrerer_gruppe_og_norge(monkeypatch):
    """Når AO /Taxon/PickerSearch feilar, skal Artskart2-reserven berre sleppa gjennom
    artar i rett artsgruppe — og for fugl strengt avgrensa til Norgeslista 2025
    (aldri miltbregne, kastanjekronesanger eller cettisanger som ikkje står på lista)."""
    from src.api_handlers import handle_species_search

    kalla_urler = []

    class FakeArtskartResp:
        def raise_for_status(self):
            pass

        def json(self):
            return [
                # Fugleart på Norgeslista 2025 -> SKAL med
                {
                    'ValidScientificNameId': 154861,
                    'TaxonId': 154861,
                    'PrefferedPopularname': 'portugiserlire',
                    'ValidScientificName': 'Calonectris borealis',
                    'TaxonGroupId': 8,
                    'ExistsInCountry': True,
                    'CategoryValue': 22,
                    'SubSpecies': None,
                    'IsDeleted': False,
                },
                # Fugleart som ikkje står på Norgeslista 2025 -> SKAL bort
                {
                    'ValidScientificNameId': 154958,
                    'TaxonId': 115649,
                    'PrefferedPopularname': 'cettisanger',
                    'ValidScientificName': 'Cettia cetti',
                    'TaxonGroupId': 8,
                    'ExistsInCountry': True,
                    'CategoryValue': 22,
                    'SubSpecies': None,
                    'IsDeleted': False,
                },
                # Utanlandsk fugl (ikkje på Norgeslista) -> SKAL bort
                {
                    'ValidScientificNameId': 182800,
                    'TaxonId': 156717,
                    'PrefferedPopularname': 'kastanjekronesanger',
                    'ValidScientificName': 'Cettia major',
                    'TaxonGroupId': 8,
                    'ExistsInCountry': False,
                    'CategoryValue': 22,
                    'SubSpecies': None,
                    'IsDeleted': False,
                },
                # Slekt (CategoryValue < 22) -> SKAL bort
                {
                    'ValidScientificNameId': 154957,
                    'TaxonId': 115648,
                    'PrefferedPopularname': None,
                    'ValidScientificName': 'Cettia',
                    'TaxonGroupId': 8,
                    'ExistsInCountry': True,
                    'CategoryValue': 19,
                    'SubSpecies': None,
                    'IsDeleted': False,
                },
                # Karplante (miltbregne) -> SKAL bort
                {
                    'ValidScientificNameId': 162888,
                    'TaxonId': 131702,
                    'PrefferedPopularname': 'miltbregne',
                    'ValidScientificName': 'Ceterach officinarum',
                    'TaxonGroupId': 19,
                    'ExistsInCountry': True,
                    'CategoryValue': 22,
                    'SubSpecies': None,
                    'IsDeleted': False,
                },
                # Pattedyr (elg, TaxonGroupId 51) -> SKAL bort for fugl, SKAL med for pattedyr
                {
                    'ValidScientificNameId': 48103,
                    'TaxonId': 48103,
                    'PrefferedPopularname': 'elg',
                    'ValidScientificName': 'Alces alces',
                    'TaxonGroupId': 51,
                    'ExistsInCountry': True,
                    'CategoryValue': 22,
                    'SubSpecies': None,
                    'IsDeleted': False,
                },
                # Underart på Norgeslista 2025 -> berre med når dont_include_sub='false'
                {
                    'ValidScientificNameId': 999001,
                    'TaxonId': 999001,
                    'PrefferedPopularname': 'rødvingetrost, underarten coburni',
                    'ValidScientificName': 'Turdus iliacus subsp. coburni',
                    'TaxonGroupId': 8,
                    'ExistsInCountry': True,
                    'CategoryValue': 23,
                    'SubSpecies': 'coburni',
                    'IsDeleted': False,
                },
            ]

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def get(self, url, **kwargs):
            kalla_urler.append(url)
            if '/Taxon/PickerSearch' in url:
                raise RuntimeError('AO2 nede (503)')
            assert 'artskart2.artsdatabanken.no/publicapi/api/taxon' in url
            return FakeArtskartResp()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

    monkeypatch.setattr('src.api_handlers.httpx.Client', FakeClient)

    # Fuglesøk utan underartar: berre portugiserlire (Norgeslista 2025)
    res_fugl = handle_species_search('portugis', dont_include_sub='true', species_group='8')
    assert '/Taxon/PickerSearch' in kalla_urler[0]
    assert 'artskart2.artsdatabanken.no' in kalla_urler[1]
    assert [r['taxonName'] for r in res_fugl] == ['portugiserlire']
    assert res_fugl[0]['taxonId'] == 154861
    assert res_fugl[0]['speciesGroupId'] == '8'

    # Fuglesøk med underartar: portugiserlire + Norgeslista-underarten coburni
    res_med_sub = handle_species_search('portugis', dont_include_sub='false', species_group='8')
    assert [r['taxonId'] for r in res_med_sub] == [154861, 999001]

    # Pattedyrsøk (AO gruppe '11' -> Artskart2 TaxonGroupId 51): berre elg, aldri fugl/bregne
    res_pattedyr = handle_species_search('elg', dont_include_sub='true', species_group='11')
    assert [r['taxonName'] for r in res_pattedyr] == ['elg']
    assert res_pattedyr[0]['speciesGroupId'] == '11'


