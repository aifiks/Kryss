"""Er Artsobservasjoner (AO3 og AO2) oppe? (2026-12-08)

Éin lett GET per teneste, mellomlagra for HEILE tenaren — uansett kor mange
brukarar som spør:
- AO3 (mobil.artsobservasjoner.no): høgst eitt kall i minuttet når oppe, fire når nede.
- AO2 (www.artsobservasjoner.no): høgst eitt kall kvart 2. minutt når oppe, to i minuttet når nede.

Nede = 5xx eller inga tilkopling. Ein 4xx er ikkje «nede» (tenesta svarar, berre ikkje
på det me bad om). Brukt av statusbanneret (ao-status.js), profilsida og AO2-funksjonar.
"""

from __future__ import annotations

import os
import threading
import time

import httpx

STATUS_TTL = 60
# Nede: sjekk oftare, så banneret forsvinn raskt når tenesta er tilbake
STATUS_TTL_NEDE = 15
AO2_STATUS_TTL = 120
AO2_STATUS_TTL_NEDE = 30
TIMEOUT = 6.0

_lock = threading.Lock()
_cache: dict = {'ts': 0.0, 'svar': None}
_ao2_cache: dict = {'ts': 0.0, 'svar': None}


def _sjekk_url(url: str) -> dict:
    try:
        r = httpx.get(url, timeout=TIMEOUT, follow_redirects=True,
                      headers={'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)'})
        return {'nede': r.status_code >= 500, 'status': r.status_code}
    except httpx.HTTPError as e:
        return {'nede': True, 'status': type(e).__name__}


def _sjekk() -> dict:
    url = os.environ.get('AO_MOBILE_URL', 'https://mobil.artsobservasjoner.no').rstrip('/') + '/'
    return _sjekk_url(url)


def _sjekk_ao2() -> dict:
    url = os.environ.get('AO_BASE_URL', 'https://www.artsobservasjoner.no').rstrip('/') + '/'
    return _sjekk_url(url)


def hent_status(naa: float | None = None) -> dict:
    """Hent status for AO3 (mobil.artsobservasjoner.no) med tenar-global mellomlagring."""
    naa = time.time() if naa is None else naa
    with _lock:
        ttl = STATUS_TTL_NEDE if (_cache['svar'] or {}).get('nede') else STATUS_TTL
        if _cache['svar'] is not None and naa - _cache['ts'] < ttl:
            return {**_cache['svar'], 'sjekket': _cache['ts']}
    svar = _sjekk()
    with _lock:
        _cache['ts'], _cache['svar'] = naa, svar
    return {**svar, 'sjekket': naa}


def hent_ao2_status(naa: float | None = None) -> dict:
    """Hent status for gamle AO (AO2, www.artsobservasjoner.no) med tenar-global mellomlagring."""
    naa = time.time() if naa is None else naa
    with _lock:
        ttl = AO2_STATUS_TTL_NEDE if (_ao2_cache['svar'] or {}).get('nede') else AO2_STATUS_TTL
        if _ao2_cache['svar'] is not None and naa - _ao2_cache['ts'] < ttl:
            return {**_ao2_cache['svar'], 'sjekket': _ao2_cache['ts']}
    svar = _sjekk_ao2()
    with _lock:
        _ao2_cache['ts'], _ao2_cache['svar'] = naa, svar
    return {**svar, 'sjekket': naa}


def marker_ao2_nede(status: int | str = 502, naa: float | None = None) -> None:
    """Passiv oppdatering når eit verkeleg AO2-kall får 5xx eller nettverksfeil."""
    naa = time.time() if naa is None else naa
    with _lock:
        _ao2_cache['ts'] = naa
        _ao2_cache['svar'] = {'nede': True, 'status': status}


def hent_samla_status(naa: float | None = None) -> dict:
    """Returner samla status for både AO3 og AO2 til /api/ao-status."""
    ao3 = hent_status(naa)
    ao2 = hent_ao2_status(naa)
    return {
        'nede': ao3['nede'],
        'status': ao3['status'],
        'sjekket': ao3['sjekket'],
        'ao3Nede': ao3['nede'],
        'ao3Status': ao3['status'],
        'ao2Nede': ao2['nede'],
        'ao2Status': ao2['status'],
    }
