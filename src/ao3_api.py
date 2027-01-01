"""API-kall mot AO3 (`mobil.artsobservasjoner.no`) med lagra sesjonscookies.

Alle endepunkt her snakkar berre med dei faste AO3-vertane over HTTPS og
krev gyldige økt-cookies (`ao3Cookies`) frå brukarinnlogginga. Feil mot AO3
følgjer prosjektkonvensjonen: degraderte svar eller `needsLogin: True`, aldri
ukontrollerte 500-unntak.
"""

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import json
import logging
import re
from zoneinfo import ZoneInfo

import httpx

from src import ao_edit
from src.ao3_import import (
    AO3,
    _AO3_HEADERS,
    _AO3_UPLOAD_HEADERS,
    _ao3_art,
    _dekod_bilde,
    _velg_ao3_lisens,
    _verdilister,
)
from src.ao_delete import gjelder_gruppe
from src.ao_observers import valider_aliaser
from src.ao_sightings import (
    DEFAULT_DAYS,
    DEFAULT_LIMIT,
    MAX_DAYS,
    MAX_ROWS,
    AoSessionExpired,
)

logger = logging.getLogger('kryss')

_OSLO = ZoneInfo('Europe/Oslo')
_MAKS_COOKIES = 32
_MAKS_COOKIE_NAVN = 128
_MAKS_COOKIE_VERDI = 4096
_MAKS_BILDER = 10
_DATO_ISO_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
_TID_RE = re.compile(r'^(?:[01]\d|2[0-3]):[0-5]\d$')
_AO3_TIL_AO2_LISENS = {
    '10': 'CC_BY_4',
    '20': 'CC_BY_SA_4',
    '30': 'CC_BY_NC_SA_4',
    '60': 'Copyright',
}

_VARSEL_TEKST = {
    0: 'konverterte kontoen',
    1: 'Endra godkjent funn:',
    2: 'kommenterte eit bilete:',
    3: 'rapporterte kommentar:',
    4: 'sende ei melding:',
    5: 'Sletta godkjent funn:',
    6: 'kommenterte eit bilete:',
    7: 'lasta opp media på funn:',
    8: 'vurderte sjeldenheitsrapport:',
    9: 'Feil under jobb:',
    10: 'kommenterte eit funn:',
    11: 'kommenterte eit funn:',
}


class Ao3SessionExpired(AoSessionExpired):
    """AO3-sesjonen er utløpt — brukaren må logga inn på nytt."""


def gyldig_positiv_id(verdi):
    """Returner positivt heiltal, eller None dersom verdien ikkje er eit reint ID-tal."""
    if isinstance(verdi, bool) or verdi is None:
        return None
    try:
        tal = int(str(verdi).strip())
    except (TypeError, ValueError):
        return None
    return tal if tal > 0 else None


def valider_ao3_cookies(raa):
    """Kviteliste-valider eit cookie-objekt frå klienten. Returnerer rein dict eller None."""
    if not isinstance(raa, dict) or not raa or len(raa) > _MAKS_COOKIES:
        return None
    ut = {}
    for k, v in raa.items():
        if not isinstance(k, str) or not isinstance(v, str):
            return None
        navn = k.strip()
        verdi = v
        if (not navn or not verdi or len(navn) > _MAKS_COOKIE_NAVN
                or len(verdi) > _MAKS_COOKIE_VERDI):
            return None
        if any(ord(c) < 32 or ord(c) > 126 or c in ';=' for c in navn):
            return None
        if any(ord(c) < 32 or ord(c) > 126 or c == ';' for c in verdi):
            return None
        ut[navn] = verdi
    return ut or None


def les_ao3_cookies_fra_header(header_verdi):
    """Dekod base64-koda JSON frå `X-AO3-Cookies`-headeren og valider cookies."""
    if not isinstance(header_verdi, str) or not header_verdi.strip() or len(header_verdi) > 32768:
        return None
    try:
        raadata = base64.b64decode(header_verdi.strip(), validate=True)
        parsed = json.loads(raadata.decode('utf-8'))
    except Exception:
        return None
    return valider_ao3_cookies(parsed)


def _headers():
    return {**_AO3_HEADERS, 'User-Agent': 'Kryss (rapportering)'}


def _klient(ao3_cookies, timeout=15):
    cookies = valider_ao3_cookies(ao3_cookies)
    if not cookies:
        raise Ao3SessionExpired()
    return httpx.Client(cookies=cookies, timeout=timeout, follow_redirects=False)


def hent_fornya_ao3_cookies(klient, opprinnelege_cookies):
    """Returner oppdatert cookie-dict dersom AO3 sette eller endra cookies i svaret, elles None."""
    if not isinstance(opprinnelege_cookies, dict):
        return None
    try:
        jar = klient.cookies.jar
        ut = {}
        for cookie in jar:
            domene = (getattr(cookie, 'domain', '') or '').lstrip('.').lower()
            if domene and domene not in ('mobil.artsobservasjoner.no', 'artsobservasjoner.no'):
                continue
            navn = str(getattr(cookie, 'name', '') or '')
            verdi = str(getattr(cookie, 'value', '') or '')
            if (not navn or not verdi or len(navn) > _MAKS_COOKIE_NAVN
                    or len(verdi) > _MAKS_COOKIE_VERDI):
                continue
            if any(ord(c) < 32 or ord(c) > 126 or c in ';=' for c in navn):
                continue
            if any(ord(c) < 32 or ord(c) > 126 or c == ';' for c in verdi):
                continue
            ut[navn] = verdi
        if not ut:
            return None
        if any(ut.get(k) != opprinnelege_cookies.get(k) for k in ut):
            return ut
    except Exception:
        return None
    return None


def _med_fornya_cookies(svar, klient, opprinnelege_cookies):
    """Legg `refreshedAo3Cookies` til svaret når AO3 har rotert sesjonscookies."""
    if isinstance(svar, dict):
        fornya = hent_fornya_ao3_cookies(klient, opprinnelege_cookies)
        if fornya:
            svar['refreshedAo3Cookies'] = fornya
    return svar


def _sjekk_svar(svar):
    if svar.status_code in (401, 403):
        raise Ao3SessionExpired()
    if svar.is_redirect or svar.status_code in (301, 302, 303, 307, 308):
        maal = (svar.headers.get('location') or '').lower()
        if 'login.' in maal or '/bff/login' in maal or '/logon' in maal or not maal:
            raise Ao3SessionExpired()
        raise Ao3SessionExpired()
    svar.raise_for_status()
    return svar


def _ao3_get(klient, sti, *, params=None, timeout=None):
    kwargs = {'headers': _headers(), 'params': params}
    if timeout is not None:
        kwargs['timeout'] = timeout
    return _sjekk_svar(klient.get(AO3 + sti, **kwargs))


def _ao3_post(klient, sti, *, json_body=None, params=None, data=None, files=None, headers=None, timeout=None):
    hdr = {**_AO3_UPLOAD_HEADERS, 'User-Agent': 'Kryss (rapportering)'} if headers is None else headers
    kwargs = {'headers': hdr}
    if json_body is not None:
        kwargs['json'] = json_body
    if params is not None:
        kwargs['params'] = params
    if data is not None:
        kwargs['data'] = data
    if files is not None:
        kwargs['files'] = files
    if timeout is not None:
        kwargs['timeout'] = timeout
    return _sjekk_svar(klient.post(AO3 + sti, **kwargs))


def _ao3_put(klient, sti, *, json_body=None, timeout=None):
    kwargs = {'headers': _headers(), 'json': json_body}
    if timeout is not None:
        kwargs['timeout'] = timeout
    return _sjekk_svar(klient.put(AO3 + sti, **kwargs))


def _ao3_delete(klient, sti, *, timeout=None):
    kwargs = {'headers': _headers()}
    if timeout is not None:
        kwargs['timeout'] = timeout
    return _sjekk_svar(klient.delete(AO3 + sti, **kwargs))


def _formater_tid_norsk(iso_verdi):
    if not iso_verdi or not isinstance(iso_verdi, str):
        return ''
    try:
        dt = datetime.fromisoformat(iso_verdi.replace('Z', '+00:00'))
        lokal = dt.astimezone(_OSLO) if dt.tzinfo else dt.replace(tzinfo=_OSLO)
        return lokal.strftime('%d.%m.%Y %H:%M')
    except ValueError:
        return iso_verdi[:16]


def _dato_utc_iso(dato_str):
    y, m, d = (int(p) for p in dato_str[:10].split('-'))
    lokal = datetime(y, m, d, 0, 0, tzinfo=_OSLO)
    return lokal.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _iso_dato_norsk(verdi):
    """Gjer AO3 sin startDate (t.d. '2026-12-14T23:00:00Z' eller '2026-06-01') om til norsk YYYY-MM-DD."""
    tekst = str(verdi or '').strip()
    if not tekst:
        return ''
    if 'T' in tekst and (tekst.endswith('Z') or '+' in tekst[10:] or '-' in tekst[10:]):
        try:
            dt = datetime.fromisoformat(tekst.replace('Z', '+00:00'))
            return dt.astimezone(_OSLO).date().isoformat()
        except ValueError:
            pass
    return tekst[:10]


@lru_cache(maxsize=8)
def _omvende_verdilister(gruppe_id=8):
    """Speglvending av `_verdilister` (id -> norsk tekst) for å visa detaljar frå AO3."""
    try:
        svar = httpx.get(AO3 + '/lists/Lists/GetAllLists', params={'languageCode': 'nb'},
                         headers=_AO3_HEADERS, timeout=8).raise_for_status().json()
        gruppe = {navn: next((r for r in svar[navn] if r['speciesGroupId'] == gruppe_id), {})
                  for navn in ('speciesGroupActivities', 'speciesGroupStages', 'speciesGroupGenders')}
        aktiviteter = [a for kat in gruppe['speciesGroupActivities'].get('activityCategories', [])
                       for a in kat.get('activity', [])]
        return (
            {r['id']: r['resourceLabel'].strip() for r in aktiviteter},
            {r['id']: r['resourceLabel'].strip() for r in gruppe['speciesGroupStages'].get('stages', [])},
            {r['id']: r['resourceLabel'].strip() for r in gruppe['speciesGroupGenders'].get('genders', [])},
        )
    except Exception:
        akt, ald, kjo = _verdilister(gruppe_id)
        return (
            {v: k.capitalize() for k, v in akt.items()},
            {v: k.capitalize() for k, v in ald.items()},
            {v: k.capitalize() for k, v in kjo.items()},
        )


