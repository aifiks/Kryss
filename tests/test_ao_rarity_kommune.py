import io
import json
import sys
import threading
import time
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.location_db import (
    LocationDB,
    RARITY_CACHE_TTL_DAYS,
    iso_week_no,
    normalise_area_key,
)
from src import api_handlers
import server


def _make_db(tmp_path: Path) -> LocationDB:
    db_path = tmp_path / "locations.db"
    return LocationDB(str(db_path))


def _insert_site(
    db: LocationDB,
    site_id: int,
    *,
    municipality: str = "Bergen",
    county: str = "Vestland",
    areas_csv: str | None = None,
):
    db.upsert_locations([
        {
            "id": site_id,
            "name": f"Lokalitet {site_id}",
            "lat": 60.39,
            "lon": 5.32,
            "isPrivate": False,
            "isSuper": False,
            "municipality": municipality,
            "county": county,
        }
    ])
    if areas_csv:
        db.set_areas(site_id, areas_csv)


def test_normalise_area_key_strips_subareas_and_prefers_municipality():
    assert normalise_area_key(municipality="Bergen", county="Vestland") == "kommune:bergen|vestland"
    assert normalise_area_key(areas_csv="4601,460101,12345") == "areas:4601,460101,12345"
    assert normalise_area_key(areas_csv="4601", municipality="Bergen") == "kommune:bergen"
    assert normalise_area_key(areas_csv=None, municipality=None, county="Vestland") is None


def test_iso_week_no_parses_date_and_defaults():
    assert iso_week_no("2026-01-05") == 2
    assert iso_week_no("2026-12-14") == 51
    current = iso_week_no(None)
    assert 1 <= current <= 53


def test_location_db_rarity_positive_negative_and_ttl(tmp_path):
    db = _make_db(tmp_path)
    _insert_site(db, 101, municipality="Bergen", areas_csv="4601,460102")
    _insert_site(db, 102, municipality="Bergen", areas_csv="4601,460199")

    ctx1 = db.get_site_rarity_context(101)
    ctx2 = db.get_site_rarity_context(102)
    assert ctx1 is not None and ctx2 is not None
    assert ctx1["area_key"] == ctx2["area_key"]
    assert ctx1["areas_csv"] == "4601,460102"

    area_key = ctx1["area_key"]
    week = 20
    db.set_rarity_entries(
        area_key,
        week,
        [
            (1001, "Sjeldan art", None),
            (1002, None, "Sparsam"),
            (1003, None, None),  # negativ caching
        ],
    )

    entries = db.get_rarity_for_area_week(area_key, week)
    assert set(entries.keys()) == {"1001", "1002", "1003"}
    assert entries["1001"]["warning"] == "Sjeldan art"
    assert entries["1002"]["information"] == "Sparsam"
    assert entries["1003"] == {"warning": None, "information": None}

    # Filtrering på taxon_ids
    subset = db.get_rarity_for_area_week(area_key, week, taxon_ids=[1001, 1003])
    assert set(subset.keys()) == {"1001", "1003"}

    # Utgått oppføring (> 180 dagar) skal ikkje returnerast
    expired_ts = time.time() - (RARITY_CACHE_TTL_DAYS + 2) * 86400
    with db._connect() as conn:
        conn.execute(
            """
            UPDATE ao_rarity_cache
            SET updated_at = ?
            WHERE area_key = ? AND taxon_id = 1001 AND week_no = ?
            """,
            (expired_ts, area_key, week),
        )
    after_ttl = db.get_rarity_for_area_week(area_key, week)
    assert "1001" not in after_ttl
    assert "1002" in after_ttl
    assert "1003" in after_ttl


def test_get_ao_rarity_kommune_works_without_login(tmp_path):
    db = _make_db(tmp_path)
    _insert_site(db, 201, municipality="Voss", areas_csv="4621,462101")
    ctx = db.get_site_rarity_context(201)
    week = iso_week_no("2026-05-15")
    db.set_rarity_entries(
        ctx["area_key"],
        week,
        [
            (555, None, None),
            (556, "Sjelden i kommunen", None),
        ],
    )

    res = api_handlers.get_ao_rarity_kommune(201, date_str="2026-05-15", location_db=db)
    assert res["areaKey"] == ctx["area_key"]
    assert res["weekNo"] == week
    assert "555" in res["entries"]
    assert res["entries"]["556"]["warning"] == "Sjelden i kommunen"


