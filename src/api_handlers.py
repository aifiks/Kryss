"""
API-handterarar for Kryss.

Håndterer eksterne API-kall til Artsobservasjoner og Nominatim.
"""

import hashlib
import json
import logging
import math
import re
import os
import threading
import time
from datetime import datetime, timezone
from functools import lru_cache
from html import unescape
from pathlib import Path
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

import httpx

logger = logging.getLogger('kryss')

from src.utils import mask_token


# Import for å hente CSRF tokens
from src.ao3_api import _normaliser_skjerming_i_rarity
from src.ao_import_httpx import AO2_DRIFTSFEIL, fetch_csrf_tokens
from src.species_groups import (
    hent_stoettede_artsgrupper,
    krever_privat_lokalitet,
    normaliser_artsgruppe,
)

STOETTEDE_ARTSGRUPPER = hent_stoettede_artsgrupper()


def _normaliser_artsgruppe(verdi) -> str:
    """Returner gyldig aktivert artsgruppe-ID fra registeret, ellers '8' (fugler)."""
    return normaliser_artsgruppe(verdi)


def _legg_til_koordinater(resultater, location_db):
    """Gi AO-treff utan posisjon lat/lon frå den lokale lokalitetsbasen.

    AOs autocomplete svarer med namn og ID, ikkje posisjon. Kartsøket og
    «opna kartet på vald lokalitet» treng posisjonen; finst ikkje ID-en i
    basen (ny eller privat lokalitet), blir treffet ståande utan.
    """
    if not location_db or not isinstance(resultater, list):
        return
    mangler = [r.get('id') for r in resultater
               if isinstance(r, dict) and r.get('id') is not None and r.get('lat') is None]
    if not mangler:
        return
    try:
        koordinater = location_db.koordinater_for(mangler)
    except Exception as e:
        logger.warning(f'[AO-AUTOCOMPLETE] Koordinatoppslag feila: {e}')
        return
    for r in resultater:
        if not isinstance(r, dict) or r.get('lat') is not None:
            continue
        try:
            posisjon = koordinater.get(int(r.get('id')))
        except (TypeError, ValueError):
            continue
        if posisjon:
            r['lat'], r['lon'] = posisjon


def fetch_ao_autocomplete(term: str, login_token: str = None, auth_cookie: str = None, user_id: str = None, location_db=None, lat: float = None, lon: float = None, username: str = None, client_ip: str = None, species_group_id: str = '8', ao3_cookies: str = None) -> dict:
    """
    Hent autocomplete-forslag for lokaliteter.

    Søker først i lokal DB (hvis tilgjengelig og artsgruppe er fugl), deretter i AO (hvis innlogget).
    Uten innlogging returneres kun lokale resultater.

    Args:
        term: Søketekst (minimum 2-3 tegn)
        login_token: Optional logintoken cookie (for å inkludere private lokaliteter)
        auth_cookie: Optional .ASPXAUTHNO cookie (for å inkludere private lokaliteter)
        user_id: Optional bruker-ID (for auto-relogin)
        location_db: Optional LocationDB-instans for lokalt søk
        species_group_id: Artsgruppe-ID ('8' = fugler, '11' = pattedyr)

    Returns:
        Dict med 'results' (liste), 'refreshed_auth_cookie' (str eller None) og
        'refreshed_login_token' (str eller None)
    """
    if not term or len(term) < 2:
        return {'results': [], 'refreshed_auth_cookie': None, 'refreshed_login_token': None}

    gruppe_id = _normaliser_artsgruppe(species_group_id)

    # Søk i lokal DB først (kun for artsgrupper som tillater offentlige lokaliteter, dvs. fugl)
    local_results = []
    if location_db and not krever_privat_lokalitet(gruppe_id):
        try:
            local_sites = location_db.search_by_name(term, limit=20, lat=lat, lon=lon)
            # Konverter til AO autocomplete-format
            local_results = []
            for site in local_sites:
                parts = [p for p in [site.get('municipality'), site.get('county')] if p]
                entry = {
                    'id': site['id'],
                    'value': site['name'],
                    'presentationvalue': site['name'],
                    'subvalue': ', '.join(parts),
                    '_source': 'local_db',
                    'isSuper': site.get('isSuper', False),
                    'isPrivate': site.get('isPrivate', False),
                }
                if site.get('lat') is not None and site.get('lon') is not None:
                    entry['lat'] = site['lat']
                    entry['lon'] = site['lon']
                if '_distance' in site:
                    entry['_distance'] = site['_distance']
                local_results.append(entry)
            logger.debug(f'[AO-AUTOCOMPLETE] Lokal DB: {len(local_results)} treff for "{term}"')
        except Exception as e:
            logger.warning(f'[AO-AUTOCOMPLETE] Lokal DB-søk feilet: {e}')

    refreshed_auth_cookie = None
    refreshed_login_token = None

    # AO3-først: sjekk brukarens private AO3-lokalitetar og slå saman med lokal DB før evt. AO2-fallback
    if ao3_cookies:
        try:
            from src import ao3_api
            ao3_res = ao3_api.hent_ao3_private_lokaliteter(ao3_cookies)
            if not ao3_res.get('needsLogin') and not ao3_res.get('degradert'):
                term_cf = term.casefold()
                ao3_treff = []
                for s in (ao3_res.get('sites') or []):
                    navn = (s.get('name') or '').strip()
                    if not navn or term_cf not in navn.casefold():
                        continue
                    entry = {
                        'id': s['id'],
                        'value': navn,
                        'presentationvalue': navn,
                        'subvalue': s.get('municipality') or 'Privat lokalitet',
                        'isMine': True,
                        'isPrivate': True,
                        '_source': 'ao3',
                    }
                    if s.get('lat') is not None and s.get('lon') is not None:
                        entry['lat'] = s['lat']
                        entry['lon'] = s['lon']
                    ao3_treff.append(entry)
                ao3_ids = {r['id'] for r in ao3_treff}
                merged = ao3_treff + [r for r in local_results if r.get('id') not in ao3_ids]
                return {'results': merged, 'refreshed_auth_cookie': None, 'refreshed_login_token': None}
        except Exception as e:
            logger.warning(f'[AO-AUTOCOMPLETE] AO3-oppslag feila, fell tilbake: {e}')

    is_logged_in = bool(login_token and (auth_cookie or user_id))

    # Prøv AO2 bare hvis innlogget
    if not is_logged_in:
        if local_results:
            return {'results': local_results, 'refreshed_auth_cookie': None, 'refreshed_login_token': None}
        return {'results': [], 'refreshed_auth_cookie': None, 'refreshed_login_token': None, 'not_logged_in': True}

    # Sørg for gyldig auth (sliding expiration → logintoken)
    if user_id and login_token:
        auth_cookie, refreshed_auth_cookie, refreshed_login_token = _ensure_auth(auth_cookie, user_id, login_token, username=username, client_ip=client_ip)

    base_url = os.getenv('AO_URL', 'https://www.artsobservasjoner.no')
    params = {
        'speciesGroupId': '8',  # Fugler
        'term': term,
        'searchSitesAlsoByExternalId': 'False'
    }

    url = f'{base_url}/Map/FindSitesByNameForAutocomplete?{urlencode(params)}'

    headers = {
        'User-Agent': 'Mozilla/5.0 (compatible; Kryss-Autocomplete/1.0)',
        'Accept': '*/*',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': f'{base_url}/SubmitSighting/Report'
    }

    # Legg til cookies hvis tilgjengelig (for private lokaliteter)
    if login_token and auth_cookie:
        headers['Cookie'] = f'logintoken={login_token}; .ASPXAUTHNO={auth_cookie}; AcceptCookies=1'

    try:
        with httpx.Client(timeout=10.0) as client:
            response = client.get(url, headers=headers, follow_redirects=True)
            response.raise_for_status()

            logger.debug(f'[AO-AUTOCOMPLETE] Status: {response.status_code}, Content-Type: {response.headers.get("content-type")}')

            # Sjekk om vi ble redirectet til innloggingssiden
            if '/LogOn' in str(response.url):
                logger.warning(f'[AO-AUTOCOMPLETE] Auth utløpt — redirectet til innloggingsside for term={term}')
                # Returner lokale resultater selv om AO-auth feilet
                if local_results:
                    return {'results': local_results, 'refreshed_auth_cookie': refreshed_auth_cookie, 'refreshed_login_token': refreshed_login_token, 'auth_expired': True}
                return {'results': [], 'refreshed_auth_cookie': refreshed_auth_cookie, 'refreshed_login_token': refreshed_login_token, 'auth_expired': True}

            # Sjekk om responsen er JSON
            content_type = response.headers.get('content-type', '')
            if 'application/json' not in content_type:
                logger.warning(f'[AO-AUTOCOMPLETE] Ikke-JSON respons. Første 500 tegn: {response.text[:500]}')
                return {'results': local_results, 'refreshed_auth_cookie': refreshed_auth_cookie, 'refreshed_login_token': refreshed_login_token}

            ao_results = response.json()

            # Merge: AO-resultater først, deretter lokale som ikke finnes i AO
            ao_ids = {r.get('id') for r in ao_results if r.get('id') is not None}
            _legg_til_koordinater(ao_results, location_db)
            merged = ao_results + [r for r in local_results if r['id'] not in ao_ids]

            return {'results': merged, 'refreshed_auth_cookie': refreshed_auth_cookie, 'refreshed_login_token': refreshed_login_token}
    except Exception as e:
        logger.error(f'[AO-AUTOCOMPLETE] Feil ved henting: {e}')
        # Ved AO-feil, returner lokale resultater
        return {'results': local_results, 'refreshed_auth_cookie': refreshed_auth_cookie, 'refreshed_login_token': refreshed_login_token}



# Sliding expiration cache for AO auth cookie (bruker-id -> (cookie, last_refresh_ts))
_ao_cookie_refresh_cache = {}
_AO_COOKIE_REFRESH_INTERVAL = 300  # 5 minutter (balanse mellom overhead og token-friskhet)

# Lock for trådsikker tilgang til alle cacher (ThreadingHTTPServer)
_cache_lock = threading.Lock()

# Tidligere passordlager. Serveren lagrer IKKE lenger AO-passord:
# fornyelse skjer kun med brukerens logintoken. Stien beholdes bare for å slette den gamle fila.
_CREDENTIALS_PATH = os.environ.get('CREDENTIALS_PATH', '/data/credentials.json')


def _token_hash(login_token: str) -> str:
    return hashlib.sha256(login_token.encode('utf-8')).hexdigest()


def _slett_gammel_passordfil():
    """Slett passordfila fra før passordlagringen ble fjernet. Idempotent.

    Kjøres ved import, så passordene forsvinner fra disken ved første oppstart
    etter deploy, uten et manuelt steg. Logger antall brukere, aldri innhold.
    """
    try:
        if not os.path.exists(_CREDENTIALS_PATH):
            return
        try:
            with open(_CREDENTIALS_PATH, 'r') as f:
                antall = len(json.load(f))
        except (json.JSONDecodeError, TypeError, OSError):
            antall = '?'
        os.remove(_CREDENTIALS_PATH)
        logger.info(f'[CREDENTIALS] Slettet gammel passordfil ({antall} brukere) — passord lagres ikke lenger')
    except Exception as e:
        logger.warning(f'[CREDENTIALS] Kunne ikke slette gammel passordfil: {e}')


_slett_gammel_passordfil()

