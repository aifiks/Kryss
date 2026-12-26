/**
 * Fellestur — administrasjonsside for felles feltøkt.
 *
 * Rollefordeling:
 *  - Liste/Send → Fellestur-fana på hovudsida er kvardagslista i felt for å
 *    sjå, telja opp/ned og redigera funn medan ein går.
 *  - Denne sida (/fellestur.html) er administrasjonssida for turen: turkode,
 *    deling, medobservatørar, avslutting/innhenting, og ein samanslått
 *    detaljlogg på botnen som brukar same felles observasjonsrad (obs-rad.js)
 *    og same aktivitetsomsetjing som Fellestur-fana.
 */
import {
  loadObservations,
  saveObservations,
  loadAllowUnknownCount,
  speciesDisplayName,
  leggTilMedobservatorer,
  ACTIVITY_NYNORSK_MAP,
  activityDisplayName,
  activityBokmalName,
  ageDisplayName,
  ageBokmalName,
  genderDisplayName,
  genderBokmalName,
} from './storage.js';
import { berikArterMedNynorsk } from './species_offline.js';
import { resolveVisitIdForNewObservation } from './visits.js';
import {
  hentAktivFellestur,
  settAktivFellestur,
  forlatFellestur,
  hentMittNavn,
  settMittNavn,
  erObsMedITur,
  rensEkskluderteForTur,
} from './fellestur-client.js';
import { oppdaterSpeilFraServer } from './fellestur-sync.js';
import { buildObservationRow } from './obs-rad.js';
import { showToast, showConfirmDialog } from './ui.js';
import { attachAoObserverAutocomplete } from './ao-observer-autocomplete.js';
import { t, applyTranslations } from './i18n.js';

applyTranslations();
document.addEventListener('i18n:language-changed', () => {
  if (state.tur) {
    renderAktivTur();
  } else {
    renderBottomBar(false);
  }
});

const POLL_MS = 12000;

const AGE_OPTIONS = ['', '1K', '1K+', '2K', '2K+', '3K', '3K+', '4K', '4K+', 'Adult', 'Juvenil', 'Pullus', 'Subadult'];
const GENDER_OPTIONS = ['', 'Hann', 'Hunn', 'I par', 'Ukjent'];

const app = document.getElementById('app');

const state = {
  kode: null,
  tur: null,
  pollHandle: null,
  kjenteIder: new Set(),
  nyeSidenSist: 0,
  oppslag: 0,
  loggApen: false,
  sistOppdatert: '',
  visibilityBound: false,
};

function hentKodeFraUrl() {
  const q = new URLSearchParams(location.search);
  const kode = (q.get('kode') || '').trim().toUpperCase();
  return kode || null;
}

function settKodeIUrl(kode) {
  const url = new URL(location.href);
  url.searchParams.set('kode', kode);
  history.replaceState(null, '', url);
}

function tekst(v) {
  const el = document.createElement('span');
  el.textContent = v == null ? '' : String(v);
  return el.innerHTML;
}

function attr(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Same sjekk som resten av appen brukar (main.js/location.js/map.js) for
 * «kan denne eininga publisera til AO utan å logga inn på nytt».
 */
function erInnloggetMotAo() {
  try {
    const tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    return !!(
      localStorage.getItem('ao_username') && tokens && (
        (tokens.loginToken && tokens.authCookie)
        || (tokens.ao3Cookies && tokens.ao3UserId)
      )
    );
  } catch {
    return false;
  }
}

function formatKlokkeslett(createdTs) {
  if (!createdTs) return '';
  const d = new Date(createdTs * 1000);
  return d.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
}

function formatNaKlokkeslett() {
  return new Date().toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
}

function formatAntallFunnTekst(n) {
  return n === 1
    ? t('fellestur.topbar_findings_one')
    : t('fellestur.topbar_findings_many', { n });
}

function oppdaterTopbarStatus() {
  const el = document.getElementById('ft-topbar-status');
  if (!el) return;
  if (!state.tur) {
    el.textContent = '';
    return;
  }
  const n = (state.tur.observasjoner || []).length;
  const delar = [formatAntallFunnTekst(n)];
  if (state.sistOppdatert) {
    delar.push(state.sistOppdatert);
  }
  el.textContent = delar.join(' · ');
}

function oppdaterLoggHeader() {
  const headingEl = document.getElementById('ft-logg-heading');
  if (headingEl && state.tur) {
    headingEl.textContent = t('fellestur.log_heading', { n: (state.tur.observasjoner || []).length });
  }
  const statusEl = document.getElementById('poll-status');
  if (statusEl && state.tur) {
    const delar = [];
    if (state.sistOppdatert) {
      delar.push(t('fellestur.last_updated', { time: state.sistOppdatert }));
    }
    if (state.nyeSidenSist > 0) {
      delar.push(t('fellestur.new_badge', { n: state.nyeSidenSist }));
    }
    statusEl.textContent = delar.join(' · ');
  }
  oppdaterTopbarStatus();
}

function finnForreSide() {
  if (!document.referrer || !window.history || window.history.length <= 1) return null;
  try {
    const ref = new URL(document.referrer);
    if (ref.origin !== window.location.origin) return null;
    const curPath = window.location.pathname + window.location.search;
    const refPath = ref.pathname + ref.search;
    if (refPath === curPath) return null;
    return refPath;
  } catch {
    return null;
  }
}

function renderBottomBar(erAktivTur) {
  const bar = document.getElementById('ft-bottom-bar');
  if (!bar) return;
  const inner = document.createElement('div');
  inner.className = 'ft-bottom-bar-inner';

  if (erAktivTur) {
    const listLink = document.createElement('a');
    listLink.href = '/?open=list';
    listLink.className = 'ft-nav-secondary';
    listLink.id = 'ft-nav-list';
    listLink.textContent = t('fellestur.bottom_list');
    inner.appendChild(listLink);

    const regLink = document.createElement('a');
    regLink.href = '/';
    regLink.className = 'ft-nav-primary';
    regLink.id = 'ft-nav-register';
    regLink.textContent = t('fellestur.bottom_register');
    inner.appendChild(regLink);
  } else {
    const forre = finnForreSide();
    const backLink = document.createElement('a');
    backLink.href = forre || '/';
    backLink.className = 'ft-nav-back';
    backLink.id = 'ft-nav-back';
    backLink.textContent = t('fellestur.page.back_link');
    if (forre) {
      backLink.addEventListener('click', (ev) => {
        if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) {
          return;
        }
        ev.preventDefault();
        window.history.back();
      });
    }
    inner.appendChild(backLink);
  }

  bar.replaceChildren(inner);
}

