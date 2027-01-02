"""Direkte innsending via AO3 si ordinære innlogging og rapporteringsskjema."""

import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, time, timezone
from functools import lru_cache
from html.parser import HTMLParser
import threading
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

import httpx

from src.ao_artsnavn import ao_artsnavn


AO3 = 'https://mobil.artsobservasjoner.no'
AO3_LOGIN = 'https://login.artsobservasjoner.no'
_AO3_HEADERS = {'X-CSRF': '1', 'Accept': 'application/json', 'Origin': AO3}
_AO3_UPLOAD_HEADERS = {'X-CSRF': '1', 'Accept': 'application/json', 'Origin': AO3}
_OSLO = ZoneInfo('Europe/Oslo')
# Avgrensa parallellitet tilsvarande éin nettlesar mot same vert, så lengre
# lister går 5–6× raskare utan å belasta Artsobservasjoner unødig.
_AO3_MAX_WORKERS = 6
_OPPSLAG_LAAS = threading.Lock()
_OPPSLAG_KLIENT = None

_AO3_LISENSER = {
    '10': 'CC_BY_4',
    '20': 'CC_BY_SA_4',
    '30': 'CC_BY_NC_SA_4',
    '60': 'Copyright',
    'CC_BY_4': 'CC_BY_4',
    'CC_BY_SA_4': 'CC_BY_SA_4',
    'CC_BY_NC_SA_4': 'CC_BY_NC_SA_4',
    'CC-BY 4.0': 'CC_BY_4',
    'CC-BY-SA 4.0': 'CC_BY_SA_4',
    'CC-BY-NC-SA 4.0': 'CC_BY_NC_SA_4',
    'Copyright': 'Copyright',
}


class _KanIkkeSende(ValueError):
    pass


class _Ao3AuthUtlopt(Exception):
    pass


def _oppslagsklient():
    """Gjenbrukt HTTP-klient for arts- og verdilisteoppslag så me slepp ny TLS per art."""
    global _OPPSLAG_KLIENT
    if _OPPSLAG_KLIENT is None:
        with _OPPSLAG_LAAS:
            if _OPPSLAG_KLIENT is None:
                _OPPSLAG_KLIENT = httpx.Client(
                    timeout=8,
                    headers={**_AO3_HEADERS, 'User-Agent': 'Kryss (rapportering)'},
                    limits=httpx.Limits(
                        max_connections=_AO3_MAX_WORKERS + 2,
                        max_keepalive_connections=_AO3_MAX_WORKERS + 2,
                    ),
                )
    return _OPPSLAG_KLIENT


class _Innloggingsskjema(HTMLParser):
    def __init__(self):
        super().__init__()
        self.skjemaer = []
        self._aktivt = None

    def handle_starttag(self, tag, attrs):
        felt = dict(attrs)
        if tag == 'form':
            self._aktivt = (felt.get('action') or '', [])
        elif tag in ('input', 'button') and self._aktivt and felt.get('name'):
            self._aktivt[1].append(felt)

    def handle_endtag(self, tag):
        if tag == 'form' and self._aktivt:
            self.skjemaer.append(self._aktivt)
            self._aktivt = None


def _følg_innlogging(klient, svar):
    for _ in range(10):
        if not svar.is_redirect:
            svar.raise_for_status()
            return svar
        url = httpx.URL(urljoin(str(svar.url), svar.headers['location']))
        if (url.scheme != 'https' or url.port not in (None, 443)
                or url.host not in ('mobil.artsobservasjoner.no', 'login.artsobservasjoner.no')):
            raise _KanIkkeSende('AO3 gav ei ukjend innloggingsadresse.')
        svar = klient.get(url)
    raise _KanIkkeSende('AO3 gav for mange omdirigeringar.')