def _sliding_expiration(auth_cookie: str, user_id: str, login_token: str = None) -> str:
    """Forleng AO-session via sliding expiration (rate-limited).

    Treffer /User/MyPages med eksisterende cookie for å trigge fornyelse.
    Rate-limited til maks 1 gang per 5 minutter per bruker.

    VIKTIG: sender ALDRI `logintoken`/`logintoken_ssl` her, selv om kalleren har dem
    (parameteren beholdes kun for signatur-/logg-konsistens med søsterfunksjonen
    `_is_cookie_expired`). Å sende logintoken SAMMEN MED en utløpt `.ASPXAUTHNO` bruker opp AO sin
    engangs stille-revival-kapasitet for det tokenet — selv når selve sliding-forsøket feiler
    (korrekt oppdaget via /LogOn-redirect under) — slik at det påfølgende, rene
    `_refresh_with_logintoken()`-forsøket i `_full_relogin()` alltid møter et allerede brent
    token og feiler. Dette var den reelle årsaken til at logintoken-revival har hatt ~0 %
    suksessrate i produksjon siden 16.09.2026, uavhengig av URL-fiksen (`/LogOn?ReturnUrl=X`).

    Returns:
        Ny auth-cookie hvis AO fornyet, ellers None.
    """
    now = time.time()
    cache_key = f'{user_id}:{auth_cookie[:16]}'
    with _cache_lock:
        last_entry = _ao_cookie_refresh_cache.get(cache_key)
    if last_entry and now - last_entry[1] < _AO_COOKIE_REFRESH_INTERVAL:
        return None

    try:
        cookies = {'.ASPXAUTHNO': auth_cookie, 'AcceptCookies': '1'}

        with httpx.Client(cookies=cookies) as client:
            response = client.get(
                'https://www.artsobservasjoner.no/User/MyPages',
                headers={'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)'},
                timeout=10,
                follow_redirects=True
            )

            # Finn ny .ASPXAUTHNO fra cookie jar
            new_auth = None
            for cookie in client.cookies.jar:
                if cookie.name == '.ASPXAUTHNO' and cookie.value != auth_cookie:
                    new_auth = cookie.value
                    break

            # Oppdater rate-limit uansett (unngå spam mot AO)
            with _cache_lock:
                _ao_cookie_refresh_cache[cache_key] = (new_auth or auth_cookie, now)

            # VIKTIG: Sjekk /LogOn-redirect FØR new_auth tolkes. Ved utløpt cookie
            # setter AO en logout/anonym .ASPXAUTHNO (forskjellig verdi) som ellers
            # feilaktig ville blitt returnert som en «fornyelse» og hoppet over relogin.
            if '/LogOn' in str(response.url):
                logger.debug('[SLIDING] Cookie utløpt (redirect til /LogOn)')
                return None

            if new_auth:
                logger.info(f'[SLIDING] Fikk ny auth-cookie: {mask_token(new_auth)}')
                return new_auth

            logger.info('[SLIDING] Cookie fortsatt gyldig, ingen fornyelse nødvendig')
            return None
    except Exception as e:
        logger.error(f'[SLIDING] Feil: {e}')
        return None


def login_to_ao(username: str, password: str, bind_token: bool = True, *, diskret: bool = False) -> dict:
    """
    Logger inn på Artsobservasjoner med brukernavn/passord.

    `bind_token` har ingen virkning lenger: serveren lagrer ikke passord
    (korreksjon 9). Parameteren beholdes så eksisterende kallere, blant dem
    meldingsvakten på push-branchen, ikke må endres samtidig.

    `diskret=True` utelater brukernavn og sesjonsdata fra overføringsloggen.

    Returnerer dict med:
    - authCookie: .ASPXAUTHNO cookie-verdi
    - loginToken: logintoken for "husk meg" (varer 1 år)
    - userId: bruker-ID

    Raises:
        ValueError: Ved ugyldig brukernavn/passord eller andre feil
    """
    if not diskret:
        logger.info(f'[AO-LOGIN] Starter innlogging for bruker: {username}')

    # Steg 1: Hent login-siden for CSRF-token
    with httpx.Client() as client:
        response = client.get(
            'https://www.artsobservasjoner.no/LogOn',
            headers={'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)'},
            timeout=15,
            follow_redirects=True
        )
        response.raise_for_status()
        login_html = response.text

        # Ekstraher __RequestVerificationToken fra HTML-form
        token_match = re.search(
            r'name="__RequestVerificationToken"[^>]*value="([^"]*)"',
            login_html
        )
        if not token_match:
            raise ValueError('Kunne ikke hente CSRF-token fra login-side')

        form_token = token_match.group(1)

        # Hent cookie-token fra response cookies
        cookie_token = response.cookies.get('__RequestVerificationToken', '')

        logger.debug('[AO-LOGIN] Hentet CSRF-tokens, sender innlogging...')

        # Steg 2: POST login med credentials
        post_data = {
            '__RequestVerificationToken': form_token,
            'AuthenticationViewModel.UserName': username,
            'AuthenticationViewModel.Password': password,
            'AuthenticationViewModel.RememberMe': 'true'
        }

        auth_response = client.post(
            'https://www.artsobservasjoner.no/LogOn',
            headers={
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)'
            },
            cookies={'__RequestVerificationToken': cookie_token},
            data=post_data,
            timeout=15,
            follow_redirects=False  # Ikke følg redirect automatisk, vi må sjekke det
        )
        if auth_response.status_code in AO2_DRIFTSFEIL:
            auth_response.raise_for_status()

        # Parse cookies fra response (sjekk både auth_response og client jar)
        auth_cookie = auth_response.cookies.get('.ASPXAUTHNO') or client.cookies.get('.ASPXAUTHNO')
        login_token = auth_response.cookies.get('logintoken') or client.cookies.get('logintoken')
        user_id = None
        if login_token and ':' in login_token:
            user_id = login_token.split(':')[0]

        # Sjekk om innloggingen lyktes (auth-cookie mottatt og gyldig redirect)
        location = auth_response.headers.get('location', '')
        is_redirect_to_logon = bool(location and '/logon' in location.lower())

        if not auth_cookie or is_redirect_to_logon or auth_response.status_code not in (302, 303):
            # Innlogging feilet - forsøk å hente presis feilmelding fra valideringsoppsummeringen i HTML
            val_match = re.search(
                r'class="validation-summary-errors"[^>]*>.*?<ul>(.*?)</ul>',
                auth_response.text,
                re.DOTALL
            )
            feil_tekst = None
            if val_match:
                li_matches = re.findall(r'<li>(.*?)</li>', val_match.group(1), re.DOTALL)
                if li_matches:
                    feil_tekst = re.sub(r'<[^>]+>', '', li_matches[0]).strip()

            if feil_tekst:
                raise ValueError(feil_tekst)

            lower_text = auth_response.text.lower()
            if any(term in lower_text for term in [
                'feil epost', 'feil brukernavn', 'feil passord',
                'innlogging mislyktes', 'ugyldig brukernavn', 'ugyldig passord'
            ]):
                raise ValueError('Feil epost, brukernavn eller passord')

            if is_redirect_to_logon:
                raise ValueError('Feil epost, brukernavn eller passord')

            raise ValueError('Innlogging feilet - kontroller brukernavn og passord')

        if not login_token:
            raise ValueError('Innlogging feilet - ingen logintoken mottatt (husk å krysse av "Husk meg")')

        if not diskret:
            logger.info(f'[AO-LOGIN] Innlogging vellykket! user_id={user_id}, auth_cookie={mask_token(auth_cookie)}')

        return {
            'authCookie': auth_cookie,
            'loginToken': login_token,
            'userId': user_id
        }


def _refresh_with_logintoken(login_token: str, user_id: str) -> tuple:
    """Gjenoppretter .ASPXAUTHNO via logintoken (AO sin "husk meg"-auto-login).

    VIKTIG — mekanisme:
    - Må treffe `/LogOn?ReturnUrl=<beskyttet-side>` — IKKE bar forside «/». Husk-meg-logikken
      trigges av redirecten til selve innloggingssiden med en ReturnUrl, ikke av et vilkårlig
      GET mot en anonym side. (Tidligere antatt at beskyttede sider «kortslo» revival — det var
      feil konklusjon; poenget er å FØLGE redirect-kjeden helt, ikke unngå den.)
      Bevist empirisk i ekte nettlesersesjon (Chrome, 2026-09-16): en beskyttet side redirectet
      til nettopp `/LogOn?ReturnUrl=...`, og sesjonen ble gjenopprettet stille der — ingen
      innloggingsskjema vist, ingen passord sendt.
    - `logintoken_ssl=1` er PÅKREVD.
    - Ingen .ASPXAUTHNO må sendes: en gammel/død cookie kortslutter auto-login.

    logintoken har ~1 års levetid, så dette gir langvarig sesjon uten passord. Men AO gir et
    enkelt logintoken nøyaktig ÉN vellykket stille revival — derfor fanges et eventuelt NYTT, rotert
    logintoken her opp og returneres, slik at klienten kan oppdatere sin lagrede kopi og
    dermed ha en gyldig billett til NESTE gang sesjonen utløper. Uten dette ville hver enhet
    fått nøyaktig én gratis fornyelse i hele sin levetid, og falt tilbake til passord for alltid.
    Cookies settes på CLIENT-nivå for å videresendes ved redirects.

    Returns:
        Tuple (ny_auth_cookie_eller_None, nytt_logintoken_eller_None). Det roterte
        logintokenet kan være satt selv om revival feiler (se cookie_jar-sjekken
        under) — begge kan derfor være uavhengige av hverandre.
    """
    if not login_token:
        return None, None

    logger.debug(f'[LOGINTOKEN-REFRESH] Prøver husk-meg-revival med logintoken: {mask_token(login_token)}')

    try:
        # Kun logintoken + logintoken_ssl, INGEN .ASPXAUTHNO (den ville blokkert revival)
        with httpx.Client(cookies={
            'logintoken': login_token,
            'logintoken_ssl': '1',
            'AcceptCookies': '1'
        }) as client:
            response = client.get(
                'https://www.artsobservasjoner.no/LogOn?ReturnUrl=%2fUser%2fMyPages',
                headers={'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)'},
                timeout=10,
                follow_redirects=True
            )

            new_login_token = None
            for cookie in client.cookies.jar:
                if cookie.name == 'logintoken' and cookie.value and cookie.value != login_token:
                    new_login_token = cookie.value

            # Revival mislyktes hvis vi fortsatt står på login-siden (ingen redirect skjedde)
            if '/LogOn' in str(response.url):
                _auth_status.avvist = True
                logger.warning(
                    f'[LOGINTOKEN-REFRESH] AO nektet revival for user_id={user_id} '
                    f'— ble værende på {response.url} (status={response.status_code})'
                )
                return None, new_login_token

            for cookie in client.cookies.jar:
                if cookie.name == '.ASPXAUTHNO' and cookie.value:
                    logger.info(
                        f'[LOGINTOKEN-REFRESH] Session gjenopprettet via husk-meg: {mask_token(cookie.value)}'
                        + (f', nytt rotert logintoken: {mask_token(new_login_token)}' if new_login_token else '')
                    )
                    return cookie.value, new_login_token

            # Ingen auth-cookie: AO redirectet oss videre, men satte den ikke.
            # Cookie-navnene viser om AO ignorerte token eller ga noe uventet.
            cookie_names = ', '.join(sorted(c.name for c in client.cookies.jar)) or 'ingen'
            logger.warning(
                f'[LOGINTOKEN-REFRESH] Ingen .ASPXAUTHNO mottatt for user_id={user_id} '
                f'(status={response.status_code}, sluttside={response.url}, cookies: {cookie_names})'
            )
        return None, new_login_token
    except Exception as e:
        logger.error(f'[LOGINTOKEN-REFRESH] Feil: {e}')
        return None, None


# Husker en fornyelse kort, nøklet på hashen av logintokenet som KOM INN + klient-IP.
# (Brukernavnet var med i nøkkelen så lenge serveren hadde passordfallback; uten det
# ville /api/ao-refresh, som ikke sender brukernavn, ikke delt cachen.)
#
# AO godtar et logintoken til nøyaktig én stille revival og roterer det. Kommer
# samme gamle token inn på nytt rett etterpå, avviser AO det. Feltmålt 30.11.2026:
# samme telefon sendte to forespørsler med samme token ett sekund fra hverandre
# (to sideinnlastinger — den første ble forlatt mens svaret med det nye tokenet
# var på vei). Den første fornyelsen lyktes, den andre ble avvist og måtte reddes
# av lagret passord. Uten passordfallbacket ville brukeren blitt logget ut.
# Verifisert mot ekte AO 01.12.2026: brukt token avvises, gjenbruk virker, og
# kjeden av roterte tokens brytes ikke.
#
# Med denne cachen får andre forespørsel det SAMME nye tokenet og samme cookie,
# uten et nytt kall til AO. Avveininger:
# - Et token AO allerede har rotert bort, gir en gyldig sesjon i inntil
#   _FORNYELSE_TTL_SEK til. Derfor kort TTL (feltvinduet var ett sekund), og
#   nøkkelen inkluderer IP-en: samme token fra en annen IP får ingen gjenbruk og
#   oppfører seg som før. Gjelder trafikk via Cloudflare (CF-Connecting-IP); direkte
#   trafikk fra tailnet/LAN ser lik ut (Docker-gatewayen), og regnes som betrodd.
# - Gjenbruk logges med egen tagg, [AUTH-RELOGIN-GJENBRUK], og ikke som
#   [AUTH-RELOGIN-RESULT], slik at RESULT/REQUIRED-tellingen i målingene ikke forskyves.
# - Et mislykket utfall huskes i _FORNYELSE_FEIL_TTL_SEK, slik at forespørsler
#   som ventet i køen ikke prøver AO hver for seg. Bare et EKSPLISITT nei fra AO
#   huskes; et tidsavbrudd eller en nettverksfeil gjør ikke det.
# - Bare hashen lagres, aldri tokenet, og bare i minnet.
_FORNYELSE_TTL_SEK = 60
_FORNYELSE_FEIL_TTL_SEK = 15
_fornyelser: dict = {}  # nøkkel -> (utløper_ts, auth_cookie, nytt_logintoken)
_fornyelse_lock = threading.Lock()
# Én lås per nøkkel som er i bruk akkurat nå, så SAMTIDIGE forespørsler med samme
# token venter på hverandre. Ryddes når siste venter er ferdig; ulike tokens
# blokkerer aldri hverandre.
_fornyelse_aktive: dict = {}  # nøkkel -> [Lock, antall_brukere]
# Per tråd (= per forespørsel i ThreadingHTTPServer): `avvist` settes når AO
# eksplisitt nektet revival (ble på /LogOn), til forskjell fra tidsavbrudd og
# nettverksfeil. Bare et eksplisitt nei huskes i feil-TTL-en. `fornyelse_feilet`
# settes av _ensure_auth, så kallere som get_ao_rarity kan svare needsLogin.
_auth_status = threading.local()


