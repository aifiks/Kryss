"""Einingstestar for src/tale_tekstpar_store.py (normalisering, konfliktar, tombstones, kvote)."""

from datetime import datetime, timedelta, timezone

import pytest

from src.tale_tekstpar_store import (
    KvoteOverskride,
    MAX_FIELD_LENGTH,
    TOMBSTONE_TTL_DAYS,
    TaleTekstparLager,
    UgyldigTekstpar,
    berekn_etag,
    normaliser_kjeldetekst,
    normaliser_maaltekst,
    valider_og_normaliser_par,
)


def _lager(tmp_path, max_active=3000):
    lager = TaleTekstparLager(tmp_path / 'stats.db', max_active_pairs=max_active)
    lager.init_db()
    return lager


def test_normalisering_og_avvising_av_ugyldige_par():
    assert normaliser_kjeldetekst('  Harde   ØRN  ') == 'harde ørn'
    assert normaliser_maaltekst('  Hav   ørn  ') == 'Hav ørn'

    naa = datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc).timestamp()
    par = valider_og_normaliser_par({
        'rawNormalized': '  Harde   Ørn  ',
        'speciesName': '  Havørn ',
        'speciesDisplayName': 'Havørn',
        'taxonId': 1001,
        'taxonGroup': '8',
        'count': 3,
        'updatedAt': '2026-06-01T10:00:00Z',
    }, naa=naa)
    assert par['raw_key'] == 'harde ørn'
    assert par['species_name'] == 'Havørn'
    assert par['taxon_id'] == '1001'
    assert par['count'] == 3

    # Tomme felt
    with pytest.raises(UgyldigTekstpar) as e1:
        valider_og_normaliser_par({'rawNormalized': '   ', 'speciesName': 'Havørn'}, naa=naa)
    assert e1.value.kode == 'empty_field'

    with pytest.raises(UgyldigTekstpar) as e2:
        valider_og_normaliser_par({'rawNormalized': 'harde ørn', 'speciesName': '   '}, naa=naa)
    assert e2.value.kode == 'empty_field'

    # Identisk frå- og til-tekst (case-insensitivt)
    with pytest.raises(UgyldigTekstpar) as e3:
        valider_og_normaliser_par({'rawNormalized': '  Havørn ', 'speciesName': 'havørn'}, naa=naa)
    assert e3.value.kode == 'identical_source_target'

    # HTML og kontrollteikn
    for ugyldig in (
        {'rawNormalized': '<script>alert(1)</script>', 'speciesName': 'Havørn'},
        {'rawNormalized': 'harde ørn', 'speciesName': '<b>Havørn</b>'},
        {'rawNormalized': 'harde\x00ørn', 'speciesName': 'Havørn'},
        {'rawNormalized': 'harde\u202eørn', 'speciesName': 'Havørn'},
    ):
        with pytest.raises(UgyldigTekstpar) as err:
            valider_og_normaliser_par(ugyldig, naa=naa)
        assert err.value.kode == 'invalid_characters'

    # Maks teiknlengd (100 teikn)
    lang_tekst = 'a' * (MAX_FIELD_LENGTH + 1)
    with pytest.raises(UgyldigTekstpar) as e4:
        valider_og_normaliser_par({'rawNormalized': lang_tekst, 'speciesName': 'Havørn'}, naa=naa)
    assert e4.value.kode == 'field_too_long'
    with pytest.raises(UgyldigTekstpar) as e5:
        valider_og_normaliser_par({'rawNormalized': 'harde ørn', 'speciesName': lang_tekst}, naa=naa)
    assert e5.value.kode == 'field_too_long'


def test_alfabetisk_sortering_og_case_insensitiv_deduplisering(tmp_path):
    lager = _lager(tmp_path)
    naa = datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc).timestamp()

    res = lager.synkroniser('ao:1', [
        {'rawNormalized': 'øyr', 'speciesName': 'Tjeld', 'taxonGroup': '8', 'updatedAt': '2026-06-01T10:00:00Z'},
        {'rawNormalized': '  Alfa   Fugl ', 'speciesName': 'Alke', 'taxonGroup': '8', 'updatedAt': '2026-06-01T10:00:00Z'},
        {'rawNormalized': 'ALFA fugl', 'speciesName': 'Alkekonge', 'taxonGroup': '8', 'updatedAt': '2026-06-01T10:05:00Z'},
        {'rawNormalized': 'bjønn', 'speciesName': 'Elg', 'taxonGroup': '11', 'updatedAt': '2026-06-01T10:00:00Z'},
    ], naa=naa)
    assert [p['rawNormalized'] for p in res['pairs']] == ['alfa fugl', 'bjønn', 'øyr']
    assert res['pairs'][0]['speciesName'] == 'Alkekonge'

    # Ugyldig HTML-par i batch blir avvist
    with pytest.raises(UgyldigTekstpar) as err:
        lager.synkroniser('ao:1', [
            {'rawNormalized': '<b>ugyldig</b>', 'speciesName': 'Havørn', 'taxonGroup': '8'},
        ], naa=naa)
    assert err.value.kode == 'invalid_characters'