def _aktivitetsval_fra_liste(gruppe_id=8):
    """Hent alle aktivitetar som `{id, navn}` for redigeringsmodalen."""
    try:
        svar = httpx.get(AO3 + '/lists/Lists/GetAllLists', params={'languageCode': 'nb'},
                         headers=_AO3_HEADERS, timeout=8).raise_for_status().json()
        gruppe = next((r for r in svar.get('speciesGroupActivities', [])
                       if r.get('speciesGroupId') == gruppe_id), {})
        ut = []
        for kat in gruppe.get('activityCategories', []):
            for a in kat.get('activity', []):
                aid = a.get('id')
                navn = (a.get('resourceLabel') or '').strip()
                if aid and navn:
                    ut.append({'id': str(aid), 'navn': navn})
        return ut
    except Exception:
        akt, _, _ = _omvende_verdilister(gruppe_id)
        return [{'id': str(k), 'navn': v} for k, v in akt.items()]


def _ekstraher_ao3_polygon(rad):
    """Hent ut polygonkoordinatar ([lon, lat]) frå AO3-lokalitet dersom dei finst."""
    coords = rad.get('polygonCoordinates')
    if isinstance(coords, list) and len(coords) >= 3:
        return coords
    geom = rad.get('geometry')
    if isinstance(geom, dict):
        gtype = geom.get('type')
        gcoords = geom.get('coordinates')
        if gtype == 'Polygon' and isinstance(gcoords, list) and gcoords and isinstance(gcoords[0], list):
            if len(gcoords[0]) >= 3:
                return gcoords[0]
        elif gtype == 'MultiPolygon' and isinstance(gcoords, list) and gcoords and isinstance(gcoords[0], list):
            ring = gcoords[0][0] if gcoords[0] else None
            if isinstance(ring, list) and len(ring) >= 3:
                return ring
    return None


def hent_ao3_private_lokaliteter(ao3_cookies):
    """Hent eigne private lokalitetar frå AO3 med eksisterande økt-cookies."""
    try:
        with _klient(ao3_cookies) as klient:
            første = _ao3_get(klient, '/core/Sites/ByUser', params={'pageNumber': 1, 'pageSize': 50}).json()
            if isinstance(første, list):
                rader = list(første)
                totalt = 1
            else:
                rader = list(første.get('data') or [])
                totalt = int(første.get('totalPages') or 1)
            for side in range(2, min(totalt, 40) + 1):
                meir = _ao3_get(klient, '/core/Sites/ByUser', params={'pageNumber': side, 'pageSize': 50}).json()
                meir_rader = meir if isinstance(meir, list) else (meir.get('data') or [])
                rader.extend(meir_rader)
        sites = []
        for rad in rader:
            if not isinstance(rad, dict) or rad.get('isPrivate') is not True:
                continue
            sid = rad.get('id')
            if sid is None:
                continue
            lat = rad.get('latitude')
            lon = rad.get('longitude')
            poly = _ekstraher_ao3_polygon(rad)
            if lat is None or lon is None:
                geom = rad.get('geometry')
                if isinstance(geom, dict) and geom.get('type') == 'Point':
                    gcoords = geom.get('coordinates')
                    if isinstance(gcoords, list) and len(gcoords) >= 2:
                        lon, lat = gcoords[0], gcoords[1]
                elif poly:
                    lon, lat = poly[0][0], poly[0][1]
            if lat is None or lon is None:
                continue
            item = {
                'id': sid,
                'name': (rad.get('name') or '').strip(),
                'lat': lat,
                'lon': lon,
                'acc': rad.get('accuracy'),
                'municipality': rad.get('municipalityName'),
            }
            if poly:
                item['isPolygon'] = True
                item['polygonCoordinates'] = poly
            sites.append(item)
        return _med_fornya_cookies({'sites': sites, 'via': 'ao3'}, klient, ao3_cookies)
    except Ao3SessionExpired:
        return {'sites': [], 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-SITES] Kunne ikkje henta private lokalitetar: {type(e).__name__}')
        return {'sites': [], 'degradert': True}


def hent_ao3_stadnamn(ao3_cookies, lat, lon):
    """Hent stadnamn frå AO3 via GET /core/Place/Name?longitude=...&latitude=... (returnerer JSON-streng)."""
    if not ao3_cookies:
        return None
    try:
        with _klient(ao3_cookies) as klient:
            resp = _ao3_get(
                klient,
                '/core/Place/Name',
                params={'longitude': str(lon), 'latitude': str(lat)},
            )
            data = resp.json()
        if isinstance(data, str):
            navn = data.strip()
            return navn or None
        return None
    except Ao3SessionExpired:
        return None
    except Exception as e:
        logger.warning(f'[AO3-PLACE] Kunne ikkje henta stadnamn: {type(e).__name__}')
        return None


def hent_ao3_koe_antall(ao3_cookies):
    """Kor mange upubliserte funn brukaren har liggjande hjå AO3."""
    try:
        with _klient(ao3_cookies, timeout=10) as klient:
            data = _ao3_get(
                klient, '/core/Sightings/ByUser/Unpublished',
                params={'pageNumber': 1, 'pageSize': 1},
            ).json()
        return {'count': int(data.get('totalCount', 0)), 'via': 'ao3'}
    except Ao3SessionExpired:
        return {'count': None, 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-KØ] Kunne ikkje henta kø-tal: {type(e).__name__}')
        return {'count': None}


def hent_ao3_artstall(ao3_cookies, ao3_user_id):
    """Hent fugleartar totalt og i år frå AO3 statistics-endepunkt."""
    uid = gyldig_positiv_id(ao3_user_id)
    if not uid:
        return {'needsLogin': True}
    try:
        i_aar = datetime.now(_OSLO).year
        with _klient(ao3_cookies, timeout=15) as klient:
            total_svar = _ao3_get(
                klient, '/statistics/TopList/SpeciesList',
                params={'PageNumber': 1, 'PageSize': 1, 'userId': uid, 'speciesGroupId': 8},
            ).json()
            if not isinstance(total_svar, dict) or 'totalCount' not in total_svar:
                return None

            aar_svar = _ao3_get(
                klient, '/statistics/TopList/SpeciesList',
                params={'PageNumber': 1, 'PageSize': 1, 'userId': uid, 'speciesGroupId': 8, 'year': i_aar},
            ).json()
            if not isinstance(aar_svar, dict) or 'totalCount' not in aar_svar:
                return None
            return {
                'fuglerTotalt': int(total_svar.get('totalCount') or 0),
                'fuglerIAr': int(aar_svar.get('totalCount') or 0),
                'via': 'ao3',
            }
    except Ao3SessionExpired:
        return {'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-ARTSTALL] Feil ved henting: {type(e).__name__}')
        return None


def hent_ao3_artsliste(ao3_cookies, ao3_user_id, aar=None):
    """Hent liste over fugleartar brukaren har observert hjå AO3 (totalt eller eitt år)."""
    uid = gyldig_positiv_id(ao3_user_id)
    if not uid:
        return {'needsLogin': True}
    try:
        arter = []
        side = 1
        side_storrelse = 500
        with _klient(ao3_cookies, timeout=20) as klient:
            while side <= 20:
                params = {
                    'PageNumber': side,
                    'PageSize': side_storrelse,
                    'userId': uid,
                    'speciesGroupId': 8,
                }
                if aar is not None:
                    params['year'] = int(aar)
                data = _ao3_get(klient, '/statistics/TopList/SpeciesList', params=params).json()
                if not isinstance(data, dict):
                    return None
                rader = data.get('result')
                if rader is None:
                    rader = data.get('data')
                if not isinstance(rader, list):
                    return None
                totalt = int(data.get('totalCount') or 0)
                for rad in rader:
                    tid = gyldig_positiv_id(rad.get('taxonId'))
                    if not tid:
                        continue
                    arter.append({
                        'taxonId': tid,
                        'navn': str(rad.get('vernacularName') or '').strip(),
                        'latin': str(rad.get('scientificName') or '').strip(),
                        'dato': _iso_dato_norsk(rad.get('startDate')),
                    })
                if not rader or len(arter) >= totalt or len(rader) < side_storrelse:
                    break
                side += 1
        arter.sort(key=lambda r: r['dato'], reverse=True)
        return {'arter': arter, 'via': 'ao3'}
    except Ao3SessionExpired:
        return {'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-ARTSLISTE] Feil ved henting: {type(e).__name__}')
        return None


def hent_ao3_uleste_meldinger(ao3_cookies):
    """Tal på uleste samtalar og driftsvarsel hjå AO3."""
    try:
        with _klient(ao3_cookies, timeout=10) as klient:
            data = _ao3_get(klient, '/core/Inbox/UnreadCount').json()
        return _med_fornya_cookies({
            'nyeMeldinger': int(data.get('unreadConversationCount') or 0),
            'nyeVarsler': int(data.get('unreadNotificationCount') or 0),
            'via': 'ao3',
        }, klient, ao3_cookies)
    except Ao3SessionExpired:
        return {'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-MELDINGER] Feil ved talhenting: {type(e).__name__}')
        return None


def hent_ao3_innboks(ao3_cookies, limit=5):
    """Kort førehandsvisning av samtalar i AO3-innboksen."""
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            data = _ao3_get(
                klient, '/core/Inbox/Conversations',
                params={'pageNumber': 1, 'pageSize': int(limit), 'onlyUnread': 'false', 'isArchived': 'false'},
            ).json()
        rader = data.get('data')
        if not isinstance(rader, list):
            return {'meldinger': None}
        ut = []
        for rad in rader[:limit]:
            cid = gyldig_positiv_id(rad.get('conversationId'))
            brukarar = [
                (u.get('name') or u.get('userAlias') or '').strip()
                for u in (rad.get('users') or [])
                if isinstance(u, dict)
            ]
            avsender = ', '.join(b for b in brukarar if b) or 'Ukjend'
            ut.append({
                'ulest': not bool(rad.get('isRead')),
                'tittel': str(rad.get('subject') or 'Samtale').strip(),
                'avsender': avsender,
                'dato': _formater_tid_norsk(rad.get('updatedTime')),
                'href': f'{AO3}/conversations/{cid}' if cid else f'{AO3}/inbox',
                'samtaleId': cid,
            })
        return {'meldinger': ut, 'via': 'ao3'}
    except Ao3SessionExpired:
        return {'meldinger': None, 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-INNBOKS] Feil ved henting: {type(e).__name__}')
        return {'meldinger': None}