def _naa() -> float:
    return time.time()


def _hent_husket_fornyelse(nokkel: str):
    with _fornyelse_lock:
        treff = _fornyelser.get(nokkel)
        if treff and treff[0] > _naa():
            return treff[1], treff[2]
        _fornyelser.pop(nokkel, None)
        return None


def _husk_fornyelse(nokkel: str, auth_cookie, nytt_token):
    naa = _naa()
    ttl = _FORNYELSE_TTL_SEK if auth_cookie else _FORNYELSE_FEIL_TTL_SEK
    with _fornyelse_lock:
        for k in [k for k, v in _fornyelser.items() if v[0] <= naa]:
            del _fornyelser[k]
        _fornyelser[nokkel] = (naa + ttl, auth_cookie, nytt_token)


def _full_relogin(user_id: str, login_token: str = None, username: str = None, client_ip: str = None) -> tuple:
    """Fornyer session, men gjenbruker en fornyelse som nettopp er gjort for samme token.

    Se `_fornyelser` over for hvorfor. Uten logintoken er det ingenting å nøkle på,
    og fornyelsen gjøres som før.
    """
    _auth_status.avvist = False
    if not login_token:
        return _full_relogin_uten_cache(user_id, login_token, username, client_ip)

    nokkel = _token_hash(f'{login_token}|{client_ip or ""}')
    with _fornyelse_lock:
        aktiv = _fornyelse_aktive.setdefault(nokkel, [threading.Lock(), 0])
        aktiv[1] += 1
    try:
        with aktiv[0]:
            husket = _hent_husket_fornyelse(nokkel)
            if husket:
                # Feil huskes bare ved eksplisitt nei fra AO, så et husket feil-treff er avvist
                _auth_status.avvist = not husket[0]
                if husket[0]:
                    logger.info(
                        f'[AUTH-RELOGIN-GJENBRUK] Gjenbrukte fornyelse for samme logintoken (user_id={user_id}, '
                        f'ip={client_ip}, logintoken={mask_token(login_token)}, nytt logintoken: {mask_token(husket[1])})'
                    )
                else:
                    logger.warning(
                        f'[AUTH-RELOGIN-GJENBRUK] Gjenbrukte avvist fornyelse for samme logintoken, prøvde ikke AO '
                        f'igjen (user_id={user_id}, ip={client_ip}, logintoken={mask_token(login_token)})'
                    )
                return husket
            _auth_status.avvist = False
            resultat = _full_relogin_uten_cache(user_id, login_token, username, client_ip)
            if resultat[0] or getattr(_auth_status, 'avvist', False):
                _husk_fornyelse(nokkel, *resultat)
            return resultat
    finally:
        with _fornyelse_lock:
            aktiv[1] -= 1
            if aktiv[1] == 0:
                _fornyelse_aktive.pop(nokkel, None)


def _full_relogin_uten_cache(user_id: str, login_token: str = None, username: str = None, client_ip: str = None) -> tuple:
    """Fornyer session med brukerens logintoken. Ingen passordfallback (korreksjon 9).

    `username` brukes ikke her lenger, men er med i signaturen (og i nøkkelen til
    `_fornyelser`). `client_ip` logges på relogin-linjene (korreksjon 4).

    Returns:
        Tuple (ny_auth_cookie_eller_None, nytt_logintoken_eller_None). Ved vellykket
        stille revival roterer AO tokenet (korreksjon 6); klienten lagrer det nye,
        slik at neste utløp igjen kan fornyes.
    """
    # Denne funksjonen kalles KUN når sliding expiration feilet (cookie utløpt).
    # mask_token er deterministisk, så "token inn" her kan sammenlignes mot et
    # "nytt logintoken"/rotert-token logget tidligere for samme bruker — se
    # docs/ao-token-autentisering.md korreksjon 7.
    logger.info(
        f'[AUTH-RELOGIN-REQUIRED] Sliding expiration feilet for user_id={user_id} '
        f'(ip={client_ip}, logintoken={mask_token(login_token)}), må logge inn på nytt'
    )

    rotated_login_token = None
    if login_token:
        new_cookie, rotated_login_token = _refresh_with_logintoken(login_token, user_id)
        if new_cookie:
            logger.info(f'[AUTH-RELOGIN-RESULT] Logintoken-refresh vellykket for user_id={user_id} (ip={client_ip})')
            return new_cookie, rotated_login_token
    else:
        # Uten token er revival umulig — skiller «AO nektet» fra «token kom aldri fram»
        logger.warning(f'[LOGINTOKEN-REFRESH] Hoppet over for user_id={user_id} (ip={client_ip}) — klienten sendte ingen logintoken')

    # Ingen passordfallback lenger (korreksjon 9): uten et token AO godtar, må
    # brukeren logge inn selv. Teksten «bruker må logge inn manuelt» brukes i målingene.
    logger.warning(
        f'[AUTH-RELOGIN-RESULT] Fornyelse mislyktes for user_id={user_id} (ip={client_ip}, '
        f'logintoken={mask_token(login_token)}) — bruker må logge inn manuelt'
    )
    # Et eventuelt nytt token fra AO sendes likevel videre, så klienten ikke beholder
    # et token AO har rotert bort.
    return None, rotated_login_token


# Artskart2 nyttar andre TaxonGroupId-nummer enn AO sin speciesGroupId
# (t.d. Pattedyr er 51 i Artskart2, men 11 i AO). Berre grupper med stadfesta
# kopling får nytta Artskart2-reserven, så me aldri lek artar frå andre grupper.
_AO_TIL_ARTSKART_GRUPPE = {
    '8': 8,    # Fuglar
    '11': 51,  # Pattedyr
}

_NORGESLISTEN_JSON_PATH = (
    Path(__file__).resolve().parent.parent / 'public' / 'data' / 'norske_arter.json'
)


def _rens_vitskapleg_namn(raa: str) -> str:
    """Fjern HTML-taggar og normaliser mellomrom i vitskapleg namn."""
    if not raa:
        return ''
    utan_html = re.sub(r'<[^>]+>', ' ', str(raa))
    return re.sub(r'\s+', ' ', utan_html).strip().lower()


@lru_cache(maxsize=1)
def _hent_norgeslisten_kviteliste():
    """Last inn tillatne takson-ID-ar og vitskaplege namn frå Norgeslista (norske_arter.json).

    Brukt som streng sikkerheitsfilter for fuglesøk (`speciesGroup='8'`) i backend,
    slik at /api/species aldri slepper gjennom artar utanfor Norgeslista.
    """
    tillatne_idar = set()
    tillatne_artar_latin = set()
    tillatne_underartar_latin = set()
    try:
        entries = json.loads(_NORGESLISTEN_JSON_PATH.read_text(encoding='utf-8'))
    except Exception as exc:
        logger.warning(f'[NORGESLISTEN] Kunne ikkje lesa {_NORGESLISTEN_JSON_PATH}: {exc}')
        return frozenset(), frozenset(), frozenset()

    for entry in entries:
        if not isinstance(entry, dict):
            continue
        for id_felt in ('taxonId', 'id'):
            verdi = entry.get(id_felt)
            if verdi is not None and str(verdi).strip():
                tillatne_idar.add(str(verdi).strip())
        if not entry.get('erGruppe'):
            lat = _rens_vitskapleg_namn(entry.get('latinName') or entry.get('latin') or '')
            if lat:
                tillatne_artar_latin.add(lat)
                ord_liste = lat.split()
                if len(ord_liste) >= 2:
                    tillatne_artar_latin.add(f'{ord_liste[0]} {ord_liste[1]}')
            for sub in entry.get('subspecies') or []:
                if not isinstance(sub, dict):
                    continue
                for id_felt in ('taxonId', 'id'):
                    verdi = sub.get(id_felt)
                    if verdi is not None and str(verdi).strip():
                        tillatne_idar.add(str(verdi).strip())
                sub_lat = _rens_vitskapleg_namn(sub.get('latinName') or '')
                if sub_lat:
                    tillatne_underartar_latin.add(sub_lat)

    return (
        frozenset(tillatne_idar),
        frozenset(tillatne_artar_latin),
        frozenset(tillatne_underartar_latin),
    )


def _filtrer_mot_norgeslisten(results, dont_include_sub='true'):
    """Hald fuglesøktreff strengt til Norgeslista (artar, underartar og grupper i norske_arter.json)."""
    tillatne_idar, tillatne_artar_latin, tillatne_underartar_latin = _hent_norgeslisten_kviteliste()
    if not tillatne_idar and not tillatne_artar_latin:
        return results

    ekskluder_underart = str(dont_include_sub).strip().lower() == 'true'
    filtrert = []
    for item in results:
        if not isinstance(item, dict):
            continue
        sci_raw = item.get('scientificNameHtml') or item.get('scientificName') or ''
        sci_ren = _rens_vitskapleg_namn(sci_raw)
        sci_utan_subsp = re.sub(r'\b(?:subsp|ssp)\.?(?=\s|$)', ' ', sci_ren)
        sci_utan_subsp = re.sub(r'\s+', ' ', sci_utan_subsp).strip()
        er_underart = (
            bool(re.search(r'\b(?:subsp|ssp)\b', sci_ren))
            or ', underarten ' in (item.get('taxonName') or '').lower()
            or (len(sci_utan_subsp.split()) >= 3 and ' var. ' not in sci_ren and ' x ' not in sci_ren)
        )
        if er_underart and ekskluder_underart:
            continue

        tid = str(item.get('taxonId') or '').strip()
        if tid and tid in tillatne_idar:
            filtrert.append(item)
            continue
        if sci_utan_subsp in tillatne_artar_latin:
            filtrert.append(item)
            continue
        if not ekskluder_underart and sci_utan_subsp in tillatne_underartar_latin:
            filtrert.append(item)
            continue
    return filtrert


