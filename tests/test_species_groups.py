"""Tester for artsgrupper (Fase 1 & 3: pattedyr i søk, verdilister, CSV og AO2/AO3-import)."""

import json
from pathlib import Path
from unittest.mock import MagicMock, patch

from src.ao3_import import _prepare, _verdilister
from src.ao_import import observations_to_csv
from src.ao_import_httpx import _obs_species_group, post_with_curl
from src.api_handlers import _normaliser_artsgruppe, fetch_ao_autocomplete, handle_species_search


def test_normaliser_artsgruppe():
    assert _normaliser_artsgruppe('8') == '8'
    assert _normaliser_artsgruppe('11') == '11'
    assert _normaliser_artsgruppe(11) == '11'
    assert _normaliser_artsgruppe('999') == '8'
    assert _normaliser_artsgruppe('') == '8'
    assert _normaliser_artsgruppe(None) == '8'


def test_handle_species_search_sender_artsgruppe():
    mock_resp = MagicMock()
    mock_resp.text = (
        '<span class="itemjson">{"taxonid": "48103", "taxonname": "elg", "speciesgroupid": "11"}</span>'
        '<span class="itemjson">{"taxonid": "4547", "taxonname": "kjøttmeis", "speciesgroupid": "8"}</span>'
    )
    mock_resp.raise_for_status = MagicMock()

    mock_client = MagicMock()
    mock_client.__enter__ = MagicMock(return_value=mock_client)
    mock_client.__exit__ = MagicMock(return_value=False)
    mock_client.get.return_value = mock_resp

    with patch('src.api_handlers.httpx.Client', return_value=mock_client):
        result = handle_species_search('elg', species_group='11')

    called_url = mock_client.get.call_args[0][0]
    assert 'speciesGroup=11' in called_url
    assert len(result) == 1
    assert result[0]['taxonId'] == '48103'
    assert result[0]['speciesGroupId'] == '11'


def test_fetch_ao_autocomplete_hopper_over_lokal_db_for_ikke_fugl():
    mock_db = MagicMock()
    res = fetch_ao_autocomplete('hytte', location_db=mock_db, species_group_id='11')
    mock_db.search_by_name.assert_not_called()
    assert res['results'] == []
    assert res['not_logged_in'] is True


def test_pattedyr_lister_json_struktur():
    sti = Path(__file__).resolve().parent.parent / 'public' / 'data' / 'pattedyr_lister.json'
    assert sti.exists()
    data = json.loads(sti.read_text(encoding='utf-8'))
    assert data['speciesGroupId'] == 11
    assert data['name'] == 'Pattedyr'
    for nokkel in ('activities', 'stages', 'genders', 'units', 'discoveryMethods', 'determinationMethods'):
        assert isinstance(data[nokkel], list) and len(data[nokkel]) > 0
        assert all('value' in r and 'label' in r for r in data[nokkel])
    assert any(a['value'] == '23' and a.get('selected') for a in data['activities'])
    assert any(u['value'] == '9' and u.get('selected') for u in data['units'])
    assert any(m['value'] == '1' and m.get('selected') for m in data['discoveryMethods'])


def test_observations_to_csv_pattedyr_kolonner():
    obs = [{
        'species': {'taxonName': 'elg', 'taxonId': 48103, 'speciesGroupId': '11'},
        'speciesGroupId': 11,
        'placeId': 999999,
        'timestamp': '2026-11-19T12:00:00Z',
        'count': 2,
        'unit': 'Individer',
        'age': 'Voksen',
        'gender': 'Hunn',
        'activity': 'Stasjonær',
        'discoveryMethod': 'Observasjon',
    }]
    csv_tekst = observations_to_csv(obs, species_group_id='11')
    linjer = csv_tekst.split('\r\n')
    header = linjer[0].split('\t')
    rad = linjer[1].split('\t')
    assert 'Superlokalitet' not in header
    assert 'Enhet' in header
    assert 'Metode' in header
    assert rad[header.index('Artsnavn')] == 'elg'
    assert rad[header.index('Enhet')] == 'Individer'
    assert rad[header.index('Metode')] == 'Observasjon'


def test_post_with_curl_splitter_blandede_artsgrupper():
    obs_fugl = {'species': {'taxonName': 'kjøttmeis'}, 'speciesGroupId': 8, 'placeId': 1}
    obs_pattedyr = {'species': {'taxonName': 'elg'}, 'speciesGroupId': 11, 'placeId': 2}
    assert _obs_species_group(obs_fugl) == '8'
    assert _obs_species_group(obs_pattedyr) == '11'

    with patch('src.ao_import_httpx._post_single_group_with_curl') as mock_single:
        mock_single.side_effect = [
            {'success': True, 'published': True, 'count': 1, 'imagesUploaded': 0, 'imagesFailed': 0, 'notPublished': []},
            {'success': True, 'published': True, 'count': 1, 'imagesUploaded': 0, 'imagesFailed': 0, 'notPublished': []},
        ]
        res = post_with_curl([obs_fugl, obs_pattedyr], login_token='lt', auth_cookie='ac')

    assert res['success'] is True
    assert res['count'] == 2
    assert mock_single.call_count == 2
    assert mock_single.call_args_list[0].kwargs['species_group_id'] == '8'
    assert mock_single.call_args_list[1].kwargs['species_group_id'] == '11'