def hent_ao3_samtale_siste(ao3_cookies, samtale_id):
    """Hent siste melding i éin samtale på AO3."""
    sid = gyldig_positiv_id(samtale_id)
    if not sid:
        return {'melding': None}
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            data = _ao3_get(klient, f'/core/Inbox/Conversations/{sid}').json()
        meldingar = data.get('messages')
        if not isinstance(meldingar, list) or not meldingar:
            return {'melding': None, 'via': 'ao3'}
        siste = meldingar[-1]
        avsender_obj = siste.get('userFrom') or {}
        avsender = str(avsender_obj.get('name') or avsender_obj.get('userAlias') or '').strip()
        tid_iso = siste.get('creationTime')
        return {
            'melding': {
                'avsender': avsender,
                'tekst': str(siste.get('message') or '').strip(),
                'tidIso': tid_iso,
                'tidTekst': _formater_tid_norsk(tid_iso),
            },
            'via': 'ao3',
        }
    except Ao3SessionExpired:
        return {'melding': None, 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-SAMTALE] Feil ved henting av {sid}: {type(e).__name__}')
        return {'melding': None}


def hent_ao3_varsler(ao3_cookies, limit=5):
    """Hent dei nyaste driftsvarsla frå AO3-innboksen."""
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            data = _ao3_get(
                klient, '/core/Inbox/Notifications',
                params={'pageNumber': 1, 'pageSize': int(limit)},
            ).json()
        rader = data.get('data')
        if not isinstance(rader, list):
            return {'meldinger': None}
        ut = []
        for rad in rader[:limit]:
            ntype = rad.get('notificationTypeId')
            grunn = _VARSEL_TEKST.get(ntype, 'varsel:')
            takson = rad.get('taxon') or {}
            artsnavn = ((takson.get('vernacularName') or {}).get('name')
                        or (takson.get('scientificName') or {}).get('name') or '').strip()
            kommentar = str(rad.get('comment') or '').strip()
            biter = [grunn]
            if artsnavn:
                biter.append(f'({artsnavn})')
            if kommentar:
                biter.append(f'«{kommentar}»')
            tid_iso = rad.get('creationTime')
            ut.append({
                'ulest': not bool(rad.get('isRead')),
                'avsender': str(rad.get('userFromPresentationName') or 'Artsobservasjoner').strip(),
                'tekst': ' '.join(biter).strip(),
                'tidIso': tid_iso,
                'tidTekst': _formater_tid_norsk(tid_iso),
            })
        return {'meldinger': ut, 'via': 'ao3'}
    except Ao3SessionExpired:
        return {'meldinger': None, 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-VARSEL] Feil ved henting: {type(e).__name__}')
        return {'meldinger': None}


def _flat_ut_prosjekter(kategorier):
    ut = []
    sett = set()
    if not isinstance(kategorier, list):
        return ut
    for kat in kategorier:
        if not isinstance(kat, dict):
            continue
        for p in (kat.get('projects') or []):
            if not isinstance(p, dict):
                continue
            pid = gyldig_positiv_id(p.get('id'))
            navn = str(p.get('projectName') or '').strip()
            if pid and navn and pid not in sett:
                sett.add(pid)
                ut.append({'id': str(pid), 'name': navn})
    return ut


def hent_ao3_prosjekter(ao3_cookies, sok=''):
    """Prosjekt brukaren kan rapportera til på AO3 (eigne fyrst)."""
    sok = (sok or '').strip()[:60]
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            mine_svar = _ao3_get(klient, '/core/Projects', params={'onlyUserProjects': 'true'}).json()
            mine = _flat_ut_prosjekter(mine_svar)
            alle = []
            if sok:
                alle_svar = _ao3_get(klient, '/core/Projects', params={'reporting': 'true'}).json()
                alle = _flat_ut_prosjekter(alle_svar)
    except Ao3SessionExpired:
        return {'projects': [], 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-PROSJEKT] Oppslag feila: {type(e).__name__}')
        return {'projects': [], 'needsLogin': False}

    sok_lav = sok.casefold()
    mine_ider = {p['id'] for p in mine}
    if sok_lav:
        egne = [p for p in mine if sok_lav in p['name'].casefold()]
        andre = [p for p in alle if p['id'] not in mine_ider and sok_lav in p['name'].casefold()]
    else:
        egne = mine
        andre = []
    resultat = [{**p, 'mine': True} for p in egne] + [{**p, 'mine': False} for p in andre]
    return {'projects': resultat[:20], 'needsLogin': False, 'via': 'ao3'}


def sok_ao3_observatorer(ao3_cookies, sok):
    """Søk etter brukarar/medobservatørar i AO3."""
    sok = (sok or '').strip()
    if len(sok) < 3:
        return {'results': [], 'needsLogin': False}
    try:
        with _klient(ao3_cookies, timeout=10) as klient:
            data = _ao3_get(klient, '/core/Users/Search', params={'searchRequest': sok}).json()
        if not isinstance(data, list):
            return {'results': [], 'needsLogin': False}
        ut = []
        for u in data:
            if not isinstance(u, dict):
                continue
            uid = gyldig_positiv_id(u.get('id'))
            if not uid:
                continue
            navn = str(u.get('name') or '').strip()
            alias = str(u.get('userAlias') or '').strip()
            ut.append({
                'id': uid,
                'name': navn or alias,
                'alias': alias or navn,
                'city': str(u.get('city') or '').strip(),
                'isCoObserver': False,
            })
        return {'results': ut, 'needsLogin': False, 'via': 'ao3'}
    except Ao3SessionExpired:
        return {'results': [], 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-OBSERVATOR] Søk feila: {type(e).__name__}')
        return {'results': [], 'needsLogin': False}


def _reins_valideringstekst(tekst, fallback=''):
    t = str(tekst or '').strip()
    if not t:
        return fallback
    if t == '=Shared_TaxonInformation_Forvekslingsart':
        return 'Forvekslingsart'
    if t == '=Shared_TaxonInformation_Nøkkel':
        return 'Nøkkel'
    if t.startswith('=Shared') and '|' in t:
        deler = [d.strip() for d in t.split('|') if d.strip() and not d.strip().startswith('=Shared')]
        return ' — '.join(deler) if deler else fallback
    return t


_SKJERMING_RE = re.compile(r'skjerm(?:es|et|ast|ing|a)\b', re.IGNORECASE)
_SJELDENHET_REGEL_RE = re.compile(
    r'\b(?:sjelden|sjeldan|ekstremt|ikke funnet|ikkje funne|ikke spontan|ikkje spontan|uregelmessig|sparsom|sparsam|lrsk|nskf|beskrivelse|dokumentasjon)\b',
    re.IGNORECASE,
)


def _er_skjermingsmelding(header, body=''):
    """Returner True når ei AO-melding berre handlar om skjerming (t.d. «Funn skjermes»), ikkje sjeldenheit."""
    if isinstance(header, dict):
        h = str(header.get('Header') or header.get('header') or '').strip()
        b = str(header.get('Body') or header.get('body') or '').strip()
    elif header is None:
        return False
    else:
        h = str(header).strip()
        b = str(body or '').strip()

    samla = '\n'.join(p for p in (h, b) if p)
    if not samla or not _SKJERMING_RE.search(samla):
        return False

    if h:
        if _SJELDENHET_REGEL_RE.search(h):
            return False
        if _SKJERMING_RE.search(h):
            for blokk in re.split(r'\n\s*\n', b):
                blokk = blokk.strip()
                if blokk and _SJELDENHET_REGEL_RE.search(blokk) and not _SKJERMING_RE.search(blokk):
                    return False
            return True

    return not _SJELDENHET_REGEL_RE.search(samla)


def _slaa_saman_rarity_meldingar(forste, andre):
    """Slå saman to AO-meldingar (dict eller streng) til éi melding."""
    if not forste:
        return andre
    if not andre:
        return forste

    def _til_dict(m):
        if isinstance(m, dict):
            return (
                str(m.get('Header') or m.get('header') or '').strip(),
                str(m.get('Body') or m.get('body') or '').strip(),
            )
        return (str(m).strip(), '')

    h1, b1 = _til_dict(forste)
    h2, b2 = _til_dict(andre)
    if not (h1 or b1):
        return andre
    if not (h2 or b2):
        return forste
    deler = [
        f'{h}: {b}' if h and b else (b or h)
        for h, b in ((h1, b1), (h2, b2))
    ]
    return {'Header': h1 or h2, 'Body': '\n\n'.join(deler)}


def _normaliser_skjerming_i_rarity(warning, information):
    """Flytt rein skjermingsmelding frå `warning` til `information` slik at ho ikkje utløyser sjeldenheitsvarsel."""
    if warning and _er_skjermingsmelding(warning):
        return None, _slaa_saman_rarity_meldingar(information, warning)
    return warning, information


def _parse_ao3_sjeldenhetsmeldingar(svar):
    """Parse AO3 ValidateSighting-svar til warning/information (flytt rein skjerming til info)."""
    meldingar = svar.get('messages') if isinstance(svar, dict) else None
    if not isinstance(meldingar, list):
        return {'warning': None, 'information': None, 'via': 'ao3'}

    advarslar = []
    info = []
    for m in meldingar:
        if not isinstance(m, dict):
            continue
        nivaa = str(m.get('warningLevel') or '').strip()
        overskrift = _reins_valideringstekst(m.get('header'))
        tekst = _reins_valideringstekst(m.get('body'))
        if not (overskrift or tekst):
            continue
        post = {'Header': overskrift, 'Body': tekst}
        if nivaa == 'Warning' and not _er_skjermingsmelding(overskrift, tekst):
            advarslar.append(post)
        else:
            info.append(post)

    def _slaa_saman(liste):
        if not liste:
            return None
        if len(liste) == 1:
            return liste[0]
        return {
            'Header': liste[0]['Header'],
            'Body': '\n\n'.join(
                (f"{p['Header']}: {p['Body']}" if p['Header'] and p['Body'] else (p['Body'] or p['Header']))
                for p in liste
            ),
        }

    return {'warning': _slaa_saman(advarslar), 'information': _slaa_saman(info), 'via': 'ao3'}