def _sok_artskart2_reserve(search_term, gruppe_id, dont_include_sub='true'):
    """Reserve-artssøk mot Artskart2 når AO2 /Taxon/PickerSearch feilar.

    Artskart2 manglar gruppefilter i API-kallet og returnerer taksa frå alle
    rike og utanfor Noreg. Me filtrerer difor strengt på stadfesta
    TaxonGroupId, ExistsInCountry == True, gyldig artsnivå og underart-flagg.
    """
    forventet_artskart_gruppe = _AO_TIL_ARTSKART_GRUPPE.get(gruppe_id)
    if forventet_artskart_gruppe is None:
        return []

    ekskluder_underart = str(dont_include_sub).strip().lower() == 'true'
    artskart_url = (
        'https://artskart2.artsdatabanken.no/publicapi/api/taxon?'
        + urlencode({'term': search_term.strip(), 'take': 50})
    )
    with httpx.Client() as client:
        n_resp = client.get(
            artskart_url,
            headers={'User-Agent': 'Kryss/1.0 (artssok)', 'Accept': 'application/json'},
            timeout=6,
        )
        n_resp.raise_for_status()
        n_data = n_resp.json()

    if not isinstance(n_data, list) or not n_data:
        return []

    n_results = []
    for item in n_data:
        if not isinstance(item, dict):
            continue
        if item.get('IsDeleted'):
            continue
        if item.get('TaxonGroupId') != forventet_artskart_gruppe:
            continue
        if item.get('ExistsInCountry') is not True:
            continue
        cat = item.get('CategoryValue')
        if cat is not None and cat < 22:
            # Utelat overordna takson (orden, familie, slekt) som ikkje er artar
            continue
        er_underart = bool(item.get('SubSpecies')) or cat == 23
        if er_underart and ekskluder_underart:
            continue
        tid = item.get('ValidScientificNameId') or item.get('TaxonId')
        if not tid:
            continue
        navn = (
            item.get('PrefferedPopularname')
            or item.get('PreferredPopularname')
            or item.get('ValidScientificName')
        )
        sci = item.get('ValidScientificName') or ''
        n_results.append({
            'taxonId': tid,
            'taxonName': navn,
            'scientificNameHtml': f'<i>{sci}</i>' if sci else None,
            'speciesGroupId': gruppe_id,
            'protectionLevelId': None,
            'leaf': not er_underart,
        })
    return n_results


def handle_species_search(search_term, dont_include_sub='true', ao_base_url='https://www.artsobservasjoner.no',
                          species_group='8'):
    """Handter søk etter artar via Artsobservasjoner.no (med strengt filtrert Artskart2 som reserve).

    `species_group` er AO sin artsgruppe-ID. Standard er fuglar ('8'); pattedyr
    sender '11'. AO /Taxon/PickerSearch går først fordi det filtrerer på både
    artsgruppe (`speciesGroup`) og rapporterbare norske artar (`onlyReportable=true`).
    """
    if not search_term.strip():
        return []

    gruppe_id = _normaliser_artsgruppe(species_group)

    # Primærkjelde: AO /Taxon/PickerSearch (streng filtrering på artsgruppe og Noreg)
    query_params = {
        'search': search_term,
        'returnformat': 'html',
        'onlyReportable': 'true',
        'dontIncludeSubSpecies': dont_include_sub,
        'speciesGroup': gruppe_id,
        'language': '4',
    }
    ao_url = ao_base_url + '/Taxon/PickerSearch?' + urlencode(query_params)

    try:
        with httpx.Client() as client:
            resp = client.get(
                ao_url,
                headers={
                    'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)',
                    'Accept': 'text/html, */*; q=0.01',
                    'X-Requested-With': 'XMLHttpRequest',
                    'Referer': 'https://www.artsobservasjoner.no/SubmitSighting/Report',
                },
                timeout=10,
            )
            resp.raise_for_status()
            html = resp.text

        # Finn alle <span class="itemjson">...</span>
        items = re.findall(r'<span class="itemjson">(.*?)</span>', html)
        results = []

        for item in items:
            try:
                data = json.loads(item)
                item_group = data.get('speciesgroupid')
                if item_group is not None and str(item_group).strip() != '' and str(item_group).strip() != gruppe_id:
                    continue
                taxon_name_raw = data.get('taxonname')
                taxon_name = unescape(taxon_name_raw) if taxon_name_raw else None
                scientific_raw = data.get('scientificname')
                scientific_html = unescape(scientific_raw) if scientific_raw else None

                results.append({
                    'taxonId': data.get('taxonid'),
                    'taxonName': taxon_name,
                    'scientificNameHtml': scientific_html,
                    'speciesGroupId': item_group,
                    'protectionLevelId': data.get('protectionlevelid'),
                    'leaf': (data.get('leaf') == 'true'),
                })
            except Exception:
                # Ignorer rader me ikkje klarer å parse
                continue

        if gruppe_id == '8':
            results = _filtrer_mot_norgeslisten(results, dont_include_sub)

        return results
    except Exception as ao_err:
        logger.warning(f'AO-artssøk feila ({ao_err}), prøver filtrert Artskart2-reserve')
        try:
            reserve = _sok_artskart2_reserve(search_term, gruppe_id, dont_include_sub)
            if gruppe_id == '8':
                reserve = _filtrer_mot_norgeslisten(reserve, dont_include_sub)
            if reserve:
                return reserve
        except Exception as reserve_err:
            logger.warning(f'Artskart2-reserve for artssøk feila òg: {reserve_err}')
        logger.error(f'Feil ved henting frå Artsobservasjoner: {ao_err}')
        raise ao_err


def handle_reverse_geocoding(lat, lon, nominatim_base_url):
    """Håndter reverse geokoding via Nominatim."""
    lat_f, lon_f = _gyldig_koordinat(lat, lon)

    nominatim_url = f'{nominatim_base_url}?format=jsonv2&lat={lat_f}&lon={lon_f}&zoom=14&addressdetails=1'

    try:
        with httpx.Client() as client:
            resp = client.get(
                nominatim_url,
                headers={
                    'User-Agent': 'Kryss/1.0 (https://kryss.ifix.no)',
                    'Accept': 'application/json',
                },
                timeout=10,
            )
            resp.raise_for_status()
            body = resp.text

        if not body.strip():
            return None

        data = json.loads(body)
        address = data.get('address', {}) or {}
        
        # Finn kort stedsnavn
        name = (
            address.get('locality') or
            address.get('village') or
            address.get('town') or
            address.get('city') or
            address.get('hamlet') or
            address.get('municipality') or
            address.get('county') or
            data.get('name') or
            data.get('display_name')
        )
        
        return name
    except Exception as e:
        logger.error(f'Feil ved reverse geokoding: {e}')
        raise


# --- Stedsnavn fra Kartverket (navneforslag til nye lokaliteter) -------------
# Kilde: Geonorges stedsnavn-API (Sentralt stedsnavnregister, CC BY 4.0).
# API-et har ingen bbox-søk, bare /punkt med radius (maks 5000 m) og
# treffPerSide (maks 500). Treffene kommer IKKE sortert på avstand, så vi
# sorterer selv. Se docs/stedsnavn-forslag.md.
_STEDSNAVN_HEADERS = {
    'User-Agent': 'Kryss/1.0 (https://kryss.ifix.no)',
    'Accept': 'application/json',
}
_STEDSNAVN_FILTRER = (
    'metadata,navn.meterFraPunkt,navn.navneobjekttype,navn.representasjonspunkt,'
    'navn.stedsnummer,navn.stedstatus,navn.stedsnavn.skrivemåte,'
    'navn.stedsnavn.skrivemåtestatus'
)
# Gatenavn er sjelden et godt lokalitetsnavn og ville ellers toppet lista i
# bebygde strøk (målt ved Revtangen: «Nordsjøvegen» nærmest). Administrative
# navn (fylke, kommune) får avstand til nærmeste grense, så de havner øverst i
# en by uten å si noe om stedet (målt i Bergen sentrum 04.12.2026: «Bergen
# kommune» 181 m, «Vestland fylke» 202 m). Tunneler er aldri et fuglested.
_STEDSNAVN_UTELATT_TYPER = {
    'Adressenavn', 'Kommune', 'Fylke', 'Land', 'Annen administrativ inndeling', 'Tunnel',
}
_STEDSNAVN_MAKS_PER_SIDE = 500
_STEDSNAVN_MAKS_RADIUS_M = 5000


def _stedsnavn_base_url():
    return os.environ.get('STEDSNAVN_URL', 'https://ws.geonorge.no/stedsnavn/v1').rstrip('/')


def _gyldig_koordinat(lat, lon):
    """Parse og valider lat/lon. Kaster ValueError ved ugyldige verdier."""
    try:
        lat_f = float(lat)
        lon_f = float(lon)
    except (TypeError, ValueError):
        raise ValueError('Ugyldig lat/lon')
    if not (math.isfinite(lat_f) and math.isfinite(lon_f)) or not (-90 <= lat_f <= 90) or not (-180 <= lon_f <= 180):
        raise ValueError('Ugyldig lat/lon')
    return lat_f, lon_f


def _normaliser_stedsnavn(item):
    """Gjør ett navn-objekt fra Kartverket om til {id, navn, type, lat, lon[, avstand]}.

    Returnerer None for navn som ikke egner seg som forslag (ikke aktive,
    adressenavn, uten koordinat eller uten skrivemåte).
    """
    if not isinstance(item, dict):
        return None
    if item.get('stedstatus') not in (None, 'aktiv'):
        return None
    type_ = item.get('navneobjekttype') or ''
    if type_ in _STEDSNAVN_UTELATT_TYPER:
        return None
    punkt = item.get('representasjonspunkt') or {}
    try:
        lat = round(float(punkt.get('nord')), 5)
        lon = round(float(punkt.get('øst')), 5)
    except (TypeError, ValueError):
        return None
    skrivemater = [s for s in (item.get('stedsnavn') or []) if isinstance(s, dict) and s.get('skrivemåte')]
    # Historiske skrivemåter er ikke et forslag vi vil gi
    gjeldende = [s for s in skrivemater if s.get('skrivemåtestatus') != 'historisk']
    valgt = (gjeldende or [None])[0]
    if not valgt:
        return None
    ut = {
        'id': item.get('stedsnummer'),
        'navn': str(valgt['skrivemåte']).strip(),
        'type': type_,
        'lat': lat,
        'lon': lon,
    }
    if isinstance(item.get('meterFraPunkt'), (int, float)):
        ut['avstand'] = int(item['meterFraPunkt'])
    return ut


def _hent_stedsnavn_punkt(client, lat, lon, radius, side=1):
    """Ett kall mot /punkt. Returnerer (navn-liste, totaltAntallTreff)."""
    params = {
        'nord': lat, 'ost': lon, 'koordsys': 4258, 'utkoordsys': 4258,
        'radius': int(max(1, min(_STEDSNAVN_MAKS_RADIUS_M, radius))),
        'treffPerSide': _STEDSNAVN_MAKS_PER_SIDE, 'side': side,
        'filtrer': _STEDSNAVN_FILTRER,
    }
    resp = client.get(f'{_stedsnavn_base_url()}/punkt?{urlencode(params)}', headers=_STEDSNAVN_HEADERS, timeout=10)
    resp.raise_for_status()
    data = resp.json() or {}
    navn = data.get('navn') or []
    total = (data.get('metadata') or {}).get('totaltAntallTreff') or len(navn)
    return navn, int(total)


def handle_stedsnavn_naer(lat, lon, maks=10):
    """Nærmeste stedsnavn rundt et punkt, sortert på avstand.

    Kaster ValueError ved ugyldig lat/lon. Feil hos Kartverket gir tom liste
    (ekstern-API-konvensjonen: aldri 500 for en ekstern feil).
    """
    lat_f, lon_f = _gyldig_koordinat(lat, lon)
    try:
        with httpx.Client() as client:
            navn, total = _hent_stedsnavn_punkt(client, lat_f, lon_f, 3000)
            if total > _STEDSNAVN_MAKS_PER_SIDE:
                # Tett område: sida over er et tilfeldig utvalg (ikke sortert),
                # så nærmeste navn kan mangle. Mindre radius får alt med.
                navn, _ = _hent_stedsnavn_punkt(client, lat_f, lon_f, 750)
    except Exception as e:
        logger.warning(f'Feil ved henting av stedsnavn fra Kartverket: {e}')
        return []

    resultat = [n for n in (_normaliser_stedsnavn(x) for x in navn) if n]
    resultat.sort(key=lambda n: n.get('avstand', 10 ** 9))
    sett, unike = set(), []
    for n in resultat:
        if n['navn'] in sett:
            continue
        sett.add(n['navn'])
        unike.append(n)
        if len(unike) >= maks:
            break
    return unike



def _epsg3857_to_wgs84(x, y):
    """Konverter Web Mercator (EPSG:3857) til WGS84 (lat, lon)."""
    R = 6378137.0
    lon = math.degrees(x / R)
    lat = math.degrees(2 * math.atan(math.exp(y / R)) - math.pi / 2)
    return round(lat, 6), round(lon, 6)


