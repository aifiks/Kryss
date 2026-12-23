"""Hent konto-ID fra profilen til brukeren AO nettopp autentiserte."""

from html.parser import HTMLParser
import re

import httpx

from src.ao_import_httpx import AO2_DRIFTSFEIL


_PROFIL = 'https://www.artsobservasjoner.no/User/EditMyProfile'


class _ProfilParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.kontoer = []
        self.aliaser = []
        self.epostar = []

    def handle_starttag(self, tag, attrs):
        felt = dict(attrs)
        if tag == 'input' and felt.get('name') == 'EditUser.User.Id' and felt.get('type') == 'hidden':
            self.kontoer.append(felt.get('value') or '')
        if tag == 'input' and (
            felt.get('name') == 'EditUser.User.Email' or felt.get('type') == 'email'
        ):
            val = (felt.get('value') or '').strip()
            if val:
                self.epostar.append(val)
        if tag == 'ul' and felt.get('id') == 'usernavigation':
            self.aliaser.append(felt.get('data-useralias') or '')


def hent_ao_konto_detaljer(auth_cookie, *, forbereder_import=False):
    """Returner (kontonøkkel, alias, epost) fra AOs profilside, eller None ved avvik."""
    if not auth_cookie:
        return None
    try:
        svar = httpx.get(_PROFIL, cookies={'.ASPXAUTHNO': auth_cookie, 'AcceptCookies': '1'}, timeout=10)
        if forbereder_import and svar.status_code in AO2_DRIFTSFEIL:
            svar.raise_for_status()
        if svar.status_code != 200:
            return None
        parser = _ProfilParser()
        parser.feed(svar.text)
        if len(parser.kontoer) == len(parser.aliaser) == 1:
            konto, alias = parser.kontoer[0], parser.aliaser[0]
            if re.fullmatch(r'[1-9][0-9]{0,19}', konto) and alias.strip() and len(alias) <= 80:
                epost = parser.epostar[0] if len(parser.epostar) == 1 else None
                return f'ao:{konto}', alias, epost
    except httpx.HTTPStatusError:
        raise
    except (httpx.HTTPError, ValueError):
        pass
    return None


def hent_ao_konto(auth_cookie, *, forbereder_import=False):
    """Returner (kontonøkkel, alias) fra AOs profilside, eller None ved avvik."""
    detaljer = hent_ao_konto_detaljer(auth_cookie, forbereder_import=forbereder_import)
    if detaljer is None:
        return None
    return detaljer[0], detaljer[1]


def hent_ao_konto_ao3(epost, passord):
    """Stadfest konto-ID via AO3 ved e-postinnlogging. Returnerer (kontonøkkel, alias) eller None."""
    if not isinstance(epost, str) or '@' not in epost or not passord:
        return None
    from src.ao3_import import logg_inn_pa_ao3
    res = logg_inn_pa_ao3(epost.strip(), passord, med_lokaliteter=False, med_sesjon=True)
    if not isinstance(res, dict) or not res.get('ao3UserId'):
        return None
    uid = res['ao3UserId']
    alias = epost.strip()[:80]
    return f'ao:{uid}', alias


def _trekk_ut_ao3_brukar(krav):
    """Trekk ut (kontonøkkel, alias, epost) frå AO3 `/bff/user`-kravlista, eller None."""
    if not isinstance(krav, list):
        return None
    identitet = {}
    for felt in krav:
        if not isinstance(felt, dict):
            continue
        k = felt.get('type')
        v = felt.get('value')
        if not isinstance(k, str) or v is None:
            continue
        verdi = str(v).strip()
        if not verdi:
            continue
        if k not in identitet:
            identitet[k] = verdi
        # ASP.NET Core / IdentityServer sender ofte fulle XML-URI-ar som
        # `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress`.
        kort = k.rsplit('/', 1)[-1].lower()
        if kort and kort not in identitet:
            identitet[kort] = verdi

    uid = identitet.get('user_id', '')
    if not re.fullmatch(r'[1-9][0-9]{0,19}', uid):
        return None

    epost = None
    for nokkel in ('email', 'emailaddress', 'upn', 'preferred_username', 'username', 'name'):
        kandidat = identitet.get(nokkel, '')
        if kandidat and '@' in kandidat and len(kandidat) <= 200:
            epost = kandidat
            break

    fullt_namn = ' '.join(
        del_ for del_ in (
            identitet.get('given_name') or identitet.get('givenname') or '',
            identitet.get('family_name') or identitet.get('surname') or '',
        ) if del_
    ).strip()
    alias = ''
    for kandidat in (
        identitet.get('user_alias', ''),
        identitet.get('alias', ''),
        identitet.get('preferred_username', ''),
        identitet.get('user_name', ''),
        identitet.get('username', ''),
        identitet.get('name', ''),
        identitet.get('full_name', ''),
        fullt_namn,
        epost or '',
    ):
        if kandidat:
            alias = kandidat[:80]
            break
    if not alias:
        alias = f'AO #{uid}'
    return f'ao:{uid}', alias, epost


def hent_ao_konto_detaljer_ao3_sesjon(ao3_cookies):
    """Stadfest lagra AO3-cookies mot `/bff/user`.

    Returnerer `((kontonøkkel, alias, epost), fornya_cookies)` eller `(None, None)`.
    """
    from src.ao3_api import hent_fornya_ao3_cookies, valider_ao3_cookies
    from src.ao3_import import AO3, _AO3_HEADERS

    cookies = valider_ao3_cookies(ao3_cookies)
    if not cookies:
        return None, None
    try:
        with httpx.Client(cookies=cookies, timeout=10, follow_redirects=False) as klient:
            svar = klient.get(
                AO3 + '/bff/user',
                headers={**_AO3_HEADERS, 'User-Agent': 'Kryss (rapportering)'},
            )
            if svar.is_redirect or svar.status_code != 200:
                return None, None
            detaljer = _trekk_ut_ao3_brukar(svar.json())
            if detaljer is None:
                return None, None
            fornya = hent_fornya_ao3_cookies(klient, cookies)
            return detaljer, fornya
    except (httpx.HTTPError, ValueError, TypeError, KeyError):
        return None, None


def hent_ao_konto_ao3_sesjon(ao3_cookies):
    """Stadfest lagra AO3-cookies mot `/bff/user`.

    Returnerer `((kontonøkkel, alias), fornya_cookies)` eller `(None, None)`.
    """
    detaljer, fornya = hent_ao_konto_detaljer_ao3_sesjon(ao3_cookies)
    if detaljer is None:
        return None, None
    return (detaljer[0], detaljer[1]), fornya

