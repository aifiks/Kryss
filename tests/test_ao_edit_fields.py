"""Tidsrom testes bare mot mockede AO-svar."""

from unittest.mock import Mock

import pytest

from src import ao_edit
from tests.fixtures.ao_edit_form import lag_skjema, S, V


FUNN = ao_edit.funn_fra_rad({
    'TaxonId': 4397, 'UniversalDate': '2026-11-18', 'SiteId': 123,
    'SiteName': 'Teststed', 'ActivityName': 'Stasjonær', 'Quantity': '3',
    'ReporterUserAlias': 'meg',
})


def body(endringer, html=None, funn=None):
    return ao_edit.bygg_save_body(html or lag_skjema(dato='18.11.2026 00:00:00'), funn or FUNN, endringer)


def verdier(liste, navn):
    return [v for n, v in liste if n == navn]


def test_tidsrom_endrer_kun_de_to_tidsfeltene():
    opprinnelig = body({})
    ny = body({'time_from': '09:15', 'time_to': '11:30'})
    assert verdier(ny, S + 'StartTime') == ['09:15']
    assert verdier(ny, S + 'EndTime') == ['11:30']
    assert verdier(ny, S + 'StartDate') == ['18.11.2026']
    assert verdier(ny, S + 'EndDate') == ['18.11.2026']
    tidsfelt = {S + 'StartTime', S + 'EndTime'}
    assert [(n, v) for n, v in ny if n not in tidsfelt] == [
        (n, v) for n, v in opprinnelig if n not in tidsfelt]


@pytest.mark.parametrize('fra,til', [
    ('00:00', '00:00'), ('23:59', '23:59'), ('00:00', '23:59'),
])
def test_gyldige_tidsgrenser(fra, til):
    assert verdier(body({'time_from': fra, 'time_to': til}), S + 'StartTime') == [fra]


@pytest.mark.parametrize('endringer', [
    {'time_from': '09:00'}, {'time_to': '10:00'},
    {'time_from': '9:00', 'time_to': '10:00'},
    {'time_from': '24:00', 'time_to': '24:01'},
    {'time_from': '09:60', 'time_to': '10:00'},
    {'time_from': '10:00', 'time_to': '09:59'},
    {'time_from': '', 'time_to': ''}, {'time_from': None, 'time_to': '10:00'},
    {'time_from': 900, 'time_to': 1000}, {'time_from': '09:00\n', 'time_to': '10:00'},
    {'coobserver_aliases': None}, {'coobserver_aliases': 'alias'},
    {'coobserver_aliases': ['']}, {'coobserver_aliases': [1]},
    {'coobserver_aliases': ['a'] * 11}, {'coobserver_aliases': ['a\nb']},
    {'coobservers': None}, {'coobservers': {'mode': 'bytt', 'aliases': ['a']}},
    {'coobservers': {'mode': 'add', 'aliases': []}},
    {'coobservers': {'mode': 'remove', 'aliases': []}},
    {'coobservers': {'mode': 'add', 'aliases': ['a'] * 11}},
    {'coobservers': {'mode': 'add', 'aliases': 'a'}},
    {'date': ''}, {'date': '2026-02-31'}, {'date': '18.11.2026'},
    {'date': '2026-11-18T12:00:00'}, {'date': 20261118}, {'date': None},
    {'site_id': 0}, {'site_id': -5}, {'site_id': 'abc'}, {'site_id': True},
    {'site_id': None}, {'site_id': 456, 'site_name': ''},
    {'site_id': 456, 'site_name': '   '}, {'site_id': 456, 'site_name': 123},
])
def test_ugyldige_endringer_avvises_foer_aapning(monkeypatch, endringer):
    aapne = Mock()
    publiser = Mock()
    monkeypatch.setattr(ao_edit, 'aapne_for_redigering', aapne)
    monkeypatch.setattr(ao_edit, 'publiser_tilbake', publiser)
    with pytest.raises(ao_edit.AoEditError):
        ao_edit.rediger_atomisk(Mock(), 1, FUNN, endringer)
    aapne.assert_not_called()
    publiser.assert_not_called()
    with pytest.raises(ao_edit.AoEditError):
        body(endringer)


def test_manglende_tidsfelt_i_ao_skjema_avvises():
    html = lag_skjema().replace(f'name="{S}EndTime"', 'name="ukjentSluttid"')
    with pytest.raises(ao_edit.AoEditError, match='tidsfeltene'):
        body({'time_from': '09:00', 'time_to': '10:00'}, html=html)


def test_funn_over_flere_dager_kan_ikke_faa_sluttdato_endret_stille():
    html = lag_skjema(dato='18.11.2026 00:00:00').replace(
        f'name="{S}EndDate" type="text" value="18.11.2026 00:00:00"',
        f'name="{S}EndDate" type="text" value="19.11.2026 00:00:00"')
    with pytest.raises(ao_edit.AoEditError, match='samme start- og sluttdato'):
        body({'time_from': '09:00', 'time_to': '10:00'}, html=html)


@pytest.mark.parametrize('tid', [
    'kl. 09:15-11:30', '<span>kl. 09:15–11:30</span>', '09:15 - 11:30',
])
def test_bekrefter_tidsrom_fra_ao(tid):
    res = ao_edit.bekreft(None, 1, FUNN, {'time_from': '09:15', 'time_to': '11:30'},
                         hent_rad=lambda _: {'UniversalDate': '2026-11-18', 'FormattedTime': tid})
    assert res['bekreftet'] is True