def handle_ao_private_sites(auth_cookie: str, ao_base_url: str = 'https://www.artsobservasjoner.no', login_token: str = None, user_id: str = None, username: str = None, client_ip: str = None) -> tuple:
    """
    Hent alle brukerens private lokasjoner via BindUserSitesGrid.

    Returnerer tuple: (sites, refreshed_auth_cookie, refreshed_login_token, auth_failed)
    hvor sites er liste med dicts: { id, name, lat, lon, acc },
    refreshed_auth_cookie er ny .ASPXAUTHNO hvis sesjonen ble fornyet (ellers None),
    refreshed_login_token er et eventuelt NYTT, rotert logintoken (ellers None, se
    docs/ao-token-autentisering.md korreksjon 6), og auth_failed sier om den tomme
    lista skyldes en død sesjon. Koordinater er konvertert fra EPSG:3857 til WGS84.

    **`auth_failed` finnes fordi en tom liste ellers er tvetydig**: den betyr
    enten «brukeren har ingen private lokaliteter» eller «sesjonen er død».
    Klienten cacher svaret i 24 timer, så uten skillet låste en død sesjon
    brukeren ut av sine EGNE lokaliteter i et helt døgn — også etter at hun
    hadde logget inn på nytt (feltfunn på staging 09.11.2026). Samme regel som
    bbox-cachen i api.js har hatt hele tiden: degraderte svar caches aldri.
    Samme form som søsterfunksjonen handle_ao_sites_search.

    BindUserSitesGrid er et Kendo-grid-endepunkt som krever X-Requested-With: XMLHttpRequest.

    Med user_id + login_token sikres gyldig sesjon (sliding → logintoken-revival)
    FØR kallet, slik at en utløpt .ASPXAUTHNO ikke gir tom liste.
    """
    # Sørg for gyldig auth (sliding expiration → logintoken)
    refreshed_auth_cookie = None
    refreshed_login_token = None
    if user_id and login_token:
        auth_cookie, refreshed_auth_cookie, refreshed_login_token = _ensure_auth(auth_cookie, user_id, login_token, username=username, client_ip=client_ip)

    url_grid = f'{ao_base_url}/Site/BindUserSitesGrid?UserSitesGrid-size=500'
    seed_cookies = {'.ASPXAUTHNO': auth_cookie, 'AcceptCookies': '1'}
    if login_token:
        seed_cookies['logintoken'] = login_token

    headers = {
        'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)',
        'Accept': 'application/json',
    }

    with httpx.Client(cookies=seed_cookies, follow_redirects=True) as client:
        response = client.post(
            url_grid,
            headers={
                **headers,
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-Requested-With': 'XMLHttpRequest',
            },
            content=b'page=1&size=500',
            timeout=15,
        )
        response.raise_for_status()
        resp_url = str(getattr(response, 'url', '') or '')
        if '/LogOn' in resp_url:
            logger.warning('[AO-PRIVATE-SITES] Ble sendt til /LogOn — sesjon er utløpt')
            return [], refreshed_auth_cookie, refreshed_login_token, True
        try:
            data = response.json()
        except ValueError:
            logger.warning('[AO-PRIVATE-SITES] Fikk ikke-JSON svar fra AO — sesjon er trolig utløpt')
            return [], refreshed_auth_cookie, refreshed_login_token, True

    sites = []
    for item in data.get('data', []):
        site_id = item.get('SiteId')
        name = item.get('Name')
        x = item.get('SiteXCoord')
        y = item.get('SiteYCoord')
        acc = item.get('Accuracy')
        if not (site_id and name and x and y):
            continue
        lat, lon = _epsg3857_to_wgs84(x, y)
        sites.append({'id': site_id, 'name': name, 'lat': lat, 'lon': lon, 'acc': acc})

    logger.info(f'[AO-PRIVATE-SITES] Hentet {len(sites)} private lokasjoner')
    return sites, refreshed_auth_cookie, refreshed_login_token, False


def _wgs84_to_mercator(lat, lon):
    """Konverter WGS84 (lat, lon) til Web Mercator (EPSG:3857)."""
    x = lon * 20037508.34 / 180
    y = math.log(math.tan((90 + lat) * math.pi / 360)) / (math.pi / 180)
    y = y * 20037508.34 / 180
    return x, y


def _compute_bbox(lat, lon, size_m):
    """Beregn geografisk bounding box i WGS84.

    Boksen strekker seg size_m meter i hver kardinalretning slik at den
    omsluttes den haversine-sirkelen search_nearby() bruker (radius=size_m).
    """
    half_m = max(size_m, 1.0)
    meters_per_deg_lat = 111_320.0
    meters_per_deg_lon = meters_per_deg_lat * math.cos(math.radians(lat)) or 1.0

    d_lat = half_m / meters_per_deg_lat
    d_lon = half_m / meters_per_deg_lon

    return {
        'min_x': lon - d_lon, 'max_x': lon + d_lon,
        'min_y': lat - d_lat, 'max_y': lat + d_lat,
    }


def _ensure_auth(ao_auth, ao_user_id, login_token, username=None, client_ip=None):
    """Sørg for at auth-cookie er gyldig.

    Strategi (én HTTP-request i normaltilfelle):
    1. Sliding expiration — forleng eksisterende session (rate-limited)
    2. Hvis cookie utløpt — fornyelse med logintoken (ingen passordfallback,
       se korreksjon 9)

    Returns:
        tuple: (ao_auth, refreshed_auth_cookie_or_None, refreshed_login_token_or_None).
        Det tredje elementet er et eventuelt NYTT, rotert logintoken fra en vellykket
        full relogin (se `_full_relogin` og docs/ao-token-autentisering.md korreksjon 6)
        — aldri satt av sliding expiration, som ikke rører logintoken.
    """
    _auth_status.fornyelse_feilet = False
    if not ao_user_id:
        return ao_auth, None, None

    refreshed = None

    # Steg 1: Sliding expiration (forlenger gyldig session)
    if ao_auth:
        new_cookie = _sliding_expiration(ao_auth, ao_user_id, login_token)
        if new_cookie:
            return new_cookie, new_cookie, None

    # Steg 2: Hvis ingen auth eller sliding feilet, prøv full relogin
    if not ao_auth or _is_cookie_expired(ao_auth, ao_user_id, login_token):
        new_cookie, refreshed_login_token = _full_relogin(ao_user_id, login_token, username=username, client_ip=client_ip)
        if new_cookie:
            return new_cookie, new_cookie, refreshed_login_token
        # Bare et eksplisitt nei fra AO betyr «logg inn på nytt». Et tidsavbrudd skal
        # ikke sende klienten til full passordinnlogging.
        _auth_status.fornyelse_feilet = getattr(_auth_status, 'avvist', False)
        return ao_auth, refreshed, refreshed_login_token

    return ao_auth, refreshed, None


def _is_cookie_expired(auth_cookie, user_id, login_token):
    """Sjekk om auth-cookie er utløpt ved å probe MyPages.

    VIKTIG: sender ALDRI `logintoken`/`logintoken_ssl` her — samme begrunnelse som i
    `_sliding_expiration()` rett over (docs/ao-token-autentisering.md korreksjon 5).
    `login_token`-parameteren beholdes kun for kallsted-/signatur-konsistens.
    """
    try:
        cookies = {'.ASPXAUTHNO': auth_cookie, 'AcceptCookies': '1'}

        with httpx.Client(cookies=cookies) as client:
            response = client.get(
                'https://www.artsobservasjoner.no/User/MyPages',
                headers={'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)'},
                timeout=10,
                follow_redirects=True
            )
            # Redirect til /LogOn = utløpt
            return '/LogOn' in str(response.url)
    except Exception:
        return True  # Anta utløpt ved feil


_GET_SITES_GEOJSON_COOLDOWN_SEC = 60.0
_GET_SITES_GEOJSON_MAX_COOLDOWN_SEC = 300.0
_get_sites_geojson_lock = threading.Lock()
_get_sites_geojson_cooldown_until = 0.0
_get_sites_geojson_fail_count = 0


def _reset_get_sites_geojson_cooldown():
    """Nullstill avkjølingsstatus for GetSitesGeoJson (brukt av testar)."""
    global _get_sites_geojson_cooldown_until, _get_sites_geojson_fail_count
    with _get_sites_geojson_lock:
        _get_sites_geojson_cooldown_until = 0.0
        _get_sites_geojson_fail_count = 0


def _er_get_sites_geojson_i_avkjoling():
    with _get_sites_geojson_lock:
        return time.monotonic() < _get_sites_geojson_cooldown_until


def _registrer_get_sites_geojson_feil():
    """Set eksponentiell avkjøling (60s -> 120s -> 240s -> 300s) ved AO-feil."""
    global _get_sites_geojson_cooldown_until, _get_sites_geojson_fail_count
    with _get_sites_geojson_lock:
        _get_sites_geojson_fail_count += 1
        pause = min(
            _GET_SITES_GEOJSON_COOLDOWN_SEC * (2 ** (_get_sites_geojson_fail_count - 1)),
            _GET_SITES_GEOJSON_MAX_COOLDOWN_SEC,
        )
        _get_sites_geojson_cooldown_until = time.monotonic() + pause
        return pause


def _registrer_get_sites_geojson_suksess():
    global _get_sites_geojson_cooldown_until, _get_sites_geojson_fail_count
    with _get_sites_geojson_lock:
        _get_sites_geojson_cooldown_until = 0.0
        _get_sites_geojson_fail_count = 0


def _fetch_private_site_ids(lat, lon, size_m, ao_login, ao_auth, ao_user_id, refreshed_auth_cookie):
    """Hent brukerens private site-IDer via GetSitesGeoJson.

    Returns:
        tuple: (my_site_ids: set, refreshed_auth_cookie, auth_failed: bool)
    """
    my_site_ids = set()
    auth_failed = False

    if not (ao_login and ao_auth and ao_user_id):
        return my_site_ids, refreshed_auth_cookie, auth_failed

    if _er_get_sites_geojson_i_avkjoling():
        logger.debug('GetSitesGeoJson: hoppar over kall (avkjøling etter tidlegare AO-feil)')
        return my_site_ids, refreshed_auth_cookie, auth_failed

    try:
        # Normaliser AO_AUTH_COOKIE verdi
        auth_val = ao_auth
        if auth_val.startswith('.ASPXAUTHNO='):
            auth_val = auth_val.split('=', 1)[1]

        # Hent CSRF token fra AO
        csrf_cookie_token = None
        try:
            _, csrf_cookie_token, refreshed = fetch_csrf_tokens(ao_login, auth_val)
            logger.debug(f'GetSitesGeoJson: Hentet CSRF token: {mask_token(csrf_cookie_token)}')
            if refreshed:
                auth_val = refreshed
                refreshed_auth_cookie = refreshed
        except Exception as csrf_err:
            logger.debug(f'GetSitesGeoJson: Kunne ikke hente CSRF token: {csrf_err}')

        # Konverter til Web Mercator bbox
        # Mercator-skalaen ved lat φ er 1/cos(φ) — uten korreksjon dekker bbox bare ~cos(φ) × ønsket radius
        center_x, center_y = _wgs84_to_mercator(lat, lon)
        mercator_scale = 1.0 / math.cos(math.radians(lat))
        half_size = max(size_m, 100) * mercator_scale
        bbox_str = f'{int(center_x - half_size)},{int(center_y - half_size)},{int(center_x + half_size)},{int(center_y + half_size)}'

        cookies_dict = {'AcceptCookies': '1', '.ASPXAUTHNO': auth_val, 'logintoken': ao_login}
        if csrf_cookie_token:
            cookies_dict['__RequestVerificationToken'] = csrf_cookie_token

        post_data = {
            'zoomLevel': 16, 'bbox': bbox_str, 'userId': int(ao_user_id),
            'coordSyst': 0, 'speciesGroupId': '0', 'taxonId': None
        }

        logger.debug(f'GetSitesGeoJson POST bbox: {bbox_str}')

        geojson_data = None
        with httpx.Client() as client:
            response = client.post(
                'https://www.artsobservasjoner.no/Map/GetSitesGeoJson',
                headers={
                    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:147.0) Gecko/20100101 Firefox/147.0',
                    'Accept': '*/*',
                    'Content-Type': 'application/json; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    'Origin': 'https://www.artsobservasjoner.no',
                    'Referer': 'https://www.artsobservasjoner.no/SubmitSighting/Report'
                },
                cookies=cookies_dict, json=post_data, timeout=15, follow_redirects=True
            )
            response.raise_for_status()
            _registrer_get_sites_geojson_suksess()

            if not refreshed_auth_cookie and '.ASPXAUTHNO' in response.cookies:
                refreshed_auth_cookie = response.cookies['.ASPXAUTHNO']

            body = response.text
            if body.strip().startswith('<!DOCTYPE') or body.strip().startswith('<html'):
                logger.warning('GetSitesGeoJson: Fikk HTML i stedet for JSON - auth ugyldig')
                auth_failed = True
            else:
                geojson_data = response.json() if body else None

        # Ekstraher private site-IDer fra GeoJSON
        if isinstance(geojson_data, dict):
            for layer_key in ('points', 'polygons'):
                layer = geojson_data.get(layer_key, {})
                if isinstance(layer, dict):
                    for feature in layer.get('features', []):
                        props = feature.get('properties', {})
                        site_id = props.get('siteId') or props.get('id') or feature.get('id')
                        if props.get('isPrivate') and site_id is not None:
                            my_site_ids.add(int(site_id))

        logger.debug(f'GetSitesGeoJson: fant {len(my_site_ids)} private site-IDs')
    except httpx.HTTPStatusError as geojs_err:
        status_code = geojs_err.response.status_code if geojs_err.response is not None else 0
        if status_code >= 500 or status_code == 429:
            pause = _registrer_get_sites_geojson_feil()
            if status_code >= 500:
                from src import ao_status as _ao_status
                _ao_status.marker_ao2_nede(status_code)
            logger.warning(f'GetSitesGeoJson feila ({status_code}); set avkjøling i {int(pause)} s')
        else:
            logger.warning(f'GetSitesGeoJson feilet: {geojs_err}')
    except httpx.RequestError as geojs_err:
        pause = _registrer_get_sites_geojson_feil()
        from src import ao_status as _ao_status
        _ao_status.marker_ao2_nede(type(geojs_err).__name__)
        logger.warning(f'GetSitesGeoJson nettverksfeil ({geojs_err}); set avkjøling i {int(pause)} s')
    except Exception as geojs_err:
        logger.warning(f'GetSitesGeoJson feilet: {geojs_err}')

    return my_site_ids, refreshed_auth_cookie, auth_failed