def test_get_ao_rarity_batch_returns_cache_only_when_logged_out(tmp_path):
    from src import ao3_api
    db = _make_db(tmp_path)
    _insert_site(db, 301, municipality="Oslo", areas_csv="0301")
    ctx = db.get_site_rarity_context(301)
    week = iso_week_no("2026-06-01")
    db.set_rarity_entries(
        ctx["area_key"],
        week,
        [(10, None, "Få observasjonar")],
    )

    with (
        patch.object(api_handlers, "check_taxon_rarity") as mock_ao2,
        patch.object(ao3_api, "sjekk_ao3_sjeldenhet_med_klient") as mock_ao3,
    ):
        # Utan AO3-cookies skal verken AO2 eller AO3 bli kalla (sjølv om AO2-token finst)
        body, _, _ = api_handlers.get_ao_rarity_batch(
            301,
            [10, 20, 30],
            date_str="2026-06-01",
            user_id="99",
            login_token="ao2-tok",
            auth_cookie="ao2-cookie",
            location_db=db,
            ao3_cookies=None,
        )

    assert mock_ao2.call_count == 0
    assert mock_ao3.call_count == 0
    assert "10" in body["entries"]
    assert "20" not in body["entries"]


def test_get_ao_rarity_batch_caps_fetches_and_caches_negative(tmp_path):
    from contextlib import nullcontext
    from src import ao3_api

    db = _make_db(tmp_path)
    _insert_site(db, 401, municipality="Tromsø", areas_csv="5501,550105")
    ctx = db.get_site_rarity_context(401)
    week = iso_week_no("2026-06-10")
    # 1 art allereie cacha
    db.set_rarity_entries(
        ctx["area_key"],
        week,
        [(1, "Cacha varsel", None)],
    )

    taxon_ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]  # 9 manglande
    fake_client = object()

    def fake_ao3_check(klient, taxon_id, lat, lon, date_str):
        assert klient is fake_client
        if int(taxon_id) == 2:
            return {"warning": "Sjeldan", "information": None, "via": "ao3"}
        return {"warning": None, "information": None, "via": "ao3"}

    with (
        patch.object(api_handlers, "RARITY_MIN_INTERVAL_SEC", 0.0),
        patch.object(ao3_api, "_klient", return_value=nullcontext(fake_client)) as mock_client,
        patch.object(ao3_api, "sjekk_ao3_sjeldenhet_med_klient", side_effect=fake_ao3_check) as mock_ao3,
        patch.object(api_handlers, "check_taxon_rarity") as mock_ao2,
    ):
        body, _, _ = api_handlers.get_ao_rarity_batch(
            401,
            taxon_ids,
            date_str="2026-06-10",
            location_db=db,
            ao3_cookies={"session": "ok"},
        )

    assert mock_ao2.call_count == 0
    assert mock_client.call_count == 1
    # Maks 6 nye oppslag per førespurnad (gylden middelveg)
    assert mock_ao3.call_count == api_handlers.RARITY_BATCH_MAX_FETCHES == 6
    assert body["entries"]["1"]["warning"] == "Cacha varsel"
    assert body["entries"]["2"]["warning"] == "Sjeldan"
    assert body["entries"]["3"] == {"warning": None, "information": None}
    assert "7" in body["entries"]
    assert "8" not in body["entries"]
    assert "9" not in body["entries"]

    # Bekreft at negativ caching er skriven til SQLite
    persisted = db.get_rarity_for_area_week(ctx["area_key"], week)
    assert persisted["3"] == {"warning": None, "information": None}


def test_get_ao_rarity_batch_stops_on_ao3_session_expired(tmp_path):
    from contextlib import nullcontext
    from src import ao3_api

    db = _make_db(tmp_path)
    _insert_site(db, 402, municipality="Bergen", areas_csv="4601")

    with (
        patch.object(api_handlers, "RARITY_MIN_INTERVAL_SEC", 0.0),
        patch.object(ao3_api, "_klient", return_value=nullcontext(object())),
        patch.object(ao3_api, "sjekk_ao3_sjeldenhet_med_klient", return_value={"needsLogin": True}) as mock_ao3,
    ):
        body, _, _ = api_handlers.get_ao_rarity_batch(
            402,
            [11, 12, 13],
            date_str="2026-06-10",
            location_db=db,
            ao3_cookies={"session": "expired"},
        )

    assert mock_ao3.call_count == 1
    assert body.get("needsLogin") is True
    assert body["entries"] == {}