def _logg_inn(klient, epost, passord):
    side = _følg_innlogging(klient, klient.get(AO3 + '/bff/login?returnUrl=/contribute/submit-sightings'))
    parser = _Innloggingsskjema()
    parser.feed(side.text)
    for handling, felter in parser.skjemaer:
        passordfelt = next((f for f in felter if f.get('type') == 'password'), None)
        epostfelt = next((f for f in felter if f.get('type') == 'email' or f.get('autocomplete') == 'username'), None)
        if passordfelt and epostfelt:
            break
    else:
        raise _KanIkkeSende('AO3-innlogginga er utilgjengeleg.')

    adresse = httpx.URL(urljoin(str(side.url), handling))
    if adresse.scheme != 'https' or adresse.port not in (None, 443) or adresse.host != 'login.artsobservasjoner.no':
        raise _KanIkkeSende('AO3 gav ei ukjend adresse for innlogging.')
    data = {f['name']: f.get('value', '') for f in felter if f.get('type') in ('hidden', 'submit')}
    data[epostfelt['name']] = epost
    data[passordfelt['name']] = passord
    svar = klient.post(adresse, data=data, headers={'Origin': AO3_LOGIN, 'Referer': str(side.url)})
    if svar.status_code not in (302, 303):
        raise _KanIkkeSende('AO3 godtok ikkje direkte innlogging. Logg inn på AO3 med e-post.')
    _følg_innlogging(klient, svar)
    krav = klient.get(AO3 + '/bff/user', headers=_AO3_HEADERS).raise_for_status().json()
    identitet = {f['type']: f.get('value') for f in krav}
    if not identitet.get('user_account_id'):
        raise _KanIkkeSende('AO3-innlogginga kunne ikkje stadfestast.')
    return identitet


def _private_lokaliteter(klient):
    def hent_side(side):
        return klient.get(AO3 + '/core/Sites/ByUser', headers=_AO3_HEADERS,
                          params={'pageNumber': side, 'pageSize': 50}).raise_for_status().json()

    første = hent_side(1)
    rader = list(første['data'])
    for side in range(2, første['totalPages'] + 1):
        rader.extend(hent_side(side)['data'])
    return [
        {'id': rad['id'], 'name': rad['name'], 'lat': rad['latitude'], 'lon': rad['longitude'],
         'acc': rad.get('accuracy'), 'municipality': rad.get('municipalityName')}
        for rad in rader if rad.get('isPrivate') is True
    ]


def _eksporter_cookies(klient):
    """Hent cookies frå klienten si krukke som berre høyrer til AO3."""
    ut = {}
    for cookie in klient.cookies.jar:
        domene = (cookie.domain or '').lstrip('.').lower()
        if domene and domene not in ('mobil.artsobservasjoner.no', 'artsobservasjoner.no'):
            continue
        navn = str(cookie.name or '')
        verdi = str(cookie.value or '')
        if not navn or not verdi or len(navn) > 128 or len(verdi) > 4096:
            continue
        if any(c in navn or c in verdi for c in (';', '\r', '\n', '\x00')):
            continue
        ut[navn] = verdi
    return ut


def logg_inn_pa_ao3(epost, passord, *, med_lokaliteter=False, med_sesjon=True):
    """Stadfest legitimasjonen, og hent eventuelt eigne private lokalitetar og økt-cookies."""
    try:
        with httpx.Client(timeout=12, headers={'User-Agent': 'Kryss (rapportering)'}) as klient:
            identitet = _logg_inn(klient, epost, passord)
            resultat = {'success': True, 'via': 'ao3'}
            if med_sesjon:
                raw_uid = identitet.get('user_id')
                try:
                    uid = int(raw_uid) if raw_uid is not None else 0
                except (TypeError, ValueError):
                    uid = 0
                if uid > 0:
                    cookies = _eksporter_cookies(klient)
                    if cookies:
                        resultat['ao3Cookies'] = cookies
                        resultat['ao3UserId'] = uid
            if med_lokaliteter:
                try:
                    resultat['sites'] = _private_lokaliteter(klient)
                except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
                    resultat['degradert'] = True
            return resultat
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        return None


@lru_cache(maxsize=16)
def _verdilister(gruppe_id=8):
    svar = _oppslagsklient().get(AO3 + '/lists/Lists/GetAllLists', params={'languageCode': 'nb'},
                                 headers=_AO3_HEADERS, timeout=8).raise_for_status().json()
    gruppe = {navn: next((r for r in svar[navn] if r['speciesGroupId'] == gruppe_id), {})
              for navn in ('speciesGroupActivities', 'speciesGroupStages', 'speciesGroupGenders',
                           'speciesGroupUnits', 'speciesGroupDiscoveryMethods')}
    aktiviteter = [a for kategori in gruppe['speciesGroupActivities'].get('activityCategories', [])
                   for a in kategori.get('activity', [])]
    return tuple(
        {r['resourceLabel'].strip().casefold(): r['id'] for r in rader}
        for rader in (
            aktiviteter,
            gruppe['speciesGroupStages'].get('stages', []),
            gruppe['speciesGroupGenders'].get('genders', []),
            gruppe['speciesGroupUnits'].get('units', []),
            gruppe['speciesGroupDiscoveryMethods'].get('discoveryMethods', []),
        )
    )