_PUBLIC_SITES_MAX = 1000          # AOs tak per ByBoundingBox-kall
_PUBLIC_SITES_MAX_SPLIT_DEPTH = 3  # opptil 4^3 = 64 delkall i verste fall
# Faste valideringsgrenser i AO3 /core/Sites/ByBoundingBox (returnerer HTTP 400 utanfor):
# MinX >= -13, MaxX <= 35, MinY >= 53, MaxY <= 85.
_AO_BBOX_MIN_X = -13.0
_AO_BBOX_MAX_X = 35.0
_AO_BBOX_MIN_Y = 53.0
_AO_BBOX_MAX_Y = 85.0


def _clamp_ao_bbox(bbox):
    """Klamp bounding box til AO3 sitt gyldige dekningsområde, eller None utan overlapp."""
    min_x = max(float(bbox['min_x']), _AO_BBOX_MIN_X)
    max_x = min(float(bbox['max_x']), _AO_BBOX_MAX_X)
    min_y = max(float(bbox['min_y']), _AO_BBOX_MIN_Y)
    max_y = min(float(bbox['max_y']), _AO_BBOX_MAX_Y)
    if min_x >= max_x or min_y >= max_y:
        return None
    return {'min_x': min_x, 'max_x': max_x, 'min_y': min_y, 'max_y': max_y}


def _is_ao_bbox_too_large_error(exc):
    """Sjekk om ein HTTP 400 frå AO3 ByBoundingBox skuldast for stort utsnitt."""
    resp = getattr(exc, 'response', None)
    if resp is None or getattr(resp, 'status_code', None) != 400:
        return False
    body = (getattr(resp, 'text', None) or '').lower()
    return 'boundingbox' in body.replace(' ', '') and 'large' in body


def _site_raw_id(item):
    if not isinstance(item, dict):
        return None
    return item.get('id') or item.get('Id') or item.get('siteId')


def _fetch_public_sites(bbox, ao_mobile_base_url, _depth=0):
    """Hent offentlige lokasjoner via ByBoundingBox API.

    AO returnerer maks 1000 lokasjoner per kall og kutter resten stille. Når taket nås
    (eller AO3 svarer 400 fordi utsnittet er for stort) deles boksen i fire og hver del
    hentes for seg (dedupliseres på id), slik at tette områder ikke mister lokaliteter —
    viktig ved nedlasting av hele offline-rektangler.

    Utsnitt utanfor AO3 sine faste grenser (lon -13..35, lat 53..85) blir klampa eller
    hoppa over direkte utan unødvendige 400-kall mot AO3.

    Returns:
        list: Rå site-dicts fra API-et
    """
    clamped = _clamp_ao_bbox(bbox)
    if clamped is None:
        logger.debug(
            'AO-sites: utsnitt utanfor AO3 sitt dekningsområde (lon %.3f..%.3f, lat %.3f..%.3f), hoppar over kall',
            float(bbox['min_x']), float(bbox['max_x']), float(bbox['min_y']), float(bbox['max_y']),
        )
        return []
    bbox = clamped

    raw = []
    should_split = False
    try:
        raw = _fetch_public_sites_once(bbox, ao_mobile_base_url)
        should_split = len(raw) >= _PUBLIC_SITES_MAX
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 400:
            if _is_ao_bbox_too_large_error(e) and _depth < _PUBLIC_SITES_MAX_SPLIT_DEPTH:
                should_split = True
            else:
                logger.debug(f'AO-sites: AO3 avviste utsnittet med HTTP 400 (returnerer tom liste): {e}')
                return []
        else:
            raise

    if not should_split or _depth >= _PUBLIC_SITES_MAX_SPLIT_DEPTH:
        return raw

    mid_x = (bbox['min_x'] + bbox['max_x']) / 2.0
    mid_y = (bbox['min_y'] + bbox['max_y']) / 2.0
    quadrants = [
        {'min_x': bbox['min_x'], 'max_x': mid_x, 'min_y': bbox['min_y'], 'max_y': mid_y},
        {'min_x': mid_x, 'max_x': bbox['max_x'], 'min_y': bbox['min_y'], 'max_y': mid_y},
        {'min_x': bbox['min_x'], 'max_x': mid_x, 'min_y': mid_y, 'max_y': bbox['max_y']},
        {'min_x': mid_x, 'max_x': bbox['max_x'], 'min_y': mid_y, 'max_y': bbox['max_y']},
    ]
    merged = {}
    extra = []
    for quad in quadrants:
        try:
            part = _fetch_public_sites(quad, ao_mobile_base_url, _depth + 1)
        except Exception as e:
            logger.warning(f'AO-sites: delkall feilet ({e}), bruker det som er hentet')
            continue
        for item in part:
            sid = _site_raw_id(item)
            if sid is None:
                extra.append(item)
            else:
                merged[sid] = item
    # Behold det første kallet som reserve dersom alle delkall feilet
    for item in raw:
        sid = _site_raw_id(item)
        if sid is not None:
            merged.setdefault(sid, item)
    return list(merged.values()) + extra


def _fetch_public_sites_once(bbox, ao_mobile_base_url):
    """Ett enkelt ByBoundingBox-kall (maks 1000 lokasjoner)."""
    query_params = {
        'maxSites': str(_PUBLIC_SITES_MAX),
        'minX': f'{bbox["min_x"]:.6f}', 'minY': f'{bbox["min_y"]:.6f}',
        'maxX': f'{bbox["max_x"]:.6f}', 'maxY': f'{bbox["max_y"]:.6f}',
        'includePublicSites': 'true',
    }

    ao_sites_url = ao_mobile_base_url + '/core/Sites/ByBoundingBox?' + urlencode(query_params)

    with httpx.Client() as client:
        resp = client.get(
            ao_sites_url,
            headers={
                'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)',
                'Accept': 'application/json, text/plain, */*',
                'Accept-Encoding': 'identity',
                'X-CSRF': '1',
                'Referer': 'https://mobil.artsobservasjoner.no/contribute/submit-sightings',
            },
            timeout=10,
        )
        resp.raise_for_status()
        data = resp.json()

    if isinstance(data, list):
        return data
    elif isinstance(data, dict):
        return data.get('sites') or data.get('Sites') or []
    return []


def _normalize_site(item, my_site_ids):
    """Normaliser et rå site-dict til internt format med superlokasjon-deteksjon."""
    name = item.get('name') or item.get('Name') or item.get('siteName') or item.get('SiteName')
    site_id = item.get('id') or item.get('Id') or item.get('siteId')
    lat_val = item.get('lat') or item.get('latitude') or item.get('Lat')
    lon_val = item.get('lon') or item.get('longitude') or item.get('Lon')

    site = {'raw': item}
    if name:
        site['name'] = name
    if site_id is not None:
        site['id'] = site_id
        try:
            if int(site_id) in my_site_ids:
                site['isMine'] = True
        except (ValueError, TypeError):
            pass
    if lat_val is not None:
        site['lat'] = lat_val
    if lon_val is not None:
        site['lon'] = lon_val

    # Kommune/fylke fra AO — brukes til å skille lokaliteter med samme navn
    municipality = item.get('municipalityName') or item.get('MunicipalityName')
    county = item.get('countyName') or item.get('CountyName')
    if municipality:
        site['municipality'] = municipality
    if county:
        site['county'] = county

    # Detekter superlokasjon-status
    try:
        for k in ('isSuper', 'isSuperSite', 'IsSuper', 'IsSuperSite', 'is_super'):
            if k in item:
                v = item.get(k)
                if v is True or v == 'true' or v == 'True' or v == '1':
                    site['isSuper'] = True
                elif v is False or v == 'false' or v == 'False' or v == '0':
                    site['isSuper'] = False
                break

        if 'isSuper' not in site:
            t = item.get('siteType') or item.get('type') or item.get('SiteType')
            if isinstance(t, str) and ('super' in t.lower() or 'superlok' in t.lower()):
                site['isSuper'] = True

        for pk in ('parentId', 'parentSiteId', 'ParentId', 'parent'):
            if pk in item and item.get(pk) is not None:
                site['parentId'] = item.get(pk)
                if 'isSuper' not in site:
                    site['isSuper'] = False
                break
    except Exception:
        pass

    return site


def _resolve_super_sites(sites):
    """Utled superlokasjoner fra parent-referanser mellom sites."""
    try:
        # Normaliser til string for å unngå int/string-mismatch fra AO-APIet
        id_map = {str(s.get('id')): s for s in sites if s.get('id') is not None}
        for s in sites:
            raw = s.get('raw') or {}
            for pk in ('parentSiteId', 'ParentSiteId', 'parentId', 'parent', 'ParentId', 'parentSite'):
                if pk in raw and raw.get(pk) is not None:
                    pid = str(raw.get(pk))
                    s['parentId'] = raw.get(pk)
                    s['isSuper'] = False
                    if pid in id_map:
                        id_map[pid]['isSuper'] = True
                    break
    except Exception:
        pass


def _mark_env_owned_sites(sites):
    """Merk bruker-eide lokasjoner fra MY_AO_SITE_IDS miljøvariabel."""
    try:
        my_ids_raw = os.getenv('MY_AO_SITE_IDS', '')
        if my_ids_raw:
            my_ids = {int(x.strip()) for x in my_ids_raw.split(',') if x.strip()}
            for s in sites:
                sid = s.get('id')
                if sid is not None and int(sid) in my_ids:
                    s['isMine'] = True
    except Exception:
        pass


