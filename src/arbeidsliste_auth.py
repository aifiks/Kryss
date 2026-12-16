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