async function apiPost(path, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

async function hentTur(kode) {
  const r = await fetch(`/api/fellestur?kode=${encodeURIComponent(kode)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(t('fellestur.err_check_code'));
  const data = await r.json();
  if (!data.ok) throw new Error(t('fellestur.err_unexpected_code'));
  return data;
}

function synkLokaltSpeilHvisAktiv(turData) {
  if (!turData || !state.kode) return;
  if (hentAktivFellestur()?.kode !== state.kode) return;
  try {
    oppdaterSpeilFraServer(turData);
  } catch {
    // Speiloppdatering er best-effort; hovudsida pollar sjølv ved neste høve.
  }
}

// ---------- Oppstartsval (start ny / bli med) ----------

function renderValg() {
  state.tur = null;
  state.loggApen = false;
  state.sistOppdatert = '';
  oppdaterTopbarStatus();
  renderBottomBar(false);
  app.innerHTML = `
    <p class="ft-ingress">${tekst(t('fellestur.page.ingress'))}</p>
    <div class="kort">
      <div class="valg">
        <button class="valg-btn" id="btn-start"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg><span>${tekst(t('fellestur.start_new_btn'))}</span></button>
        <button class="valg-btn" id="btn-bli-med"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg><span>${tekst(t('fellestur.join_btn'))}</span></button>
      </div>
      <div id="skjema-omrade"></div>
    </div>`;

  document.getElementById('btn-start').addEventListener('click', renderStartSkjema);
  document.getElementById('btn-bli-med').addEventListener('click', renderBliMedSkjema);
}

function renderStartSkjema() {
  const omrade = document.getElementById('skjema-omrade');
  const iDag = new Date().toLocaleDateString('nb-NO', { day: 'numeric', month: 'long' });
  omrade.innerHTML = `
    <label for="tur-navn">${tekst(t('fellestur.trip_name_label'))}</label>
    <input type="text" id="tur-navn" placeholder="${attr(t('fellestur.trip_name_placeholder', { date: iDag }))}" maxlength="100">
    <div class="rad-btn">
      <button class="btn primar full" id="btn-opprett">${tekst(t('fellestur.start_trip_btn'))}</button>
    </div>
    <div class="feilmelding" id="feil" style="display:none;"></div>`;

  document.getElementById('btn-opprett').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const navn = document.getElementById('tur-navn').value.trim();
    const { ok, data } = await apiPost('/api/fellestur', { navn, medobservatorer: [] });
    if (!ok || !data.kode) {
      btn.disabled = false;
      const feil = document.getElementById('feil');
      feil.textContent = t('fellestur.err_start_failed');
      feil.style.display = 'block';
      return;
    }
    settKodeIUrl(data.kode);
    state.kode = data.kode;
    await lastOgVisAktivTur();
  });
}

function renderBliMedSkjema() {
  const omrade = document.getElementById('skjema-omrade');
  omrade.innerHTML = `
    <label for="tur-kode">${tekst(t('fellestur.code_label'))}</label>
    <input type="text" id="tur-kode" placeholder="${attr(t('fellestur.code_placeholder'))}" maxlength="5" inputmode="numeric"
           style="letter-spacing:0.12em;">
    <div class="rad-btn">
      <button class="btn primar full" id="btn-bli-med-send">${tekst(t('fellestur.check_and_join_btn'))}</button>
    </div>
    <div class="feilmelding" id="feil" style="display:none;"></div>`;

  const kodeInput = document.getElementById('tur-kode');
  kodeInput.addEventListener('input', () => {
    kodeInput.value = kodeInput.value.toUpperCase();
  });
  kodeInput.focus();

  document.getElementById('btn-bli-med-send').addEventListener('click', async () => {
    const kode = kodeInput.value.trim().toUpperCase();
    if (!/^[0-9]{5}$/.test(kode)) {
      const feil = document.getElementById('feil');
      feil.textContent = t('fellestur.err_code_digits');
      feil.style.display = 'block';
      return;
    }
    settKodeIUrl(kode);
    state.kode = kode;
    const btn = document.getElementById('btn-bli-med-send');
    btn.disabled = true;
    btn.textContent = t('fellestur.checking_code');
    await lastOgVisAktivTur();
  });
}

// ---------- Aktiv tur ----------

async function lastOgVisAktivTur() {
  const kode = state.kode;
  const oppslag = ++state.oppslag;
  if (!/^[0-9]{5}$/.test(kode || '')) {
    visOppstartsfeil(t('fellestur.err_code_digits'));
    return;
  }
  let tur;
  try {
    tur = await hentTur(kode);
  } catch (_) {
    if (oppslag !== state.oppslag || kode !== state.kode) return;
    visOppstartsfeil(t('fellestur.err_check_network'), true);
    return;
  }
  if (oppslag !== state.oppslag || kode !== state.kode) return;
  if (!tur) {
    renderIkkeFunnet();
    return;
  }
  if (erUbekreftet(tur) && hentAktivFellestur()?.kode !== state.kode) {
    renderIkkeFunnet();
    return;
  }
  visAktivTur(tur);
}

function visAktivTur(tur) {
  state.kode = tur.kode;
  state.tur = tur;
  state.kjenteIder = new Set((tur.observasjoner || []).map((o) => o.id));
  state.sistOppdatert = formatNaKlokkeslett();
  state.nyeSidenSist = 0;
  // Å opna/oppretta ein fellestur gjer han aktiv for registrering på
  // hovudsida — sjå storage.js sin loadObservations()/saveObservations()-brytar.
  settAktivFellestur({ kode: state.kode, navn: tur.navn });
  synkLokaltSpeilHvisAktiv(tur);
  renderAktivTur();
  startPolling();
}

function erUbekreftet(tur) {
  return tur.opprinnelse === 'ekstern' && !tur.eksternBekreftet;
}

function tilbakeTilKodevalg() {
  stopPolling();
  state.kode = null;
  state.tur = null;
  state.oppslag += 1;
  const url = new URL(location.href);
  url.searchParams.delete('kode');
  history.replaceState(null, '', url);
  renderValg();
  renderBliMedSkjema();
}

function visOppstartsfeil(melding, kanProveIgjen = false) {
  state.tur = null;
  oppdaterTopbarStatus();
  renderBottomBar(false);
  app.innerHTML = `<div class="kort">
    <p class="feilmelding" role="alert">${tekst(melding)}</p>
    <div class="rad-btn">
      ${kanProveIgjen ? `<button class="btn primar" id="btn-prov-igjen">${tekst(t('fellestur.retry_btn'))}</button>` : ''}
      <button class="btn" id="btn-tilbake">${tekst(t('fellestur.change_code_btn'))}</button>
    </div></div>`;
  document.getElementById('btn-tilbake').addEventListener('click', tilbakeTilKodevalg);
  document.getElementById('btn-prov-igjen')?.addEventListener('click', lastOgVisAktivTur);
}

function turStatusHtml(tur) {
  if (erUbekreftet(tur)) {
    return `<div class="tur-advarsel" role="status"><strong>${t('fellestur.unconfirmed.title')}</strong>
      <p>${t('fellestur.unconfirmed.body', { kode: tekst(tur.kode) })}</p></div>`;
  }
  if (tur.opprinnelse === 'ekstern') {
    return `<p class="tur-kilde">${t('fellestur.found_external')}</p>`;
  }
  return `<p class="tur-kilde">${t('fellestur.found_locally')}${tur.eksternBekreftet
    ? ` ${t('fellestur.found_locally.also_external')}` : ''}</p>`;
}

function renderIkkeFunnet() {
  state.tur = null;
  oppdaterTopbarStatus();
  renderBottomBar(false);
  app.innerHTML = `
    <div class="kort">
      <div class="tur-advarsel" role="alert">
        <strong>${t('fellestur.not_found_title', { code: tekst(state.kode) })}</strong>
        <p>${t('fellestur.not_found_p1')}</p>
        <p>${t('fellestur.not_found_p2')}</p>
        <p>${t('fellestur.not_found_p3')}</p>
      </div>
      <div class="rad-btn">
        <button class="btn primar" id="btn-bli-med-likevel">${tekst(t('fellestur.join_anyway_btn'))}</button>
        <button class="btn" id="btn-tilbake">${tekst(t('fellestur.change_code_btn'))}</button>
      </div>
      <p class="feilmelding" id="feil" role="alert" hidden></p>
    </div>`;
  document.getElementById('btn-tilbake').addEventListener('click', tilbakeTilKodevalg);
  document.getElementById('btn-bli-med-likevel').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const tilbake = document.getElementById('btn-tilbake');
    btn.disabled = true;
    tilbake.disabled = true;
    btn.textContent = t('fellestur.connecting');
    try {
      const { ok, data } = await apiPost('/api/fellestur-bli-med', {
        kode: state.kode, godtaUbekreftet: true,
      });
      if (!ok || !data.ok) throw new Error(data.error || t('fellestur.err_connect'));
      visAktivTur(data);
    } catch (err) {
      const feil = document.getElementById('feil');
      feil.textContent = err.message || t('fellestur.err_connect');
      feil.hidden = false;
      btn.disabled = false;
      tilbake.disabled = false;
      btn.textContent = t('fellestur.join_anyway_btn');
    }
  });
}

function renderAktivTur() {
  const tur = state.tur;
  const innlogget = erInnloggetMotAo();
  const aoBrukernavn = innlogget ? (localStorage.getItem('ao_username') || '') : '';
  if (innlogget && aoBrukernavn) settMittNavn(aoBrukernavn);
  const mittNavn = hentMittNavn();

  const mittNavnHtml = innlogget
    ? `<p class="ft-ao-linje">${t('fellestur.logged_in_as', { navn: `<strong>${tekst(aoBrukernavn)}</strong>` })}</p>`
    : `<div class="ft-navn-felt">
         <label for="mitt-navn">${tekst(t('fellestur.name_label'))}</label>
         <input type="text" id="mitt-navn" value="${attr(mittNavn)}" maxlength="40" placeholder="${attr(t('fellestur.name_placeholder'))}">
         <p class="obs-meta">${tekst(t('fellestur.not_logged_in_hint'))}</p>
       </div>`;
  const kopierTekst = t('fellestur.copy_link_button');

  renderBottomBar(true);

  app.innerHTML = `
    <div id="avsluttet-varsel"></div>

    <section class="kort ft-tur-kort" aria-label="${attr(t('fellestur.code_caption'))}">
      ${tur.navn ? `<p class="ft-tur-navn">${tekst(tur.navn)}</p>` : ''}
      <div class="ft-kode-boks">
        <span class="ft-kode-label">${tekst(t('fellestur.code_caption'))}</span>
        <div class="kode-visning">${tekst(state.kode)}</div>
      </div>
      <div id="tur-kilde-status" aria-live="polite">${turStatusHtml(tur)}</div>
      ${mittNavnHtml}
      <button class="btn ft-kopier-btn" id="btn-kopier" type="button">
        <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        <span id="btn-kopier-label">${tekst(kopierTekst)}</span>
      </button>
    </section>

    <section class="kort ft-medobs-kort" aria-labelledby="ft-medobs-heading">
      <div class="ft-section-head">
        <h2 class="ft-section-title" id="ft-medobs-heading">${tekst(t('fellestur.coobservers_label'))}</h2>
        <p class="ft-section-sub">${tekst(t('fellestur.coobservers_sub'))}</p>
      </div>
      <div class="medobs-liste" id="medobs-liste"></div>
      <div class="medobs-legg-til">
        <input type="text" id="medobs-nytt-navn" placeholder="${attr(t('fellestur.coobservers_add_placeholder'))}" maxlength="40">
        <button class="btn liten" id="btn-medobs-legg-til" type="button">${tekst(t('fellestur.add_coobserver_btn'))}</button>
      </div>
    </section>

    <section class="kort ft-avslutt-kort" aria-labelledby="ft-avslutt-heading">
      <div class="ft-section-head">
        <h2 class="ft-section-title" id="ft-avslutt-heading">${tekst(t('fellestur.finish_heading'))}</h2>
        <p class="ft-section-sub">${t('fellestur.finished_hint')}</p>
      </div>
      <button class="btn primar ft-avslutt-primar" id="btn-send-ao" type="button">${tekst(t('fellestur.send_and_finish_button'))}</button>
      <div class="ft-avslutt-skille">
        <button class="btn destruktiv" id="btn-forlat" type="button">${tekst(t('fellestur.leave_button'))}</button>
      </div>
    </section>

    <section class="kort ft-logg-kort" aria-labelledby="ft-logg-heading">
      <button type="button" class="ft-logg-toggle" id="btn-logg-toggle"
              aria-expanded="${state.loggApen ? 'true' : 'false'}"
              aria-controls="ft-logg-panel">
        <span class="ft-logg-toggle-main">
          <span class="ft-logg-toggle-title" id="ft-logg-heading">${tekst(t('fellestur.log_heading', { n: (tur.observasjoner || []).length }))}</span>
          <span class="ft-logg-toggle-meta" id="poll-status"></span>
        </span>
        <svg class="ft-logg-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <div class="ft-logg-panel" id="ft-logg-panel"${state.loggApen ? '' : ' hidden'}>
        <div class="ft-logg-actions">
          <button class="nye-badge" id="btn-nye" type="button" style="display:none;"></button>
          <button class="btn liten" id="btn-oppdater-na" type="button">${tekst(t('fellestur.update_now_button'))}</button>
        </div>
        <div id="obs-liste"></div>
      </div>
    </section>
  `;

  renderMedobsListe();
  renderObsListe();
  koblOppMedobs();
  oppdaterAvsluttetVarsel();
  oppdaterLoggHeader();

  const mittNavnInput = document.getElementById('mitt-navn');
  if (mittNavnInput) {
    mittNavnInput.addEventListener('change', (e) => {
      settMittNavn(e.target.value);
    });
  }

  document.getElementById('btn-kopier').addEventListener('click', async () => {
    const url = `${location.origin}/fellestur.html?kode=${state.kode}`;
    const labelEl = document.getElementById('btn-kopier-label');
    try {
      await navigator.clipboard.writeText(url);
      if (labelEl) labelEl.textContent = t('fellestur.copied_btn');
      setTimeout(() => {
        const cur = document.getElementById('btn-kopier-label');
        if (cur) cur.textContent = kopierTekst;
      }, 1500);
    } catch (_) {
      showToast(`${t('fellestur.copy_link_prompt')} ${url}`, { raw: true, duration: 5000 });
    }
  });

  document.getElementById('btn-logg-toggle').addEventListener('click', () => {
    state.loggApen = !state.loggApen;
    const toggle = document.getElementById('btn-logg-toggle');
    const panel = document.getElementById('ft-logg-panel');
    if (toggle) toggle.setAttribute('aria-expanded', state.loggApen ? 'true' : 'false');
    if (panel) panel.hidden = !state.loggApen;
    if (state.loggApen && state.nyeSidenSist > 0) {
      state.nyeSidenSist = 0;
      const badge = document.getElementById('btn-nye');
      if (badge) badge.style.display = 'none';
      renderObsListe();
      oppdaterLoggHeader();
    }
  });

  document.getElementById('btn-oppdater-na').addEventListener('click', () => oppdaterFraServer(true));
  document.getElementById('btn-send-ao').addEventListener('click', sendTilArbeidsliste);
  document.getElementById('btn-forlat').addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      id: 'fellestur-leave-dialog',
      title: t('fellestur.leave_title'),
      message: t('fellestur.confirm_leave'),
      cancelText: t('common.cancel'),
      confirmText: t('fellestur.leave_confirm_btn'),
      danger: true,
    });
    if (!ok) return;
    forlatFellestur();
    stopPolling();
    const url = new URL(location.origin + '/fellestur.html');
    history.replaceState(null, '', url);
    renderValg();
  });
}

function renderMedobsListe() {
  const wrap = document.getElementById('medobs-liste');
  if (!wrap || !state.tur) return;
  const navn = state.tur.medobservatorer || [];
  if (!navn.length) {
    wrap.innerHTML = `<span class="obs-meta">${tekst(t('fellestur.no_coobservers'))}</span>`;
    return;
  }
  wrap.innerHTML = navn.map((n, i) =>
    `<span class="medobs-chip">${tekst(n && typeof n === 'object' ? n.name : n)} <button type="button" data-fjern="${i}" title="${attr(t('fellestur.remove_title'))}" aria-label="${attr(t('fellestur.remove_title'))}">✕</button></span>`
  ).join('');
  wrap.querySelectorAll('[data-fjern]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.fjern);
      const ny = state.tur.medobservatorer.filter((_, i) => i !== idx);
      state.tur.medobservatorer = ny;
      renderMedobsListe();
      try {
        const { ok, data } = await apiPost('/api/fellestur-oppdater', { kode: state.kode, medobservatorer: ny });
        if (!ok || !data.ok) {
          varsleRedigeringFeilet();
        } else {
          synkLokaltSpeilHvisAktiv(state.tur);
        }
      } catch (_) {
        varsleRedigeringFeilet();
      }
    });
  });
}

function koblOppMedobs() {
  const input = document.getElementById('medobs-nytt-navn');
  if (!input) return;

  async function leggTilMedobs(navnOverride, alias, ao3Id) {
    const navn = (navnOverride != null ? navnOverride : input.value).trim();
    if (!navn) return;
    const idNum = Number(ao3Id) > 0 ? Number(ao3Id) : 0;
    let lagt = navn;
    if (alias || idNum) {
      lagt = { name: navn };
      if (alias) lagt.alias = alias;
      if (idNum) lagt.ao3Id = idNum;
    }
    const ny = [...(state.tur.medobservatorer || []), lagt];
    state.tur.medobservatorer = ny;
    input.value = '';
    renderMedobsListe();
    try {
      const { ok, data } = await apiPost('/api/fellestur-oppdater', { kode: state.kode, medobservatorer: ny });
      if (!ok || !data.ok) {
        varsleRedigeringFeilet();
      } else {
        synkLokaltSpeilHvisAktiv(state.tur);
      }
    } catch (_) {
      varsleRedigeringFeilet();
    }
  }

  document.getElementById('btn-medobs-legg-til').addEventListener('click', () => leggTilMedobs());
  attachAoObserverAutocomplete(input, leggTilMedobs);
}

/**
 * Varslar resten av gruppa når nokon har henta loggen inn i si eiga lokale
 * liste og sender (eller har sendt) til AO.
 */
function oppdaterAvsluttetVarsel() {
  const el = document.getElementById('avsluttet-varsel');
  if (!el) return;
  const navn = state.tur && state.tur.avsluttetAv;
  if (!navn) {
    el.innerHTML = '';
    return;
  }
  const tid = state.tur.avsluttetTs ? formatKlokkeslett(state.tur.avsluttetTs) : '';
  const timePart = tid ? t('fellestur.finished_time', { time: tekst(tid) }) : '';
  el.innerHTML = `
    <div class="ft-avsluttet-varsel" role="status">
      <p class="ft-avsluttet-varsel-tittel">${t('fellestur.finished_title')}</p>
      <p>${t('fellestur.finished_body', { name: tekst(navn), timePart })}</p>
    </div>`;
}

// ---------- Detaljlogg (samanslått som standard, brukar obs-rad.js) ----------

async function lagreOppdatertObs(rad, endringar) {
  const obs = { ...obsUtenMeta(rad), ...endringar };
  try {
    const { ok, data } = await apiPost('/api/fellestur-sync', {
      kode: state.kode,
      upserts: [{ id: rad.id, obs }],
    });
    if (ok && data.ok) {
      oppdaterFraSyncSvar(data);
      return true;
    }
    varsleRedigeringFeilet();
    renderObsListe();
    return false;
  } catch (_) {
    varsleRedigeringFeilet();
    renderObsListe();
    return false;
  }
}

async function slettObsMedBekrefting(rad) {
  const ok = await showConfirmDialog({
    id: 'fellestur-delete-dialog',
    title: t('fellestur.delete_dialog_title'),
    message: t('fellestur.confirm_delete'),
    cancelText: t('common.cancel'),
    confirmText: t('fellestur.delete_confirm_btn'),
    danger: true,
  });
  if (!ok) return;
  try {
    const { ok: apiOk, data } = await apiPost('/api/fellestur-sync', {
      kode: state.kode,
      deletes: [rad.id],
    });
    if (apiOk && data.ok) {
      oppdaterFraSyncSvar(data);
    } else {
      varsleRedigeringFeilet();
    }
  } catch (_) {
    varsleRedigeringFeilet();
  }
}

function openFellesturEditModal(rad) {
  const eksisterande = document.getElementById('ft-edit-modal');
  if (eksisterande) eksisterande.remove();

  const backdrop = document.createElement('div');
  backdrop.id = 'ft-edit-modal';
  backdrop.className = 'ft-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'ft-edit-modal-title');

  const card = document.createElement('div');
  card.className = 'ft-modal-card';

  const header = document.createElement('div');
  header.className = 'ft-modal-header';
  const title = document.createElement('h2');
  title.id = 'ft-edit-modal-title';
  title.className = 'ft-modal-title';
  title.textContent = t('fellestur.edit_modal_title');
  const spName = document.createElement('span');
  spName.className = 'ft-modal-species';
  spName.textContent = speciesDisplayName(rad.species) || (rad.species && rad.species.taxonName) || '';
  header.append(title, spName);
  card.appendChild(header);

  const form = document.createElement('form');

  // Antal
  const countLabel = document.createElement('label');
  countLabel.htmlFor = 'ft-edit-count';
  countLabel.textContent = t('fellestur.edit_count_label');
  const countInput = document.createElement('input');
  countInput.id = 'ft-edit-count';
  countInput.type = 'number';
  countInput.min = loadAllowUnknownCount() ? '0' : '1';
  countInput.inputMode = 'numeric';
  countInput.value = rad.count != null ? String(rad.count) : '';
  form.append(countLabel, countInput);

  // Aktivitet (kanonisk bokmål-verdi mot AO, omsett visningstekst)
  const actLabel = document.createElement('label');
  actLabel.htmlFor = 'ft-edit-activity';
  actLabel.textContent = t('fellestur.edit_activity_label');
  const actSelect = document.createElement('select');
  actSelect.id = 'ft-edit-activity';
  const canonicalCurrentAct = activityBokmalName(rad.activity || '');
  const activityChoices = ['', ...Object.keys(ACTIVITY_NYNORSK_MAP)];
  if (canonicalCurrentAct && !activityChoices.includes(canonicalCurrentAct)) {
    activityChoices.push(canonicalCurrentAct);
  }
  activityChoices.forEach((actVal) => {
    const opt = document.createElement('option');
    opt.value = actVal;
    opt.textContent = actVal ? activityDisplayName(actVal) : t('fellestur.edit_activity_none');
    if (actVal === canonicalCurrentAct) opt.selected = true;
    actSelect.appendChild(opt);
  });
  form.append(actLabel, actSelect);

  // Lokalitet
  const placeLabel = document.createElement('label');
  placeLabel.htmlFor = 'ft-edit-place';
  placeLabel.textContent = t('fellestur.edit_place_label');
  const placeInput = document.createElement('input');
  placeInput.id = 'ft-edit-place';
  placeInput.type = 'text';
  placeInput.maxLength = 120;
  placeInput.value = rad.placeName || '';
  form.append(placeLabel, placeInput);

  // Alder + Kjønn side om side
  const grid = document.createElement('div');
  grid.className = 'ft-modal-grid';

  const ageWrap = document.createElement('div');
  const ageLabel = document.createElement('label');
  ageLabel.htmlFor = 'ft-edit-age';
  ageLabel.textContent = t('fellestur.edit_age_label');
  const ageSelect = document.createElement('select');
  ageSelect.id = 'ft-edit-age';
  const curAge = ageBokmalName(rad.age || '');
  const ageVals = AGE_OPTIONS.includes(curAge) ? AGE_OPTIONS : [...AGE_OPTIONS, curAge];
  ageVals.forEach((val) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val ? ageDisplayName(val) : '–';
    if (val === curAge) opt.selected = true;
    ageSelect.appendChild(opt);
  });
  ageWrap.append(ageLabel, ageSelect);

  const genderWrap = document.createElement('div');
  const genderLabel = document.createElement('label');
  genderLabel.htmlFor = 'ft-edit-gender';
  genderLabel.textContent = t('fellestur.edit_gender_label');
  const genderSelect = document.createElement('select');
  genderSelect.id = 'ft-edit-gender';
  const curGender = genderBokmalName(rad.gender || '');
  const genderVals = GENDER_OPTIONS.includes(curGender) ? GENDER_OPTIONS : [...GENDER_OPTIONS, curGender];
  genderVals.forEach((val) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = val ? genderDisplayName(val) : '–';
    if (val === curGender) opt.selected = true;
    genderSelect.appendChild(opt);
  });
  genderWrap.append(genderLabel, genderSelect);

  grid.append(ageWrap, genderWrap);
  form.appendChild(grid);

  // Kommentar
  const commentLabel = document.createElement('label');
  commentLabel.htmlFor = 'ft-edit-comment';
  commentLabel.textContent = t('fellestur.edit_comment_label');
  const commentInput = document.createElement('textarea');
  commentInput.id = 'ft-edit-comment';
  commentInput.rows = 2;
  commentInput.maxLength = 500;
  commentInput.value = rad.comment || '';
  form.append(commentLabel, commentInput);

  // Handlingsknappar (spegla i data-hand="left")
  const actions = document.createElement('div');
  actions.className = 'ft-edit-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn';
  cancelBtn.textContent = t('common.cancel');
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'btn primar';
  saveBtn.textContent = t('fellestur.edit_save_btn');
  actions.append(cancelBtn, saveBtn);
  form.appendChild(actions);

  const closeModal = () => {
    document.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  };
  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', onKeyDown);
  cancelBtn.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeModal();
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const rawCount = countInput.value.trim();
    const allowUnknown = loadAllowUnknownCount();
    let count;
    if (!rawCount) {
      if (!allowUnknown) {
        showToast(t('observations.validation.count'));
        countInput.focus();
        return;
      }
      count = null;
    } else {
      const parsed = parseInt(rawCount, 10);
      if (isNaN(parsed) || parsed < 0 || (!allowUnknown && parsed < 1)) {
        showToast(t('observations.validation.count'));
        countInput.focus();
        return;
      }
      count = parsed;
    }

    const nextGender = genderSelect.value;
    if (nextGender === 'I par' && (count == null || count < 2 || count % 2 !== 0)) {
      showToast(t('observations.pair_requires_even'));
      countInput.focus();
      return;
    }

    saveBtn.disabled = true;
    const saved = await lagreOppdatertObs(rad, {
      count,
      activity: actSelect.value,
      placeName: placeInput.value.trim(),
      age: ageSelect.value,
      gender: nextGender,
      comment: commentInput.value.trim(),
    });
    if (saved) {
      closeModal();
    } else {
      saveBtn.disabled = false;
    }
  });

  card.appendChild(form);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  countInput.focus();
}

function renderObsListe() {
  const listeEl = document.getElementById('obs-liste');
  if (!listeEl || !state.tur) return;
  const obs = [...(state.tur.observasjoner || [])].sort((a, b) => (b.created_ts || 0) - (a.created_ts || 0));

  if (!obs.length) {
    listeEl.innerHTML = `<div class="tom">${tekst(t('fellestur.empty_log'))}</div>`;
    return;
  }

  const utenNynorsk = obs.map((o) => o && o.species).filter((sp) => sp && !sp.nynorsk && !sp.nameNno);
  if (utenNynorsk.length) {
    berikArterMedNynorsk(utenNynorsk, '8')
      .then((endret) => {
        if (endret && state.tur) renderObsListe();
      })
      .catch(() => {});
  }

  const table = document.createElement('table');
  table.className = 'obs-table ft-logg-table';
  const tbody = document.createElement('tbody');

  obs.forEach((o) => {
    const tr = buildObservationRow(o, {
      hostEl: listeEl,
      showDetailMeta: true,
      onCountChange: async (_obs, newCount) => {
        await lagreOppdatertObs(o, { count: newCount });
      },
      onEdit: () => {
        openFellesturEditModal(o);
      },
      onDelete: () => {
        slettObsMedBekrefting(o);
      },
    });
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  listeEl.replaceChildren(table);
}

function varsleRedigeringFeilet() {
  showToast(t('fellestur.err_save_edit'), { raw: true, borderColor: '#f87171', duration: 3000 });
}

/** Radens obs-felt utan server-metadata — grunnlaget for ein ny upsert. */
function obsUtenMeta(rad) {
  const { id, registrert_av, created_ts, updated_ts, ...obs } = rad;
  return obs;
}

/** Svaret frå /api/fellestur-sync er heile turens ferske liste — bruk henne direkte. */
function oppdaterFraSyncSvar(data) {
  state.tur.observasjoner = Array.isArray(data.observasjoner) ? data.observasjoner : [];
  state.kjenteIder = new Set(state.tur.observasjoner.map((o) => o.id));
  state.sistOppdatert = formatNaKlokkeslett();
  synkLokaltSpeilHvisAktiv(state.tur);
  renderObsListe();
  oppdaterLoggHeader();
}

// ---------- Polling ----------

function startPolling() {
  stopPolling();
  state.pollHandle = setInterval(() => {
    if (document.hidden) return;
    oppdaterFraServer(false);
  }, POLL_MS);
  if (!state.visibilityBound) {
    state.visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.tur) oppdaterFraServer(false);
    });
  }
}

function stopPolling() {
  if (state.pollHandle) {
    clearInterval(state.pollHandle);
    state.pollHandle = null;
  }
}

async function oppdaterFraServer(manuell) {
  const statusEl = document.getElementById('poll-status');
  const kode = state.kode;
  let tur;
  try {
    tur = await hentTur(kode);
  } catch (_) {
    if (statusEl) statusEl.textContent = t('fellestur.err_poll');
    return;
  }
  if (state.kode !== kode || document.getElementById('poll-status') !== statusEl) return;
  if (!tur) return;

  const nyeIder = (tur.observasjoner || []).map((o) => o.id).filter((id) => !state.kjenteIder.has(id));

  state.tur = tur;
  const kildeEl = document.getElementById('tur-kilde-status');
  if (kildeEl) kildeEl.innerHTML = turStatusHtml(tur);
  state.kjenteIder = new Set((tur.observasjoner || []).map((o) => o.id));
  state.sistOppdatert = formatNaKlokkeslett();
  synkLokaltSpeilHvisAktiv(tur);
  oppdaterAvsluttetVarsel();

  if (manuell || nyeIder.length === 0 || !state.loggApen) {
    renderMedobsListe();
    renderObsListe();
    const badge = document.getElementById('btn-nye');
    if (badge) badge.style.display = 'none';
    state.nyeSidenSist = 0;
  } else {
    const badge = document.getElementById('btn-nye');
    state.nyeSidenSist += nyeIder.length;
    if (badge) {
      badge.textContent = t('fellestur.new_badge', { n: state.nyeSidenSist });
      badge.style.display = 'inline-block';
      badge.onclick = () => {
        renderMedobsListe();
        renderObsListe();
        badge.style.display = 'none';
        state.nyeSidenSist = 0;
        oppdaterLoggHeader();
      };
    }
  }

  oppdaterLoggHeader();
}

// ---------- Hent inn i lokal arbeidsliste og forlat ----------

async function sendTilArbeidsliste() {
  const tur = state.tur;
  if (!tur.observasjoner.length) {
    showToast(t('fellestur.err_empty_fetch'), { raw: true, borderColor: '#f59e0b', duration: 4000 });
    return;
  }
  if (!erInnloggetMotAo()) {
    showToast(t('fellestur.err_login_required'), { raw: true, borderColor: '#f59e0b', duration: 4500 });
    return;
  }
  const okFetch = await showConfirmDialog({
    id: 'fellestur-fetch-dialog',
    title: t('fellestur.fetch_title'),
    message: t('fellestur.confirm_fetch', { n: tur.observasjoner.length }),
    cancelText: t('common.cancel'),
    confirmText: t('fellestur.fetch_confirm_btn'),
  });
  if (!okFetch) {
    return;
  }

  await apiPost('/api/fellestur-oppdater', {
    kode: state.kode,
    avsluttetAv: hentMittNavn() || t('fellestur.someone_fallback'),
  }).catch(() => {});

  const turKode = state.kode;
  const sortert = [...tur.observasjoner]
    .sort((a, b) => a.created_ts - b.created_ts)
    .map((o) => ({ obs: o, erMed: erObsMedITur(turKode, o.id) }));
  rensEkskluderteForTur(turKode);
  forlatFellestur();
  stopPolling();

  const eksisterende = loadObservations();

  for (const { obs: o, erMed } of sortert) {
    const now = o.timestamp ? new Date(o.timestamp) : new Date(o.created_ts * 1000);
    const visitId = resolveVisitIdForNewObservation(eksisterende, o.placeName || '', o.placeId || null, now);
    const nyObs = {
      species: o.species,
      count: o.count,
      position: null,
      activity: o.activity || '',
      placeName: o.placeName || '',
      placeId: o.placeId || null,
      visitId,
      visitLocked: false,
      timestamp: now.toISOString(),
      age: o.age || '',
      gender: o.gender || '',
      coObservers: leggTilMedobservatorer(o.coObservers, tur.medobservatorer),
      comment: o.comment || '',
    };
    if (o.speciesGroupId) nyObs.speciesGroupId = o.speciesGroupId;
    if (o.unit) nyObs.unit = o.unit;
    if (o.discoveryMethod) nyObs.discoveryMethod = o.discoveryMethod;
    if (o.tilKlokkeslett) nyObs.tilKlokkeslett = o.tilKlokkeslett;
    if (o.hideUntil) nyObs.hideUntil = o.hideUntil;
    if (o.uncertain) nyObs.uncertain = true;
    if (o.notSpontaneous) nyObs.notSpontaneous = true;
    if (o.interesting) nyObs.interesting = true;
    if (o.notRefound) nyObs.notRefound = true;
    if (o.notFound) nyObs.notFound = true;
    if (o.secondhand) nyObs.secondhand = true;
    if (o.privateComment) nyObs.privateComment = o.privateComment;
    if (o.project) nyObs.project = o.project;
    if (o.newSiteInfo) nyObs.newSiteInfo = o.newSiteInfo;
    if (!erMed) nyObs.excludeReporter = true;
    eksisterende.push(nyObs);
  }

  const lagretOk = saveObservations(eksisterende);
  if (!lagretOk) {
    showToast(t('fellestur.err_quota'), { raw: true, borderColor: '#f87171', duration: 5000 });
    return;
  }

  const goToList = await showConfirmDialog({
    id: 'fellestur-goto-list-dialog',
    title: t('fellestur.go_to_list_title'),
    message: t('fellestur.confirm_go_to_list'),
    cancelText: t('fellestur.stay_here_btn'),
    confirmText: t('fellestur.go_to_list_btn'),
  });
  if (goToList) {
    location.href = '/?open=list';
  }
}

// ---------- Oppstart ----------

(async function init() {
  const kode = hentKodeFraUrl();
  if (!kode) {
    const aktiv = hentAktivFellestur();
    if (aktiv) {
      settKodeIUrl(aktiv.kode);
      state.kode = aktiv.kode;
      await lastOgVisAktivTur();
      return;
    }
    renderValg();
    return;
  }
  state.kode = kode;
  await lastOgVisAktivTur();
})();
