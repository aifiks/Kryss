"""Slett ein tom privat lokalitet hjå Artsobservasjoner.no (AO2).

Stadfesta AO2-endepunkt (18.12.2026):
    POST https://www.artsobservasjoner.no/Site/DeleteSite
    Headers: Content-Type: application/json; charset=UTF-8,
             X-Requested-With: XMLHttpRequest,
             Referer: https://www.artsobservasjoner.no/Site/Site,
             Origin: https://www.artsobservasjoner.no
    Body:    {"siteId": "<id>"}
    Svar:    HTTP 200 (tom kropp)

Tryggingsgarantiar:
1. Krev gyldig AO2-økt (for sjølve slettinga) og AO3-økt (for dobbeltsjekk).
2. Sjekkar at lokaliteten faktisk ligg blant brukaren sine private lokalitetar.
3. Dobbeltsjekkar at lokaliteten har nøyaktig 0 observasjonar via AO3 SearchAsList.
4. Éin lås per lokalitets-ID hindrar doble førespurnader samstundes.
"""

import logging
import threading

import httpx

from src import ao3_api
from src.ao_create_site import AO_BASE_URL, _build_cookies

logger = logging.getLogger('kryss')
_LAASER = tuple(threading.Lock() for _ in range(32))


def slett_privat_lokalitet(login_token, auth_cookie, site_id, ao3_cookies=None, ao3_user_id=None):
    """Slett éin tom privat lokalitet etter stadfesta eigarskap og 0 funn."""
    if not login_token or not auth_cookie:
        return {
            'ok': False,
            'needsLogin': True,
            'requiresAo2': True,
            'error': 'Sletting av lokalitet krev AO2-innlogging. Logg inn på nytt på profilsida.',
        }

    sid = ao3_api.gyldig_positiv_id(site_id)
    if not sid:
        return {'ok': False, 'error': 'Ugyldig lokalitets-ID.'}

    uid = ao3_api.gyldig_positiv_id(ao3_user_id)
    if not (ao3_cookies and uid):
        return {
            'ok': False,
            'needsLogin': True,
            'requiresAo3': True,
            'error': 'Logg inn via AO3 for å dobbeltsjekka at lokaliteten er tom før sletting.',
        }

    try:
        with _LAASER[sid % len(_LAASER)]:
            # 1) Verifiser at lokaliteten høyrer til brukaren sine private lokalitetar
            egne = ao3_api.hent_ao3_private_lokaliteter(ao3_cookies)
            if egne.get('needsLogin'):
                return {
                    'ok': False,
                    'needsLogin': True,
                    'requiresAo3': True,
                    'error': 'AO3-økt har gått ut. Logg inn på nytt på profilsida.',
                }
            if egne.get('degradert') or egne.get('via') != 'ao3':
                return {
                    'ok': False,
                    'error': 'Kunne ikkje stadfesta eigarskap til lokaliteten. Ingen sletting er sendt.',
                }
            eigde_id = {str(s.get('id')) for s in (egne.get('sites') or []) if isinstance(s, dict)}
            if str(sid) not in eigde_id:
                return {
                    'ok': False,
                    'error': 'Lokaliteten ligg ikkje blant dine private lokalitetar. Ingen sletting er sendt.',
                }

            # 2) Dobbeltsjekk at lokaliteten faktisk har 0 funn
            funn = ao3_api.hent_ao3_funn_pa_lokalitet(ao3_cookies, uid, sid, page=1, page_size=1)
            if funn.get('needsLogin'):
                return {
                    'ok': False,
                    'needsLogin': True,
                    'requiresAo3': True,
                    'error': 'AO3-økt har gått ut. Logg inn på nytt på profilsida.',
                }
            if funn.get('error') or funn.get('via') != 'ao3':
                return {
                    'ok': False,
                    'error': 'Kunne ikkje dobbeltsjekka at lokaliteten er tom. Ingen sletting er sendt.',
                }
            total = int(funn.get('total') or 0)
            if total > 0:
                return {
                    'ok': False,
                    'notEmpty': True,
                    'total': total,
                    'error': f'Lokaliteten har {total} observasjonar og kan ikkje slettast.',
                }

            # 3) Send DeleteSite til AO2
            headers = {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:147.0) Gecko/20100101 Firefox/147.0',
                'Content-Type': 'application/json; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
                'Referer': f'{AO_BASE_URL}/Site/Site',
                'Origin': AO_BASE_URL,
            }
            with httpx.Client(cookies=_build_cookies(login_token, auth_cookie), timeout=25) as client:
                svar = client.post(
                    f'{AO_BASE_URL}/Site/DeleteSite',
                    json={'siteId': str(sid)},
                    headers=headers,
                )

            if (svar.status_code in (401, 403)
                    or svar.headers.get('REQUIRES_AUTH') == '1'
                    or svar.headers.get('SESSION_TIMEOUT') == '1'):
                return {
                    'ok': False,
                    'needsLogin': True,
                    'requiresAo2': True,
                    'error': 'AO2-økt har gått ut. Logg inn på nytt på profilsida.',
                }
            if svar.status_code >= 500:
                from src import ao_status
                ao_status.marker_ao2_nede(svar.status_code)
                logger.warning('[AO-SLETT-LOK] AO2 svarte %s ved sletting av %s', svar.status_code, sid)
                return {
                    'ok': False,
                    'ao2Unavailable': True,
                    'error': 'Gamle AO (AO2) er nede akkurat no, så lokaliteten kan ikkje slettast før AO2 er oppe att.',
                }
            if svar.status_code != 200:
                logger.warning('[AO-SLETT-LOK] AO2 svarte %s ved sletting av %s', svar.status_code, sid)
                return {'ok': False, 'error': 'Artsobservasjoner godtok ikkje slettinga.'}

            logger.info('[AO-SLETT-LOK] Sletta tom privat lokalitet %s via AO2', sid)
            return {'ok': True, 'siteId': sid}
    except httpx.HTTPError as exc:
        from src import ao_status
        ao_status.marker_ao2_nede(type(exc).__name__)
        logger.warning('[AO-SLETT-LOK] AO2 utilgjengeleg ved sletting av lokalitet %s: %s', sid, type(exc).__name__)
        return {
            'ok': False,
            'ao2Unavailable': True,
            'error': 'Gamle AO (AO2) er nede akkurat no, så lokaliteten kan ikkje slettast før AO2 er oppe att.',
        }
    except Exception as exc:
        logger.warning('[AO-SLETT-LOK] Feil ved sletting av lokalitet %s: %s', sid, type(exc).__name__)
        return {'ok': False, 'error': 'Kunne ikkje sletta lokaliteten akkurat no.'}