def hent_ao3_site_koordinatar(klient, site_id, location_db=None):
    """Hent (lat, lon, kommune, fylke) for site_id — lokalt først, eitt AO3-kall berre om naudsynt."""
    sid = gyldig_positiv_id(site_id)
    if not sid:
        return None, None, '', ''
    lat = lon = None
    kommune = fylke = ''
    rad = None
    if location_db is not None:
        if hasattr(location_db, 'get_site_rarity_context'):
            try:
                ctx = location_db.get_site_rarity_context(sid)
                if isinstance(ctx, dict):
                    if ctx.get('lat') is not None:
                        lat = ctx.get('lat')
                    if ctx.get('lon') is not None:
                        lon = ctx.get('lon')
                    kommune = str(ctx.get('municipality') or '').strip()
                    fylke = str(ctx.get('county') or '').strip()
            except Exception as e:
                logger.debug(f'[AO3-RARITY] Lokal kontekst-oppslag feila for {sid}: {e}')
        if lat is None or lon is None or not kommune:
            try:
                raadata = location_db.raw_for([sid])
                rad = raadata.get(sid) if isinstance(raadata, dict) else None
                if isinstance(rad, dict):
                    if lat is None:
                        lat = rad.get('latitude') if rad.get('latitude') is not None else rad.get('lat')
                    if lon is None:
                        lon = rad.get('longitude') if rad.get('longitude') is not None else rad.get('lon')
                    ao_kommune, ao_fylke = _omrade_fra_ao3_site({}, rad)
                    kommune = kommune or ao_kommune
                    fylke = fylke or ao_fylke
            except Exception as e:
                logger.debug(f'[AO3-RARITY] Lokal DB-oppslag feila for {sid}: {e}')
    if (lat is None or lon is None or not kommune) and klient is not None:
        lok = _ao3_get(klient, f'/core/Sites/{sid}').json()
        if lat is None:
            lat = lok.get('latitude')
        if lon is None:
            lon = lok.get('longitude')
        ao_kommune, ao_fylke = _omrade_fra_ao3_site(lok, rad)
        kommune = kommune or ao_kommune
        fylke = fylke or ao_fylke
    return lat, lon, kommune, fylke


def sjekk_ao3_sjeldenhet_med_klient(klient, taxon_id, lat, lon, date_str):
    """Sjekk AO3 ValidateSighting med eksisterande httpx-klient (gjenbruk av TCP/TLS)."""
    tid = gyldig_positiv_id(taxon_id)
    if not tid or lat is None or lon is None or not isinstance(date_str, str) or not _DATO_ISO_RE.fullmatch(date_str.strip()):
        return None
    dato_str = date_str.strip()
    tidspunkt = f'{dato_str}T00:00:00'
    try:
        svar = _ao3_post(
            klient, '/core/ValidationRules/ValidateSighting',
            json_body={
                'taxonId': tid,
                'latitude': float(lat),
                'longitude': float(lon),
                'sightingStart': tidspunkt,
                'sightingEnd': tidspunkt,
            },
        ).json()
    except Ao3SessionExpired:
        return {'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-RARITY] ValidateSighting feila: {type(e).__name__}')
        return None
    return _parse_ao3_sjeldenhetsmeldingar(svar)


def sjekk_ao3_sjeldenhet(ao3_cookies, taxon_id, site_id, date_str, location_db=None):
    """Sjekk AO3 si sanntidsvurdering for art × lokalitet × dato."""
    tid = gyldig_positiv_id(taxon_id)
    sid = gyldig_positiv_id(site_id)
    if not tid or not sid or not isinstance(date_str, str) or not _DATO_ISO_RE.fullmatch(date_str.strip()):
        return None
    try:
        with _klient(ao3_cookies, timeout=10) as klient:
            lat, lon, _, _ = hent_ao3_site_koordinatar(klient, sid, location_db=location_db)
            if lat is None or lon is None:
                return None
            return sjekk_ao3_sjeldenhet_med_klient(klient, tid, lat, lon, date_str)
    except Ao3SessionExpired:
        return {'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-RARITY] ValidateSighting feila: {type(e).__name__}')
        return None


def _omrade_namn(verdi):
    if isinstance(verdi, dict):
        return str(verdi.get('name') or verdi.get('municipalityName') or verdi.get('countyName') or '').strip()
    return str(verdi or '').strip()


def _omrade_fra_ao3_site(lok, rad=None):
    lok = lok if isinstance(lok, dict) else {}
    rad = rad if isinstance(rad, dict) else {}
    kommune = (
        _omrade_namn(lok.get('municipalityName'))
        or _omrade_namn(lok.get('municipality'))
        or _omrade_namn(rad.get('municipalityName'))
        or _omrade_namn(rad.get('municipality'))
    )
    fylke = (
        _omrade_namn(lok.get('countyName'))
        or _omrade_namn(lok.get('county'))
        or _omrade_namn(rad.get('countyName'))
        or _omrade_namn(rad.get('county'))
    )
    return kommune, fylke


def _formater_sok_rad(rad, ao3_user_id):
    sid = gyldig_positiv_id(rad.get('sightingId'))
    takson = rad.get('taxon') or {}
    lok = rad.get('site') or {}
    rapportor = rad.get('reporter') or {}
    observatorar = rad.get('observers') or []
    fra = (rad.get('startTime') or '').strip()
    til = (rad.get('endTime') or '').strip()
    tid_tekst = f'{fra}-{til}' if (fra and til and til != fra) else fra

    rep_id = gyldig_positiv_id(rapportor.get('id'))
    er_rap = bool(rep_id and rep_id == ao3_user_id and not rad.get('notEditable'))
    er_obs = any(gyldig_positiv_id(o.get('id')) == ao3_user_id for o in observatorar if isinstance(o, dict))
    kommune, fylke = _omrade_fra_ao3_site(lok, rad)
    return {
        'sightingId': sid,
        'taxonId': takson.get('id'),
        'speciesGroupId': takson.get('speciesGroupId'),
        'taxonName': str((takson.get('vernacularName') or {}).get('name') or '').strip(),
        'scientificName': str((takson.get('scientificName') or {}).get('name') or '').strip(),
        'quantity': '' if rad.get('quantity') is None else str(rad.get('quantity')),
        'activity': '',
        'date': _iso_dato_norsk(rad.get('startDate')),
        'time': tid_tekst,
        'siteName': str(lok.get('name') or '').strip(),
        'siteId': lok.get('id'),
        'municipality': kommune,
        'county': fylke,
        'hasImage': bool(rad.get('hasImages')),
        'validationStatus': '',
        'triggeredRules': '',
        'publicComment': '',
        'reporter': str(rapportor.get('userAlias') or rapportor.get('name') or '').strip(),
        'isReporter': er_rap,
        'canRemoveSelf': bool(rep_id and rep_id != ao3_user_id and er_obs),
        'url': f'{AO3}/sighting/{sid}' if sid else '',
    }


def hent_ao3_mine_funn(ao3_cookies, ao3_user_id, days=DEFAULT_DAYS, limit=DEFAULT_LIMIT, date=None):
    """Hent brukaren sine eigne publiserte funn frå AO3 SearchAsList (siste N dagar eller eksakt dato)."""
    uid = gyldig_positiv_id(ao3_user_id)
    if not uid:
        return {'sightings': [], 'total': 0, 'truncated': False, 'needsLogin': True}
    valgt_dato = str(date or '').strip() or None
    if valgt_dato and not _DATO_ISO_RE.match(valgt_dato):
        return {'sightings': [], 'total': 0, 'truncated': False}
    try:
        dager = max(1, min(int(days or DEFAULT_DAYS), MAX_DAYS))
        grense = max(1, min(int(limit or DEFAULT_LIMIT), MAX_ROWS))
    except Exception:
        return {'sightings': [], 'total': 0, 'truncated': False}

    funn = []
    totalt = None
    side = 1
    side_storrelse = min(grense, 50)
    sett = 0

    try:
        with _klient(ao3_cookies, timeout=20) as klient:
            while len(funn) < grense and side <= 10:
                if valgt_dato:
                    # Eksakt dato: bruk fromDate/toDate (same parameterform som ValidateSighting)
                    # og filtrer radene på norsk dato etterpå slik at tidssonegrenser alltid stemmer.
                    sok_param = {
                        'myObservations': True,
                        'fromDate': f'{valgt_dato}T00:00:00',
                        'toDate': f'{valgt_dato}T23:59:59',
                    }
                else:
                    # AO3 SearchAsList bruker `lastNumberOfDays` (ikkje `startDate`/`endDate`,
                    # som blir ignorerte av serveren og gir alle funn tilbake i tid).
                    sok_param = {
                        'myObservations': True,
                        'lastNumberOfDays': dager,
                    }
                payload = {
                    'searchParameters': sok_param,
                    'pagination': {'pageNumber': side, 'pageSize': side_storrelse},
                    'sortOrder': {'sortBy': 'StartDate', 'sortDescending': True},
                }
                data = _ao3_post(klient, '/core/SightingSearch/SearchAsList', json_body=payload).json()
                rader = data.get('sightings')
                if not isinstance(rader, list):
                    return {'sightings': [], 'total': 0, 'truncated': False, 'error': True}
                if data.get('totalCount') is not None:
                    totalt = int(data['totalCount'])
                sett += len(rader)
                passerte_dato = False
                for rad in rader:
                    if not isinstance(rad, dict):
                        continue
                    norm = _formater_sok_rad(rad, uid)
                    if not norm['sightingId']:
                        continue
                    if valgt_dato:
                        if norm['date'] == valgt_dato:
                            funn.append(norm)
                        elif norm['date'] and norm['date'] < valgt_dato:
                            passerte_dato = True
                    else:
                        funn.append(norm)
                if len(rader) < side_storrelse or passerte_dato:
                    break
                side += 1
        avkortet = len(funn) > grense or (not valgt_dato and totalt is not None and sett < totalt)
        svar = {
            'sightings': funn[:grense],
            'total': len(funn) if valgt_dato else totalt,
            'truncated': bool(avkortet),
            'via': 'ao3',
        }
        if valgt_dato:
            svar['date'] = valgt_dato
        return svar
    except Ao3SessionExpired:
        return {'sightings': [], 'total': 0, 'truncated': False, 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-FUNN] Kunne ikkje henta funn: {type(e).__name__}')
        return {'sightings': [], 'total': 0, 'truncated': False, 'error': True}


