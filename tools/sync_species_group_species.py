#!/usr/bin/env python3
"""
Hent komplett artsliste med antallFunn, underarter og nynorsknavn for en gitt
artsgruppe (f.eks. 11 = pattedyr) fra Artsobservasjoner og Artsdatabanken, og
lagre som statisk JSON-fil i public/data/artsgrupper/arter_<id>.json.

Kjøres manuelt ved behov — aldri under kjøring eller per brukerforespørsel.

Eksempler:
    python3 tools/sync_species_group_species.py --group 11 --dry-run
    python3 tools/sync_species_group_species.py --group 11
"""

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlencode

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from src.ao_sightings import parse_search_form, _override, _HEADERS
from src.api_handlers import handle_species_search

AO_BASE_URL = 'https://www.artsobservasjoner.no'
ARTSKART_TAXON_API = 'https://artskart.artsdatabanken.no/publicapi/api/taxon'
GROUPS_DIR = REPO_ROOT / 'public' / 'data' / 'artsgrupper'

# Takson i AO ViewSpeciesList som er interne/samiske slektsoppslag uten gyldig norsk
# PickerSearch-navn og derfor ikke skal inn i den lokale søkelisten.
EKSKLUDERTE_TAXON_IDS = {
    '1000032',  # Pattedyr (duplikat rot-oppføring under virveldyr)
    '47976',    # speaisku (Sorex uten norsk navn i PickerSearch)
    '47918',    # muolddat (Microtus uten norsk navn i PickerSearch)
}

# Vanlige bokmål -> nynorsk-ordledd for pattedyr når Artsdatabanken ikke har nn-NO-oppføring.
_NYNORSK_LEDDRER = (
    (r'\brød', 'raud'),
    (r'\bhvit', 'kvit'),
    (r'\bøst', 'aust'),
    (r'\bvann', 'vass'),
    (r'hvalfamilien\b', 'kvalfamilien'),
    (r'hvaler\b', 'kvalar'),
    (r'hvalross\b', 'kvalross'),
    (r'hval\b', 'kval'),
    (r'langøre\b', 'langøyre'),
    (r'bredøre\b', 'breiøyre'),
    (r'hogger\b', 'hoggar'),
)


def til_nynorsk_pattedyr(nob: str) -> str | None:
    """Avled nynorsk pattedyrnavn dersom det skiller seg fra bokmål."""
    res = (nob or '').strip()
    if not res:
        return None
    for pat, repl in _NYNORSK_LEDDRER:
        res = re.sub(pat, repl, res, flags=re.IGNORECASE)
    if res.lower() != nob.strip().lower():
        return res
    return None


def parse_ao_group_species_html(html: str) -> list[dict]:
    """
    Parse alle takson-rader fra Artsobservasjoner sin ViewSpeciesList-side.
    Skiller trygt mellom hovedart og childtaxa slik at tomme <b></b>-underarter
    ikke skaper duplikater av hovedarten.
    """
    if not html:
        return []

    blocks = re.findall(r'<li\s+class="taxon"[^>]*>(.*?)</li>', html, re.DOTALL)
    rader = []
    sett_ids = set()

    for block in blocks:
        cnt_m = re.search(
            r'<span class="sightingscount">\s*<a[^>]*>\s*([\d\s\xa0]+)\s*</a>\s*</span>',
            block,
            re.DOTALL,
        )
        antall_funn = int(re.sub(r'\D', '', cnt_m.group(1))) if cnt_m else 0

        spans = re.findall(
            r'<span\s+data-taxonid="(\d+)"([^>]*)>\s*<b>([^<]*)</b>(?:&nbsp;|\s*)(?:<i>([^<]*)</i>)?',
            block,
        )
        if not spans:
            continue

        last_tid, last_attrs, nob_raw, latin_raw = spans[-1]
        tid = str(last_tid).strip()
        if tid in EKSKLUDERTE_TAXON_IDS or tid in sett_ids:
            continue

        name_nob = (nob_raw or '').strip()
        latin_name = (latin_raw or '').strip()
        if not name_nob:
            continue

        is_child = 'childtaxa' in (last_attrs or '')
        parent_id = str(spans[0][0]).strip() if is_child and len(spans) > 1 else None

        sett_ids.add(tid)
        rader.append({
            'id': int(tid),
            'taxonId': int(tid),
            'nameNob': name_nob,
            'latinName': latin_name,
            'antallFunn': antall_funn,
            'isChild': is_child,
            'parentId': int(parent_id) if parent_id and parent_id.isdigit() else None,
        })

    return rader