@lru_cache(maxsize=2048)
def _ao3_art(takson_id):
    return _oppslagsklient().get(f'{AO3}/core/Taxons/{takson_id}/Information', headers=_AO3_HEADERS,
                                 timeout=8).raise_for_status().json()


def _lokal_tid(verdi):
    dato = datetime.fromisoformat(verdi.replace('Z', '+00:00'))
    return dato.astimezone(_OSLO) if dato.tzinfo else dato.replace(tzinfo=_OSLO)


def _dato(dato):
    midnatt = datetime.combine(dato.date(), time(), _OSLO)
    return midnatt.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _skjul_dato_iso(verdi):
    """Konverter YYYY-MM-DD til UTC-midnatt i Oslo-tid for AO3 sitt hiddenByProvider."""
    tekst = str(verdi or '').strip()
    if not tekst:
        return None
    try:
        dato = datetime.strptime(tekst[:10], '%Y-%m-%d')
    except ValueError as e:
        raise _KanIkkeSende('Ugyldig dato for «Skjul funn til dato».') from e
    return _dato(dato)


def _dekod_bilde(data_url):
    """Dekod data:-URL til (mime_type, filnamn, raa_bytes) for opplasting til AO3."""
    if not isinstance(data_url, str) or not data_url.startswith('data:') or ',' not in data_url:
        raise _KanIkkeSende('Ugyldig biletedata for AO3-opplasting.')
    header, b64 = data_url.split(',', 1)
    mime = header[5:].split(';', 1)[0].strip().lower() or 'image/jpeg'
    if not mime.startswith('image/'):
        raise _KanIkkeSende('Berre bilete kan lastast opp til AO3.')
    ext = {'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp'}.get(mime, 'jpg')
    try:
        raadata = base64.b64decode(b64, validate=True)
    except Exception as e:
        raise _KanIkkeSende('Ugyldig base64-koding på bilete.') from e
    if not raadata:
        raise _KanIkkeSende('Tomt bilete kan ikkje lastast opp.')
    return ('image/jpeg' if mime == 'image/jpg' else mime, f'kryss.{ext}', raadata)


def _normaliser_medobservatorer(raaliste):
    """Trekk ut ikkje-tomme medobservatørar frå liste av strenger eller objekt."""
    ut = []
    for rad in (raaliste or []):
        if isinstance(rad, dict):
            navn = str(rad.get('name') or '').strip()
            alias = str(rad.get('alias') or '').strip()
            raw_id = rad.get('ao3Id') if rad.get('ao3Id') is not None else rad.get('id')
            try:
                ao3_id = int(raw_id) if raw_id is not None and str(raw_id).strip() else None
            except (TypeError, ValueError):
                ao3_id = None
            if ao3_id is not None and ao3_id <= 0:
                ao3_id = None
            if navn or alias or ao3_id:
                ut.append({'name': navn, 'alias': alias, 'ao3Id': ao3_id})
        elif isinstance(rad, str):
            navn = rad.strip()
            if navn:
                ut.append({'name': navn, 'alias': '', 'ao3Id': None})
    return ut[:10]


def _finn_medobservator_id(klient, person, cache):
    """Slå opp eintydig AO3-brukar-ID for éin medobservatør via /core/Users/Search."""
    if person.get('ao3Id'):
        return int(person['ao3Id'])
    alias = person.get('alias') or ''
    navn = person.get('name') or ''
    nokkel = (alias.casefold(), navn.casefold())
    if nokkel in cache:
        return cache[nokkel]
    sok = alias or navn
    if len(sok) < 2:
        raise _KanIkkeSende('Medobservatøren manglar gyldig namn eller alias for AO3.')
    treff = klient.get(AO3 + '/core/Users/Search', params={'searchRequest': sok},
                       headers=_AO3_HEADERS).raise_for_status().json()
    if not isinstance(treff, list):
        raise _KanIkkeSende('Uventa svar frå AO3 ved søk etter medobservatør.')
    if alias:
        eksakte = [u for u in treff if (u.get('userAlias') or '').strip().casefold() == alias.casefold()]
    else:
        eksakte = [u for u in treff if (u.get('name') or '').strip().casefold() == navn.casefold()]
    if len(eksakte) != 1:
        raise _KanIkkeSende('Medobservatøren kunne ikkje identifiserast eintydig i AO3.')
    uid = int(eksakte[0]['id'])
    if uid <= 0:
        raise _KanIkkeSende('AO3 gav ugyldig brukar-ID for medobservatør.')
    cache[nokkel] = uid
    return uid