def hent_ao3_funn_pa_lokalitet(ao3_cookies, ao3_user_id, site_id, page=1, page_size=20):
    """Hent alle funn registrerte på éin lokalitet frå AO3 SearchAsList.

    Brukaren si stadfesta kallform mot /core/SightingSearch/SearchAsList:
      searchParameters: { siteIds: [site_id] } (ingen datogrense, ingen myObservations).
    """
    uid = gyldig_positiv_id(ao3_user_id)
    if not uid:
        return {'sightings': [], 'total': 0, 'page': 1, 'pageSize': 20, 'hasMore': False, 'needsLogin': True}
    sid = gyldig_positiv_id(site_id)
    if not sid:
        return {'sightings': [], 'total': 0, 'page': 1, 'pageSize': 20, 'hasMore': False, 'error': True}
    try:
        side = max(1, min(int(page or 1), 500))
        storrelse = max(1, min(int(page_size or 20), 50))
    except (TypeError, ValueError):
        side, storrelse = 1, 20

    payload = {
        'searchParameters': {
            'siteIds': [sid],
        },
        'pagination': {'pageNumber': side, 'pageSize': storrelse},
        'sortOrder': {'sortBy': 'StartDate', 'sortDescending': True},
    }

    try:
        with _klient(ao3_cookies, timeout=20) as klient:
            data = _ao3_post(klient, '/core/SightingSearch/SearchAsList', json_body=payload).json()
        rader = data.get('sightings')
        if not isinstance(rader, list):
            return {'sightings': [], 'total': 0, 'page': side, 'pageSize': storrelse, 'hasMore': False, 'error': True}
        totalt_raw = data.get('totalCount')
        try:
            totalt = max(0, int(totalt_raw)) if totalt_raw is not None else len(rader)
        except (TypeError, ValueError):
            totalt = len(rader)
        funn = []
        for rad in rader:
            if not isinstance(rad, dict):
                continue
            norm = _formater_sok_rad(rad, uid)
            if norm['sightingId']:
                funn.append(norm)
        har_fleire = (side * storrelse) < totalt and len(rader) > 0
        return {
            'sightings': funn,
            'total': totalt,
            'page': side,
            'pageSize': storrelse,
            'hasMore': bool(har_fleire),
            'via': 'ao3',
        }
    except Ao3SessionExpired:
        return {'sightings': [], 'total': 0, 'page': side, 'pageSize': storrelse, 'hasMore': False, 'needsLogin': True}
    except Exception as e:
        logger.warning(f'[AO3-LOKALITET-FUNN] Kunne ikkje henta funn for lokalitet {sid}: {type(e).__name__}')
        return {'sightings': [], 'total': 0, 'page': side, 'pageSize': storrelse, 'hasMore': False, 'error': True}


def _formater_observatorar(detalj):
    ut = []
    for o in (detalj.get('observers') or []):
        if not isinstance(o, dict):
            continue
        alias = str(o.get('userAlias') or '').strip()
        navn = str(o.get('name') or alias).strip()
        if alias or navn:
            ut.append({'id': o.get('id'), 'alias': alias or navn, 'name': navn or alias})
    return ut


def _hent_ao3_funn_raa(klient, sighting_id):
    svar = klient.get(f'{AO3}/core/Sightings/{sighting_id}', headers=_headers())
    if svar.status_code == 404:
        return None
    _sjekk_svar(svar)
    return svar.json()


def hent_ao3_funn_detaljer(ao3_cookies, ao3_user_id, sighting_id):
    """Hent alle detaljar for eitt AO3-funn (rein lesing for Endre-modalen)."""
    uid = gyldig_positiv_id(ao3_user_id)
    sid = gyldig_positiv_id(sighting_id)
    if not uid:
        return {'ok': False, 'needsLogin': True}
    if not sid:
        return {'ok': False, 'error': 'Ugyldig funn-ID.'}
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            detalj = _hent_ao3_funn_raa(klient, sid)
        if not detalj:
            return {'ok': False, 'error': 'Fann ikkje funnet hjå Artsobservasjonar.'}

        takson = detalj.get('taxon') or {}
        lok = detalj.get('site') or {}
        gruppe_id = int(takson.get('speciesGroupId') or 8)
        akt_map, ald_map, kjo_map = _omvende_verdilister(gruppe_id)
        iso = _iso_dato_norsk(detalj.get('startDate'))
        if len(iso) == 10 and iso.count('-') == 2:
            ar, md, dg = iso.split('-')
            dato_ddmmyyyy = f'{dg}.{md}.{ar}'
        else:
            dato_ddmmyyyy = iso

        rap = detalj.get('reporter') or {}
        rap_id = gyldig_positiv_id(rap.get('id'))
        akt_id = detalj.get('activityId')
        ald_id = detalj.get('stageId')
        kjo_id = detalj.get('genderId')
        kommentar = detalj.get('comment')
        if kommentar is None:
            kommentar = ''

        return {
            'ok': True,
            'via': 'ao3',
            'funn': {
                'taxon_id': str(takson.get('id') or ''),
                'taxon_name': str((takson.get('vernacularName') or {}).get('name') or '').strip(),
                'dato': dato_ddmmyyyy,
                'site_id': str(lok.get('id') or ''),
                'site_name': str(lok.get('name') or '').strip(),
                'activity_id': str(akt_id) if akt_id else None,
                'activity_navn': akt_map.get(akt_id) or '',
                'activityOptions': _aktivitetsval_fra_liste(gruppe_id),
                'age_navn': ald_map.get(ald_id) or '',
                'gender_navn': kjo_map.get(kjo_id) or '',
                'comment': str(kommentar),
                'iso_date': iso,
                'gruppe_id': str(gruppe_id),
                'quantity': detalj.get('quantity'),
                'time_from': (detalj.get('startTime') or '')[:5] or None,
                'time_to': (detalj.get('endTime') or '')[:5] or None,
            },
            'coobservers': [
                {
                    'alias': o['alias'],
                    'name': o['name'],
                    **({'ao3Id': int(o['id'])} if gyldig_positiv_id(o.get('id')) else {}),
                }
                for o in _formater_observatorar(detalj)
                if o.get('id') != rap_id
            ],
        }
    except Ao3SessionExpired:
        return {'ok': False, 'needsLogin': True, 'error': 'Sesjonen mot Artsobservasjonar er utløpt.'}
    except Exception as e:
        logger.warning(f'[AO3-EDIT] Kunne ikkje henta detaljar for {sid}: {type(e).__name__}')
        return {'ok': False, 'error': 'Kunne ikkje henta funnet frå Artsobservasjonar.'}


def _eksakte_ao3_brukartreff(treff, maal, bare_alias=False):
    if not isinstance(treff, list):
        raise ValueError('Kunne ikkje lesa observatørsøket hjå Artsobservasjonar.')
    return [
        u for u in treff
        if isinstance(u, dict) and gyldig_positiv_id(u.get('id'))
        and ((u.get('userAlias') or '').strip().casefold() == maal
             or (not bare_alias and (u.get('name') or '').strip().casefold() == maal))
    ]


def _eksisterande_ao3_observator(detalj, sok_tekst, navn=None):
    maal = sok_tekst.strip().casefold()
    navn_maal = str(navn or '').strip().casefold()
    kandidatar = [
        o for o in _formater_observatorar(detalj)
        if gyldig_positiv_id(o.get('id'))
        and (o['alias'].casefold() == maal
             or o['name'].casefold() == maal
             or (navn_maal and o['name'].casefold() == navn_maal))
    ]
    if len(kandidatar) == 1:
        o = kandidatar[0]
        return {'id': int(o['id']), 'alias': o['alias'], 'name': o['name']}
    return None


def _slaa_opp_ao3_brukar(klient, sok_tekst, navn=None):
    treff = _ao3_get(klient, '/core/Users/Search', params={'searchRequest': sok_tekst}).json()
    maal = sok_tekst.strip().casefold()
    eksakte = _eksakte_ao3_brukartreff(treff, maal)
    if not eksakte and navn:
        navn_reinsa = str(navn).strip()
        navn_maal = navn_reinsa.casefold()
        if navn_maal and navn_maal != maal:
            treff_navn = _ao3_get(klient, '/core/Users/Search', params={'searchRequest': navn_reinsa}).json()
            eksakte = _eksakte_ao3_brukartreff(treff_navn, maal, bare_alias=True)
            if not eksakte:
                eksakte = _eksakte_ao3_brukartreff(treff_navn, navn_maal)
    if len(eksakte) != 1:
        raise ValueError('Ein vald AO-medobservatør kunne ikkje stadfestast eintydig. Vel personen på nytt i AO-søket.')
    u = eksakte[0]
    return {
        'id': int(u['id']),
        'alias': str(u.get('userAlias') or u.get('name') or '').strip(),
        'name': str(u.get('name') or u.get('userAlias') or '').strip(),
    }


def _gjelder_ao3_gruppe(detalj, expected_group):
    if expected_group is None:
        return True
    if not isinstance(expected_group, dict) or not detalj:
        return False
    rad_lik = {
        'UniversalDate': _iso_dato_norsk(detalj.get('startDate')),
        'SiteId': (detalj.get('site') or {}).get('id'),
    }
    return gjelder_gruppe(rad_lik, expected_group)


def _bygg_ao3_put_dto(detalj):
    lok = detalj.get('site') or {}
    takson = detalj.get('taxon') or {}
    determ = detalj.get('determiner') or {}
    conf = detalj.get('confirmator') or {}
    coll = detalj.get('collector') or {}
    prosjekt = [
        p['id'] for p in (detalj.get('projects') or [])
        if isinstance(p, dict) and gyldig_positiv_id(p.get('id'))
    ]
    obs_ider = [
        o['id'] for o in (detalj.get('observers') or [])
        if isinstance(o, dict) and gyldig_positiv_id(o.get('id'))
    ]
    disc_ider = [
        d['id'] for d in (detalj.get('discoverers') or [])
        if isinstance(d, dict) and gyldig_positiv_id(d.get('id'))
    ]
    dto = {
        'observerIds': obs_ider,
        'discovererIds': disc_ider,
        'determinerId': gyldig_positiv_id(determ.get('id')),
        'determinationYear': detalj.get('determinationYear'),
        'confirmatorId': gyldig_positiv_id(conf.get('id')),
        'confirmatorText': detalj.get('confirmatorText') or None,
        'determinerText': detalj.get('determinerText') or None,
        'confirmationYear': detalj.get('confirmationYear'),
        'quantity': detalj.get('quantity'),
        'unitId': detalj.get('unitId'),
        'stageId': detalj.get('stageId'),
        'genderId': detalj.get('genderId'),
        'activityId': detalj.get('activityId'),
        'determinationMethodId': detalj.get('determinationMethodId'),
        'discoveryMethodId': detalj.get('discoveryMethodId'),
        'length': detalj.get('length'),
        'weight': detalj.get('weight'),
        'minDepth': detalj.get('minDepth'),
        'maxDepth': detalj.get('maxDepth'),
        'minHeight': detalj.get('minHeight'),
        'maxHeight': detalj.get('maxHeight'),
        'comment': detalj.get('comment') or '',
        'privateComment': detalj.get('privateComment') or '',
        'notRecovered': bool(detalj.get('notRecovered')),
        'notPresent': bool(detalj.get('notPresent')),
        'projectIds': prosjekt,
        'taxonId': int(takson.get('id') or 0),
        'siteId': int(lok.get('id') or 0),
        'startDate': detalj.get('startDate'),
        'endDate': detalj.get('endDate'),
        'startTime': detalj.get('startTime') or None,
        'endTime': detalj.get('endTime') or None,
        'publicCollectionOrganizationId': detalj.get('publicCollectionOrganizationId'),
        'collectorId': gyldig_positiv_id(coll.get('id')),
        'collectionLabel': detalj.get('collectionLabel'),
        'newSiteInfo': {
            'siteName': '', 'longitude': 0, 'latitude': 0,
            'isPolygon': False, 'polygonCoordinates': None, 'accuracy': 200,
        },
        'hiddenByProvider': detalj.get('hiddenByProvider'),
        'fromOrakel': False,
    }
    if detalj.get('unsureDetermination') is True:
        dto['unsureDetermination'] = True
    return dto