def test_konfliktar_siste_endring_vinn_og_tombstone_ved_likt_tidspunkt(tmp_path):
    lager = _lager(tmp_path)
    naa = datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc).timestamp()
    t1 = '2026-06-01T10:00:00.000Z'
    t2 = '2026-06-01T10:05:00.000Z'
    t3 = '2026-06-01T10:10:00.000Z'

    # Eining 1 legg til
    lager.synkroniser('ao:1', [
        {'rawNormalized': 'harde ørn', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': t1},
    ], naa=naa)

    # Eining 2 slettar (tombstone ved t2)
    res_del = lager.synkroniser('ao:1', [
        {'rawNormalized': 'harde ørn', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': t2, 'deletedAt': t2},
    ], naa=naa)
    assert res_del['pairs'][0]['deletedAt'] == t2

    # Gammal oppdatering (t1) kan ikkje vekkja sletta par til live att
    res_old = lager.synkroniser('ao:1', [
        {'rawNormalized': 'harde ørn', 'speciesName': 'Kongeørn', 'taxonGroup': '8', 'updatedAt': t1},
    ], naa=naa)
    assert res_old['skippedOlder'] == 1
    assert res_old['pairs'][0]['deletedAt'] == t2

    # Likt tidspunkt (t2): tombstone skal vinna over aktiv oppføring
    res_tie = lager.synkroniser('ao:1', [
        {'rawNormalized': 'harde ørn', 'speciesName': 'Kongeørn', 'taxonGroup': '8', 'updatedAt': t2},
    ], naa=naa)
    assert res_tie['pairs'][0]['deletedAt'] == t2

    # Nyare endring (t3) kan gjenoppretta paret
    res_new = lager.synkroniser('ao:1', [
        {'rawNormalized': 'harde ørn', 'speciesName': 'Kongeørn', 'taxonGroup': '8', 'updatedAt': t3},
    ], naa=naa)
    assert res_new['pairs'][0]['deletedAt'] is None
    assert res_new['pairs'][0]['speciesName'] == 'Kongeørn'


def test_tombstone_opprydding_etter_180_dagar(tmp_path):
    lager = _lager(tmp_path)
    na_dt = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
    gammal_dt = na_dt - timedelta(days=TOMBSTONE_TTL_DAYS + 5)
    fersk_dt = na_dt - timedelta(days=10)

    gammal = gammal_dt.strftime('%Y-%m-%dT%H:%M:%S.000Z')
    fersk = fersk_dt.strftime('%Y-%m-%dT%H:%M:%S.000Z')

    # Lagra først medan gammal tombstone framleis er innafor TTL, deretter køyr opprydding ved na_dt
    lager.synkroniser('ao:1', [
        {'rawNormalized': 'gammal sletta', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': gammal, 'deletedAt': gammal},
        {'rawNormalized': 'aktivt par', 'speciesName': 'Tjeld', 'taxonGroup': '8', 'updatedAt': gammal},
    ], naa=gammal_dt.timestamp() + 60)

    lager.synkroniser('ao:1', [
        {'rawNormalized': 'fersk sletta', 'speciesName': 'Kråke', 'taxonGroup': '8', 'updatedAt': fersk, 'deletedAt': fersk},
    ], naa=fersk_dt.timestamp() + 60)

    fjerna = lager.rydd_gamle_tombstones(naa=na_dt.timestamp())
    assert fjerna == 1

    nøklar = [p['rawNormalized'] for p in lager.hent_liste('ao:1', naa=na_dt.timestamp())['pairs']]
    assert 'gammal sletta' not in nøklar
    assert 'fersk sletta' in nøklar
    assert 'aktivt par' in nøklar


def test_kvote_etag_since_og_brukarisolasjon(tmp_path):
    lager = _lager(tmp_path, max_active=2)
    naa1 = datetime(2026, 6, 1, 12, 0, tzinfo=timezone.utc).timestamp()
    naa2 = naa1 + 60
    t1 = '2026-06-01T10:00:00.000Z'
    t2 = '2026-06-01T11:00:00.000Z'

    res1 = lager.synkroniser('ao:1', [
        {'rawNormalized': 'par ein', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': t1},
        {'rawNormalized': 'par to', 'speciesName': 'Kråke', 'taxonGroup': '8', 'updatedAt': t1},
    ], naa=naa1)
    etag1 = res1['etag']
    assert etag1 == berekn_etag(res1['pairs'], active_count=2)

    # Tredje aktive par skal utløysa kvote-feil
    with pytest.raises(KvoteOverskride) as err:
        lager.synkroniser('ao:1', [
            {'rawNormalized': 'par tre', 'speciesName': 'Tjeld', 'taxonGroup': '8', 'updatedAt': t2},
        ], naa=naa2)
    assert err.value.kode == 'quota_exceeded'

    # Sletting av eit eksisterande par er alltid lov sjølv når kvota er full
    res_del = lager.synkroniser('ao:1', [
        {'rawNormalized': 'par ein', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': t2, 'deletedAt': t2},
    ], naa=naa2)
    assert res_del['etag'] != etag1

    # Brukar B ser ikkje brukar A sine data
    assert lager.hent_liste('ao:2', naa=naa2)['pairs'] == []

    # since-filtrering på serverTime returnerer berre rader synkroniserte etter tidlegare synk
    delta = lager.hent_liste('ao:1', since=res1['serverTime'], naa=naa2)['pairs']
    assert [p['rawNormalized'] for p in delta] == ['par ein']

    # slett_alle fjernar berre eigen brukar sine data
    lager.synkroniser('ao:2', [
        {'rawNormalized': 'brukar b par', 'speciesName': 'Elg', 'taxonGroup': '11', 'updatedAt': t2},
    ], naa=naa2)
    assert lager.slett_alle('ao:1', naa=naa2)['deletedCount'] == 2
    assert lager.hent_liste('ao:1', naa=naa2)['pairs'] == []
    assert len(lager.hent_liste('ao:2', naa=naa2)['pairs']) == 1


def test_since_fangar_opp_eldre_tekstpar_fra_anna_eining_og_migrering(tmp_path):
    """Regresjonstest for to einingar (t.d. telefon + iPad):
    Eining 1 synkroniserer først ved naa1, deretter lastar Eining 2 opp eldre
    lokale par (med gamal updatedAt) ved naa2 > naa1. Eining 1 må få desse para
    ved GET ?since=serverTime1 sjølv om updatedAt er eldre enn serverTime1.
    """
    lager = _lager(tmp_path)
    naa1 = datetime(2026, 6, 10, 12, 0, tzinfo=timezone.utc).timestamp()
    naa2 = naa1 + 300
    naa3 = naa2 + 60

    # Eining 1 (telefon) lastar opp sine eksisterande par
    s25 = lager.synkroniser('ao:1', [
        {'rawNormalized': 'harde ørn', 'speciesName': 'Havørn', 'taxonGroup': '8', 'updatedAt': '2026-06-05T09:00:00.000Z'},
    ], naa=naa1)

    # Eining 2 (iPad) lastar opp eit eldre lokalt par frå månaden før
    ipad = lager.synkroniser('ao:1', [
        {'rawNormalized': 'ipad par', 'speciesName': 'Tjeld', 'taxonGroup': '8', 'updatedAt': '2026-05-01T08:00:00.000Z'},
    ], naa=naa2)
    assert [p['rawNormalized'] for p in ipad['pairs']] == ['harde ørn', 'ipad par']

    # Eining 1 (telefon) hentar med ?since=s25['serverTime'] og MÅ få «ipad par»
    delta_s25 = lager.hent_liste('ao:1', since=s25['serverTime'], naa=naa3)
    assert [p['rawNormalized'] for p in delta_s25['pairs']] == ['ipad par']
    assert delta_s25['activeCount'] == 2

    # Migrering frå gammal database utan synced_at-kolonne
    import sqlite3
    gammal_db = tmp_path / 'gammal.db'
    with sqlite3.connect(gammal_db) as conn:
        conn.execute("""
            CREATE TABLE tale_tekstpar (
                eier TEXT NOT NULL,
                raw_key TEXT NOT NULL,
                taxon_group TEXT NOT NULL DEFAULT '8',
                species_name TEXT NOT NULL DEFAULT '',
                species_display_name TEXT NOT NULL DEFAULT '',
                taxon_id TEXT,
                count INTEGER NOT NULL DEFAULT 1,
                updated_at REAL NOT NULL,
                deleted_at REAL,
                PRIMARY KEY (eier, raw_key, taxon_group)
            )
        """)
        conn.execute(
            """
            INSERT INTO tale_tekstpar
                (eier, raw_key, taxon_group, species_name, species_display_name, taxon_id, count, updated_at, deleted_at)
            VALUES ('ao:1', 'gammal ipad', '8', 'Kråke', 'Kråke', '1003', 1, ?, NULL)
            """,
            (datetime(2026, 5, 1, 8, 0, tzinfo=timezone.utc).timestamp(),),
        )

    migrert = TaleTekstparLager(gammal_db)
    migrert.init_db()
    etter_migrering = migrert.hent_liste('ao:1', since='2026-06-01T00:00:00.000Z')
    assert [p['rawNormalized'] for p in etter_migrering['pairs']] == ['gammal ipad']

