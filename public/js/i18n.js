/**
- Kjerne-i18n for Kryss. Erstatter den boolske isNynorsk()/
- window.__isNynorsk()-modellen (sjå docs/i18n-arkitektur-analyse.md) med ein
- språkkode og ein nøkkel→streng-oppslagstabell, slik at eit tredje språk
- (engelsk) er å leggja til ei ordbok og ei linje i SUPPORTED_LANGUAGES -
- ikkje å skriva om kvar kallstad i appen.
 *
- Ingen bygg-prosess køyrer over frontend-koden (rein <script type="module">,
- sjå CLAUDE.md), så ordbøkene er ES-modular og ikkje JSON - det sparar ein
- ekstra fetch og passar stilen resten av public/js/ allereie brukar.
 */
import nb from './i18n/nb.js';
import nn from './i18n/nn.js';
import en from './i18n/en.js';

// Namnet er vidareført frå Espens opphavlege nynorsk-arbeid (same nøkkel
// vert brukt av den tidlege, ikke-modul-baserte sjekken i theme.js før denne
// modulen er lasta - sjå der for kvifor).
const LANGUAGE_KEY = 'app_language_v1';
// Bakoverkompatibel med den endå eldre, berre art-spesifikke
// nynorsk_artsnavn_v1-nøkkelen i storage.js - ein brukar som allereie har
// valt nynorsk skal ikkje falla tilbake til bokmål berre fordi denne modulen
// vart innført etter at valet vart lagra.
const LEGACY_NYNORSK_KEY = 'nynorsk_artsnavn_v1';

const DICTIONARIES = { nb, nn, en };
export const DEFAULT_LANGUAGE = 'nn';
export const SUPPORTED_LANGUAGES = Object.keys(DICTIONARIES);

export function getDictionary(lang = getLanguage()) {
  return DICTIONARIES[lang] || DICTIONARIES[DEFAULT_LANGUAGE];
}

function normalizeLanguage(code) {
  if (typeof code !== 'string') return null;
  const norm = code.trim().toLowerCase();
  return SUPPORTED_LANGUAGES.includes(norm) ? norm : null;
}

function readStoredLanguage() {
  if (typeof window === 'undefined' || !window.localStorage) return null;

  try {
    const stored = normalizeLanguage(window.localStorage.getItem(LANGUAGE_KEY));
    if (stored) return stored;

    // Bakoverkompatibilitet med den gamle artsnamn-nøkkelen dersom
    // app_language_v1 ikkje er skriven enno.
    const legacy = window.localStorage.getItem(LEGACY_NYNORSK_KEY);
    if (legacy === '1') return 'nn';
    if (legacy === '0') return 'nb';
  } catch (e) {
    // localStorage utilgjengeleg (t.d. privat nettlesing) - bruk default.
  }

  return null;
}

/**
- Aktivt språk. Leser localStorage på kvart kall, utan mellomlagring i minnet
- - same "ingen cache" som resten av storage.js sine load*()-funksjoner.
 *
- Medvite val, ikkje ei gløymd optimalisering: denne modulen vert importert
- under fleire ulike `?v=`-suffiks frå forskjellige filer (sjå
- "Versjonering" i CLAUDE.md), og ES-modular med forskjellig URL (inkl.
- query-streng) er FORSKJELLIGE modulinstansar med kvar sin modul-tilstand.
- Ein cacha verdi her ville dermed kunna gå ut av synk mellom instansar -
- oppdaga i tests/unit/coobserver-picker.test.js, der setLanguage() frå éin
- instans ikkje nådde t() sin cache i ein annan. Direkte localStorage-lesing
- deler alltid same kjelde uansett kor mange modulinstansar som finst.
- @returns {string} språkkode, t.d. 'nb', 'nn' eller 'en'
 */
export function getLanguage() {
  return readStoredLanguage() || DEFAULT_LANGUAGE;
}

/** Lokale for dato, klokkeslett og tal på aktivt språk. */
export function getLocale() {
  return { nn: 'nn-NO', en: 'en-GB' }[getLanguage()] || 'nb-NO';
}

/**
- Convenience-sjekk for det smale tilfellet der berre bokmål/nynorsk er
- relevant (artsnamn, AO-aktivitetskoder) - sjå activityDisplayName() i
- storage.js. Resten av appen bør bruka t()/getLanguage(), ikkje denne.
- @returns {boolean}
 */
export function isNynorsk() {
  return getLanguage() === 'nn';
}