def _velg_ao3_lisens(funn, standard_lisens=None, konto_lisens=None):
    for kandidat in (funn.get('mediaLicense'), standard_lisens, konto_lisens):
        if kandidat is None:
            continue
        verdi = _AO3_LISENSER.get(str(kandidat).strip())
        if verdi:
            return verdi
    return 'CC_BY_4'


def _prepare_med_tilbehor(funn):
    """Klargjer AO3-utkastfelt + vedlegg/medobservatørar for éin observasjon."""
    # Felt som ikkje er støtta i AO3 sitt direkte utkast-API går via AO2 / manuell import.
    if any(funn.get(k) for k in ('interesting', 'notSpontaneous')):
        raise _KanIkkeSende('Desse felta krev AO2 eller manuell AO3-import.')
    if funn.get('comment') and funn.get('privateComment'):
        raise _KanIkkeSende('Både offentleg og privat merknad samstundes krev AO2 eller manuell AO3-import.')

    art = funn['species']
    takson = int(art['taxonId'])
    raw_place_id = funn.get('placeId')
    sted = int(raw_place_id) if raw_place_id is not None else 0
    raw_new_site = funn.get('newSiteInfo')
    har_ny_lokalitet = (
        sted <= 0
        and isinstance(raw_new_site, dict)
        and isinstance(raw_new_site.get('siteName'), str)
        and raw_new_site['siteName'].strip() != ''
        and raw_new_site.get('latitude') is not None
        and raw_new_site.get('longitude') is not None
    )
    gruppe_id = int(funn.get('speciesGroupId') or art.get('speciesGroupId') or 8)
    har_fravaer = bool(funn.get('notRefound') or funn.get('notFound'))

    # Ukjent antall (count=None) er berre gyldig i AO3 når «Ikkje gjenfunnen» eller
    # «Ikkje funnen» er valt — vanlege observasjonar krev eit heiltal >= 1.
    if funn.get('count') is None:
        if not har_fravaer:
            raise _KanIkkeSende('Bruk AO2 eller manuell AO3-import for funn med ukjent antall.')
        antall = None
    else:
        antall = int(funn['count'])
        if antall < 1:
            raise _KanIkkeSende('Bruk AO2 eller manuell AO3-import for funn utan gyldig antall.')

    if takson < 1 or (sted < 1 and not har_ny_lokalitet):
        raise _KanIkkeSende('Bruk AO2 eller manuell AO3-import for funn utan entydig art eller lokalitet.')

    ao3_art = _ao3_art(takson)
    navn = ((ao3_art.get('vernacularName') or {}).get('name') or '').strip().casefold()
    if ao3_art['speciesGroupId'] != gruppe_id or navn != ao_artsnavn(art).strip().casefold():
        raise _KanIkkeSende('Namn og ID på arten kunne ikkje verifiserast i AO3.')

    verdier_tuple = _verdilister(gruppe_id) if gruppe_id != 8 else _verdilister()
    aktiviteter, alder, kjønn = verdier_tuple[:3]
    enheter = verdier_tuple[3] if len(verdier_tuple) > 3 else {}
    metoder = verdier_tuple[4] if len(verdier_tuple) > 4 else {}
    fra = _lokal_tid(funn['timestamp'])
    til = _lokal_tid(funn['tilKlokkeslett']) if funn.get('tilKlokkeslett') else fra
    if har_ny_lokalitet:
        ny_lon = float(raw_new_site['longitude'])
        ny_lat = float(raw_new_site['latitude'])
        ny_navn = raw_new_site['siteName'].strip()
        ny_acc = int(raw_new_site.get('accuracy') or 50)
        new_site_info = {
            'siteName': ny_navn,
            'longitude': ny_lon,
            'latitude': ny_lat,
            'isPolygon': bool(raw_new_site.get('isPolygon', False)),
            'polygonCoordinates': raw_new_site.get('polygonCoordinates'),
            'accuracy': ny_acc,
        }
        site_key = (sted, ny_navn, round(ny_lat, 6), round(ny_lon, 6))
        ao3_site_id = 0
    else:
        new_site_info = {
            'siteName': '', 'longitude': 0, 'latitude': 0,
            'isPolygon': False, 'polygonCoordinates': None, 'accuracy': 200,
        }
        site_key = None
        ao3_site_id = sted

    felter = {
        'taxonId': takson, 'siteId': ao3_site_id, 'quantity': antall,
        'discovererIds': [],
        'startDate': _dato(fra),
        'startTime': None if fra.time() == time() else fra.strftime('%H:%M'),
        'endTime': None if til.time() == time() else til.strftime('%H:%M'),
        'fromOrakel': False,
        'newSiteInfo': new_site_info,
    }
    if til.date() != fra.date():
        felter['endDate'] = _dato(til)
    if funn.get('hideUntil'):
        skjul = _skjul_dato_iso(funn['hideUntil'])
        if skjul:
            felter['hiddenByProvider'] = skjul
    prosjekt = funn.get('project')
    if isinstance(prosjekt, dict) and prosjekt.get('id') is not None:
        prosjekt_id = int(prosjekt['id'])
        if prosjekt_id > 0:
            felter['projectIds'] = [prosjekt_id]
    for appfelt, ao3felt, verdier in (
        ('activity', 'activityId', aktiviteter),
        ('age', 'stageId', alder),
        ('gender', 'genderId', kjønn),
        ('unit', 'unitId', enheter),
        ('discoveryMethod', 'discoveryMethodId', metoder),
    ):
        if verdi := (funn.get(appfelt) or '').strip().casefold():
            felter[ao3felt] = verdier[verdi]
    for merknad in ('comment', 'privateComment'):
        if funn.get(merknad):
            felter[merknad] = funn[merknad]
    for appfelt, ao3felt in (('uncertain', 'unsureDetermination'), ('notRefound', 'notRecovered'), ('notFound', 'notPresent')):
        if funn.get(appfelt):
            felter[ao3felt] = True

    bilde = _dekod_bilde(funn['photo']) if funn.get('photo') else None
    medobs = _normaliser_medobservatorer(funn.get('coObservers'))
    is_secondhand = bool(funn.get('secondhand'))
    exclude_reporter = bool(funn.get('excludeReporter'))
    if exclude_reporter and not is_secondhand and not medobs:
        raise _KanIkkeSende('Funn utan deg som observatør må ha minst éin medobservatør.')
    return felter, {
        'photo': bilde,
        'co_observers': medobs,
        'secondhand': is_secondhand,
        'exclude_reporter': exclude_reporter,
        'media_license': funn.get('mediaLicense'),
        'site_key': site_key,
    }


