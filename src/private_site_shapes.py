"""
Henting av polygon- og radiusformer for brukerens egne private lokaliteter.

Lista over egne private lokaliteter (`/api/ao-private-sites`) har bare punkt og
nøyaktighet. Polygonet finnes i AO3 `ByBoundingBox`, som returnerer både
offentlige og private lokaliteter i utsnittet uten innlogging. Brukes av
kartvisningen (`map.js`) for ikke-fugl-artsgrupper slik at egne private
lokaliteter tegnes med polygon og nøyaktighetssirkel på lik linje med fuglekartet.
"""

import logging
import math

import httpx

logger = logging.getLogger('fugleobs')

_MAKS_BOKS_GRADER = 0.5   # vern mot å be AO om halve landet i ett kall
_MAKS_IDER = 200


def former_fra_rader(rader, ider):
    """ByBoundingBox-rader -> {id: {polygon: [[lon, lat], ...] | None, radius: m | None}}."""
    ut = {}
    for r in rader:
        if not isinstance(r, dict):
            continue
        try:
            sid = int(r.get('id'))
        except (TypeError, ValueError):
            continue
        if sid not in ider:
            continue
        polygon = None
        koordinater = r.get('polygonCoordinates')
        if r.get('isPolygon') and isinstance(koordinater, list) and len(koordinater) >= 3:
            try:
                # Behold [lon, lat] slik map.js (renderSites) forventer i site.raw.polygonCoordinates
                punkter = []
                for p in koordinater:
                    px, py = float(p[0]), float(p[1])
                    if not (math.isfinite(px) and math.isfinite(py)):
                        raise ValueError('Ugyldig polygonpunkt')
                    punkter.append([round(px, 6), round(py, 6)])
                polygon = punkter
            except (TypeError, ValueError, IndexError):
                polygon = None
        try:
            radius = float(r.get('accuracy')) if r.get('accuracy') is not None else None
            if radius is not None and not math.isfinite(radius):
                radius = None
        except (TypeError, ValueError):
            radius = None
        ut[sid] = {'polygon': polygon, 'radius': radius if radius and radius > 0 else None}
    return ut


def _rader_med_deling(boks, ao_base_url, dybde=0):
    """ByBoundingBox, delt i fire når AO3 svarer 400 (utsnittet er for stort for AO3)."""
    from src.api_handlers import _fetch_public_sites

    try:
        return _fetch_public_sites(boks, ao_base_url)
    except httpx.HTTPStatusError as e:
        if e.response.status_code != 400 or dybde >= 3:
            raise
    mx = (boks['min_x'] + boks['max_x']) / 2
    my = (boks['min_y'] + boks['max_y']) / 2
    rader = []
    for sub in (
        {'min_x': boks['min_x'], 'max_x': mx, 'min_y': boks['min_y'], 'max_y': my},
        {'min_x': mx, 'max_x': boks['max_x'], 'min_y': boks['min_y'], 'max_y': my},
        {'min_x': boks['min_x'], 'max_x': mx, 'min_y': my, 'max_y': boks['max_y']},
        {'min_x': mx, 'max_x': boks['max_x'], 'min_y': my, 'max_y': boks['max_y']},
    ):
        rader.extend(_rader_med_deling(sub, ao_base_url, dybde + 1))
    return rader


def hent_private_site_former(nord, sor, ost, vest, ider, ao_base_url):
    """Hent polygon/radius for oppgitte lokalitets-ID-er i utsnittet. AO-feil gir tomt svar."""
    try:
        nord, sor, ost, vest = (float(v) for v in (nord, sor, ost, vest))
    except (TypeError, ValueError):
        return {}
    if not all(math.isfinite(v) for v in (nord, sor, ost, vest)):
        return {}
    ider = {int(i) for i in ider if str(i).strip().isdigit()}
    if (
        not ider
        or len(ider) > _MAKS_IDER
        or not (-90 <= sor < nord <= 90)
        or not (-180 <= vest < ost <= 180)
        or nord - sor > _MAKS_BOKS_GRADER
        or ost - vest > _MAKS_BOKS_GRADER * 2
    ):
        return {}
    try:
        rader = _rader_med_deling(
            {'min_x': vest, 'max_x': ost, 'min_y': sor, 'max_y': nord},
            ao_base_url,
        )
        return former_fra_rader(rader, ider)
    except Exception as e:
        logger.warning(f'[PRIVATE-SHAPES] Henting av former feilet: {e}')
        return {}