def lagre_ao3_funn(ao3_cookies, ao3_user_id, sighting_id, endringer, expected_group=None):
    """Oppdater eitt publisert funn hjå AO3 og les det tilbake for stadfesting."""
    uid = gyldig_positiv_id(ao3_user_id)
    sid = gyldig_positiv_id(sighting_id)
    if not uid:
        return {'ok': False, 'needsLogin': True}
    if not sid:
        return {'ok': False, 'error': 'Ugyldig funn-ID.'}
    endringer = {k: v for k, v in (endringer or {}).items() if v is not None}

    try:
        ao_edit.valider_endringer(endringer)
    except ao_edit.AoEditError as exc:
        return {'ok': False, 'error': str(exc)}

    try:
        with _klient(ao3_cookies, timeout=20) as klient:
            detalj = _hent_ao3_funn_raa(klient, sid)
            if not detalj:
                return {'ok': False, 'error': 'Fann ikkje funnet hjå Artsobservasjonar.'}
            rap = detalj.get('reporter') or {}
            if gyldig_positiv_id(rap.get('id')) != uid:
                return {'ok': False, 'error': 'Berre rapportøren kan endra dette funnet.'}
            if detalj.get('notEditable'):
                return {'ok': False, 'error': 'Artsobservasjonar tillet ikkje endring av dette funnet.'}
            if not _gjelder_ao3_gruppe(detalj, expected_group):
                return {'ok': False, 'error': 'Funnet høyrer ikkje lenger til valt stad og dato. Ingen endring er send.'}

            gruppe_id = int((detalj.get('taxon') or {}).get('speciesGroupId') or 8)
            akt_navn_til_id, ald_navn_til_id, kjo_navn_til_id = _verdilister(gruppe_id)[:3]
            akt_id_til_navn, ald_id_til_navn, kjo_id_til_navn = _omvende_verdilister(gruppe_id)
            var_publisert = detalj.get('sightingStateType') == 'Published'

            dto = _bygg_ao3_put_dto(detalj)

            if 'quantity' in endringer:
                antall = gyldig_positiv_id(endringer['quantity'])
                if not antall:
                    return {'ok': False, 'error': 'Antal må vera eit heiltal større enn 0.'}
                dto['quantity'] = antall

            if 'taxon_id' in endringer:
                ny_tid = gyldig_positiv_id(endringer['taxon_id'])
                if not ny_tid:
                    return {'ok': False, 'error': 'Ugyldig arts-ID.'}
                ao3_art = _ao3_art(ny_tid)
                if ao3_art.get('speciesGroupId') != gruppe_id:
                    return {'ok': False, 'error': 'Arten høyrer ikkje til rett artsgruppe.'}
                dto['taxonId'] = ny_tid

            if 'activity_id' in endringer:
                aid = gyldig_positiv_id(endringer['activity_id'])
                if not aid:
                    return {'ok': False, 'error': 'Ugyldig aktivitet.'}
                dto['activityId'] = aid

            if 'age_navn' in endringer:
                alder_tekst = str(endringer['age_navn'] or '').strip()
                if not alder_tekst:
                    dto['stageId'] = None
                else:
                    ald_id = ald_navn_til_id.get(alder_tekst.casefold())
                    if not ald_id:
                        return {'ok': False, 'error': f'Fann ikkje alder {alder_tekst!r} i AO3 si valliste.'}
                    dto['stageId'] = ald_id

            if 'gender_navn' in endringer:
                kjonn_tekst = str(endringer['gender_navn'] or '').strip()
                if not kjonn_tekst:
                    dto['genderId'] = None
                else:
                    kjo_id = kjo_navn_til_id.get(kjonn_tekst.casefold())
                    if not kjo_id:
                        return {'ok': False, 'error': f'Fann ikkje kjønn {kjonn_tekst!r} i AO3 si valliste.'}
                    dto['genderId'] = kjo_id

            if 'comment' in endringer:
                dto['comment'] = str(endringer['comment'] or '')

            if 'date' in endringer:
                ny_dato = _dato_utc_iso(endringer['date'])
                dto['startDate'] = ny_dato
                if dto.get('endDate') is not None:
                    dto['endDate'] = ny_dato

            if 'site_id' in endringer:
                ny_sid = gyldig_positiv_id(endringer['site_id'])
                if not ny_sid:
                    return {'ok': False, 'error': 'Ugyldig lokalitets-ID.'}
                dto['siteId'] = ny_sid

            if 'time_from' in endringer:
                fra = endringer['time_from']
                til = endringer['time_to']
                start_d = _iso_dato_norsk(detalj.get('startDate'))
                slutt_d = _iso_dato_norsk(detalj.get('endDate')) if detalj.get('endDate') else start_d
                if 'date' not in endringer and start_d != slutt_d:
                    return {'ok': False, 'error': 'Tidsrom kan berre setjast på funn med same start- og sluttdato.'}
                dto['startTime'] = fra
                dto['endTime'] = til

            medobs_endring = None
            if 'coobservers' in endringer:
                medobs_inn = endringer['coobservers']
                ao_edit.valider_medobs_endring(medobs_inn)
                aliaser = valider_aliaser(medobs_inn['aliases'])
                rap_alias = str(rap.get('userAlias') or '').strip().casefold()
                ao3_medlemmer = medobs_inn.get('ao3Members')
                treff = []
                sett_ider = set()
                if (isinstance(ao3_medlemmer, list) and ao3_medlemmer
                        and len(ao3_medlemmer) <= 10
                        and all(isinstance(m, dict) for m in ao3_medlemmer)):
                    for m in ao3_medlemmer:
                        m_id = gyldig_positiv_id(m.get('ao3Id'))
                        m_alias = str(m.get('alias') or '').strip()
                        m_navn = str(m.get('name') or '').strip()
                        if m_id:
                            if m_id == uid or m_id in sett_ider:
                                continue
                            sett_ider.add(m_id)
                            treff.append({
                                'id': m_id,
                                'alias': m_alias or m_navn or str(m_id),
                                'name': m_navn or m_alias or str(m_id),
                            })
                            continue
                        sok = m_alias or m_navn
                        if not sok or sok.casefold() == rap_alias:
                            continue
                        funnen = (_eksisterande_ao3_observator(detalj, sok, navn=m_navn)
                                  or _slaa_opp_ao3_brukar(klient, sok, navn=m_navn))
                        if funnen['id'] != uid and funnen['id'] not in sett_ider:
                            sett_ider.add(funnen['id'])
                            treff.append(funnen)
                else:
                    for a in aliaser:
                        if a.casefold() == rap_alias:
                            continue
                        funnen = (_eksisterande_ao3_observator(detalj, a)
                                  or _slaa_opp_ao3_brukar(klient, a))
                        if funnen['id'] != uid and funnen['id'] not in sett_ider:
                            sett_ider.add(funnen['id'])
                            treff.append(funnen)
                ider = [t['id'] for t in treff if t['id'] != uid]
                modus = medobs_inn['mode']
                # Rapportøren blir ståande når medobservatørane blir bytte, men blir ikkje sett inn
                # på ei andrehandsopplysning der rapportøren ikkje alt er observatør.
                behold_rap = [uid] if uid in dto['observerIds'] else []
                gamle = [i for i in dto['observerIds'] if i != uid]
                if modus == 'remove':
                    nye = [i for i in gamle if i not in ider]
                elif modus == 'add':
                    nye = list(dict.fromkeys([*gamle, *ider]))
                else:
                    nye = list(dict.fromkeys(ider))
                dto['observerIds'] = [*behold_rap, *nye]
                medobs_endring = {
                    'mode': modus,
                    'aliases': [t['alias'] for t in treff],
                    'ids': ider,
                }

            _ao3_put(klient, f'/core/Sightings/{sid}/', json_body=dto)
            etter = _hent_ao3_funn_raa(klient, sid)
            if var_publisert and etter and etter.get('sightingStateType') != 'Published':
                _ao3_put(klient, '/core/Sightings/Publish', json_body=[sid])
                etter = _hent_ao3_funn_raa(klient, sid)
    except Ao3SessionExpired:
        return {'ok': False, 'needsLogin': True, 'error': 'Sesjonen mot Artsobservasjonar er utløpt.'}
    except ValueError as exc:
        return {'ok': False, 'error': str(exc)}
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 400:
            return {'ok': False, 'error': 'Artsobservasjonar avviste endringa.'}
        logger.warning(f'[AO3-EDIT] Lagring feila for {sid}: HTTP {exc.response.status_code}')
        return {'ok': False, 'error': 'Kunne ikkje lagra endringa hjå Artsobservasjonar.'}
    except Exception as exc:
        logger.warning(f'[AO3-EDIT] Lagring feila for {sid}: {type(exc).__name__}')
        return {'ok': False, 'error': 'Kunne ikkje lagra endringa hjå Artsobservasjonar.'}

    if not etter:
        return {'ok': True, 'bekreftet': None, 'ao': None, 'avvik': [], 'via': 'ao3'}

    avvik = []
    if 'quantity' in endringer and etter.get('quantity') != gyldig_positiv_id(endringer['quantity']):
        avvik.append(f"Antall: ba om {endringer['quantity']}, AO har {etter.get('quantity')}")
    if 'taxon_id' in endringer:
        fikk_tid = gyldig_positiv_id((etter.get('taxon') or {}).get('id'))
        if fikk_tid != gyldig_positiv_id(endringer['taxon_id']):
            avvik.append(f"Art: ba om taxonId {endringer['taxon_id']}, AO har {fikk_tid}")
    if 'activity_navn' in endringer:
        fikk_akt = akt_id_til_navn.get(etter.get('activityId')) or ''
        if fikk_akt.casefold() != str(endringer['activity_navn']).strip().casefold():
            avvik.append(f"Aktivitet: ba om {endringer['activity_navn']!r}, AO har {fikk_akt!r}")
    if 'age_navn' in endringer:
        fikk_ald = ald_id_til_navn.get(etter.get('stageId')) or ''
        if fikk_ald.casefold() != str(endringer['age_navn'] or '').strip().casefold():
            avvik.append(f"Alder: ba om {endringer['age_navn']!r}, AO har {fikk_ald!r}")
    if 'gender_navn' in endringer:
        fikk_kjo = kjo_id_til_navn.get(etter.get('genderId')) or ''
        if fikk_kjo.casefold() != str(endringer['gender_navn'] or '').strip().casefold():
            avvik.append(f"Kjønn: ba om {endringer['gender_navn']!r}, AO har {fikk_kjo!r}")
    if 'comment' in endringer:
        fikk_kom = str(etter.get('comment') or '').strip()
        if fikk_kom != str(endringer['comment'] or '').strip():
            avvik.append(f"Kommentar: ba om {endringer['comment']!r}, AO har {fikk_kom!r}")
    if 'date' in endringer:
        fikk_dato = _iso_dato_norsk(etter.get('startDate'))
        if fikk_dato != endringer['date']:
            avvik.append(f"Dato: ba om {endringer['date']}, AO har {fikk_dato or 'ingen'}")
    if 'site_id' in endringer:
        fikk_sid = gyldig_positiv_id((etter.get('site') or {}).get('id'))
        if fikk_sid != gyldig_positiv_id(endringer['site_id']):
            avvik.append(f"Lokalitet: ba om siteId {endringer['site_id']}, AO har {fikk_sid}")
    if 'time_from' in endringer:
        fra_fikk = (etter.get('startTime') or '')[:5]
        til_fikk = (etter.get('endTime') or '')[:5] or fra_fikk
        if (fra_fikk, til_fikk) != (endringer['time_from'], endringer['time_to']):
            avvik.append(f"Tidsrom: ba om {endringer['time_from']}–{endringer['time_to']}, AO har {fra_fikk}–{til_fikk}")
    if medobs_endring is not None:
        etter_ider = {
            gyldig_positiv_id(o.get('id'))
            for o in (etter.get('observers') or [])
            if isinstance(o, dict) and gyldig_positiv_id(o.get('id'))
        }
        ba_ider = set(medobs_endring['ids'])
        modus = medobs_endring['mode']
        if modus == 'add' and not ba_ider <= etter_ider:
            avvik.append('Medobservatørar: ikkje alle valde vart lagde til.')
        elif modus == 'remove' and (ba_ider & etter_ider):
            avvik.append('Medobservatørar: nokre valde står framleis på funnet.')
        elif modus == 'replace' and (etter_ider - {uid}) != ba_ider:
            avvik.append('Medobservatørar: lista etter lagring stemmer ikkje med det som vart valt.')

    fra_fikk = (etter.get('startTime') or '')[:5]
    til_fikk = (etter.get('endTime') or '')[:5]
    etter_lok = etter.get('site') or {}
    ao_vis = {
        'TaxonId': (etter.get('taxon') or {}).get('id'),
        'Quantity': etter.get('quantity'),
        'ActivityName': akt_id_til_navn.get(etter.get('activityId')) or '',
        'UniversalDate': _iso_dato_norsk(etter.get('startDate')),
        'SiteId': etter_lok.get('id'),
        'SiteName': str(etter_lok.get('name') or '').strip(),
        'StageName': ald_id_til_navn.get(etter.get('stageId')) or '',
        'GenderName': kjo_id_til_navn.get(etter.get('genderId')) or '',
        'PublicComment': etter.get('comment') or '',
        'FormattedTime': f'{fra_fikk}-{til_fikk}' if (fra_fikk and til_fikk and til_fikk != fra_fikk) else fra_fikk,
    }
    return {'ok': True, 'bekreftet': not avvik, 'ao': ao_vis, 'avvik': avvik, 'via': 'ao3'}