/**
- Byt aktivt språk. Lagrar valet og speglar det inn i den gamle
- nynorsk_artsnavn_v1-nøkkelen, slik at ikkje-migrert kode (speciesDisplayName
- i storage.js m.fl.) held fram å verka korrekt gjennom overgangsperioden -
- sjå migreringsplanen i docs/i18n-arkitektur-analyse.md.
- @param {string} code
- @returns {boolean} true viss språket vart sett (gyldig kode)
 */
export function setLanguage(code) {
  const norm = normalizeLanguage(code);
  if (!norm) return false;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(LANGUAGE_KEY, norm);
      window.localStorage.setItem(LEGACY_NYNORSK_KEY, norm === 'nn' ? '1' : '0');
    } catch (e) {
      // Lagring feila (full kvote) - språket gjeld likevel for denne
      // sideinnlastinga, det er ikkje verre enn andre innstillingar her.
    }
  }

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = norm;
  }
  if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
    document.dispatchEvent(new CustomEvent('i18n:language-changed', { detail: { language: norm } }));
  }

  applyTranslations();
  return true;
}

/**
- Set om ein nøkkel til eit EKSPLISITT språk, utan å lesa getLanguage(). For
- reine funksjoner som sjølv tek språk som parameter (t.d. kart-visning.js
- sin knappetekst()/knappetittel()) - slik blir dei testbare utan
- localStorage/DOM, i staden for at kvar av dei skriv sin eigen lokale
- erNynorsk(lang)-variant. t() under er bekvemmelegheitsvarianten som les
- aktivt språk sjølv.
- @param {string} lang
- @param {string} key
- @param {Record<string, string|number>} [vars] - enkel {navn}-interpolasjon
- @returns {string}
 */
export function tFor(lang, key, vars) {
  const dict = DICTIONARIES[lang] || DICTIONARIES[DEFAULT_LANGUAGE];
  let text = (dict && dict[key]) ?? DICTIONARIES[DEFAULT_LANGUAGE][key] ?? DICTIONARIES.nb[key];

  if (text === undefined) {
    console.warn(`i18n: manglar omsetjing for nøkkel "${key}"`);
    return key;
  }

  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }

  return text;
}

/**
- Set om ein nøkkel til aktivt språk (getLanguage()). Manglar nøkkelen i
- aktivt språk, vert DEFAULT_LANGUAGE brukt som fallback og deretter bokmål;
- manglar han der òg, vert det logga ei åtvaring og sjølve nøkkelen returnert -
- ein synleg "ukjent.key" i grensesnittet er langt lettare å oppdaga i
- test/felt enn ein stille tom streng.
- @param {string} key
- @param {Record<string, string|number>} [vars]
- @returns {string}
 */
export function t(key, vars) {
  return tFor(getLanguage(), key, vars);
}

/**
- Set tekst/attributt frå data-i18n-markup under `root` til aktivt språk.
- Vert køyrt automatisk av setLanguage(), og bør òg køyrast éin gong ved
- sideinnlasting (t.d. frå main.js) for at startspråket skal visast riktig.
 *
- - `data-i18n="nøkkel"` set textContent
- - `data-i18n-html="nøkkel"` set innerHTML - BERRE for dei få nøklane som
-   medvite inneheld enkel, utviklar-skriven markup (ei lenkje, <strong>) -
-   aldri for noko som inneheld brukarinnhald eller interpolerte variablar
- - `data-i18n-attr="placeholder:nøkkel,title:annen.nøkkel"` set
-   attributt i staden for textContent (kommaseparert liste av par)
- @param {Document|Element} [root]
 */
export function applyTranslations(root) {
  const scope = root || (typeof document !== 'undefined' ? document : null);
  if (!scope || typeof scope.querySelectorAll !== 'function') return;
  if (scope.documentElement) scope.documentElement.lang = getLanguage();

  scope.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.getAttribute('data-i18n'));
  });

  scope.querySelectorAll('[data-i18n-html]').forEach((el) => {
    el.innerHTML = t(el.getAttribute('data-i18n-html'));
  });

  scope.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    const spec = el.getAttribute('data-i18n-attr') || '';
    spec.split(',').forEach((pair) => {
      const [attr, key] = pair.split(':').map((s) => s.trim());
      if (attr && key) el.setAttribute(attr, t(key));
    });
  });
}

/**
- Språka appen faktisk har ei ordbok for, i visningsrekkjefølgje - vert brukt av
- settings.html til å byggja språkveljaren frå denne eine lista i staden for
- å hardkoda alternativa der òg.
- @returns {{code: string, label: string}[]}
 */
export function getAvailableLanguages() {
  return SUPPORTED_LANGUAGES.map((code) => ({ code, label: t(`settings.language.${code}`) }));
}