"""AO sitt eige namn på underarter.

AO-importen kjenner berre namnet frå sitt eige artsfelt. «mørkbuket ringgås» blir avvist
(«Angitt art ugyldig»), fordi AO kallar han «ringgås, underarten bernicla». Namnet blir slått opp
her på serveren, så det òg gjeld eldre appversjonar og funn som alt ligg i ei liste.
"""
import json
from functools import lru_cache
from pathlib import Path

ARTSFIL = Path(__file__).resolve().parent.parent / 'public' / 'data' / 'norske_arter.json'


@lru_cache(maxsize=1)
def _underarter():
    paa_id, paa_navn = {}, {}
    for art in json.loads(ARTSFIL.read_text(encoding='utf-8')):
        for sub in art.get('subspecies') or []:
            if sub.get('taxonId') is not None and sub.get('aoNavn'):
                paa_id[str(sub['taxonId'])] = sub['aoNavn']
            if sub.get('norwegian') and sub.get('aoNavn'):
                paa_navn[sub['norwegian'].casefold()] = sub['aoNavn']
    return paa_id, paa_navn


def ao_artsnavn(species):
    """Namnet AO godtek for arten i eit funn (objekt med taxonName/taxonId, eller rein tekst)."""
    er_objekt = isinstance(species, dict)
    navn = str((species.get('taxonName') if er_objekt else species) or '')
    paa_id, paa_navn = _underarter()
    takson = str(species.get('taxonId') or '') if er_objekt else ''
    return paa_id.get(takson) or paa_navn.get(navn.strip().casefold()) or navn