def last_opp_bilde_ao3(ao3_cookies, sighting_id, photo_data_url, media_license='10'):
    """Last opp eitt bilete til eit funn hjå AO3 og verifiser bildetalet etterpå."""
    sid = gyldig_positiv_id(sighting_id)
    if not sid:
        return {'ok': False, 'error': 'Ugyldig funn-ID'}
    try:
        mime, filnamn, raadata = _dekod_bilde(photo_data_url)
    except Exception as exc:
        return {'ok': False, 'error': str(exc)}

    lisens = _AO3_TIL_AO2_LISENS.get(str(media_license or '10').strip(), 'CC_BY_4')

    try:
        with _klient(ao3_cookies, timeout=30) as klient:
            foer_svar = klient.get(f'{AO3}/core/MediaFiles/BySightingId/{sid}', headers=_headers())
            if foer_svar.status_code in (401, 403):
                raise Ao3SessionExpired()
            foer = foer_svar.json() if foer_svar.status_code == 200 else None
            if isinstance(foer, list) and len(foer) >= _MAKS_BILDER:
                return {'ok': False, 'error': f'Funnet har alt {_MAKS_BILDER} bilete, som er AO si grense.'}

            _ao3_post(
                klient, '/core/MediaFiles/UploadImages',
                params={'sightingId': sid},
                data={'sightingId': str(sid), 'MediaFiles[0].ImageLicense': lisens},
                files={'MediaFiles[0].File': (filnamn, raadata, mime)},
                timeout=30,
            )

            etter_svar = klient.get(f'{AO3}/core/MediaFiles/BySightingId/{sid}', headers=_headers())
            etter = etter_svar.json() if etter_svar.status_code == 200 else None
            if isinstance(foer, list) and isinstance(etter, list):
                if len(etter) <= len(foer):
                    return {'ok': False, 'error': 'AO3 tok ikkje imot biletet.'}
                ny_id = etter[-1].get('id') if isinstance(etter[-1], dict) else None
                return {'ok': True, 'verified': True, 'imageId': ny_id, 'imageCount': len(etter), 'via': 'ao3'}
            return {'ok': True, 'verified': False, 'imageId': None, 'imageCount': None, 'via': 'ao3'}
    except Ao3SessionExpired:
        return {'ok': False, 'needsLogin': True, 'error': 'Sesjonen mot Artsobservasjonar er utløpt.'}
    except Exception as exc:
        logger.warning(f'[AO3-BILDE] Opplasting feila for {sid}: {type(exc).__name__}')
        return {'ok': False, 'error': 'Kunne ikkje lasta opp biletet til Artsobservasjonar.'}


_MAKS_MEDIA_FUNN = 30
_BILDEMIME_IKKJE_LYD = ('audio/', 'video/')


def _normaliser_ao3_media_url(verdi):
    """Gjer ei sikker HTTPS-lenkje ut av ein URL frå AO3 MediaFiles, eller None."""
    if not isinstance(verdi, str):
        return None
    s = verdi.strip()
    if not s:
        return None
    if s.startswith('//'):
        s = 'https:' + s
    elif s.startswith('/'):
        s = AO3 + s
    elif s.lower().startswith('http://'):
        s = 'https://' + s[7:]
    if not s.lower().startswith('https://'):
        return None
    return s


def _er_ao3_bilde(post):
    """Returner True dersom media-posten frå AO3 ser ut som eit bilete (ikkje lyd/video)."""
    if not isinstance(post, dict):
        return False
    mtype = str(post.get('mediaType') or post.get('type') or '').strip().lower()
    if mtype in ('sound', 'audio', 'video', '1', '2'):
        return False
    mime = str(post.get('contentType') or post.get('mimeType') or '').strip().lower()
    if any(mime.startswith(p) for p in _BILDEMIME_IKKJE_LYD):
        return False
    return True


_FIL_ID_RE = re.compile(r'^[A-Za-z0-9_-]{8,128}$')


def _ao3_file_id_urls(post):
    """Bygg stadfesta AO3-URL-ar (small/large) frå `fileId` i BySightingId-svaret."""
    for felt in ('fileId', 'mediaFileFileId', 'mediaFileId'):
        raa = str(post.get(felt) or '').strip()
        if raa and _FIL_ID_RE.match(raa):
            return (
                f'{AO3}/medialibrary/{raa}?preset=small',
                f'{AO3}/medialibrary/{raa}?preset=large',
            )
    return None, None


def hent_ao3_funn_media(ao3_cookies, sighting_ids, maks_funn=_MAKS_MEDIA_FUNN):
    """Hent små og store bilete-URL-ar for ei liste med publiserte funn frå AO3."""
    if not ao3_cookies:
        return {'images': [], 'needsLogin': True}
    ids = []
    sett = set()
    grense = max(1, min(int(maks_funn or _MAKS_MEDIA_FUNN), _MAKS_MEDIA_FUNN))
    for raa in (sighting_ids or []):
        sid = gyldig_positiv_id(raa)
        if sid and sid not in sett:
            sett.add(sid)
            ids.append(sid)
            if len(ids) >= grense:
                break
    if not ids:
        return {'images': [], 'via': 'ao3'}

    bilder = []
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            for sid in ids:
                svar = klient.get(f'{AO3}/core/MediaFiles/BySightingId/{sid}', headers=_headers())
                if svar.status_code in (401, 403):
                    raise Ao3SessionExpired()
                if svar.status_code != 200:
                    continue
                try:
                    poster = svar.json()
                except Exception:
                    continue
                if not isinstance(poster, list):
                    continue
                for post in poster:
                    if not _er_ao3_bilde(post):
                        continue
                    mid = gyldig_positiv_id(post.get('id') or post.get('mediaId'))
                    # AO3 BySightingId returnerer `fileId` (GUID), som peikar til
                    # `{AO3}/medialibrary/{fileId}?preset=small` og `?preset=large`.
                    thumb_fra_id, full_fra_id = _ao3_file_id_urls(post)
                    thumb = thumb_fra_id or next(
                        (u for k in (
                            'thumbnailFileUri', 'thumbnailUrl', 'thumbUrl', 'smallUrl',
                            'previewUrl', 'mediumUrl', 'fileUri', 'url', 'imageUrl', 'fileUrl', 'mediaUrl',
                        ) if (u := _normaliser_ao3_media_url(post.get(k)))),
                        None,
                    )
                    full = full_fra_id or next(
                        (u for k in (
                            'fileUri', 'largeUrl', 'originalUrl', 'fullUrl', 'url', 'imageUrl',
                            'fileUrl', 'mediaUrl', 'mediumUrl', 'thumbnailFileUri', 'thumbnailUrl', 'thumbUrl',
                        ) if (u := _normaliser_ao3_media_url(post.get(k)))),
                        None,
                    )
                    if not (thumb or full):
                        continue
                    tekst = str(post.get('description') or post.get('comment') or post.get('caption') or post.get('title') or '').strip()
                    bilder.append({
                        'id': mid,
                        'sightingId': sid,
                        'thumbUrl': thumb or full,
                        'fullUrl': full or thumb,
                        'caption': tekst,
                    })
        return {'images': bilder, 'via': 'ao3'}
    except Ao3SessionExpired:
        return {'images': [], 'needsLogin': True}
    except Exception as exc:
        logger.warning(f'[AO3-MEDIA] Kunne ikkje henta bilete: {type(exc).__name__}')
        return {'images': [], 'error': True}


