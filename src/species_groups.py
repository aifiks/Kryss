"""
Sentralt register for artsgrupper i Enkel-AO.

Leser konfigurasjon fra public/data/artsgrupper/index.json én gang ved oppstart
(med trygg fallback til fugl '8' og pattedyr '11' hvis filen mangler).
Nye artsgrupper aktiveres ved å legge til datafil + oppføring i index.json
uten å endre kode i backend.
"""

import json
import logging
import os
from functools import lru_cache

logger = logging.getLogger('fugleobs')

_INDEX_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    'public', 'data', 'artsgrupper', 'index.json',
)

_FALLBACK_GRUPPER = (
    {
        'id': '8',
        'nameNb': 'Fugler',
        'nameNn': 'Fuglar',
        'icon': '🦉',
        'enabled': True,
        'requiresPrivateSite': False,
        'hasOfflineSpecies': True,
        'csvTemplate': 'bird',
    },
    {
        'id': '11',
        'nameNb': 'Pattedyr',
        'nameNn': 'Pattedyr',
        'icon': '🦌',
        'enabled': True,
        'requiresPrivateSite': True,
        'hasOfflineSpecies': True,
        'csvTemplate': 'standard',
        'speciesFile': '/data/artsgrupper/arter_11.json',
    },
)


@lru_cache(maxsize=1)
def hent_artsgrupper() -> tuple:
    """Returner alle aktiverte artsgrupper fra index.json."""
    try:
        with open(_INDEX_PATH, encoding='utf-8') as f:
            data = json.load(f)
        grupper = [
            g for g in data.get('groups', [])
            if isinstance(g, dict) and g.get('enabled') and str(g.get('id', '')).strip().isdigit()
        ]
        if grupper:
            return tuple(grupper)
    except Exception as exc:
        logger.warning('[ARTSGRUPPER] Kunne ikke lese %s, bruker fallback: %s', _INDEX_PATH, exc)
    return _FALLBACK_GRUPPER


def hent_artsgruppe(gruppe_id) -> dict | None:
    """Slå opp metadata for én aktivert artsgruppe, eller None hvis ukjent."""
    s = str(gruppe_id or '').strip()
    for g in hent_artsgrupper():
        if str(g['id']) == s:
            return g
    return None


def hent_stoettede_artsgrupper() -> frozenset:
    """Returner mengde med aktiverte artsgruppe-ID-er som strenger."""
    return frozenset(str(g['id']) for g in hent_artsgrupper())


def normaliser_artsgruppe(verdi) -> str:
    """Returner gyldig aktivert artsgruppe-ID, ellers standard ('8' = fugler)."""
    s = str(verdi or '').strip()
    return s if s in hent_stoettede_artsgrupper() else '8'


def krever_privat_lokalitet(gruppe_id) -> bool:
    """Returner True hvis artsgruppen kun tillater brukerens egne private lokaliteter."""
    gruppe = hent_artsgruppe(normaliser_artsgruppe(gruppe_id))
    if not gruppe:
        return False
    return bool(gruppe.get('requiresPrivateSite', str(gruppe.get('id')) != '8'))


def hent_csv_mal(gruppe_id) -> str:
    """Returner CSV-maltype for artsgruppen ('bird' eller 'standard')."""
    gruppe = hent_artsgruppe(normaliser_artsgruppe(gruppe_id))
    if not gruppe:
        return 'bird'
    return str(gruppe.get('csvTemplate') or ('bird' if str(gruppe.get('id')) == '8' else 'standard'))