def _prepare(funn):
    felter, _ = _prepare_med_tilbehor(funn)
    return felter


def _forhandshent_oppslag(observasjoner, *, max_workers=_AO3_MAX_WORKERS):
    """Førehandshent ukjende artar og verdilister parallelt før utkast blir laga."""
    takson_ider = []
    sett_takson = set()
    grupper = []
    sett_grupper = set()
    for funn in observasjoner:
        if not isinstance(funn, dict):
            continue
        art = funn.get('species')
        if not isinstance(art, dict):
            continue
        try:
            tid = int(art.get('taxonId') or 0)
        except (TypeError, ValueError):
            tid = 0
        if tid >= 1 and tid not in sett_takson:
            sett_takson.add(tid)
            takson_ider.append(tid)
        try:
            gid = int(funn.get('speciesGroupId') or art.get('speciesGroupId') or 8)
        except (TypeError, ValueError):
            gid = 8
        if gid not in sett_grupper:
            sett_grupper.add(gid)
            grupper.append(gid)

    oppgaver = [(lambda tid=tid: _ao3_art(tid)) for tid in takson_ider]
    oppgaver.extend(
        (lambda gid=gid: _verdilister(gid) if gid != 8 else _verdilister())
        for gid in grupper
    )
    if len(oppgaver) <= 1 or max_workers <= 1:
        return

    with ThreadPoolExecutor(max_workers=min(max_workers, len(oppgaver))) as pool:
        futures = [pool.submit(fn) for fn in oppgaver]
        for fut in futures:
            try:
                fut.result()
            except Exception:
                # Lat _prepare_med_tilbehor kasta nøyaktig rett feil i hovudtråden.
                pass


def _slett_upubliserte_utkast(klient, ider):
    """Best-effort opprydding av upubliserte utkast dersom brukaren avbryt før publisering."""
    if not ider:
        return

    def _slett_ein(funn_id):
        try:
            klient.delete(f'{AO3}/core/Sightings/{funn_id}', headers=_AO3_HEADERS)
        except Exception:
            pass

    if len(ider) == 1:
        _slett_ein(ider[0])
        return
    with ThreadPoolExecutor(max_workers=min(_AO3_MAX_WORKERS, len(ider))) as pool:
        list(pool.map(_slett_ein, ider))