def handle_ao_sites_search(lat=None, lon=None, size_m=600.0, ao_mobile_base_url='https://mobil.artsobservasjoner.no', user_id=None, login_token=None, auth_cookie=None, location_db=None, username=None, north=None, south=None, east=None, west=None, client_ip=None, kun_egne=False, ao3_cookies=None):
    """Håndter søk etter AO-lokaliteter.

    Hvis location_db er satt, søkes det parallelt i lokal DB og AO.
    Resultater merges med AO som prioritet, og AO-resultater lagres i lokal DB.

    Returns:
        tuple: (sites_list, refreshed_auth_cookie_or_None, refreshed_login_token_or_None,
        auth_failed_bool). refreshed_login_token er et eventuelt NYTT, rotert logintoken
        (se docs/ao-token-autentisering.md korreksjon 6), aldri rørt av
        `_fetch_private_site_ids`s egen cookie-oppdatering lenger ned.
    """
    explicit_bbox = None
    if north is not None and south is not None and east is not None and west is not None and str(north) != '' and str(south) != '' and str(east) != '' and str(west) != '':
        try:
            n_val = float(north)
            s_val = float(south)
            e_val = float(east)
            w_val = float(west)
            if not all(math.isfinite(v) for v in (n_val, s_val, e_val, w_val)):
                raise ValueError
            if not (-90 <= s_val <= 90 and -90 <= n_val <= 90 and -180 <= w_val <= 180 and -180 <= e_val <= 180):
                raise ValueError
            explicit_bbox = {
                'min_x': min(w_val, e_val),
                'max_x': max(w_val, e_val),
                'min_y': min(s_val, n_val),
                'max_y': max(s_val, n_val),
            }
        except (ValueError, TypeError):
            raise ValueError('Ugyldig bounding box (north/south/east/west)')

    try:
        if explicit_bbox and (lat is None or str(lat) == '' or lon is None or str(lon) == ''):
            lat = (explicit_bbox['min_y'] + explicit_bbox['max_y']) / 2.0
            lon = (explicit_bbox['min_x'] + explicit_bbox['max_x']) / 2.0
        else:
            lat = float(lat)
            lon = float(lon)
        if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError

        if explicit_bbox:
            lat_span_m = (explicit_bbox['max_y'] - explicit_bbox['min_y']) * 111_320.0
            lon_span_m = (explicit_bbox['max_x'] - explicit_bbox['min_x']) * 111_320.0 * max(0.05, math.cos(math.radians(lat)))
            size_m = max(lat_span_m, lon_span_m) / 2.0
        else:
            size_m = float(size_m) if size_m else 600.0
        if not math.isfinite(size_m) or size_m < 0:
            raise ValueError
    except (ValueError, TypeError):
        raise ValueError('Ugyldig lat/lon/size')

    # Beregn bounding box
    bbox = explicit_bbox if explicit_bbox else _compute_bbox(lat, lon, size_m)
    logger.debug(f'AO-sites: lat={lat:.6f}, lon={lon:.6f}, size_m={size_m:.1f}')

    # Kart fra lokal base (KART_FRA_LOKAL_DB=1): ~2 ms mot 1–3 s hos AO3.
    # Basen er fuglebasen fra lokalitetsuttrekket + steder Dagens Funn har sett i åpne funn.
    # Brukerens egne private kommer fra /api/ao-private-sites og flettes inn i nettleseren.
    # I bakgrunnen sjekkar serveren skånsamt mot AO og pushar berre nye/endra offentlege stader.
    if location_db and os.getenv('KART_FRA_LOKAL_DB') == '1' and not kun_egne:
        try:
            if explicit_bbox:
                local_sites = location_db.search_in_bbox(
                    explicit_bbox['min_y'], explicit_bbox['max_y'],
                    explicit_bbox['min_x'], explicit_bbox['max_x'],
                    include_raw=True,
                )
            else:
                local_sites = location_db.search_nearby(lat, lon, radius_m=int(size_m), include_raw=True)
        except TypeError:
            # Bakoverkompatibel med enkle test-mocks utan include_raw
            if explicit_bbox:
                local_sites = location_db.search_in_bbox(
                    explicit_bbox['min_y'], explicit_bbox['max_y'],
                    explicit_bbox['min_x'], explicit_bbox['max_x'],
                )
            else:
                local_sites = location_db.search_nearby(lat, lon, radius_m=int(size_m))
            raw = location_db.raw_for(s['id'] for s in local_sites)
            for s in local_sites:
                if s['id'] in raw:
                    s['raw'] = raw[s['id']]
        try:
            from src.location_updater import get_updater
            get_updater().schedule_check(bbox, location_db, ao_mobile_base_url)
        except Exception as e:
            logger.debug(f'Bakgrunnssjekk for lokalitetar kunne ikkje startast: {e}')
        return local_sites, None, None, False

    ao_user_id = user_id or (login_token.split(':')[0] if login_token and ':' in login_token else None)
    ao_auth = auth_cookie or os.getenv('AO_AUTH_COOKIE')
    ao_login = login_token or os.getenv('AO_LOGIN_TOKEN')

    def _hent_egne_ider():
        priv_ids = set()
        ref_cookie = None
        ref_token = None
        auth_err = False
        brukte_ao3 = False
        if ao3_cookies:
            try:
                from src import ao3_api
                ao3_res = ao3_api.hent_ao3_private_lokaliteter(ao3_cookies)
                if isinstance(ao3_res, dict) and ao3_res.get('via') == 'ao3':
                    priv_ids = {int(s['id']) for s in ao3_res.get('sites', []) if s.get('id') is not None}
                    brukte_ao3 = True
                elif isinstance(ao3_res, dict) and ao3_res.get('needsLogin'):
                    auth_err = True
            except Exception as e:
                logger.warning(f'AO3 private sites i ao-sites feilet: {e}')
        if not brukte_ao3 and not auth_err:
            # Sørg for gyldig AO2-auth og hent private site-IDer via GeoJSON som reserve
            ny_auth, ref_cookie, ref_token = _ensure_auth(ao_auth, ao_user_id, login_token, username=username, client_ip=client_ip)
            priv_ids, ref_cookie, auth_err = _fetch_private_site_ids(
                lat, lon, size_m, ao_login, ny_auth, ao_user_id, ref_cookie
            )
        return priv_ids, ref_cookie, ref_token, auth_err

    def _hent_lokal_db():
        if not location_db:
            return []
        try:
            if explicit_bbox and hasattr(location_db, 'search_in_bbox'):
                found = location_db.search_in_bbox(
                    explicit_bbox['min_y'],
                    explicit_bbox['max_y'],
                    explicit_bbox['min_x'],
                    explicit_bbox['max_x'],
                )
            else:
                found = location_db.search_nearby(lat, lon, radius_m=int(size_m))
            logger.debug(f'Lokal DB: {len(found)} treff')
            return found
        except Exception as e:
            logger.warning(f'Lokal DB-søk feilet: {e}')
            return []

    # Køyr AO-private, lokal SQLite og AO-offentlege parallelt så ventetida blir maks éi rundtur
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=3, thread_name_prefix='ao-sites') as pool:
        fut_private = pool.submit(_hent_egne_ider)
        fut_local = pool.submit(_hent_lokal_db)
        fut_public = pool.submit(_fetch_public_sites, bbox, ao_mobile_base_url)
        my_site_ids, refreshed_auth_cookie, refreshed_login_token, auth_failed = fut_private.result()
        local_sites = fut_local.result()

    # Hent offentlige sites via ByBoundingBox
    try:
        raw_sites = fut_public.result()

        # Normaliser alle sites
        sites = [_normalize_site(item, my_site_ids) for item in raw_sites if isinstance(item, dict)]

        # Utled superlokasjoner fra parent-referanser
        _resolve_super_sites(sites)

        logger.info(f'AO-sites: {len(sites)} lokaliteter')
        if sites[:3]:
            logger.info(f'AO-sites eksempel: {[s.get("name") for s in sites[:3]]}')

        # Merk bruker-eide fra miljøvariabel
        _mark_env_owned_sites(sites)

        if kun_egne:
            return [s for s in sites if s.get('isMine')], refreshed_auth_cookie, refreshed_login_token, auth_failed

        # Kartet viser bare fuglelokaliteter og brukerens egne. ByBoundingBox gir også andres
        # private og offentlige steder for andre artsgrupper (f.eks. «Sofies gate»); bare de
        # som finnes i fuglebasen fra lokalitetsuttrekket får være med.
        if location_db:
            try:
                known = location_db.known_ids(s['id'] for s in sites if str(s.get('id', '')).isdigit())
                before = len(sites)
                sites = [s for s in sites if s.get('isMine') or
                         (str(s.get('id', '')).isdigit() and int(s['id']) in known)]
                logger.debug(f'AO-sites: {before - len(sites)} ikke-fugl/andres private filtrert bort')
            except Exception as e:
                logger.warning(f'Fuglefilter feilet, viser bare lokale treff: {e}')
                sites = [s for s in sites if s.get('isMine')]

        # Merge lokale sites som ikke finnes i AO-resultater
        if local_sites:
            ao_id_map = {s.get('id'): s for s in sites if s.get('id') is not None}
            for local_site in local_sites:
                local_id = local_site.get('id')
                if local_id not in ao_id_map:
                    sites.append(local_site)
                elif local_site.get('isSuper') and not ao_id_map[local_id].get('isSuper'):
                    # AO-APIet mangler isSuper — hent fra lokal DB som har fullstendig data
                    ao_id_map[local_id]['isSuper'] = True
            # AO-APIet returnerer parentSiteId=null — bruk lokal DB sin parent_id til å utlede
            # super-status OG til å gi selve underlokasjonen en parentId (kartet tegner en linje
            # til superlokasjonen ut fra dette feltet, se renderSites() i map.js)
            for local_site in local_sites:
                local_id = local_site.get('id')
                pid = local_site.get('parentId')
                if pid is None:
                    continue
                if local_id in ao_id_map and ao_id_map[local_id].get('parentId') is None:
                    ao_id_map[local_id]['parentId'] = pid
                if pid in ao_id_map and not ao_id_map[pid].get('isSuper'):
                    ao_id_map[pid]['isSuper'] = True
            logger.debug(f'Merget {len(sites)} totalt (AO + lokal DB)')

        # Sorter brukerens egne først
        sites.sort(key=lambda s: (0 if s.get('isMine') else 1))

        return sites, refreshed_auth_cookie, refreshed_login_token, auth_failed
    except Exception as e:
        logger.error(f'Feil ved henting av AO-lokaliteter: {repr(e)}')
        # Hvis AO feiler men vi har lokale resultater, returner dem
        if local_sites:
            logger.info(f'AO feilet, returnerer {len(local_sites)} lokale resultater')
            return local_sites, refreshed_auth_cookie, refreshed_login_token, auth_failed
        raise


_OSLO_TZ = ZoneInfo('Europe/Oslo')


def _oslo_midnight_utc_iso(date_str: str) -> str:
    """Konverter en dato (YYYY-MM-DD) til UTC ISO-streng for norsk lokal midnatt.

    Matcher formatet AO sin egen Report-side sender til ValidateTaxonAndArea
    (verifisert ved nettverksinstrumentering: 12.09.2026 sommertid ble sendt
    som "2026-09-11T22:00:00.000Z").
    """
    y, m, d = (int(p) for p in date_str.split('-'))
    local_midnight = datetime(y, m, d, tzinfo=_OSLO_TZ)
    return local_midnight.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def fetch_site_areas(site_id, auth_cookie: str, login_token: str = None) -> str:
    """Hent AOs interne Areas-ID-er (fylke/kommune) for en lokalitet.

    Kaller AO sitt eget /SubmitSighting/GetSite — samme kall AOs
    rapporteringsskjema gjør når en lokalitet velges (verifisert ved
    nettverksinstrumentering). Krever innlogget sesjon.

    Returns:
        Kommaseparert streng med area-ID-er, eller None ved feil/manglende data.
    """
    cookies = {'.ASPXAUTHNO': auth_cookie, 'AcceptCookies': '1'}
    if login_token:
        cookies['logintoken'] = login_token

    try:
        with httpx.Client(cookies=cookies) as client:
            response = client.post(
                'https://www.artsobservasjoner.no/SubmitSighting/GetSite',
                headers={
                    'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)',
                    'Accept': 'application/json, text/plain, */*',
                    'Content-Type': 'application/json; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    'Referer': 'https://www.artsobservasjoner.no/SubmitSighting/Report',
                },
                json={'SiteId': int(site_id)},
                timeout=10,
            )
            response.raise_for_status()
            data = response.json()
        areas = data.get('Areas')
        # Forventet format er en kommaseparert streng (verifisert ved
        # nettverksinstrumentering) — behandle alt annet som «ingen data»
        # i stedet for å la det lekke inn i check_taxon_rarity() sin split().
        return areas if isinstance(areas, str) and areas else None
    except Exception as e:
        logger.warning(f'[AO-RARITY] Kunne ikke hente Areas for site {site_id}: {e}')
        return None