def test_ao3_prepare_pattedyr():
    _verdilister.cache_clear()
    funn = {
        'species': {'taxonId': 48103, 'taxonName': 'elg', 'speciesGroupId': 11},
        'speciesGroupId': 11,
        'placeId': 999999,
        'count': 1,
        'timestamp': '2026-11-19T12:00:00Z',
        'activity': 'Stasjonær',
        'age': 'Voksen',
        'gender': 'Hann',
    }
    with patch('src.ao3_import._ao3_art', return_value={'speciesGroupId': 11, 'vernacularName': {'name': 'elg'}}), \
         patch('src.ao3_import._verdilister', return_value=(
             {'stasjonær': 23}, {'voksen': 58}, {'hann': 1}, {'individer': 9}, {'observasjon': 1}
         )):
        felter = _prepare(funn)
    assert felter['taxonId'] == 48103
    assert felter['activityId'] == 23
    assert felter['stageId'] == 58
    assert felter['genderId'] == 1


def test_server_species_api_videresender_species_group():
    import server
    from urllib.parse import urlparse

    handler = MagicMock()
    handler._send_json = MagicMock()
    parsed = urlparse('/api/species?search=elg&speciesGroup=11')

    with patch.object(server, 'handle_species_search', return_value=[{'taxonId': '48103', 'taxonName': 'elg'}]) as mock_search:
        server.Handler._handle_species_api(handler, parsed)

    mock_search.assert_called_once()
    assert mock_search.call_args.args[0] == 'elg'
    assert mock_search.call_args.kwargs.get('species_group') == '11'
    handler._send_json.assert_called_once()


def test_artsgrupper_index_og_gruppe_11_json():
    rot = Path(__file__).resolve().parent.parent / 'public' / 'data' / 'artsgrupper'
    index_sti = rot / 'index.json'
    assert index_sti.exists()
    index_data = json.loads(index_sti.read_text(encoding='utf-8'))
    assert index_data['defaultGroupId'] == '8'
    grupper = {str(g['id']): g for g in index_data['groups']}
    assert '8' in grupper and grupper['8']['enabled'] is True
    assert grupper['8']['requiresPrivateSite'] is False
    assert '11' in grupper and grupper['11']['enabled'] is True
    assert grupper['11']['requiresPrivateSite'] is True
    assert grupper['11']['hasOfflineSpecies'] is True
    assert grupper['11']['speciesFile'] == '/data/artsgrupper/arter_11.json'

    arter_11 = rot / 'arter_11.json'
    assert arter_11.exists()
    arter_liste = json.loads(arter_11.read_text(encoding='utf-8'))
    assert len(arter_liste) > 50
    assert any(a.get('norwegian') == 'elg' and a.get('nynorsk') == 'elg' for a in arter_liste)
    assert any(a.get('norwegian') == 'rødrev' and a.get('nynorsk') == 'raudrev' for a in arter_liste)

    gruppe_11 = rot / 'gruppe_11.json'
    assert gruppe_11.exists()
    data = json.loads(gruppe_11.read_text(encoding='utf-8'))
    assert data['speciesGroupId'] == 11
    assert len(data['activities']) > 0
    assert len(data['units']) > 0
    assert any(u['value'] == '9' and u.get('selected') for u in data['units'])
    assert any(m['value'] == '1' and m.get('selected') for m in data['discoveryMethods'])


def test_species_groups_register_skalerer_til_flere_grupper():
    from src import species_groups

    utvidet = (
        {'id': '8', 'nameNb': 'Fugler', 'enabled': True, 'requiresPrivateSite': False, 'csvTemplate': 'bird'},
        {'id': '11', 'nameNb': 'Pattedyr', 'enabled': True, 'requiresPrivateSite': True, 'csvTemplate': 'standard'},
        {'id': '14', 'nameNb': 'Sommerfugler', 'enabled': True, 'requiresPrivateSite': True, 'csvTemplate': 'standard'},
    )
    with patch.object(species_groups, 'hent_artsgrupper', return_value=utvidet):
        assert species_groups.normaliser_artsgruppe('14') == '14'
        assert species_groups.krever_privat_lokalitet('8') is False
        assert species_groups.krever_privat_lokalitet('11') is True
        assert species_groups.krever_privat_lokalitet('14') is True
        assert species_groups.hent_csv_mal('8') == 'bird'
        assert species_groups.hent_csv_mal('14') == 'standard'
        assert _obs_species_group({'speciesGroupId': 14}) == '14'

        csv_tekst = observations_to_csv(
            [{'species': {'taxonName': 'neslesommerfugl'}, 'speciesGroupId': 14, 'placeId': 5, 'count': 1, 'unit': 'Individer', 'discoveryMethod': 'Håv'}],
            species_group_id='14',
        )
        header = csv_tekst.split('\r\n')[0].split('\t')
        assert 'Superlokalitet' not in header
        assert 'Enhet' in header and 'Metode' in header