def _opprett_og_verifiser_utkast(
    klient,
    felter,
    tilbehor,
    obs_ider,
    bilde,
    lisens,
    observatør,
    *,
    har_allereie_utkast,
    stopp_sjekk,
):
    """Opprett, verifiser og last opp eventuelt bilete for eitt AO3-utkast."""
    if stopp_sjekk():
        return None
    svar = klient.post(AO3 + '/core/Sightings',
                       json={**felter, 'observerIds': obs_ider}, headers=_AO3_HEADERS)
    if svar.status_code in (401, 403) and not har_allereie_utkast():
        raise _Ao3AuthUtlopt()
    if svar.status_code != 201:
        raise _KanIkkeSende('AO3 stadfeste ikkje opprettinga av utkastet.')
    svar_data = svar.json()
    funn_id = svar_data['id']
    if type(funn_id) is not int or funn_id <= 0:
        raise _KanIkkeSende('AO3 gav inga eintydig kvittering for utkastet.')
    if stopp_sjekk():
        return (funn_id, None, True)

    detalj = klient.get(f'{AO3}/core/Sightings/{funn_id}', headers=_AO3_HEADERS).raise_for_status().json()
    detalj_obs_ider = {o['id'] for o in detalj['observers']}
    ny_site_id = None
    if felter['siteId'] == 0:
        ny_site_id = (
            svar_data.get('siteId')
            or (svar_data.get('site') or {}).get('id')
            or (detalj.get('site') or {}).get('id')
        )
        if type(ny_site_id) is not int or ny_site_id <= 0:
            raise _KanIkkeSende('AO3 returnerte ikkje gyldig siteId for den nye lokaliteten.')
        forventa_site_id = ny_site_id
    else:
        forventa_site_id = felter['siteId']
    uten_rapportor = bool(tilbehor.get('exclude_reporter') or tilbehor.get('secondhand'))
    if (detalj['id'] != funn_id or detalj['site']['id'] != forventa_site_id
            or detalj['taxon']['id'] != felter['taxonId']
            or detalj.get('quantity') != felter['quantity']
            or not set(obs_ider).issubset(detalj_obs_ider)
            or (uten_rapportor and observatør in detalj_obs_ider)
            or not detalj['sightingStateType'] or detalj['sightingStateType'] == 'Published'):
        raise _KanIkkeSende('AO3-utkastet kunne ikkje verifiserast.')

    if bilde is not None:
        if stopp_sjekk():
            return (funn_id, ny_site_id, True)
        mime, filnamn, raadata = bilde
        bilde_svar = klient.post(
            f'{AO3}/core/MediaFiles/UploadImages',
            params={'sightingId': funn_id},
            data={'sightingId': str(funn_id), 'MediaFiles[0].ImageLicense': lisens},
            files={'MediaFiles[0].File': (filnamn, raadata, mime)},
            headers=_AO3_UPLOAD_HEADERS,
            timeout=30,
        )
        if bilde_svar.status_code >= 400:
            raise _KanIkkeSende('AO3 godtok ikkje bildeopplastinga for utkastet.')
    return (funn_id, ny_site_id, False)


def _verifiser_publisert_alle(klient, ider, *, max_workers=_AO3_MAX_WORKERS):
    """Kontroller at AO3 stadfestar publisert status for alle funna (parallelt ved >1 funn)."""
    def _sjekk_ein(funn_id):
        detalj = klient.get(f'{AO3}/core/Sightings/{funn_id}', headers=_AO3_HEADERS).raise_for_status().json()
        if detalj.get('sightingStateType') != 'Published':
            raise _KanIkkeSende('AO3 stadfeste ikkje publisering av alle funna.')

    if len(ider) <= 1 or max_workers <= 1:
        for funn_id in ider:
            _sjekk_ein(funn_id)
        return

    with ThreadPoolExecutor(max_workers=min(max_workers, len(ider))) as pool:
        futures = [pool.submit(_sjekk_ein, funn_id) for funn_id in ider]
        for fut in as_completed(futures):
            fut.result()


