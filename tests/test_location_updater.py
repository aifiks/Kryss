"""Testar for LocationDB diff/include_raw, LocationUpdater, parallell handle_ao_sites_search og /api/ao-sites-stream."""

import http.client
import json
import os
import sys
import threading
import time

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

import server as server_module
from server import Handler, KryssServer
from src import api_handlers
from src.location_db import LocationDB
from src.location_updater import LocationUpdater, get_updater


def _make_site(site_id, name='Fjellvatn', lat=59.91, lon=10.75, **extra):
    site = {
        'id': site_id,
        'name': name,
        'lat': lat,
        'lon': lon,
        'isPrivate': False,
        'isSuper': False,
        'parentId': None,
        'municipality': 'Oslo',
        'county': 'Oslo',
        'raw': {'Id': site_id, 'Name': name},
    }
    site.update(extra)
    return site


def test_upsert_locations_diff_returns_only_new_and_changed(tmp_path):
    db = LocationDB(str(tmp_path / 'locs.db'))
    s1 = _make_site(1, name='A')
    s2 = _make_site(2, name='B')

    first = db.upsert_locations_diff([s1, s2], source='ao_bg')
    assert [s['id'] for s in first] == [1, 2]

    # Uendra rader blir ikkje returnerte på nytt
    second = db.upsert_locations_diff([s1, s2], source='ao_bg')
    assert second == []

    # Endra namn på berre éin lokalitet gir tilbake kun den
    s2_renamed = _make_site(2, name='B oppdatert')
    third = db.upsert_locations_diff([s1, s2_renamed], source='ao_bg')
    assert [s['id'] for s in third] == [2]
    assert third[0]['name'] == 'B oppdatert'

    # Private lokalitetar blir ikkje returnerte? upsert_locations_diff lagrar det han får,
    # men LocationUpdater filtrerer ut isPrivate før kall.


def test_search_nearby_and_bbox_include_raw_reuses_single_connection(tmp_path, monkeypatch):
    db = LocationDB(str(tmp_path / 'locs.db'))
    db.upsert_locations([_make_site(42, name='Testmyr')], source='test')
    with db._connect() as conn:
        conn.execute('CREATE TABLE IF NOT EXISTS location_metadata (ao_id INTEGER PRIMARY KEY, raw_json TEXT)')
        conn.execute('INSERT INTO location_metadata (ao_id, raw_json) VALUES (?, ?)', (42, json.dumps({'Id': 42, 'Polygon': 'POLY'})))

    calls = {'count': 0}
    orig_connect = db._connect

    def counting_connect():
        calls['count'] += 1
        return orig_connect()

    monkeypatch.setattr(db, '_connect', counting_connect)

    nearby = db.search_nearby(59.91, 10.75, radius_m=1000, include_raw=True)
    assert len(nearby) == 1
    assert nearby[0]['raw'] == {'Id': 42, 'Polygon': 'POLY'}
    assert calls['count'] == 1

    calls['count'] = 0
    in_box = db.search_in_bbox(59.9, 59.95, 10.7, 10.8, include_raw=True)
    assert len(in_box) == 1
    assert in_box[0]['raw'] == {'Id': 42, 'Polygon': 'POLY'}
    assert calls['count'] == 1


def test_location_updater_cooldown_filters_private_and_handles_errors(tmp_path, monkeypatch):
    monkeypatch.setenv('LOKALITET_BAKGRUNNSSJEKK', '1')
    db = LocationDB(str(tmp_path / 'locs.db'))
    updater = LocationUpdater(cooldown_sec=900.0, grid_deg=0.02, max_workers=1)
    bbox = {'min_y': 59.90, 'max_y': 59.92, 'min_x': 10.74, 'max_x': 10.76}

    fetch_calls = []

    def fetcher(req_bbox, base_url):
        fetch_calls.append(req_bbox)
        return [
            {'Id': 100, 'Name': 'Offentleg', 'Latitude': 59.91, 'Longitude': 10.75, 'IsPrivate': False},
            {'Id': 101, 'Name': 'Privat', 'Latitude': 59.91, 'Longitude': 10.75, 'IsPrivate': True},
        ]

    def normalize(item, private_ids):
        return _make_site(
            item['Id'],
            name=item['Name'],
            lat=item['Latitude'],
            lon=item['Longitude'],
            isPrivate=item['IsPrivate'],
        )

    assert updater.schedule_check(bbox, db, fetcher=fetcher, normalize_fn=normalize, resolve_super_fn=lambda s: None, now=100.0) is True
    # Innanfor cooldown-vindauge skal same rute avvisast
    assert updater.schedule_check(bbox, db, fetcher=fetcher, normalize_fn=normalize, resolve_super_fn=lambda s: None, now=200.0) is False

    # Vent til bakgrunnstråd har publisert rev >= 1
    rev, sites = updater.wait_for_updates(0, timeout=2.0, bbox=bbox)
    assert rev == 1
    assert len(sites) == 1
    assert sites[0]['id'] == 100
    assert sites[0]['isPrivate'] is False
    assert len(fetch_calls) == 1

    # Etter cooldown og med feilande fetcher skal det ikkje krasja
    def failing_fetcher(req_bbox, base_url):
        raise RuntimeError('AO nede')

    assert updater.schedule_check(bbox, db, fetcher=failing_fetcher, normalize_fn=normalize, resolve_super_fn=lambda s: None, now=1100.0) is True
    time.sleep(0.1)
    assert updater.current_revision() == 1

    # Deaktivert via miljøvariabel
    monkeypatch.setenv('LOKALITET_BAKGRUNNSSJEKK', '0')
    assert updater.schedule_check(bbox, db, fetcher=fetcher, normalize_fn=normalize, resolve_super_fn=lambda s: None, now=5000.0) is False


