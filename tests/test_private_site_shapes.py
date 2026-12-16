"""Tester for henting av polygon- og radiusformer for egne private lokaliteter."""

from unittest.mock import patch

import httpx

from src.private_site_shapes import former_fra_rader, hent_private_site_former


def test_former_fra_rader_beholder_lon_lat_og_filtrerer_ider():
    rader = [
        {
            'id': 101,
            'isPolygon': True,
            'polygonCoordinates': [[5.2, 59.8], [5.3, 59.8], [5.25, 59.85]],
            'accuracy': 50,
        },
        {
            'id': 202,
            'isPolygon': False,
            'accuracy': 120,
        },
        {
            'id': 999,
            'isPolygon': True,
            'polygonCoordinates': [[6.0, 60.0], [6.1, 60.0], [6.05, 60.05]],
            'accuracy': 25,
        },
    ]

    res = former_fra_rader(rader, {101, 202})
    assert set(res.keys()) == {101, 202}
    assert res[101]['polygon'] == [[5.2, 59.8], [5.3, 59.8], [5.25, 59.85]]
    assert res[101]['radius'] == 50.0
    assert res[202]['polygon'] is None
    assert res[202]['radius'] == 120.0


def test_hent_private_site_former_avviser_for_stor_boks_eller_tomme_ider():
    assert hent_private_site_former(61.0, 59.0, 6.0, 5.0, ['101'], 'https://example.test') == {}
    assert hent_private_site_former(59.9, 59.8, 5.4, 5.2, [], 'https://example.test') == {}


def test_hent_private_site_former_deler_boks_ved_400():
    kall = []
    req = httpx.Request('GET', 'https://example.test')
    resp_400 = httpx.Response(400, request=req)

    def fake_fetch(boks, ao_base_url):
        kall.append(boks)
        if len(kall) == 1:
            raise httpx.HTTPStatusError('400', request=req, response=resp_400)
        return [{'id': 101, 'isPolygon': False, 'accuracy': 75}]

    with patch('src.api_handlers._fetch_public_sites', side_effect=fake_fetch):
        res = hent_private_site_former(59.9, 59.8, 5.4, 5.2, ['101'], 'https://example.test')

    assert len(kall) == 5  # 1 feilet + 4 kvadranter
    assert res == {101: {'polygon': None, 'radius': 75.0}}


def test_hent_private_site_former_degraderer_til_tom_dict_ved_feil():
    with patch('src.api_handlers._fetch_public_sites', side_effect=RuntimeError('nettverksfeil')):
        res = hent_private_site_former(59.9, 59.8, 5.4, 5.2, ['101'], 'https://example.test')
    assert res == {}