def test_rate_limit_spacing_and_inflight_dedup():
    timestamps = []
    call_count = 0

    def slow_check(taxon_id, areas, date_str, auth_cookie, login_token=None):
        nonlocal call_count
        call_count += 1
        timestamps.append(time.monotonic())
        time.sleep(0.05)
        return {"warning": None, "information": "Sparsam"}

    with (
        patch.object(api_handlers, "RARITY_MIN_INTERVAL_SEC", 0.12),
        patch.object(api_handlers, "_rarity_last_call_ts", 0.0),
        patch.object(api_handlers, "check_taxon_rarity", side_effect=slow_check),
    ):
        results = []
        errors = []

        def worker(tid):
            try:
                results.append(
                    api_handlers._rate_limited_check_taxon_rarity(
                        "Bergen", tid, 24, "4601", "2026-06-10", "c=1"
                    )
                )
            except Exception as exc:  # pragma: no cover
                errors.append(exc)

        # To samtidige kall på same (area_key, taxon_id, week_no) skal deduplikerast
        t1 = threading.Thread(target=worker, args=(777,))
        t2 = threading.Thread(target=worker, args=(777,))
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        assert not errors
        assert len(results) == 2
        assert call_count == 1

        # Eit anna taxon skal venta minst RARITY_MIN_INTERVAL_SEC
        api_handlers._rate_limited_check_taxon_rarity(
            "Bergen", 778, 24, "4601", "2026-06-10", "c=1"
        )
        assert call_count == 2
        assert (timestamps[1] - timestamps[0]) >= 0.10


def _make_handler(path: str, body: dict | None = None):
    handler = server.Handler.__new__(server.Handler)
    handler.path = path
    handler.headers = {}
    handler.client_address = ("127.0.0.1", 12345)
    raw_body = json.dumps(body).encode("utf-8") if body is not None else b""
    handler.rfile = io.BytesIO(raw_body)
    if body is not None:
        handler.headers["Content-Length"] = str(len(raw_body))
    handler.wfile = io.BytesIO()
    sent = {}

    def capture_json(payload, status=200):
        sent["status"] = status
        sent["payload"] = payload

    handler._send_json = capture_json
    handler._read_ao_auth_headers = lambda: (None, None, None, None)
    handler._client_ip = lambda: "127.0.0.1"
    return handler, sent


def test_server_endpoints_kommune_and_batch(tmp_path):
    from urllib.parse import urlparse

    db = _make_db(tmp_path)
    _insert_site(db, 501, municipality="Stavanger", areas_csv="1103")
    ctx = db.get_site_rarity_context(501)
    week = iso_week_no("2026-07-01")
    db.set_rarity_entries(
        ctx["area_key"],
        week,
        [(88, "Sjeldan", None)],
    )

    with patch.object(server, "_location_db", db):
        h1, s1 = _make_handler("/api/ao-rarity-kommune?siteId=501&date=2026-07-01")
        h1._handle_ao_rarity_kommune_api(urlparse(h1.path))
        assert s1["status"] == 200
        assert s1["payload"]["entries"]["88"]["warning"] == "Sjeldan"

        h2, s2 = _make_handler(
            "/api/ao-rarity-batch",
            body={"siteId": 501, "date": "2026-07-01", "taxonIds": [88, 89]},
        )
        h2._handle_ao_rarity_batch_post(int(h2.headers["Content-Length"]))
        assert s2["status"] == 200
        assert "88" in s2["payload"]["entries"]
        assert "89" not in s2["payload"]["entries"]


def test_kommune_and_batch_normalize_skjerming_warning(tmp_path):
    db = _make_db(tmp_path)
    _insert_site(db, 601, municipality="Bømlo", areas_csv="4613")
    ctx = db.get_site_rarity_context(601)
    week = iso_week_no("2026-06-01")
    db.set_rarity_entries(
        ctx["area_key"],
        week,
        [(3853, {"Header": "Funn skjermes", "Body": "Hønsehauk"}, None)],
    )

    kommune_res = api_handlers.get_ao_rarity_kommune(601, date_str="2026-06-01", location_db=db)
    assert kommune_res["entries"]["3853"] == {
        "warning": None,
        "information": {"Header": "Funn skjermes", "Body": "Hønsehauk"},
    }

    batch_res, _, _ = api_handlers.get_ao_rarity_batch(601, [3853], date_str="2026-06-01", location_db=db)
    assert batch_res["entries"]["3853"] == {
        "warning": None,
        "information": {"Header": "Funn skjermes", "Body": "Hønsehauk"},
    }
