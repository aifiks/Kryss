/**
 * Gult banner øvst når Artsobservasjoner (AO2 eller AO3) er nede (2026-12-08).
 *
 * Spør /api/ao-status kvart 2. minutt, og kvart 20. sekund medan ei teneste er
 * nede, så banneret forsvinn raskt når tenesta verkar att. Tenaren mellomlagrar
 * svara sentralt for alle brukarar. I Offline-modus blir det aldri spurt.
 *
 * Eksponerer òg `ao2ErNede`, `ao3ErNede`, `settAo2NedeLokalt` og
 * `onAoStatusChange` slik at profilsida, AO2-felt og lokalitetssletting kan
 * visa oppdatert AO2/AO3-status direkte i meldingane sine.
 */

import { t } from './i18n.js';

const LUKKET_KEY = 'aoNedeLukket_v2';
const INTERVALL_MS = 2 * 60 * 1000;
const INTERVALL_NEDE_MS = 20 * 1000;

function erOffline() {
  try { return localStorage.getItem('network_mode_v1') === 'offline'; } catch { return false; }
}

/** Siste kjente status for andre modular (null = veit ikkje). */
export let aoErNede = null;
export let ao3ErNede = null;
export let ao2ErNede = null;

const lytterar = new Set();

export function onAoStatusChange(cb) {
  if (typeof cb !== 'function') return () => {};
  lytterar.add(cb);
  return () => lytterar.delete(cb);
}

export function hentAoStatusTilstand() {
  return { aoErNede, ao3ErNede, ao2ErNede };
}

function varsleLytterar() {
  const tilstand = hentAoStatusTilstand();
  for (const cb of lytterar) {
    try { cb(tilstand); } catch { /* isoler feil i lytter */ }
  }
}

function aktivNedetidsNokkel() {
  if (ao3ErNede && ao2ErNede) return 'both';
  if (ao3ErNede) return 'ao3';
  if (ao2ErNede) return 'ao2';
  return '';
}

function bannerI18nNokkel(tilstand) {
  if (tilstand === 'both') return 'ao_status.both_down_html';
  if (tilstand === 'ao3') return 'ao_status.ao3_down_html';
  return 'ao_status.down_html';
}

function lagBanner() {
  let el = document.getElementById('ao-nede-banner');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'ao-nede-banner';
  el.className = 'ao-nede-banner';
  el.setAttribute('role', 'status');
  el.hidden = true;
  el.innerHTML = `
    <span class="ao-nede-tekst" data-i18n-html="ao_status.down_html">${t('ao_status.down_html')}</span>
    <button type="button" class="ao-nede-lukk" data-i18n-attr="aria-label:ao_status.close_aria" aria-label="${t('ao_status.close_aria')}">✕</button>`;
  el.querySelector('.ao-nede-lukk').addEventListener('click', () => {
    el.hidden = true;
    const nokkel = aktivNedetidsNokkel() || '1';
    try { sessionStorage.setItem(LUKKET_KEY, nokkel); } catch { /* valfritt */ }
  });
  document.body.prepend(el);
  return el;
}

function oppdaterBanner() {
  if (typeof document === 'undefined' || !document.body) return;
  const nokkel = aktivNedetidsNokkel();
  if (!nokkel) {
    const eksisterande = document.getElementById('ao-nede-banner');
    if (eksisterande) eksisterande.hidden = true;
    try { sessionStorage.removeItem(LUKKET_KEY); } catch { /* */ }
    return;
  }
  const el = lagBanner();
  const tekstEl = el.querySelector('.ao-nede-tekst');
  const i18nKey = bannerI18nNokkel(nokkel);
  if (tekstEl) {
    tekstEl.setAttribute('data-i18n-html', i18nKey);
    tekstEl.innerHTML = t(i18nKey);
  }
  let lukket = false;
  try { lukket = sessionStorage.getItem(LUKKET_KEY) === nokkel; } catch { /* */ }
  el.hidden = lukket;
}

/**
 * Oppdater lokal AO2-status når eit verkeleg AO2-kall stadfestar at AO2 er nede
 * eller oppe, utan å venta på neste /api/ao-status-sjekk.
 */
export function settAo2NedeLokalt(nede) {
  const neste = nede === null ? null : Boolean(nede);
  if (ao2ErNede === neste) return;
  ao2ErNede = neste;
  aoErNede = Boolean(ao3ErNede || ao2ErNede);
  oppdaterBanner();
  varsleLytterar();
}

export async function sjekkAoStatus() {
  if (erOffline()) return null;
  try {
    const r = await fetch('/api/ao-status', { cache: 'no-store' });
    if (!r.ok) return null;
    const data = await r.json();
    ao3ErNede = typeof data.ao3Nede === 'boolean' ? data.ao3Nede : !!data.nede;
    ao2ErNede = typeof data.ao2Nede === 'boolean' ? data.ao2Nede : null;
    aoErNede = Boolean(ao3ErNede || ao2ErNede);
  } catch {
    return null; // vår eigen tenar svarar ikkje — ikkje AO sin feil
  }
  oppdaterBanner();
  varsleLytterar();
  return aoErNede;
}

let timer = null;
function planleggNeste() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (document.visibilityState === 'visible') await sjekkAoStatus();
    planleggNeste();
  }, aoErNede ? INTERVALL_NEDE_MS : INTERVALL_MS);
}

export function initAoStatus() {
  sjekkAoStatus().then(planleggNeste);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sjekkAoStatus().then(planleggNeste);
  });
}