_MAKS_ANTALL_FUNN = 40


def hent_ao3_funn_antall(ao3_cookies, sighting_ids, maks_funn=_MAKS_ANTALL_FUNN):
    """Hent antal (quantity) for ei avgrensa liste publiserte AO3-funn.

    AO3 sitt listesøk (`SearchAsList`) sender ikkje `quantity` i svaret; berre
    enkeltfunn-endepunktet (`/core/Sightings/{id}`) inneheld talet. Me avgrensar
    både talet på funn per kall og talet på samtidige oppslag for å vera snille
    mot AO3.
    """
    if not ao3_cookies:
        return {'quantities': {}, 'needsLogin': True}
    ids = []
    sett = set()
    grense = max(1, min(int(maks_funn or _MAKS_ANTALL_FUNN), _MAKS_ANTALL_FUNN))
    for raa in (sighting_ids or []):
        sid = gyldig_positiv_id(raa)
        if sid and sid not in sett:
            sett.add(sid)
            ids.append(sid)
            if len(ids) >= grense:
                break
    if not ids:
        return {'quantities': {}, 'via': 'ao3'}

    antall = {}
    omrade = {}
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            def _hent_eitt(sid):
                svar = klient.get(f'{AO3}/core/Sightings/{sid}', headers=_headers())
                if svar.status_code in (401, 403):
                    raise Ao3SessionExpired()
                if svar.status_code != 200:
                    return None
                try:
                    detalj = svar.json()
                except Exception:
                    return None
                if not isinstance(detalj, dict):
                    return None
                q = detalj.get('quantity')
                q_str = '' if (q is None or isinstance(q, bool)) else str(q).strip()
                kommune, fylke = _omrade_fra_ao3_site(detalj.get('site'), detalj)
                return (str(sid), q_str, kommune, fylke)

            arbeidarar = min(4, len(ids))
            with ThreadPoolExecutor(max_workers=arbeidarar) as pool:
                for resultat in pool.map(_hent_eitt, ids):
                    if resultat is not None:
                        sid_str, q_str, kommune, fylke = resultat
                        antall[sid_str] = q_str
                        if kommune or fylke:
                            omrade[sid_str] = {'municipality': kommune, 'county': fylke}
        ut = {'quantities': antall, 'via': 'ao3'}
        if omrade:
            ut['areas'] = omrade
        return ut
    except Ao3SessionExpired:
        return {'quantities': {}, 'needsLogin': True}
    except Exception as exc:
        logger.warning(f'[AO3-ANTALL] Kunne ikkje henta antal: {type(exc).__name__}')
        return {'quantities': {}, 'error': True}


def slett_ao3_funn(ao3_cookies, ao3_user_id, sighting_id, expected_group=None):
    """Slett eige funn hjå AO3 og stadfest at funnet er borte etterpå."""
    uid = gyldig_positiv_id(ao3_user_id)
    sid = gyldig_positiv_id(sighting_id)
    if not uid:
        return {'ok': False, 'needsLogin': True}
    if not sid:
        return {'ok': False, 'error': 'Ugyldig funn-ID.'}

    sendt = False
    try:
        with _klient(ao3_cookies, timeout=20) as klient:
            detalj = _hent_ao3_funn_raa(klient, sid)
            if detalj is None:
                return {'ok': True, 'verified': True, 'alreadyDeleted': True, 'via': 'ao3'}
            if not _gjelder_ao3_gruppe(detalj, expected_group):
                return {'ok': False, 'error': 'Funnet høyrer ikkje lenger til valt stad og dato. Ingen sletting er send.'}
            rap = detalj.get('reporter') or {}
            if gyldig_positiv_id(rap.get('id')) != uid:
                return {'ok': False, 'error': 'Berre rapportøren kan sletta dette funnet. Ingen sletting er send.'}
            if detalj.get('notEditable'):
                return {'ok': False, 'error': 'Artsobservasjonar tillet ikkje sletting av dette funnet. Ingen sletting er send.'}

            sendt = True
            _ao3_delete(klient, f'/core/Sightings/{sid}')
            etter = _hent_ao3_funn_raa(klient, sid)
            if etter is None:
                return {'ok': True, 'verified': True, 'via': 'ao3'}
    except Ao3SessionExpired:
        if not sendt:
            return {'ok': False, 'needsLogin': True, 'error': 'Sesjonen mot Artsobservasjonar er utløpt.'}
    except Exception as exc:
        logger.warning(f'[AO3-SLETT] Feil ved sletting av {sid}: {type(exc).__name__}')

    if sendt:
        return {
            'ok': False, 'uncertain': True,
            'error': 'Slettinga kan ha vorte utført, men me fekk ikkje stadfesta ho. Kontroller funnet hjå Artsobservasjonar før du held fram.',
        }
    return {'ok': False, 'error': 'Kunne ikkje kontrollera funnet. Ingen sletting er send.'}


def fjern_meg_ao3(ao3_cookies, ao3_user_id, sighting_id, expected_group=None):
    """Fjern innlogga brukar frå observatørlista hjå AO3 via idempotent PUT."""
    uid = gyldig_positiv_id(ao3_user_id)
    sid = gyldig_positiv_id(sighting_id)
    if not uid:
        return {'ok': False, 'needsLogin': True}
    if not sid:
        return {'ok': False, 'error': 'Ugyldig funn-ID.'}

    sendt = False
    try:
        with _klient(ao3_cookies, timeout=20) as klient:
            detalj = _hent_ao3_funn_raa(klient, sid)
            if not detalj:
                return {'ok': False, 'error': 'Kunne ikkje kontrollera funnet hjå Artsobservasjonar.'}
            if not _gjelder_ao3_gruppe(detalj, expected_group):
                return {'ok': False, 'error': 'Funnet høyrer ikkje lenger til valt stad og dato. Ingen endring er send.'}
            rap = detalj.get('reporter') or {}
            if gyldig_positiv_id(rap.get('id')) == uid:
                return {'ok': False, 'error': 'Du er rapportør for funnet og kan ikkje fjerna deg her.'}

            obs_ider = [
                gyldig_positiv_id(o.get('id'))
                for o in (detalj.get('observers') or [])
                if isinstance(o, dict) and gyldig_positiv_id(o.get('id'))
            ]
            if uid not in obs_ider:
                return {'ok': True, 'verified': True, 'alreadyRemoved': True, 'via': 'ao3'}

            dto = _bygg_ao3_put_dto(detalj)
            dto['observerIds'] = [i for i in obs_ider if i != uid]
            sendt = True
            _ao3_put(klient, f'/core/Sightings/{sid}/', json_body=dto)
            etter = _hent_ao3_funn_raa(klient, sid)
            if etter is not None:
                etter_ider = {
                    gyldig_positiv_id(o.get('id'))
                    for o in (etter.get('observers') or [])
                    if isinstance(o, dict) and gyldig_positiv_id(o.get('id'))
                }
                if uid not in etter_ider:
                    return {'ok': True, 'verified': True, 'via': 'ao3'}
    except Ao3SessionExpired:
        if not sendt:
            return {'ok': False, 'needsLogin': True, 'error': 'Sesjonen mot Artsobservasjonar er utløpt.'}
    except Exception as exc:
        logger.warning(f'[AO3-OBSERVATOR] Feil ved fjerning på {sid}: {type(exc).__name__}')

    if sendt:
        return {
            'ok': False, 'uncertain': True,
            'error': 'Endringa kan ha vorte lagra hjå Artsobservasjonar, men me fekk ikkje stadfesta ho. Oppdater lista og kontroller funnet før du prøver igjen.',
        }
    return {'ok': False, 'error': 'Kunne ikkje kontrollera funnet hjå Artsobservasjonar. Ingen endring er send.'}


def ao3_observator_oppsett(ao3_cookies, ao3_user_id, sighting_id, expected_group=None):
    """Les rapportørstatus og noverande medobservatørar frå AO3."""
    uid = gyldig_positiv_id(ao3_user_id)
    sid = gyldig_positiv_id(sighting_id)
    if not uid:
        return {'ok': False, 'needsLogin': True}
    if not sid:
        return {'ok': False, 'error': 'Ugyldig funn-ID.'}
    try:
        with _klient(ao3_cookies, timeout=15) as klient:
            detalj = _hent_ao3_funn_raa(klient, sid)
        if not detalj:
            return {'ok': False, 'error': 'Fann ikkje funnet hjå Artsobservasjonar.'}
        rap = detalj.get('reporter') or {}
        if gyldig_positiv_id(rap.get('id')) != uid or not _gjelder_ao3_gruppe(detalj, expected_group):
            return {'ok': False, 'error': 'Kunne ikkje stadfesta at dette er ditt eige funn på valt stad og dato.'}
        self_alias = str(rap.get('userAlias') or rap.get('name') or '').strip()
        return {
            'ok': True,
            'selfAlias': self_alias,
            'coobservers': [
                {'alias': o['alias'], 'name': o['name']}
                for o in _formater_observatorar(detalj)
            ],
            'via': 'ao3',
        }
    except Ao3SessionExpired:
        return {'ok': False, 'needsLogin': True, 'error': 'Sesjonen mot Artsobservasjonar er utløpt.'}
    except Exception:
        return {'ok': False, 'error': 'Kunne ikkje lesa observatørvala hjå Artsobservasjonar.'}