def send_via_ao3(epost, passord, observasjoner, *, media_license=None, ao3_cookies=None,
                 progress_cb=None, cancel_event=None, max_workers=_AO3_MAX_WORKERS):
    """Opprett, last opp eventuelle bilete og verifiser berre denne sendinga sine utkast før publisering."""
    def _meld(event):
        if progress_cb:
            try:
                progress_cb(event)
            except Exception:
                pass

    def _avbroten():
        return bool(cancel_event is not None and cancel_event.is_set())

    innsending_startet = False
    totalt = len(observasjoner)
    arbeidar_tak = max(1, int(max_workers or 1))
    try:
        _forhandshent_oppslag(observasjoner, max_workers=arbeidar_tak)
        klargjort = [_prepare_med_tilbehor(funn) for funn in observasjoner]
        klient_kwargs = {
            'timeout': 12,
            'headers': {'User-Agent': 'Kryss (rapportering)'},
            'limits': httpx.Limits(
                max_connections=arbeidar_tak + 2,
                max_keepalive_connections=arbeidar_tak + 2,
            ),
        }
        if ao3_cookies:
            klient_kwargs['cookies'] = ao3_cookies
        with httpx.Client(**klient_kwargs) as klient:
            if ao3_cookies:
                krav_svar = klient.get(AO3 + '/bff/user', headers=_AO3_HEADERS)
                if krav_svar.is_redirect or krav_svar.status_code in (401, 403):
                    return {'success': False, 'code': 'ao3_needs_login', 'needsLogin': True}
                krav = krav_svar.raise_for_status().json()
                identitet = {f['type']: f.get('value') for f in krav} if isinstance(krav, list) else {}
                if not identitet.get('user_id'):
                    return {'success': False, 'code': 'ao3_needs_login', 'needsLogin': True}
            else:
                identitet = _logg_inn(klient, epost, passord)
            observatør = int(identitet['user_id'])
            if observatør <= 0:
                raise _KanIkkeSende('AO3 gav ikkje ein gyldig observatør-ID.')
            konto_lisens = identitet.get('media_license_id')

            if _avbroten():
                return {'success': False, 'cancelled': True, 'code': 'ao3_cancelled', 'via': 'ao3'}

            # Løys alle medobservatørar FØR me opprettar utkast, så ei fleirtydig eller
            # ukjend oppføring aldri etterlèt uferdige utkast hjå AO3.
            brukar_cache = {}
            observator_lister = []
            for funn_obs, (_, tilbehor) in zip(observasjoner, klargjort):
                if _avbroten():
                    return {'success': False, 'cancelled': True, 'code': 'ao3_cancelled', 'via': 'ao3'}
                is_secondhand = bool(tilbehor.get('secondhand'))
                exclude_reporter = bool(tilbehor.get('exclude_reporter'))
                uten_rapportor = exclude_reporter or is_secondhand
                # Andrehandsopplysning: AO3 har ikkje merket, men viser slike funn utan rapportøren
                # som observatør. Set AO3 rapportøren inn likevel, stoppar kontrollen under publiseringa.
                ider_for_funn = [] if uten_rapportor else [observatør]
                for person in tilbehor['co_observers']:
                    uid = _finn_medobservator_id(klient, person, brukar_cache)
                    if uten_rapportor and uid == observatør:
                        continue
                    if uid not in ider_for_funn:
                        ider_for_funn.append(uid)
                if exclude_reporter and not is_secondhand and not ider_for_funn:
                    raise _KanIkkeSende('Funn utan deg som observatør manglar gyldig medobservatør i AO3.')
                lisens = _velg_ao3_lisens(funn_obs, standard_lisens=media_license, konto_lisens=konto_lisens)
                observator_lister.append((ider_for_funn, tilbehor['photo'], lisens))

            oppretta_lokalitet_ider = {}
            oppretta_ider = []
            oppretta_sett = set()
            ider_per_indeks = {}
            ferdige = 0
            laas = threading.Lock()
            stopp_event = threading.Event()

            def _stopp_eller_avbroten():
                return stopp_event.is_set() or _avbroten()

            def _har_utkast():
                with laas:
                    return bool(oppretta_ider)

            def _registrer_utkast(idx, funn_id, site_key, ny_site_id, *, avbroten_undervegs):
                nonlocal ferdige
                with laas:
                    if funn_id in oppretta_sett:
                        raise _KanIkkeSende('AO3 gav inga eintydig kvittering for utkastet.')
                    oppretta_sett.add(funn_id)
                    oppretta_ider.append(funn_id)
                    if site_key is not None and ny_site_id is not None:
                        oppretta_lokalitet_ider[site_key] = ny_site_id
                    if avbroten_undervegs:
                        return
                    ider_per_indeks[idx] = funn_id
                    ferdige += 1
                    ferdig_no = ferdige
                _meld({'phase': 'importing', 'done': ferdig_no, 'total': totalt, 'remaining': totalt - ferdig_no})

            def _send_eitt(idx, felter, tilbehor, obs_ider, bilde, lisens):
                nonlocal innsending_startet
                if _stopp_eller_avbroten():
                    return
                site_key = tilbehor.get('site_key')
                if site_key is not None and site_key in oppretta_lokalitet_ider:
                    felter = {
                        **felter,
                        'siteId': oppretta_lokalitet_ider[site_key],
                        'newSiteInfo': {
                            'siteName': '', 'longitude': 0, 'latitude': 0,
                            'isPolygon': False, 'polygonCoordinates': None, 'accuracy': 200,
                        },
                    }
                innsending_startet = True
                utfall = _opprett_og_verifiser_utkast(
                    klient, felter, tilbehor, obs_ider, bilde, lisens, observatør,
                    har_allereie_utkast=_har_utkast,
                    stopp_sjekk=_stopp_eller_avbroten,
                )
                if utfall is None:
                    return
                funn_id, ny_site_id, avbroten_undervegs = utfall
                _registrer_utkast(idx, funn_id, site_key, ny_site_id, avbroten_undervegs=avbroten_undervegs)

            # Skil ut første funn per ny privat lokalitet slik at lokaliteten alltid
            # blir oppretta éin gong og får sin siteId før resten på same lokalitet går parallelt.
            nye_lokaliteter_forste = []
            sett_site_keys = set()
            uavhengige = []
            for idx, ((felter, tilbehor), (obs_ider, bilde, lisens)) in enumerate(
                zip(klargjort, observator_lister)
            ):
                oppgave = (idx, felter, tilbehor, obs_ider, bilde, lisens)
                site_key = tilbehor.get('site_key')
                if site_key is not None and site_key not in sett_site_keys:
                    sett_site_keys.add(site_key)
                    nye_lokaliteter_forste.append(oppgave)
                else:
                    uavhengige.append(oppgave)

            _meld({'phase': 'importing', 'done': 0, 'total': totalt, 'remaining': totalt})

            try:
                for oppgave in nye_lokaliteter_forste:
                    if _avbroten():
                        _slett_upubliserte_utkast(klient, oppretta_ider)
                        return {'success': False, 'cancelled': True, 'code': 'ao3_cancelled', 'via': 'ao3'}
                    _send_eitt(*oppgave)

                # For 1–2 funn gir sekvensiell køyring minimal overhead og heilt deterministisk rekkjefølgje;
                # frå 3 funn og oppover køyrer me avgrensa parallelt (opptil _AO3_MAX_WORKERS).
                if len(uavhengige) <= 2 or arbeidar_tak <= 1:
                    for oppgave in uavhengige:
                        if _avbroten():
                            _slett_upubliserte_utkast(klient, oppretta_ider)
                            return {'success': False, 'cancelled': True, 'code': 'ao3_cancelled', 'via': 'ao3'}
                        _send_eitt(*oppgave)
                else:
                    første_feil = None
                    with ThreadPoolExecutor(max_workers=min(arbeidar_tak, len(uavhengige))) as pool:
                        futures = [pool.submit(_send_eitt, *oppgave) for oppgave in uavhengige]
                        for fut in as_completed(futures):
                            try:
                                fut.result()
                            except Exception as exc:
                                stopp_event.set()
                                if første_feil is None:
                                    første_feil = exc
                    if _avbroten():
                        _slett_upubliserte_utkast(klient, oppretta_ider)
                        return {'success': False, 'cancelled': True, 'code': 'ao3_cancelled', 'via': 'ao3'}
                    if første_feil is not None:
                        raise første_feil
            except _Ao3AuthUtlopt:
                return {'success': False, 'code': 'ao3_needs_login', 'needsLogin': True}

            if _avbroten():
                _slett_upubliserte_utkast(klient, oppretta_ider)
                return {'success': False, 'cancelled': True, 'code': 'ao3_cancelled', 'via': 'ao3'}

            ider = [ider_per_indeks[i] for i in range(totalt)]
            _meld({'phase': 'publishing', 'done': totalt, 'total': totalt})
            klient.put(AO3 + '/core/Sightings/Publish', json=ider, headers=_AO3_HEADERS).raise_for_status()
            _verifiser_publisert_alle(klient, ider, max_workers=arbeidar_tak)
            resultat = {'success': True, 'published': True, 'count': len(ider), 'via': 'ao3'}
            if oppretta_lokalitet_ider:
                resultat['createdSites'] = {
                    str(k[0]): v for k, v in oppretta_lokalitet_ider.items()
                }
            return resultat
    except _KanIkkeSende as exc:
        if innsending_startet:
            return {'success': False, 'code': 'ao3_unconfirmed'}
        return {'success': False, 'code': 'ao3_manual', 'error': str(exc)}
    except (httpx.HTTPError, KeyError, TypeError, ValueError, StopIteration, AttributeError):
        if innsending_startet:
            return {'success': False, 'code': 'ao3_unconfirmed'}
        return {'success': False, 'code': 'ao3_manual'}
