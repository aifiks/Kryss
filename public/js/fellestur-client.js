/**
 * Fellestur-klient — enhetens kunnskap om hvilken fellestur (om noen) som
 * er aktiv på denne enheten, hvilke observasjoner deltakeren selv har
 * huket av som «med på», og om neste enkeltregistrering skal gå rett til
 * den private lista i stedet for fellesturen.
 *
 * Ingen kontoer: en aktiv fellestur er bare en kode lagret lokalt. Andre
 * moduler (storage.js, fellestur-sync.js, fellestur.js) bruker disse
 * funksjonene i stedet for å lese localStorage direkte. Selve synkingen
 * mot serveren ligger i fellestur-sync.js.
 */

const AKTIV_KEY = 'aktivFellestur_v1';
const MITT_NAVN_KEY = 'fellesturMittNavn_v1';
const EKSKLUDERT_KEY = 'fellesturEkskludert_v1';

// Ein-gongs privat registrering under aktiv fellestur: blir nullstilt
// automatisk så snart eitt funn er lagra, ved Avbryt, eller når turen blir forlaten.
let enkeltPrivatModus = false;

/** @returns {{kode: string, navn: string} | null} */
export function hentAktivFellestur() {
  try {
    const raw = localStorage.getItem(AKTIV_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && data.kode ? data : null;
  } catch (_) {
    return null;
  }
}

export function settAktivFellestur(fellestur) {
  localStorage.setItem(AKTIV_KEY, JSON.stringify({ kode: fellestur.kode, navn: fellestur.navn || '' }));
  document.dispatchEvent(new CustomEvent('fellestur:status-endret'));
}

export function forlatFellestur() {
  enkeltPrivatModus = false;
  localStorage.removeItem(AKTIV_KEY);
  document.dispatchEvent(new CustomEvent('fellestur:enkelt-privat-endret', { detail: { aktiv: false } }));
  document.dispatchEvent(new CustomEvent('fellestur:status-endret'));
}

export function hentMittNavn() {
  return localStorage.getItem(MITT_NAVN_KEY) || '';
}

export function settMittNavn(navn) {
  localStorage.setItem(MITT_NAVN_KEY, (navn || '').trim());
}

/**
 * Ein-gongs modus for å leggja til eitt eige funn i Lista di under fellestur.
 */
export function hentEnkeltPrivatModus() {
  return !!(enkeltPrivatModus && hentAktivFellestur());
}

export function settEnkeltPrivatModus(aktiv) {
  const neste = !!(aktiv && hentAktivFellestur());
  if (enkeltPrivatModus === neste) return;
  enkeltPrivatModus = neste;
  document.dispatchEvent(new CustomEvent('fellestur:enkelt-privat-endret', { detail: { aktiv: neste } }));
}

function lesAlleEkskluderte() {
  try {
    const raw = localStorage.getItem(EKSKLUDERT_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch (_) {
    return {};
  }
}

function lagreAlleEkskluderte(alle) {
  try {
    localStorage.setItem(EKSKLUDERT_KEY, JSON.stringify(alle || {}));
  } catch (_) {
    /* ignore */
  }
}

/**
 * Returnerer true dersom deltakaren framleis har haka av observasjonen som
 * «vore med på / fått med seg» i denne fellesturen (standard: true).
 */
export function erObsMedITur(kode, obsId) {
  if (!kode || !obsId) return true;
  const alle = lesAlleEkskluderte();
  const turMap = alle[kode];
  return !(turMap && turMap[obsId]);
}

export function settObsMedITur(kode, obsId, med) {
  if (!kode || !obsId) return;
  const alle = lesAlleEkskluderte();
  if (med) {
    if (alle[kode]) {
      delete alle[kode][obsId];
      if (!Object.keys(alle[kode]).length) delete alle[kode];
    }
  } else {
    if (!alle[kode] || typeof alle[kode] !== 'object') alle[kode] = {};
    alle[kode][obsId] = true;
  }
  lagreAlleEkskluderte(alle);
  document.dispatchEvent(new CustomEvent('fellestur:valg-endret', { detail: { kode, obsId, med: !!med } }));
}

export function rensEkskluderteForTur(kode) {
  if (!kode) return;
  const alle = lesAlleEkskluderte();
  if (!alle[kode]) return;
  delete alle[kode];
  lagreAlleEkskluderte(alle);
}