def check_taxon_rarity(taxon_id, areas_csv: str, date_str: str, auth_cookie: str, login_token: str = None) -> dict:
    """Sjekk AO sin sanntids sjeldenhetsvurdering for art x lokalitet x dato.

    Kaller AO sitt eget /SubmitSighting/ValidateTaxonAndArea — samme
    validering AOs rapporteringsskjema kjører før publisering. Krever
    innlogget sesjon.

    Returns:
        Dict med 'warning' og 'information' (hver {Header, Body} eller None),
        eller None ved feil.
    """
    areas = [a.strip() for a in areas_csv.split(',') if a.strip()]
    if not areas:
        return None

    cookies = {'.ASPXAUTHNO': auth_cookie, 'AcceptCookies': '1'}
    if login_token:
        cookies['logintoken'] = login_token

    try:
        from_to = _oslo_midnight_utc_iso(date_str)
        with httpx.Client(cookies=cookies) as client:
            response = client.post(
                'https://www.artsobservasjoner.no/SubmitSighting/ValidateTaxonAndArea',
                headers={
                    'User-Agent': 'Mozilla/5.0 (compatible; Kryss/1.0)',
                    'Accept': 'application/json, text/plain, */*',
                    'Content-Type': 'application/json; charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    'Referer': 'https://www.artsobservasjoner.no/SubmitSighting/Report',
                },
                json={
                    'Taxon': str(taxon_id),
                    'Areas': areas,
                    'fromDate': from_to,
                    'toDate': from_to,
                },
                timeout=10,
            )
            response.raise_for_status()
            data = response.json()
        warning, information = _normaliser_skjerming_i_rarity(data.get('Warning'), data.get('Information'))
        return {'warning': warning, 'information': information}
    except Exception as e:
        logger.warning(f'[AO-RARITY] ValidateTaxonAndArea feilet for taxon={taxon_id}: {e}')
        return None


def _normaliser_skjerming_i_entries(entries: dict) -> dict:
    """Normaliser eksisterande kommune-cache-oppføringar slik at gamle skjermingsvarsel blir handsama som information."""
    if not isinstance(entries, dict):
        return {}
    ut = {}
    for tid_key, entry in entries.items():
        if not isinstance(entry, dict):
            ut[tid_key] = entry
            continue
        w, info = _normaliser_skjerming_i_rarity(entry.get('warning'), entry.get('information'))
        ut[tid_key] = {'warning': w, 'information': info}
    return ut


def get_ao_rarity(taxon_id, site_id, date_str: str, user_id: str = None, login_token: str = None,
                   auth_cookie: str = None, location_db=None, username: str = None, client_ip: str = None) -> tuple:
    """Sjekk om en art er uvanlig på en gitt lokalitet/dato (AO sin sjeldenhetsvarsling).

    Henter Areas-ID-er for lokaliteten (cachet i location_db med lang TTL —
    administrative grenseendringer er sjeldne), deretter AOs sanntidsvurdering.

    Stille no-op ved uinnlogget bruker eller manglende data — aldri en feil
    brukeren merker, jf. «External API Error Handling»-konvensjonen.

    Returns:
        tuple: (result_dict_eller_None, refreshed_auth_cookie_eller_None,
        refreshed_login_token_eller_None)
    """
    is_logged_in = bool(login_token and (auth_cookie or user_id))
    if not is_logged_in or not taxon_id or not site_id or not date_str:
        return None, None, None

    auth_cookie, refreshed_auth_cookie, refreshed_login_token = _ensure_auth(auth_cookie, user_id, login_token, username=username, client_ip=client_ip)
    if getattr(_auth_status, 'fornyelse_feilet', False):
        # Klienten (rarity.js) logger da inn på nytt med lokalt lagret passord og
        # prøver igjen. Uten signalet ble varselet stille borte (korreksjon 9).
        return {'needsLogin': True}, refreshed_auth_cookie, refreshed_login_token
    if not auth_cookie:
        return None, refreshed_auth_cookie, refreshed_login_token

    areas_csv = None
    if location_db:
        try:
            areas_csv = location_db.get_cached_areas(site_id)
        except Exception as e:
            logger.warning(f'[AO-RARITY] Cache-oppslag feilet for site {site_id}: {e}')

    if not areas_csv:
        areas_csv = fetch_site_areas(site_id, auth_cookie, login_token)
        if areas_csv and location_db:
            try:
                location_db.set_areas(site_id, areas_csv)
            except Exception as e:
                logger.warning(f'[AO-RARITY] Kunne ikke cache Areas for site {site_id}: {e}')

    if not areas_csv:
        return None, refreshed_auth_cookie, refreshed_login_token

    result = check_taxon_rarity(taxon_id, areas_csv, date_str, auth_cookie, login_token)
    if result is not None:
        w, info = _normaliser_skjerming_i_rarity(result.get('warning'), result.get('information'))
        result['warning'] = w
        result['information'] = info
        result['areas'] = areas_csv
        if location_db and hasattr(location_db, 'get_site_rarity_context') and hasattr(location_db, 'set_rarity_entries'):
            try:
                from src.location_db import iso_week_no, normalise_area_key
                ctx = location_db.get_site_rarity_context(site_id)
                area_key = (ctx.get('area_key') if ctx else None) or normalise_area_key(areas_csv=areas_csv)
                if area_key:
                    location_db.set_rarity_entries(
                        area_key,
                        iso_week_no(date_str),
                        [(taxon_id, result.get('warning') or None, result.get('information') or None)],
                    )
            except Exception as e:
                logger.debug(f'[AO-RARITY] Kunne ikkje lagra til kommune-cache: {e}')
    return result, refreshed_auth_cookie, refreshed_login_token


RARITY_MIN_INTERVAL_SEC = 0.85
RARITY_BATCH_MAX_FETCHES = 6

_rarity_rate_lock = threading.Lock()
_rarity_last_call_ts = 0.0
_rarity_inflight_lock = threading.Lock()
_rarity_inflight = {}


def _rate_limited_check_taxon_rarity(area_key: str, taxon_id: int, week_no: int,
                                     areas_csv: str, date_str: str,
                                     auth_cookie: str, login_token: str = None):
    """Køyr ValidateTaxonAndArea gjennom global rate-limit-kø (750–1000 ms) med deduplikering."""
    global _rarity_last_call_ts
    key = (str(area_key), int(taxon_id), int(week_no))

    with _rarity_inflight_lock:
        existing = _rarity_inflight.get(key)
        if existing is not None:
            holder = existing
            is_owner = False
        else:
            holder = {'event': threading.Event(), 'result': None}
            _rarity_inflight[key] = holder
            is_owner = True

    if not is_owner:
        holder['event'].wait(timeout=15)
        return holder['result']

    try:
        with _rarity_rate_lock:
            elapsed = time.monotonic() - _rarity_last_call_ts
            wait = RARITY_MIN_INTERVAL_SEC - elapsed
            if wait > 0:
                time.sleep(wait)
            res = check_taxon_rarity(taxon_id, areas_csv, date_str, auth_cookie, login_token)
            _rarity_last_call_ts = time.monotonic()
        holder['result'] = res
        return res
    finally:
        holder['event'].set()
        with _rarity_inflight_lock:
            _rarity_inflight.pop(key, None)


def _rate_limited_check_ao3_rarity(area_key: str, taxon_id: int, week_no: int,
                                   klient, lat: float, lon: float, date_str: str):
    """Køyr AO3 ValidateSighting gjennom global rate-limit-kø med deduplikering."""
    global _rarity_last_call_ts
    from src import ao3_api

    key = (str(area_key), int(taxon_id), int(week_no))

    with _rarity_inflight_lock:
        existing = _rarity_inflight.get(key)
        if existing is not None:
            holder = existing
            is_owner = False
        else:
            holder = {'event': threading.Event(), 'result': None}
            _rarity_inflight[key] = holder
            is_owner = True

    if not is_owner:
        holder['event'].wait(timeout=15)
        return holder['result']

    try:
        with _rarity_rate_lock:
            elapsed = time.monotonic() - _rarity_last_call_ts
            wait = RARITY_MIN_INTERVAL_SEC - elapsed
            if wait > 0:
                time.sleep(wait)
            res = ao3_api.sjekk_ao3_sjeldenhet_med_klient(
                klient, taxon_id, lat, lon, date_str
            )
            _rarity_last_call_ts = time.monotonic()
        holder['result'] = res
        return res
    finally:
        holder['event'].set()
        with _rarity_inflight_lock:
            _rarity_inflight.pop(key, None)


def _resolve_rarity_date_str(date_str: str = None) -> str:
    if isinstance(date_str, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}', date_str.strip()):
        return date_str.strip()
    return datetime.now(ZoneInfo('Europe/Oslo')).strftime('%Y-%m-%d')


def get_ao_rarity_kommune(site_id, date_str: str = None, location_db=None) -> dict:
    """Hent alle gyldige kommune-oppføringar frå ao_rarity_cache (krev ikkje AO-innlogging)."""
    from src.location_db import iso_week_no

    resolved_date = _resolve_rarity_date_str(date_str)
    week_no = iso_week_no(resolved_date)
    if not location_db or not site_id:
        return {'areaKey': None, 'weekNo': week_no, 'entries': {}}

    ctx = location_db.get_site_rarity_context(site_id)
    area_key = ctx.get('area_key') if ctx else None
    if not area_key:
        return {'areaKey': None, 'weekNo': week_no, 'entries': {}}

    entries = _normaliser_skjerming_i_entries(location_db.get_rarity_for_area_week(area_key, week_no))
    return {'areaKey': area_key, 'weekNo': week_no, 'entries': entries}


def get_ao_rarity_batch(site_id, taxon_ids, date_str: str = None,
                        user_id: str = None, login_token: str = None,
                        auth_cookie: str = None, location_db=None,
                        username: str = None, client_ip: str = None,
                        ao3_cookies: dict = None) -> tuple:
    """Slå opp sjeldenheit for synlege artar i kommune-cachen og hent manglande frå AO3 (maks 6)."""
    from src import ao3_api
    from src.location_db import iso_week_no, normalise_area_key

    resolved_date = _resolve_rarity_date_str(date_str)
    week_no = iso_week_no(resolved_date)

    clean_ids = []
    seen = set()
    for raw_id in (taxon_ids or []):
        try:
            tid = int(raw_id)
        except (TypeError, ValueError):
            continue
        if tid > 0 and tid not in seen:
            seen.add(tid)
            clean_ids.append(tid)

    if not location_db or not site_id or not clean_ids:
        return {'areaKey': None, 'weekNo': week_no, 'entries': {}}, None, None

    ctx = location_db.get_site_rarity_context(site_id)
    area_key = ctx.get('area_key') if ctx else None

    entries = _normaliser_skjerming_i_entries(
        location_db.get_rarity_for_area_week(area_key, week_no, taxon_ids=clean_ids)
    ) if area_key else {}
    missing = [tid for tid in clean_ids if str(tid) not in entries]

    # Artssøkelista hentar berre frå AO3 (ikkje AO2). Utan AO3-sesjon returnerer me cachen.
    if not missing or not ao3_cookies:
        return {'areaKey': area_key, 'weekNo': week_no, 'entries': entries}, None, None

    new_to_cache = []
    needs_login = False
    try:
        with ao3_api._klient(ao3_cookies, timeout=10) as klient:
            lat, lon, kommune, fylke = ao3_api.hent_ao3_site_koordinatar(
                klient, site_id, location_db=location_db
            )
            if not area_key and (kommune or fylke):
                area_key = normalise_area_key(municipality=kommune, county=fylke)
                if area_key:
                    entries = _normaliser_skjerming_i_entries(
                        location_db.get_rarity_for_area_week(area_key, week_no, taxon_ids=clean_ids)
                    )
                    missing = [tid for tid in clean_ids if str(tid) not in entries]

            if lat is None or lon is None or not area_key or not missing:
                return {'areaKey': area_key, 'weekNo': week_no, 'entries': entries}, None, None

            for tid in missing[:RARITY_BATCH_MAX_FETCHES]:
                res = _rate_limited_check_ao3_rarity(
                    area_key, tid, week_no, klient, lat, lon, resolved_date
                )
                if isinstance(res, dict) and res.get('needsLogin'):
                    needs_login = True
                    break
                if res is None:
                    continue
                w, info = _normaliser_skjerming_i_rarity(res.get('warning') or None, res.get('information') or None)
                w = w or None
                info = info or None
                new_to_cache.append((tid, w, info))
                entries[str(tid)] = {'warning': w, 'information': info}
    except ao3_api.Ao3SessionExpired:
        needs_login = True
    except Exception as e:
        logger.warning(f'[AO3-RARITY-BATCH] Feila for site={site_id}: {type(e).__name__}')

    if new_to_cache:
        location_db.set_rarity_entries(area_key, week_no, new_to_cache)

    payload = {'areaKey': area_key, 'weekNo': week_no, 'entries': entries}
    if needs_login:
        payload['needsLogin'] = True
    return payload, None, None
