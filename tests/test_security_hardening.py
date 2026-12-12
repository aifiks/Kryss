"""Regresjonstestar for sikkerheitsforbetringar (brukar og server-eigar)."""
import os
import sys
import threading
import time
from http.server import HTTPServer

import pytest
import requests

REPO_ROOT = os.path.dirname(os.path.dirname(__file__))
sys.path.insert(0, REPO_ROOT)

from server import Handler
from src import api_handlers, email_notify, feedback_store, fellestur_store, html_templates, private_site_shapes, share_store


def _start_server(port):
    server = HTTPServer(('', port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def test_share_page_validates_host_and_disables_caching(tmp_path, monkeypatch):
    monkeypatch.setattr(share_store, 'DB_PATH', str(tmp_path / 'share.db'))
    share_store.init_db()
    created = share_store.create_share([{'species': {'taxonName': 'Tjeld'}, 'count': 1, 'placeName': 'Revtangen'}])
    slug = created['slug']

    srv = _start_server(38121)
    time.sleep(0.05)
    try:
        r = requests.get(
            f'http://127.0.0.1:38121/d/{slug}',
            headers={'Host': 'evil.example" onmouseover="alert(1)'},
        )
        assert r.status_code == 200
        assert 'evil.example' not in r.text
        assert 'onmouseover' not in r.text
        assert 'content="/img/og-image.png"' in r.text
        assert r.headers.get('Cache-Control') == 'no-store'
        assert 'noindex' in (r.headers.get('X-Robots-Tag') or '')

        r_missing = requests.get(f'http://127.0.0.1:38121/d/finstikkje')
        assert r_missing.status_code == 404
        assert r_missing.headers.get('Cache-Control') == 'no-store'
    finally:
        srv.shutdown()


def test_admin_pages_send_no_store_and_escape_html(monkeypatch):
    monkeypatch.setenv('ADMIN_STI', 'sikker-test-sti')
    srv = _start_server(38122)
    time.sleep(0.05)
    try:
        r_stats = requests.get('http://127.0.0.1:38122/s/sikker-test-sti')
        assert r_stats.status_code == 200
        assert r_stats.headers.get('Cache-Control') == 'no-store'
        assert 'noindex' in (r_stats.headers.get('X-Robots-Tag') or '')

        r_fb = requests.get('http://127.0.0.1:38122/s/sikker-test-sti/tilbakemeldinger')
        assert r_fb.status_code == 200
        assert r_fb.headers.get('Cache-Control') == 'no-store'
    finally:
        srv.shutdown()


def test_ao_areas_encodes_path_traversal(monkeypatch):
    captured = {}

    class FakeResponse:
        status_code = 200
        def raise_for_status(self): pass
        def json(self): return []

    class FakeClient:
        def __init__(self, **kwargs): pass
        def get(self, url, **kwargs):
            captured['url'] = url
            return FakeResponse()
        def __enter__(self): return self
        def __exit__(self, *args): pass

    monkeypatch.setattr('httpx.Client', FakeClient)
    srv = _start_server(38123)
    time.sleep(0.05)
    try:
        r = requests.get('http://127.0.0.1:38123/api/ao-areas', params={'search': '../../admin'})
        assert r.status_code == 200
        assert '..%2F..%2Fadmin' in captured['url']
        assert '/../../admin' not in captured['url']
    finally:
        srv.shutdown()


def test_client_ip_ignores_proxy_headers_from_public_peer_and_invalid_values():
    class DummyHandler:
        _parse_ip = staticmethod(Handler._parse_ip)
        _client_ip = Handler._client_ip

    # Offentleg peer skal aldri få forfalska CF-Connecting-IP / X-Forwarded-For
    h_pub = DummyHandler()
    h_pub.client_address = ('198.51.100.10', 12345)
    h_pub.headers = {'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-For': '5.6.7.8'}
    assert h_pub._client_ip() == '198.51.100.10'

    # Privat proxy med ugyldig streng i CF-Connecting-IP skal falla tilbake til peer
    h_bad = DummyHandler()
    h_bad.client_address = ('127.0.0.1', 12345)
    h_bad.headers = {'CF-Connecting-IP': '<script>alert(1)</script>'}
    assert h_bad._client_ip() == '127.0.0.1'

    # Privat proxy (Docker / Cloudflared) med gyldig IP i CF-Connecting-IP blir akseptert
    h_ok = DummyHandler()
    h_ok.client_address = ('172.17.0.2', 12345)
    h_ok.headers = {'CF-Connecting-IP': '203.0.113.42'}
    assert h_ok._client_ip() == '203.0.113.42'


def test_fellestur_store_rejects_unsafe_obs_id(tmp_path, monkeypatch):
    monkeypatch.setattr(fellestur_store, 'DB_PATH', str(tmp_path / 'ft.db'))
    fellestur_store.init_db()
    tur = fellestur_store.create_fellestur(navn='Testtur')
    kode = tur['kode']

    res = fellestur_store.apply_sync(
        kode,
        upserts=[
            {'id': 'bad" onclick="alert(1)', 'obs': {'species': {'taxonName': 'Tjeld'}, 'count': 1}},
            {'id': 'obs-trygg_1', 'obs': {'species': {'taxonName': 'Storspove'}, 'count': 2}},
        ],
    )
    assert len(res['observasjoner']) == 1
    assert res['observasjoner'][0]['id'] == 'obs-trygg_1'


def test_email_notify_drops_crlf_reply_to_but_still_sends(monkeypatch):
    monkeypatch.setenv('FEEDBACK_NOTIFY_TO', 'eier@eks.no')
    monkeypatch.setenv('FEEDBACK_NOTIFY_FROM', 'noreply@eks.no')
    monkeypatch.setenv('SMTP_HOST', 'mail.eks.no')
    monkeypatch.setenv('SMTP_USER', 'user')
    monkeypatch.setenv('SMTP_PASS', 'pass')
    monkeypatch.delenv('RESEND_API_KEY', raising=False)
    monkeypatch.delenv('SMTP2GO_API_KEY', raising=False)

    sent_msgs = []

    class FakeSMTP:
        def __init__(self, *a, **kw): pass
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def starttls(self): pass
        def login(self, *a): pass
        def send_message(self, msg):
            sent_msgs.append(msg)

    import smtplib
    monkeypatch.setattr(smtplib, 'SMTP', FakeSMTP)

    ok = email_notify.send_feedback_notification(
        'AO-12345', 'feil', 'Melding',
        email='evil@attacker.no\r\nBcc: victim@example.org',
    )
    assert ok is True
    assert len(sent_msgs) == 1
    assert sent_msgs[0]['Reply-To'] is None
    assert '\r' not in sent_msgs[0]['Subject']


def test_feedback_store_strips_crlf_from_email_and_version(tmp_path, monkeypatch):
    monkeypatch.setattr(feedback_store, 'DB_PATH', str(tmp_path / 'fb.db'))
    feedback_store.init_db()
    case_no = feedback_store.create_feedback(
        'Test', email='a@b.no\r\nBcc: x@y.no', app_version='1.0\nFakeHeader: 1'
    )
    item = next(it for it in feedback_store.list_feedback() if it['case_no'] == case_no)
    assert '\r' not in item['email'] and '\n' not in item['email']
    assert '\r' not in item['app_version'] and '\n' not in item['app_version']


def test_html_templates_escapes_error_source_and_admin_fields():
    err_html = html_templates.generate_error_page('<script>alert(1)</script>')
    assert '<script>' not in err_html
    assert '&lt;script&gt;alert(1)&lt;/script&gt;' in err_html

    stats_html = html_templates.generate_stats_page(
        [], {}, 0, source='</title><script>alert(1)</script>',
        trend_30d=[('</script><script>alert(1)</script>', 2)],
    )
    assert '<script>alert(1)</script>' not in stats_html

    fb_html = html_templates.generate_feedback_admin_page(
        [{
            'case_no': "AO-1');alert(1);//",
            'type': 'feil',
            'message': 'Hei',
            'email': 'u@e.no" onclick="alert(2)',
            'ts': '2026-12-12',
            'app_version': '0.3.16',
            'device_type': 'mobile',
            'os': 'iOS',
            'browser': 'Safari',
            'status': 'ny',
        }],
        {'ny': 1},
        'hemmelighet',
    )
    assert 'onchange=' not in fb_html
    assert 'data-case-no=' in fb_html
    assert '" onclick="' not in fb_html


@pytest.mark.parametrize('lat,lon', [('nan', '10'), ('inf', '10'), ('91', '10'), ('60', '181')])
def test_coordinate_validation_rejects_nan_inf_and_out_of_bounds(lat, lon):
    with pytest.raises(ValueError):
        api_handlers.handle_reverse_geocoding(lat, lon, 'https://nominatim.example/reverse')
    with pytest.raises(ValueError):
        api_handlers.handle_ao_sites_search(lat=lat, lon=lon)
    assert private_site_shapes.hent_private_site_former(lat, lon, 11, 9, [1], 'https://mobil.example') == {}


def test_tryggingsheadere_respekterer_aistudio_preview_men_held_prod_streng(monkeypatch):
    import server as server_mod

    monkeypatch.delenv('APPLET_ID', raising=False)
    monkeypatch.delenv('CSP_HEADER_VALUE', raising=False)
    prod = dict(server_mod._bygg_tryggingsheadere())
    assert prod['X-Frame-Options'] == 'DENY'
    assert "frame-ancestors 'none'" in prod['Content-Security-Policy']

    # CSP_HEADER_VALUE aleine utan APPLET_ID skal ikkje opna innramming
    monkeypatch.setenv('CSP_HEADER_VALUE', "frame-ancestors 'self' https://aistudio.google.com;")
    framleis_prod = dict(server_mod._bygg_tryggingsheadere())
    assert framleis_prod['X-Frame-Options'] == 'DENY'
    assert "frame-ancestors 'none'" in framleis_prod['Content-Security-Policy']

    # I AI Studio (både APPLET_ID og CSP_HEADER_VALUE) blir førehandsvisingsramma godkjend
    monkeypatch.setenv('APPLET_ID', 'test-applet')
    monkeypatch.setenv('CSP_HEADER_VALUE', "frame-ancestors 'self' https://aistudio.google.com;\r\nX-Evil: 1")
    preview = dict(server_mod._bygg_tryggingsheadere())
    assert 'X-Frame-Options' not in preview
    assert preview['Content-Security-Policy'].startswith(
        "frame-ancestors 'self' https://aistudio.google.com; base-uri 'self'"
    )
    assert '\r' not in preview['Content-Security-Policy']