def test_sync_species_group_lists_bygg_gruppe_fil():
    from tools.sync_species_group_lists import bygg_gruppe_fil

    raadata = {
        'speciesGroupActivities': [{
            'speciesGroupId': 1,
            'activityCategories': [{
                'resourceLabel': 'Vekst',
                'activity': [{'id': 23, 'resourceLabel': 'Stasjonær'}],
            }],
        }],
        'speciesGroupStages': [{'speciesGroupId': 1, 'stages': [{'id': 10, 'resourceLabel': 'Blomstrende'}]}],
        'speciesGroupGenders': [{'speciesGroupId': 1, 'genders': []}],
        'speciesGroupUnits': [{'speciesGroupId': 1, 'units': [{'id': 9, 'resourceLabel': 'Individer'}]}],
        'speciesGroupDiscoveryMethods': [{'speciesGroupId': 1, 'discoveryMethods': []}],
    }
    res = bygg_gruppe_fil(raadata, 1, navn='Karplanter')
    assert res['speciesGroupId'] == 1
    assert res['name'] == 'Karplanter'
    assert res['activities'][0]['selected'] is True
    assert res['stages'] == [{'value': '10', 'label': 'Blomstrende'}]
    assert res['genders'] == []
    assert res['units'] == [{'value': '9', 'label': 'Individer', 'selected': True}]


def test_alle_ti_ao_artsgrupper_er_registrert_og_gyldige():
    rot = Path(__file__).resolve().parent.parent / 'public' / 'data' / 'artsgrupper'
    index_data = json.loads((rot / 'index.json').read_text(encoding='utf-8'))
    grupper = {str(g['id']): g for g in index_data['groups']}
    forventede_ider = {'1', '2', '3', '4', '5', '7', '8', '9', '11', '14'}
    assert set(grupper.keys()) == forventede_ider

    for gid, meta in grupper.items():
        assert meta['enabled'] is True
        assert meta.get('nameNb') and meta.get('nameNn') and meta.get('icon')
        if gid == '8':
            assert meta['requiresPrivateSite'] is False
            assert meta['csvTemplate'] == 'bird'
            assert meta['hasOfflineSpecies'] is True
        else:
            assert meta['requiresPrivateSite'] is True
            assert meta['csvTemplate'] == 'standard'
            assert meta['hasOfflineSpecies'] is True
            assert meta['speciesFile'] == f'/data/artsgrupper/arter_{gid}.json'
            gruppe_fil = rot / f'gruppe_{gid}.json'
            assert gruppe_fil.exists(), f'Manglar {gruppe_fil.name}'
            assert gruppe_fil.stat().st_size < 100 * 1024
            data = json.loads(gruppe_fil.read_text(encoding='utf-8'))
            assert str(data['speciesGroupId']) == gid
            for felt in ('activities', 'stages', 'genders', 'units', 'discoveryMethods'):
                assert isinstance(data[felt], list)
            arter_fil = rot / f'arter_{gid}.json'
            assert arter_fil.exists(), f'Manglar {arter_fil.name}'
            arter_data = json.loads(arter_fil.read_text(encoding='utf-8'))
            assert isinstance(arter_data, list) and len(arter_data) >= 20
            assert all('id' in a and 'norwegian' in a for a in arter_data[:10])


def test_null_aktivitetsgruppe_csv_og_ao3_prepare():
    _verdilister.cache_clear()
    obs = {
        'species': {'taxonId': 10042, 'taxonName': 'blåveis', 'speciesGroupId': '1'},
        'speciesGroupId': 1,
        'placeId': 888888,
        'timestamp': '2026-12-14T10:00:00Z',
        'count': 5,
        'unit': 'Planter',
        'age': 'Blomstring',
        'gender': 'Tvekjønnet',
        'activity': '',
        'discoveryMethod': '',
    }
    csv_tekst = observations_to_csv([obs], species_group_id='1')
    linjer = csv_tekst.split('\r\n')
    header = linjer[0].split('\t')
    rad = linjer[1].split('\t')
    assert 'Superlokalitet' not in header
    assert rad[header.index('Artsnavn')] == 'blåveis'
    assert rad[header.index('Enhet')] == 'Planter'
    assert rad[header.index('Aktivitet')] == ''

    with patch('src.ao3_import._ao3_art', return_value={'speciesGroupId': 1, 'vernacularName': {'name': 'blåveis'}}), \
         patch('src.ao3_import._verdilister', return_value=(
             {}, {'blomstring': 38}, {'tvekjønnet': 6}, {'planter': 1}, {}
         )):
        felter = _prepare(obs)
    assert felter['taxonId'] == 10042
    assert 'activityId' not in felter
    assert felter['stageId'] == 38
    assert felter['genderId'] == 6
    assert felter['unitId'] == 1