def hent_ao_artsgruppe_liste(gruppe_id: str, timeout: float = 25.0) -> list[dict]:
    """Hent komplett taksonliste for en artsgruppe fra AO ViewSpeciesList."""
    with httpx.Client(cookies={'AcceptCookies': '1'}, follow_redirects=True, timeout=timeout) as client:
        r1 = client.get(f'{AO_BASE_URL}/ViewSighting/SearchSighting', headers=_HEADERS)
        r1.raise_for_status()
        fields = parse_search_form(r1.text)
        if not fields:
            raise ValueError('Kunne ikke lese søkeskjema fra Artsobservasjoner')

        fields = _override(fields, {
            'SearchViewModel.StoredSearchCriterias.SearchCriterias.SpeciesGroup': str(gruppe_id),
        })
        r2 = client.post(
            f'{AO_BASE_URL}/ViewSighting/ViewSpeciesList',
            content=urlencode(fields, encoding='utf-8'),
            headers={**_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'},
        )
        r2.raise_for_status()
        html = r2.text

        tok_m = re.search(r'name="__RequestVerificationToken" type="hidden" value="([^"]+)"', html)
        sc_m = re.search(r'name="SearchViewModel\.StoredSearchCriterias\.Id" type="hidden" value="(\d+)"', html)
        if tok_m and sc_m:
            r3 = client.post(
                str(r2.url),
                data={
                    '__RequestVerificationToken': tok_m.group(1),
                    'SearchViewModel.ResetCriteriaLabel': '',
                    'SearchViewModel.StoredSearchCriterias.Id': sc_m.group(1),
                    'SearchViewModel.ShowSubspecies': 'true',
                    'SearchViewModel.ExcludeHybrids': 'false',
                    'SearchViewModel.ShowUnreportedSpecies': 'true',
                },
                headers={**_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'},
            )
            if r3.status_code == 200 and '<li class="taxon"' in r3.text:
                html = r3.text

    return parse_ao_group_species_html(html)


def hent_nynorsk_fra_adb(latin_name: str, client: httpx.Client) -> str | None:
    """Slå opp foretrukket nn-NO-navn i Artsdatabanken når eksakt vitenskapelig navn matcher."""
    lat = (latin_name or '').strip()
    if not lat or len(lat.split()) < 2:
        return None
    try:
        resp = client.get(
            ARTSKART_TAXON_API,
            params={'term': lat, 'take': 5},
            headers={'User-Agent': 'Enkel-AO/1.0 (artsnavn-synkronisering)'},
        )
        resp.raise_for_status()
        candidates = resp.json()
    except Exception:
        return None

    if not isinstance(candidates, list):
        return None

    lat_lower = lat.lower()
    for c in candidates:
        valid_sci = (c.get('ValidScientificName') or '').strip().lower()
        if valid_sci != lat_lower:
            continue
        for pn in c.get('PopularNames') or []:
            lang = (pn.get('language') or '').lower()
            is_pref = bool(pn.get('Preffered') or pn.get('Preferred'))
            if lang == 'nn-no' and is_pref and pn.get('Name'):
                return str(pn['Name']).strip()
    return None


def hent_fullt_underartslatin(navn: str, gruppe_id: str, fallback_latin: str) -> str:
    """Hent komplett vitenskapelig underartsnavn fra AO PickerSearch ved behov."""
    try:
        treff = handle_species_search(navn, dont_include_sub='false', species_group=str(gruppe_id))
        navn_lower = navn.strip().lower()
        for r in treff:
            if (r.get('taxonName') or '').strip().lower() == navn_lower:
                raw_html = r.get('scientificNameHtml') or ''
                clean = re.sub(r'<[^>]+>', '', raw_html)
                clean = re.sub(r'\b(?:subsp|ssp)\.?\b', ' ', clean, flags=re.IGNORECASE)
                clean = re.sub(r'\s+', ' ', clean).strip()
                if clean:
                    return clean
    except Exception:
        pass
    return fallback_latin


def er_gruppe_takson(rad: dict) -> bool:
    """Avgjør om taksonet er en overordnet gruppe / familie / ub.-takson fremfor en art."""
    nob = (rad.get('nameNob') or '').strip().lower()
    lat = (rad.get('latinName') or '').strip()
    if nob.startswith('ub. ') or nob.startswith('ub.'):
        return True
    if nob.endswith(' sp.'):
        return True
    if 'familien' in nob:
        return True
    if not lat:
        return True
    if len(lat.split()) < 2:
        return True
    return False


def bygg_artsliste(rader: list[dict], gruppe_id: str) -> list[dict]:
    """Bygg ferdig strukturert artsliste (identisk med norske_arter.json-formatet)."""
    arter_by_id: dict[int, dict] = {}
    arter: list[dict] = []
    grupper: list[dict] = []
    barn: list[dict] = []

    with httpx.Client(timeout=10.0) as adb_client:
        for rad in rader:
            if rad.get('isChild') and rad.get('parentId'):
                barn.append(rad)
                continue

            nob = rad['nameNob']
            lat = rad['latinName']
            er_gruppe = er_gruppe_takson(rad)

            nno = None if er_gruppe else hent_nynorsk_fra_adb(lat, adb_client)
            if not nno:
                nno = til_nynorsk_pattedyr(nob)

            if er_gruppe:
                nob_lower = nob.lower()
                gruppe_type = 'ubestemt' if (nob_lower.startswith('ub.') or nob_lower.endswith(' sp.')) else 'familie'
                entry = {
                    'id': rad['id'],
                    'taxonId': rad['taxonId'],
                    'norwegian': nob,
                    'nameNob': nob,
                    'nynorsk': nno or nob,
                    'nameNno': nno or nob,
                    'latin': lat,
                    'latinName': lat,
                    'erGruppe': True,
                    'gruppeType': gruppe_type,
                    'subspecies': [],
                }
                grupper.append(entry)
            else:
                entry = {
                    'id': rad['id'],
                    'taxonId': rad['taxonId'],
                    'norwegian': nob,
                    'nameNob': nob,
                    'nynorsk': nno,
                    'nameNno': nno,
                    'latin': lat,
                    'latinName': lat,
                    'antallFunn': rad['antallFunn'],
                    'subspecies': [],
                }
                arter.append(entry)
                arter_by_id[rad['id']] = entry

    for sub in barn:
        parent = arter_by_id.get(sub['parentId'])
        if not parent:
            continue
        sub_nob = sub['nameNob']
        sub_nno = til_nynorsk_pattedyr(sub_nob) or sub_nob
        full_latin = hent_fullt_underartslatin(sub_nob, gruppe_id, sub['latinName'])
        parent['subspecies'].append({
            'id': sub['id'],
            'taxonId': sub['taxonId'],
            'parentId': sub['parentId'],
            'isSub': True,
            'norwegian': sub_nob,
            'nameNob': sub_nob,
            'nynorsk': sub_nno,
            'nameNno': sub_nno,
            'latin': full_latin,
            'latinName': full_latin,
            'antallFunn': sub['antallFunn'],
        })

    arter.sort(key=lambda a: (-int(a.get('antallFunn') or 0), a['nameNob'].lower()))
    grupper.sort(key=lambda g: g['nameNob'].lower())
    return arter + grupper


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--group', required=True, help='Artsgruppe-ID fra Artsobservasjoner (f.eks. 11)')
    ap.add_argument('--dry-run', action='store_true', help='Vis oppsummering uten å skrive fil')
    ap.add_argument('--output', type=Path, default=None, help='Målfil (standard: public/data/artsgrupper/arter_<id>.json)')
    args = ap.parse_args()

    gruppe_id = str(args.group).strip()
    if not gruppe_id.isdigit():
        print(f'Ugyldig artsgruppe-ID: {gruppe_id}', file=sys.stderr)
        return 1

    output_path = args.output or (GROUPS_DIR / f'arter_{gruppe_id}.json')

    print(f'Henter artsliste for gruppe {gruppe_id} fra Artsobservasjoner …', flush=True)
    rader = hent_ao_artsgruppe_liste(gruppe_id)
    print(f'  Fant {len(rader)} taksa i ViewSpeciesList.')

    liste = bygg_artsliste(rader, gruppe_id)
    antall_arter = sum(1 for x in liste if not x.get('erGruppe'))
    antall_grupper = sum(1 for x in liste if x.get('erGruppe'))
    antall_sub = sum(len(x.get('subspecies') or []) for x in liste)
    antall_nno = sum(1 for x in liste if x.get('nynorsk'))
    print(f'  Bygget {len(liste)} oppføringer: {antall_arter} arter ({antall_sub} underarter), '
          f'{antall_grupper} grupper, {antall_nno} med nynorsknavn.')

    if args.dry_run:
        print('  --dry-run: ingen fil skrevet.')
        return 0

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(liste, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'  Skrevet til {output_path} ({output_path.stat().st_size} bytes).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