def test_et_tidspunkt_bekrefter_likt_start_og_slutt():
    res = ao_edit.bekreft(None, 1, FUNN, {'time_from': '09:15', 'time_to': '09:15'},
                         hent_rad=lambda _: {'UniversalDate': '2026-11-18', 'FormattedTime': 'kl. 09:15'})
    assert res['bekreftet'] is True


@pytest.mark.parametrize('rad', [
    {'UniversalDate': '2026-11-18', 'FormattedTime': '09:15-11:00'},
    {'UniversalDate': '2026-11-19', 'FormattedTime': '09:15-11:30'},
    {'UniversalDate': '2026-11-18'},
])
def test_avvik_eller_manglende_ao_tid_er_ikke_bekreftet(rad):
    res = ao_edit.bekreft(None, 1, FUNN, {'time_from': '09:15', 'time_to': '11:30'},
                         hent_rad=lambda _: rad)
    assert res['bekreftet'] is False

def test_gammelt_medobsformat_fra_bufret_side_avvises():
    """En gammel side sender `coobserver_aliases`. Den skal ikke få falsk suksess."""
    with pytest.raises(ao_edit.AoEditError, match='Last den inn på nytt'):
        body({'coobserver_aliases': []})


def test_dato_endrer_kun_start_og_sluttdato():
    opprinnelig = body({})
    ny = body({'date': '2026-12-03'})
    assert verdier(ny, S + 'StartDate') == ['03.12.2026']
    assert verdier(ny, S + 'EndDate') == ['03.12.2026']
    datofelt = {S + 'StartDate', S + 'EndDate'}
    assert [(n, v) for n, v in ny if n not in datofelt] == [
        (n, v) for n, v in opprinnelig if n not in datofelt]


def test_lokalitet_endrer_kun_selected_site_og_namn():
    opprinnelig = body({})
    ny = body({'site_id': 987654, 'site_name': 'Ny vik'})
    assert verdier(ny, V + 'SelectedSite.Id') == ['987654']
    assert verdier(ny, 'selectedSiteName') == ['Ny vik']
    stadsfelt = {V + 'SelectedSite.Id', 'selectedSiteName'}
    assert [(n, v) for n, v in ny if n not in stadsfelt] == [
        (n, v) for n, v in opprinnelig if n not in stadsfelt]


def test_bekrefter_dato_og_lokalitet_fra_ao():
    res = ao_edit.bekreft(
        None, 1, FUNN, {'date': '2026-12-03', 'site_id': 987654, 'site_name': 'Ny vik'},
        hent_rad=lambda _: {
            'UniversalDate': '2026-12-03T00:00:00',
            'SiteId': 987654,
            'SiteName': 'Ny vik',
        },
    )
    assert res['bekreftet'] is True
    assert res['ao']['UniversalDate'] == '2026-12-03T00:00:00'
    assert res['ao']['SiteId'] == 987654
    assert res['ao']['SiteName'] == 'Ny vik'


@pytest.mark.parametrize('rad', [
    {'UniversalDate': '2026-11-18', 'SiteId': 987654, 'SiteName': 'Ny vik'},
    {'UniversalDate': '2026-12-03', 'SiteId': 123, 'SiteName': 'Teststed'},
    {'UniversalDate': '2026-12-03'},
])
def test_avvik_i_dato_eller_lokalitet_er_ikkje_bekrefta(rad):
    res = ao_edit.bekreft(
        None, 1, FUNN, {'date': '2026-12-03', 'site_id': 987654},
        hent_rad=lambda _: rad,
    )
    assert res['bekreftet'] is False


def test_funn_fra_rad_ekstraherer_klokkeslett():
    enkelt = ao_edit.funn_fra_rad({'UniversalDate': '2026-12-21', 'FormattedTime': 'kl. 08:45'})
    assert enkelt['time_from'] == '08:45'
    assert enkelt['time_to'] == '08:45'

    intervall = ao_edit.funn_fra_rad({'UniversalDate': '2026-12-21', 'FormattedTime': 'kl. 08:45–10:15'})
    assert intervall['time_from'] == '08:45'
    assert intervall['time_to'] == '10:15'

    tomt = ao_edit.funn_fra_rad({'UniversalDate': '2026-12-21', 'FormattedTime': ''})
    assert tomt['time_from'] is None
    assert tomt['time_to'] is None


def test_dato_og_klokkeslett_kan_endrast_samstundes():
    ny = body({'date': '2026-12-03', 'time_from': '07:30', 'time_to': '08:15'})
    assert verdier(ny, S + 'StartDate') == ['03.12.2026']
    assert verdier(ny, S + 'EndDate') == ['03.12.2026']
    assert verdier(ny, S + 'StartTime') == ['07:30']
    assert verdier(ny, S + 'EndTime') == ['08:15']
    res = ao_edit.bekreft(
        None, 1, FUNN, {'date': '2026-12-03', 'time_from': '07:30', 'time_to': '08:15'},
        hent_rad=lambda _: {'UniversalDate': '2026-12-03', 'FormattedTime': 'kl. 07:30-08:15'},
    )
    assert res['bekreftet'] is True