def test_handle_ao_sites_search_local_mode_returns_fast_and_schedules(tmp_path, monkeypatch):
    monkeypatch.setenv('KART_FRA_LOKAL_DB', '1')
    monkeypatch.setenv('LOKALITET_BAKGRUNNSSJEKK', '1')
    db = LocationDB(str(tmp_path / 'locs.db'))
    db.upsert_locations([_make_site(7, name='Lokal stad')], source='test')

    scheduled = []
    monkeypatch.setattr(get_updater(), 'schedule_check', lambda bbox, loc_db, base_url: scheduled.append(bbox) or True)
    monkeypatch.setattr(
        api_handlers,
        '_fetch_public_sites',
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError('Skal ikkje venta på AO i lokal modus')),
    )

    sites, _, _, auth_failed = api_handlers.handle_ao_sites_search(
        '59.91', '10.75', '1000', 'https://example.invalid',
        location_db=db,
        north='59.92', south='59.90', east='10.76', west='10.74',
    )
    assert auth_failed is False
    assert [s['id'] for s in sites] == [7]
    assert len(scheduled) == 1


def test_handle_ao_sites_search_live_mode_runs_in_parallel(monkeypatch):
    monkeypatch.delenv('KART_FRA_LOKAL_DB', raising=False)
    monkeypatch.setattr(api_handlers, '_resolve_super_sites', lambda s: None)

    barrier = threading.Barrier(2, timeout=2.0)

    def fake_public(bbox, base_url):
        barrier.wait()
        return [{'Id': 1, 'Name': 'Pub', 'Latitude': 59.91, 'Longitude': 10.75, 'IsPrivate': False}]

    def fake_private(*args, **kwargs):
        barrier.wait()
        return set(), None, False

    monkeypatch.setattr(api_handlers, '_ensure_auth', lambda *args, **kwargs: ('ck', None, None))
    monkeypatch.setattr(api_handlers, '_fetch_public_sites', fake_public)
    monkeypatch.setattr(api_handlers, '_fetch_private_site_ids', fake_private)
    monkeypatch.setattr(api_handlers, '_normalize_site', lambda item, pids: _make_site(item['Id'], name=item['Name']))

    sites, _, _, auth_failed = api_handlers.handle_ao_sites_search(
        '59.91', '10.75', '1000', 'https://example.invalid',
        user_id='u1', login_token='tok', auth_cookie='ck',
        north='59.92', south='59.90', east='10.76', west='10.74',
    )
    assert auth_failed is False
    assert [s['id'] for s in sites] == [1]


def test_ao_sites_stream_sse_emits_updates_and_validates_params(monkeypatch):
    updater = get_updater()
    updater.reset_for_tests()
    monkeypatch.setattr(Handler, '_ao_sites_stream_max_sec', 3.0)
    monkeypatch.setattr(Handler, '_ao_sites_stream_wait_sec', 1.5)

    srv = KryssServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    try:
        # Ugyldig parameter gir 400
        bad_conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        bad_conn.request('GET', '/api/ao-sites-stream?since=abc')
        bad_resp = bad_conn.getresponse()
        bad_resp.read()
        assert bad_resp.status == 400
        bad_conn.close()

        bad_bbox_conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        bad_bbox_conn.request('GET', '/api/ao-sites-stream?north=60&south=59')
        bad_bbox_resp = bad_bbox_conn.getresponse()
        bad_bbox_resp.read()
        assert bad_bbox_resp.status == 400
        bad_bbox_conn.close()

        # Gyldig SSE-abonnement mottar push etter publish_updates
        def push_later():
            time.sleep(0.15)
            updater.publish_updates([
                _make_site(555, name='Ny pusha', lat=59.91, lon=10.75, isPrivate=False),
                _make_site(556, name='Skjult privat', lat=59.91, lon=10.75, isPrivate=True),
            ])

        t = threading.Thread(target=push_later, daemon=True)
        t.start()

        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        conn.request('GET', '/api/ao-sites-stream?since=0&north=59.95&south=59.85&east=10.85&west=10.65')
        resp = conn.getresponse()
        assert resp.status == 200
        assert 'text/event-stream' in (resp.getheader('Content-Type') or '')

        chunks = []
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            line = resp.readline().decode('utf-8', errors='replace')
            if not line:
                break
            chunks.append(line)
            if line.startswith('data: ') and 'Ny pusha' in line:
                payload = json.loads(line[len('data: '):].strip())
                assert payload['revision'] == 1
                assert [s['id'] for s in payload['sites']] == [555]
                break
        conn.close()
        assert any('Ny pusha' in c for c in chunks)
        assert not any('Skjult privat' in c for c in chunks)
    finally:
        updater.reset_for_tests()
        srv.shutdown()
        srv.server_close()
