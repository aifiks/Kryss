/**
 * Eksport-modul for CSV-eksport, kopiering og sletting av observasjoner
 */

import { toCsv } from './observations.js';
import { flashButton, showToast, showConfirmDialog } from './ui.js';
import { appendSentBatch, loadAoDirectAutoClear, loadBekreftSending, isNynorsk, speciesDisplayName, artsnavnFraAo } from './storage.js';
import { aoAuthBody, loadSpeciesGroupsIndex, getCachedPrivateSites, lagrePrivateAoLokaliteter, fetchAndCachePrivateSites } from './api.js';
import { t } from './i18n.js';
import { isOfflineMode } from './offline-db.js';
import { hentAktivFellestur } from './fellestur-client.js';
import { aktivInnhentetListe } from './arbeidsliste-lokal.js';
import { kontoKontekst, sammeKontoKontekst } from './arbeidsliste-sesjon.js';
import { finnAo2FelterForLista, hentAo2FeltLabels } from './ao2-fields.js';
import { hentAoStatusTilstand, settAo2NedeLokalt } from './ao-status.js';
import {
  markObservationsAo3Pending,
  syncAo3PendingConfirmBanner,
} from './ao3-health.js';

export { syncAo3PendingConfirmBanner };

let senderTilAo = false;
const UAVKLARTE_AO_FUNN = 'ao_uavklarte_funn_v1';
let uavklarteFunnUtenLagring = null;

export function oppdaterOpprettedeLokaliteterIKo(
  createdSites,
  observations,
  { getCachedSites = getCachedPrivateSites, saveCachedSites = lagrePrivateAoLokaliteter } = {},
) {
  if (!createdSites || typeof createdSites !== 'object') return false;
  const cached = getCachedSites();
  let cacheEndra = false;
  const oppdatertCache = cached.map((s) => {
    const realId = s && createdSites[String(s.id)];
    const realNum = realId != null ? Number(realId) : NaN;
    if (!Number.isFinite(realNum) || realNum <= 0) return s;
    cacheEndra = true;
    const { pendingAo3Create, newSiteInfo, ...rest } = s;
    return { ...rest, id: realNum };
  });
  if (cacheEndra) {
    saveCachedSites(oppdatertCache, 'ao3');
    try {
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('ao:private-sites-updated', { detail: { sites: oppdatertCache, via: 'ao3' } }));
      }
    } catch {
      // Ignorer i testmiljø utan window/CustomEvent
    }
    if (saveCachedSites === lagrePrivateAoLokaliteter) {
      fetchAndCachePrivateSites().catch(() => {});
    }
  }
  let koEndra = false;
  if (Array.isArray(observations)) {
    observations.forEach((o) => {
      if (!o || o.placeId == null) return;
      const realId = createdSites[String(o.placeId)];
      const realNum = realId != null ? Number(realId) : NaN;
      if (!Number.isFinite(realNum) || realNum <= 0) return;
      o.placeId = realNum;
      delete o.newSiteInfo;
      koEndra = true;
    });
  }
  return koEndra;
}

export function _aoFunnNøkkel(funn) {
  const medobs = Array.isArray(funn.coObservers)
    ? funn.coObservers
        .map((c) => (typeof c === 'object' && c ? (c.alias || c.name || '') : String(c || '')))
        .filter(Boolean)
    : [];
  return JSON.stringify([
    'v2',
    funn.species?.taxonName || '',
    funn.placeId || funn.placeName || '',
    funn.timestamp || '',
    funn.tilKlokkeslett || '',
    funn.count ?? null,
    String(funn.speciesGroupId || funn.species?.speciesGroupId || '8'),
    funn.unit || '',
    funn.age || '',
    funn.gender || '',
    funn.activity || '',
    funn.discoveryMethod || '',
    funn.comment || '',
    funn.privateComment || '',
    funn.hideUntil || '',
    Boolean(funn.secondhand),
    Boolean(funn.uncertain),
    Boolean(funn.notSpontaneous),
    Boolean(funn.interesting),
    Boolean(funn.notRefound),
    Boolean(funn.notFound),
    Boolean(funn.excludeReporter),
    medobs,
  ]);
}

function lesUavklarteFunn() {
  if (uavklarteFunnUtenLagring) return uavklarteFunnUtenLagring;
  try {
    const rå = JSON.parse(localStorage.getItem(UAVKLARTE_AO_FUNN) || '[]');
    if (!Array.isArray(rå)) return new Set();
    // Ignorer gamle grove 3-feltsnøkler (kun [art, sted, tid]) som ga falske treff
    // når brukeren hadde et annet eller endret funn på samme art/sted/dato.
    return new Set(rå.filter((k) => typeof k === 'string' && k.startsWith('["v2",')));
  } catch {
    return new Set();
  }
}

function oppdaterUavklarteFunn(funn, uavklart) {
  const nøkler = lesUavklarteFunn();
  for (const observasjon of funn) {
    const nøkkel = _aoFunnNøkkel(observasjon);
    if (uavklart) nøkler.add(nøkkel);
    else nøkler.delete(nøkkel);
  }
  try {
    localStorage.setItem(UAVKLARTE_AO_FUNN, JSON.stringify([...nøkler]));
    uavklarteFunnUtenLagring = null;
  } catch {
    uavklarteFunnUtenLagring = nøkler;
  }
}

export function aoSendingPagar() {
  return senderTilAo;
}

function _formaterSendTid(sekund) {
  const s = Math.max(0, Math.floor(sekund));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return `${m}:${String(rest).padStart(2, '0')}`;
}

/**
 * Gjer «Publiser på AO»-knappen om til ein tidtakar med direkte framdrift
 * (t.d. «Sender til AO: 4/11») og ein Avbryt-knapp i same knapperad, utan
 * eigen framdriftsboks nedanfor knappen.
 */
function _startSendKnapp(dom, { total = 0, onCancel } = {}) {
  const btn = dom?.aoDirectBtn;
  if (dom?.aoDirectStatus) {
    dom.aoDirectStatus.style.display = 'none';
  }
  if (!btn || typeof btn.insertAdjacentElement !== 'function' || !btn.parentNode) {
    return { oppdater() {}, avslutt() {} };
  }

  const eksisterande = btn.parentNode.querySelector('#ao-direct-sending');
  if (eksisterande) eksisterande.remove();

  const wrap = document.createElement('div');
  wrap.id = 'ao-direct-sending';
  wrap.className = 'ao-direct-sending';

  const fill = document.createElement('div');
  fill.className = 'ao-direct-sending-fill is-indeterminate';
  fill.setAttribute('aria-hidden', 'true');

  const track = document.createElement('div');
  track.className = 'ao-direct-sending-track';
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  track.setAttribute('aria-label', t('export.sending_progress_label'));

  const bar = document.createElement('div');
  bar.className = 'ao-direct-sending-bar is-indeterminate';
  track.appendChild(bar);

  const row = document.createElement('div');
  row.className = 'ao-direct-sending-row';

  const label = document.createElement('span');
  label.className = 'ao-direct-sending-label';
  label.setAttribute('role', 'status');
  label.setAttribute('aria-live', 'polite');

  const textEl = document.createElement('span');
  textEl.className = 'ao-direct-sending-text';
  textEl.textContent = total > 0
    ? t('export.sending_btn_progress', { done: 0, total })
    : t('export.sending_btn_starting');

  const timerEl = document.createElement('span');
  timerEl.className = 'ao-direct-sending-timer';
  timerEl.textContent = _formaterSendTid(0);

  label.append(textEl, timerEl);

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.id = 'ao-direct-cancel-btn';
  cancelBtn.className = 'ao-direct-cancel-btn';
  cancelBtn.textContent = t('common.cancel');

  row.append(label, cancelBtn);
  wrap.append(fill, row, track);

  btn.hidden = true;
  btn.insertAdjacentElement('afterend', wrap);

  const startTs = Date.now();
  let sisteSek = 0;
  let avslutta = false;

  const oppdaterTid = () => {
    if (avslutta) return;
    const sek = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
    if (sek !== sisteSek) {
      sisteSek = sek;
      timerEl.textContent = _formaterSendTid(sek);
    }
  };
  const timerId = setInterval(oppdaterTid, 250);

  const avslutt = () => {
    if (avslutta) return;
    avslutta = true;
    clearInterval(timerId);
    wrap.remove();
    btn.hidden = false;
  };

  cancelBtn.addEventListener('click', () => {
    if (avslutta) return;
    cancelBtn.disabled = true;
    onCancel?.();
  });

  const oppdater = (tekst, pct = null) => {
    if (avslutta) return;
    if (dom?.aoDirectStatus) {
      dom.aoDirectStatus.style.display = 'none';
    }
    if (tekst) textEl.textContent = tekst;
    if (pct == null || !Number.isFinite(pct)) {
      fill.classList.add('is-indeterminate');
      bar.classList.add('is-indeterminate');
      fill.style.width = '';
      bar.style.width = '';
      track.removeAttribute('aria-valuenow');
    } else {
      const klem = Math.max(4, Math.min(100, Math.round(pct)));
      fill.classList.remove('is-indeterminate');
      bar.classList.remove('is-indeterminate');
      fill.style.width = `${klem}%`;
      bar.style.width = `${klem}%`;
      track.setAttribute('aria-valuenow', String(klem));
    }
  };

  return { oppdater, avslutt };
}

function _statusColor(type) {
  const light = document.body.classList.contains('theme-light');
  const colors = {
    info:    light ? '#2563eb' : '#93c5fd',
    success: light ? '#16a34a' : '#86efac',
    error:   light ? '#dc2626' : '#fca5a5',
  };
  return colors[type];
}

// Hvor lenge et hentet kø-antall regnes som ferskt nok å vise. Køen endrer seg bare
// ved at brukeren selv gjør noe hos AO, så et par minutter er rikelig — og sparer et
// AO-kall per gang lista endres (renderObservations kaller inn hit ofte).
const _KO_CACHE_MS = 120000;
let _koCache = { ts: 0, count: null, via: null };
let _koHenter = null;

/**
 * Vis en nøytral opplysning over «Publiser til AO» hvis det ALLEREDE ligger funn til
 * gjennomgang («Kontroller funn») hos AO.
 *
 * Hensikten er at scoped publisering ikke skal være usynlig: ligger det noe der fra før,
 * publiserer appen kun din egen sending og lar resten stå — det bør man få vite FØR man
 * trykker send, ikke oppdage etterpå. Se docs/ao-publish-selective-capture.md.
 *
 * Rent opplysende og best-effort: feiler kallet, eller svarer AO «vet ikke» (null), vises
 * ingenting. En tom kø (0) er normaltilfellet og skal heller ikke si noe.
 */
export async function oppdaterAoKoHint(dom, { force = false } = {}) {
  const hint = dom.aoKoHint || document.getElementById('ao-queue-hint');
  if (!hint) return;

  const vis = (count, via = null) => {
    if (!count) { hint.style.display = 'none'; return; }
    hint.style.display = 'block';
    const url = via === 'ao3'
      ? 'https://mobil.artsobservasjoner.no/contribute/unpublished-sightings'
      : 'https://www.artsobservasjoner.no/ReviewSighting';
    hint.innerHTML = `${t('export.queue_hint', { count })}<br>`
      + `<a href="${url}" target="_blank" rel="noopener">${t('export.queue_see_link')}</a>`;
  };

  // I streng Offline-modus eller under omvisinga skal det ikkje gjerast bakgrunnskall mot nettverket
  if (isOfflineMode() || (typeof document !== 'undefined' && document.body?.dataset?.kryssTour === '1')) return;

  // Fersk nok frå sist? Vis utan å spørja AO på nytt — med mindre kallaren krev fersk sjekk
  // (t.d. når brukaren opnar «Liste / Send»).
  if (!force && Date.now() - _koCache.ts < _KO_CACHE_MS) { vis(_koCache.count, _koCache.via); return; }
  // Eit kall er allereie undervegs — ikkje start eit parallelt.
  if (_koHenter) return _koHenter;

  let tokens = {};
  try {
    tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}') || {};
  } catch {
    tokens = {};
  }
  const hasAo2 = Boolean(tokens.loginToken && tokens.authCookie);
  const hasAo3 = Boolean(tokens.ao3Cookies && tokens.ao3UserId);
  if (!hasAo2 && !hasAo3) {
    hint.style.display = 'none';
    return;
  }

  _koHenter = (async () => {
    try {
      const res = await fetch('/api/ao-queue-count', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(aoAuthBody(tokens))
      });
      const data = await res.json();
      // null = «kunne ikke spørre AO», ikke «tom» — da cacher vi ingenting og viser ingenting.
      if (typeof data.count === 'number') {
        _koCache = { ts: Date.now(), count: data.count, via: data.via || null };
        vis(data.count, data.via || null);
      }
    } catch (_) {
      // Stille: et hint som ikke kan hentes skal aldri stå i veien for å sende.
    } finally {
      _koHenter = null;
    }
  })();
  return _koHenter;
}

function _obsSpeciesGroupId(obs) {
  return String((obs && (obs.speciesGroupId || (obs.species && obs.species.speciesGroupId))) || '8');
}

export function groupObservationsBySpeciesGroup(observations) {
  const byGroup = new Map();
  (observations || []).forEach((obs) => {
    const gid = _obsSpeciesGroupId(obs);
    if (!byGroup.has(gid)) byGroup.set(gid, []);
    byGroup.get(gid).push(obs);
  });
  const result = [];
  if (byGroup.has('8')) {
    result.push({ groupId: '8', items: byGroup.get('8') });
    byGroup.delete('8');
  }
  byGroup.forEach((items, groupId) => {
    result.push({ groupId, items });
  });
  return result;
}

function _artsGruppeVisning(groupId, index) {
  const groups = (index && Array.isArray(index.groups)) ? index.groups : [];
  const meta = groups.find((g) => g && String(g.id) === String(groupId));
  if (meta) {
    const name = isNynorsk() ? (meta.nameNn || meta.nameNb) : (meta.nameNb || meta.nameNn);
    return {
      icon: meta.icon || '🌿',
      name: name || t('export.group_picker.unknown', { id: groupId }),
      slug: (meta.nameNb || `gruppe-${groupId}`).toLowerCase().replace(/[^a-z0-9æøå-]+/gi, '-'),
    };
  }
  if (String(groupId) === '8') {
    return { icon: '🦉', name: t('export.group_picker.birds'), slug: 'fugler' };
  }
  if (String(groupId) === '11') {
    return { icon: '🦌', name: t('export.group_picker.mammals'), slug: 'pattedyr' };
  }
  return { icon: '🌿', name: t('export.group_picker.unknown', { id: groupId }), slug: `gruppe-${groupId}` };
}

function _downloadCsvFile(csv, filename) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function _visArtsgruppeEksportDialog({ mode, groups, dom }) {
  let index = null;
  try {
    index = await loadSpeciesGroupsIndex();
  } catch (_) {}

  const id = 'species-group-export-modal';
  const eksisterende = document.getElementById(id);
  if (eksisterende) eksisterende.remove();

  const overlay = document.createElement('div');
  overlay.id = id;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  Object.assign(overlay.style, {
    position: 'fixed', inset: '0', zIndex: '10050', background: 'rgba(0,0,0,0.55)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
  });

  const box = document.createElement('div');
  Object.assign(box.style, {
    background: 'var(--card-bg, #1e293b)', color: 'var(--text, #f8fafc)',
    borderRadius: '14px', padding: '20px', maxWidth: '410px', width: '100%',
    boxShadow: '0 8px 32px rgba(0,0,0,0.35)',
    border: '1px solid var(--border, rgba(148,163,184,0.25))',
  });

  const heading = document.createElement('h3');
  Object.assign(heading.style, { margin: '0 0 10px 0', fontSize: '1.05em' });
  heading.textContent = t(`export.group_picker.title_${mode}`);

  const text = document.createElement('p');
  Object.assign(text.style, { margin: '0 0 14px 0', fontSize: '0.9em', lineHeight: '1.45', color: 'var(--muted, #94a3b8)' });
  text.textContent = t(`export.group_picker.body_${mode}`);

  box.append(heading, text);

  groups.forEach(({ groupId, items }) => {
    const info = _artsGruppeVisning(groupId, index);
    const lowerName = info.name.toLowerCase();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.speciesGroupId = String(groupId);
    btn.textContent = t(`export.group_picker.btn_${mode}`, {
      icon: info.icon,
      name: lowerName,
      count: items.length,
    });
    btn.style.cssText = 'padding:11px 14px;border-radius:8px;font-size:0.93em;cursor:pointer;width:100%;margin-top:8px;border:none;background:var(--accent,#3b82f6);color:#fff;font-weight:600;text-align:left;';

    btn.addEventListener('click', async () => {
      const csv = toCsv(items, { speciesGroupId: groupId });
      if (!csv) return;
      try {
        if (mode === 'export') {
          _downloadCsvFile(csv, `observasjoner-${info.slug}.csv`);
          if (dom && dom.exportBtn) flashButton(dom.exportBtn, t('export.flash_downloaded'));
        } else if (mode === 'copy') {
          await copyToClipboard(csv);
          if (dom && dom.copyBtn) flashButton(dom.copyBtn, t('export.flash_copied'));
        } else {
          await copyToClipboard(csv);
          window.open('https://www.artsobservasjoner.no/ImportSighting', '_blank');
          if (dom && dom.copyOpenBtn) flashButton(dom.copyOpenBtn, t('export.flash_opened'));
          fetch('/api/log-export', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'copy_open', speciesGroupId: groupId }),
          }).catch(() => {});
        }
        btn.style.background = '#16a34a';
        btn.textContent = t(`export.group_picker.btn_${mode}_done`, {
          icon: info.icon,
          name: lowerName,
          count: items.length,
        });
      } catch (e) {
        console.warn('Kunne ikke eksportere artsgruppe', groupId, e);
        showToast(t('export.clipboard_failed'));
      }
    });
    box.appendChild(btn);
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = t('common.close');
  closeBtn.style.cssText = 'padding:10px 14px;border-radius:8px;font-size:0.92em;cursor:pointer;width:100%;margin-top:12px;border:1px solid var(--border,rgba(148,163,184,0.25));background:transparent;color:var(--muted,#94a3b8);';

  const close = () => {
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKeyDown);

  box.appendChild(closeBtn);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
}

export function handleExport(observations, dom) {
  const groups = groupObservationsBySpeciesGroup(observations);
  if (!groups.length) return;
  if (groups.length > 1) {
    _visArtsgruppeEksportDialog({ mode: 'export', groups, dom });
    return;
  }

  const [{ groupId, items }] = groups;
  const csv = toCsv(items, { speciesGroupId: groupId });
  if (!csv) return;

  const filename = groupId === '8' ? 'kryss-observasjoner.csv' : `kryss-gruppe-${groupId}.csv`;
  _downloadCsvFile(csv, filename);
  if (dom && dom.exportBtn) flashButton(dom.exportBtn, t('export.flash_downloaded'));
}

async function copyToClipboard(csv) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(csv);
  } else {
    const ta = document.createElement('textarea');
    ta.value = csv;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      if (!document.execCommand('copy')) throw new Error(t('export.clipboard_failed'));
    } finally {
      document.body.removeChild(ta);
    }
  }
}

export async function handleCopy(observations, dom) {
  const groups = groupObservationsBySpeciesGroup(observations);
  if (!groups.length) return;
  if (groups.length > 1) {
    await _visArtsgruppeEksportDialog({ mode: 'copy', groups, dom });
    return;
  }

  const [{ groupId, items }] = groups;
  const csv = toCsv(items, { speciesGroupId: groupId });
  if (!csv) return;

  try {
    await copyToClipboard(csv);
    if (dom && dom.copyBtn) flashButton(dom.copyBtn, t('export.flash_copied'));
  } catch (e) {
    console.warn('Kunne ikke kopiere CSV til utklippstavlen', e);
  }
}

export async function handleCopyAndOpen(observations, dom) {
  if (typeof document !== 'undefined' && document.body?.dataset?.kryssTour === '1') {
    showToast(t('tour.demo_send_blocked'));
    return;
  }
  const groups = groupObservationsBySpeciesGroup(observations);
  if (!groups.length) return;
  if (groups.length > 1) {
    await _visArtsgruppeEksportDialog({ mode: 'copy_open', groups, dom });
    return;
  }

  const [{ groupId, items }] = groups;
  const csv = toCsv(items, { speciesGroupId: groupId });
  if (!csv) return;

  try {
    await copyToClipboard(csv);
    window.open('https://www.artsobservasjoner.no/ImportSighting', '_blank');
    if (dom && dom.copyOpenBtn) flashButton(dom.copyOpenBtn, t('export.flash_opened'));
    fetch('/api/log-export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'copy_open', speciesGroupId: groupId }) }).catch(() => {});
  } catch (e) {
    console.warn('Kunne ikke kopiere CSV til utklippstavlen', e);
  }
}

const AO3_IMPORT_URL = 'https://mobil.artsobservasjoner.no/contribute/import';

export async function handleCopyAo3(observations, dom, callbacks = {}) {
  if (typeof document !== 'undefined' && document.body?.dataset?.kryssTour === '1') {
    showToast(t('tour.demo_send_blocked'));
    return;
  }
  if (!observations || !observations.length) return;
  const csv = toCsv(observations, { ao3: true });
  if (!csv) return;

  let fane = null;
  try {
    const kopiering = copyToClipboard(csv);
    // Opna fana medan nettlesaren framleis reknar det som eit brukarklikk.
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      fane = window.open('about:blank', '_blank');
      if (fane) fane.opener = null;
    }
    await kopiering;
    if (fane && !fane.closed && fane.location && typeof fane.location.replace === 'function') {
      fane.location.replace(AO3_IMPORT_URL);
    } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(AO3_IMPORT_URL, '_blank', 'noopener');
    }
    if (dom && dom.copyAo3Btn) flashButton(dom.copyAo3Btn, t('export.flash_opened'));
    showToast(t('export.ao3_copied'));

    markObservationsAo3Pending(observations);
    callbacks?.saveState?.();
    callbacks?.doRenderObservations?.();
    syncAo3PendingConfirmBanner(observations, dom, {
      ...callbacks,
      appendSentBatch,
      showToast,
    });

    fetch('/api/log-export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'copy_ao3' }),
      keepalive: true,
    }).catch(() => {});
  } catch (e) {
    fane?.close?.();
    console.warn('Kunne ikke kopiere AO3-CSV til utklippstavlen', e);
    showToast(t('export.clipboard_failed'));
  }
}

function feilVedAoSending(svar, standardmelding) {
  const feil = new Error(svar.error || standardmelding);
  feil.code = svar.code;
  return feil;
}

function visAo3Valg(dom, tekst, ...handlinger) {
  const status = dom.aoDirectStatus;
  status.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(234,179,8,0.1);border:1px solid rgba(234,179,8,0.4);color:${_statusColor('error')};`;
  const melding = document.createElement('p');
  melding.setAttribute('role', 'status');
  melding.textContent = tekst;
  const liste = handlinger.filter(Boolean);
  if (liste.length <= 1) {
    status.replaceChildren(melding, ...liste);
  } else {
    const rad = document.createElement('div');
    rad.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px;';
    rad.append(...liste);
    status.replaceChildren(melding, rad);
  }
  return melding;
}

function visAo3Reserve(dom, utvalg, gyldig, opts = {}, callbacks = {}) {
  let tekst = opts.ao2Utilgjengeleg ? t('export.ao3_manual_ao2_unavailable') : t('export.ao3_manual_intro');
  if (utvalg.some((obs) => obs.photo || obs.interesting)) {
    tekst += t('export.ao3_manual_photos');
  }
  const kopier = document.createElement('button');
  kopier.type = 'button';
  kopier.className = 'btn btn-secondary-action';
  kopier.textContent = t('export.ao3_copy_open_btn');
  const melding = visAo3Valg(dom, tekst, kopier);

  kopier.addEventListener('click', async () => {
    if (senderTilAo) return;
    if (!gyldig()) {
      melding.textContent = t('export.ao3_list_changed');
      return;
    }
    kopier.disabled = true;
    let fane;
    try {
      const kopiering = copyToClipboard(toCsv(utvalg, { ao3: true }));
      // Åpne fanen mens nettleseren fortsatt regner det som et brukerklikk.
      fane = window.open('about:blank', '_blank');
      if (fane) fane.opener = null;
      await kopiering;
      oppdaterUavklarteFunn(utvalg, true);
      markObservationsAo3Pending(utvalg);
      callbacks?.saveState?.();
      callbacks?.doRenderObservations?.();
      syncAo3PendingConfirmBanner(utvalg, dom, {
        ...callbacks,
        appendSentBatch,
        showToast,
      });
      fetch('/api/log-export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'copy_ao3' }), keepalive: true,
      }).catch(() => {});
    } catch {
      fane?.close();
      melding.textContent = t('export.clipboard_failed');
      kopier.disabled = false;
      return;
    }
    const adresse = AO3_IMPORT_URL;
    melding.textContent = t('export.ao3_copied');
    if (fane && !fane.closed) {
      fane.location.replace(adresse);
      kopier.disabled = false;
    } else {
      const åpne = document.createElement('a');
      åpne.href = adresse;
      åpne.target = '_blank';
      åpne.rel = 'noopener';
      åpne.className = kopier.className;
      åpne.textContent = t('export.ao3_open_btn');
      kopier.replaceWith(åpne);
    }
  });
}

// AO underkjenner observasjoner med tidspunkt frem i tid («Angi et tidspunkt som ikke
// er passert») — de importeres, men publiseres aldri. Fang dem her, ikke i AOs
// gjennomgangskø. Observasjoner kan ha fått fremtidig tid via redigeringsmodalen,
// feil dato ved etterregistrering, eller feilstilt klokke.
function _findFutureObservation(observations) {
  const now = new Date();
  return observations.find((o) => {
    const from = o.timestamp ? new Date(o.timestamp) : null;
    const to = o.tilKlokkeslett ? new Date(o.tilKlokkeslett) : null;
    return (from && !isNaN(from) && from > now) || (to && !isNaN(to) && to > now);
  });
}

// Lista tømmes ikke automatisk etter sending. Svarer brukeren nei på «tøm lista?» og
// registrerer nye funn senere, ville et nytt trykk sendt de gamle på nytt — og de blir
// liggende dobbelt i AO uten at noe sa fra. Dialogen er stille når alt er nytt.
function _visDublettAdvarsel(antallSendt, antallTotalt, sendtTs) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', zIndex: '1000', background: 'rgba(0,0,0,0.5)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
    });

    const box = document.createElement('div');
    Object.assign(box.style, {
      background: 'var(--card-bg, #1e293b)', borderRadius: '12px', padding: '20px',
      maxWidth: '380px', width: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
    });

    const nye = antallTotalt - antallSendt;
    const naar = sendtTs ? new Date(sendtTs) : null;
    const naarTekst = naar && !isNaN(naar)
      ? ` ${naar.toDateString() === new Date().toDateString() ? t('export.dup_today') : t('export.dup_earlier')} ${t('ui.location.time_prefix')} ${String(naar.getHours()).padStart(2, '0')}:${String(naar.getMinutes()).padStart(2, '0')}`
      : '';

    const knapp = 'padding:9px 14px;border-radius:8px;font-size:0.9em;cursor:pointer;width:100%;margin-top:8px;';
    box.innerHTML = `
      <h3 style="margin:0 0 10px 0;font-size:1.05em;">${t('export.dup_title')}</h3>
      <p style="margin:0 0 16px 0;font-size:0.9em;line-height:1.45;">
        ${t('export.dup_body', { sent: antallSendt, total: antallTotalt, when: naarTekst })}
      </p>
      <button id="dub-nye" style="${knapp}border:none;background:var(--accent,#3b82f6);color:#fff;font-weight:500;">
        ${nye === 1 ? t('export.dup_send_one_new') : t('export.dup_send_n_new', { n: nye })}
      </button>
      <button id="dub-alt" style="${knapp}border:1px solid var(--border,rgba(148,163,184,0.25));background:transparent;color:var(--text);">
        ${t('export.dup_send_all')}
      </button>
      <button id="dub-avbryt" style="${knapp}border:none;background:transparent;color:var(--muted);">
        ${t('common.cancel')}
      </button>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const svar = (verdi) => { overlay.remove(); resolve(verdi); };
    box.querySelector('#dub-nye').addEventListener('click', () => svar('kun-nye'));
    box.querySelector('#dub-alt').addEventListener('click', () => svar('alt'));
    box.querySelector('#dub-avbryt').addEventListener('click', () => svar('avbryt'));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) svar('avbryt'); });
  });
}

/**
 * Vis bekreftelsesdialog når brukeren forsøker å sende inn observasjoner til AO
 * mens streng Offline-modus er aktiv. Varsler om nettverksbruk og at mobildatakostnader kan påløpe.
 * @param {number} antall
 * @returns {Promise<boolean>} true hvis brukeren tillater nettverksbruk for innsendingen
 */
export function _visOfflineInnsendingBekreftelse(antall) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.id = 'offline-send-confirm-modal';
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', zIndex: '1000', background: 'rgba(0,0,0,0.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
    });

    const box = document.createElement('div');
    Object.assign(box.style, {
      background: 'var(--card-bg, #1e293b)', borderRadius: '14px', padding: '20px',
      maxWidth: '390px', width: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.35)',
      border: '1px solid var(--border, rgba(148,163,184,0.25))',
    });

    const knapp = 'padding:10px 14px;border-radius:8px;font-size:0.92em;cursor:pointer;width:100%;margin-top:8px;';
    const obsOrd = antall === 1 ? t('observations.word_singular') : t('observations.word_plural');
    const obsTekst = `${antall} ${obsOrd}`;
    box.innerHTML = `
      <h3 style="margin:0 0 10px 0;font-size:1.05em;">${t('export.offline_title')}</h3>
      <p style="margin:0 0 16px 0;font-size:0.9em;line-height:1.45;">
        ${t('export.offline_body', { obsText: obsTekst })}
      </p>
      <button type="button" id="offline-send-tillat" style="${knapp}border:none;background:var(--accent,#3b82f6);color:#fff;font-weight:600;">
        ${t('export.offline_allow_btn')}
      </button>
      <button type="button" id="offline-send-avbryt" style="${knapp}border:1px solid var(--border,rgba(148,163,184,0.25));background:transparent;color:var(--muted);">
        ${t('common.cancel')}
      </button>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const svar = (tillat) => {
      overlay.remove();
      resolve(tillat);
    };
    box.querySelector('#offline-send-tillat').addEventListener('click', () => svar(true));
    box.querySelector('#offline-send-avbryt').addEventListener('click', () => svar(false));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) svar(false);
    });
  });
}

/**
 * Frivillig ekstra steg før sending (Innstillingar), mot utilsikta trykk på Send.
 * Avbryt har fokus, og alt anna enn «Stadfest»/«Bekreft» avbryt.
 * @param {Array} utvalg funna som skal sendast
 * @returns {Promise<boolean>}
 */
export function _visSendBekreftelse(utvalg) {
  return new Promise((resolve) => {
    const arter = new Set(utvalg.map((o) => o.species?.taxonName)).size;
    const overlay = document.createElement('div');
    overlay.id = 'send-bekreft-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'send-bekreft-tittel');
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', zIndex: '10050', background: 'rgba(0,0,0,0.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
    });

    const box = document.createElement('div');
    Object.assign(box.style, {
      background: 'var(--card-bg, #1e293b)', color: 'var(--text, #f8fafc)',
      borderRadius: '14px', padding: '20px',
      maxWidth: '390px', width: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.35)',
      border: '1px solid var(--border, rgba(148,163,184,0.25))',
    });

    const knapp = 'padding:12px 14px;min-height:44px;border-radius:8px;font-size:1em;cursor:pointer;width:100%;margin-top:8px;';
    box.innerHTML = `
      <h3 id="send-bekreft-tittel" style="margin:0 0 10px 0;font-size:1.1em;">${t('export.send_confirm_title')}</h3>
      <p style="margin:0 0 16px 0;font-size:1em;line-height:1.45;">
        ${t(arter === 1 ? 'export.send_confirm_body_single' : 'export.send_confirm_body', {
          arter, observasjoner: `${utvalg.length} ${observasjonsord(utvalg.length)}`,
        })}
      </p>
      <button type="button" id="send-bekreft-ja" style="${knapp}border:none;background:var(--accent,#3b82f6);color:#fff;font-weight:600;">
        ${t('export.send_confirm_yes')}
      </button>
      <button type="button" id="send-bekreft-avbryt" style="${knapp}border:1px solid var(--border,rgba(148,163,184,0.25));background:transparent;color:var(--text);">
        ${t('common.cancel')}
      </button>`;

    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const svar = (send) => {
      document.removeEventListener('keydown', vedTast);
      overlay.remove();
      resolve(send);
    };
    const vedTast = (e) => { if (e.key === 'Escape') svar(false); };
    document.addEventListener('keydown', vedTast);
    box.querySelector('#send-bekreft-ja').addEventListener('click', () => svar(true));
    box.querySelector('#send-bekreft-avbryt').addEventListener('click', () => svar(false));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) svar(false); });
    box.querySelector('#send-bekreft-avbryt').focus();
  });
}

/**
 * Viser en egen in-app bekreftelsesdialog i stedet for native window.confirm().
 * Native confirm() blokkeres stille (returnerer false uten dialog) i sandboxed
 * iframes og gir dårligere opplevelse i mobil-PWA.
 */
function _visBekreftDialog({ id, title, body, confirmText, cancelText = t('common.cancel'), danger = false }) {
  return new Promise((resolve) => {
    const eksisterende = id ? document.getElementById(id) : null;
    if (eksisterende) eksisterende.remove();

    const overlay = document.createElement('div');
    if (id) overlay.id = id;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', zIndex: '10050', background: 'rgba(0,0,0,0.55)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
    });

    const box = document.createElement('div');
    Object.assign(box.style, {
      background: 'var(--card-bg, #1e293b)', color: 'var(--text, #f8fafc)',
      borderRadius: '14px', padding: '20px', maxWidth: '390px', width: '100%',
      boxShadow: '0 8px 32px rgba(0,0,0,0.35)',
      border: '1px solid var(--border, rgba(148,163,184,0.25))',
    });

    const heading = document.createElement('h3');
    Object.assign(heading.style, { margin: '0 0 10px 0', fontSize: '1.05em' });
    heading.textContent = title;

    const text = document.createElement('p');
    Object.assign(text.style, { margin: '0 0 16px 0', fontSize: '0.9em', lineHeight: '1.45' });
    text.textContent = body;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.dataset.confirmAction = 'ok';
    confirmBtn.textContent = confirmText;
    confirmBtn.style.cssText = `padding:10px 14px;border-radius:8px;font-size:0.92em;cursor:pointer;width:100%;margin-top:8px;border:none;background:${danger ? '#dc2626' : 'var(--accent,#3b82f6)'};color:#fff;font-weight:600;`;

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.dataset.confirmAction = 'cancel';
    cancelBtn.textContent = cancelText;
    cancelBtn.style.cssText = 'padding:10px 14px;border-radius:8px;font-size:0.92em;cursor:pointer;width:100%;margin-top:8px;border:1px solid var(--border,rgba(148,163,184,0.25));background:transparent;color:var(--muted,#94a3b8);';

    box.append(heading, text, confirmBtn, cancelBtn);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const svar = (ok) => {
      document.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(ok);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') svar(false);
    };
    confirmBtn.addEventListener('click', () => svar(true));
    cancelBtn.addEventListener('click', () => svar(false));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) svar(false);
    });
    document.addEventListener('keydown', onKeyDown);
    confirmBtn.focus?.({ preventScroll: true });
  });
}

/**
 * Trygg parsing av SSE-hendelser fra rå tekst eller ufullstendig buffer.
 * Håndterer både standard «data: {...}\n\n», delvis overførte buffere og ren JSON.
 * @param {string} text
 * @returns {Array<object>}
 */
export function _parseSseEvents(text) {
  const events = [];
  if (!text || typeof text !== 'string') return events;

  // 1. Let etter vanlige data:-linjer
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('data:')) {
      const payload = trimmed.slice(5).trim();
      if (payload) {
        try {
          const parsed = JSON.parse(payload);
          if (parsed && typeof parsed === 'object') {
            events.push(parsed);
          }
        } catch (_) {}
      }
    }
  }

  // 2. Fallback: hvis ingen data:-linjer matchet (f.eks. ved rå JSON-respons eller kuttet format)
  if (!events.length) {
    try {
      const parsed = JSON.parse(text.trim());
      if (parsed && typeof parsed === 'object') {
        events.push(parsed);
      }
    } catch (_) {
      const matches = text.match(/\{[^{}]*"phase"\s*:\s*"[^"]+"[^{}]*\}/g);
      if (matches) {
        for (const m of matches) {
          try {
            const parsed = JSON.parse(m);
            if (parsed && typeof parsed === 'object') {
              events.push(parsed);
            }
          } catch (_) {}
        }
      }
    }
  }

  return events;
}

function observasjonsord(n) {
  return n === 1 ? t('observations.word_singular') : t('observations.word_plural');
}

/** Noko vart ikkje publisert: sei kva funn, kvifor, og kva brukaren skal gjera. */
function visDelvisSending(dom, resultat, antallMerket) {
  const uklare = resultat.notPublished || [];
  const holdt = resultat.holdt || [];
  const ikkePublisert = (resultat.heldBack || 0) + uklare.length;
  const publisert = Math.max(0, resultat.count || 0);
  const boks = dom.aoDirectStatus;
  boks.style.cssText = 'display:block;margin-top:8px;padding:12px;border-radius:8px;font-size:1rem;line-height:1.45;background:rgba(234,179,8,0.14);border:2px solid #eab308;color:inherit;';
  boks.setAttribute('role', 'alert');

  const linje = (tekst, stil = 'margin:6px 0 0') => {
    const p = document.createElement('p');
    p.style.cssText = stil;
    p.textContent = tekst;
    return p;
  };
  const punkter = document.createElement('ul');
  punkter.style.cssText = 'margin:6px 0 0;padding-left:20px;';
  const punkt = (tekst) => punkter.appendChild(document.createElement('li')).append(tekst);
  for (const h of holdt) {
    const navn = [artsnavnFraAo(h.art), h.tider?.[0]].filter(Boolean).join(' ');
    punkt(`${navn}: ${h.kode === 'ao' ? h.tekst : t(`export.partial_grunn_${h.kode}`)}`);
  }
  if (!holdt.length && resultat.heldBackDetails) {
    punkt(resultat.heldBackDetails);
  }
  uklare.forEach((art) => punkt(`${artsnavnFraAo(art)}: ${t('export.partial_grunn_uklar')}`));

  const lenke = document.createElement('a');
  lenke.href = 'https://www.artsobservasjoner.no/ReviewSighting';
  lenke.target = '_blank';
  lenke.rel = 'noopener';
  lenke.className = 'btn btn-secondary-action';
  lenke.style.cssText = 'display:inline-block;margin-top:10px;text-decoration:none;';
  lenke.textContent = t('export.partial_open');

  const deler = [linje(t('export.partial_title', { count: ikkePublisert, ord: observasjonsord(ikkePublisert) }),
    'margin:0;font-weight:700;')];
  if (punkter.children.length) deler.push(punkter);
  if (publisert) {
    deler.push(linje(t(antallMerket === publisert ? 'export.partial_ok_marked' : 'export.partial_ok_unmarked',
      { count: publisert, ord: observasjonsord(publisert) })));
  }
  deler.push(linje(t('export.partial_action')), lenke);
  boks.replaceChildren(...deler);
  boks.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}

export async function handleDirectSend(observations, dom, callbacks) {
  if (typeof document !== 'undefined' && document.body?.dataset?.kryssTour === '1') {
    showToast(t('tour.demo_send_blocked'));
    return;
  }
  if (!observations.length || senderTilAo) return;

  const username = localStorage.getItem('ao_username');
  let tokens = {};
  try {
    tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
  } catch {}
  const hasAo2 = Boolean(tokens.loginToken && tokens.authCookie);
  const hasAo3 = Boolean(tokens.ao3Cookies && tokens.ao3UserId);
  if (!username || (!hasAo2 && !hasAo3)) return;
  const password = '';

  const innhentet = aktivInnhentetListe();
  const sammeListe = () => !hentAktivFellestur() && aktivInnhentetListe()?.kopiId === innhentet?.kopiId;
  const konto = kontoKontekst();

  const future = _findFutureObservation(observations);
  if (future) {
    const navn = speciesDisplayName(future.species) || (future.species && future.species.taxonName) || t('export.future_obs_fallback');
    dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:${_statusColor('error')};`;
    dom.aoDirectStatus.textContent = t('export.future_obs_error', { name: navn });
    return;
  }

  if (innhentet) {
    const kopitid = new Date(innhentet.lagretTs * 1000).toLocaleString('nb-NO');
    const godkjent = await _visBekreftDialog({
      id: 'innhentet-send-confirm-modal',
      title: t('export.confirm.copied_title'),
      body: t('export.confirm.copied_body', { kopitid }),
      confirmText: t('export.confirm.publish_anyway'),
    });
    if (!godkjent) return;
  }

  // Allerede publiserte funn i lista → la brukeren velge før noe sendes
  let utvalg = [...observations];
  const alleredeSendt = observations.filter((o) => o.sentTs);
  if (alleredeSendt.length) {
    const valg = await _visDublettAdvarsel(alleredeSendt.length, observations.length,
                                           alleredeSendt[0].sentTs);
    if (valg === 'avbryt') return;
    if (valg === 'kun-nye') {
      utvalg = observations.filter((o) => !o.sentTs);
      if (!utvalg.length) return;
    }
  }

  const uavklarte = lesUavklarteFunn();
  if (utvalg.some((o) => uavklarte.has(_aoFunnNøkkel(o)))) {
    const godkjent = await _visBekreftDialog({
      id: 'uavklarte-send-confirm-modal',
      title: t('export.confirm.unresolved_title'),
      body: t('export.confirm.unresolved_body'),
      confirmText: t('export.confirm.publish_anyway'),
    });
    if (!godkjent) return;
  }

  const total = utvalg.length;

  // I streng Offline-modus spørres brukeren alltid før nettverket tas i bruk til innsending
  let allowOfflineBypass = false;
  if (isOfflineMode()) {
    const tillatNettverk = await _visOfflineInnsendingBekreftelse(total);
    if (!tillatNettverk) return;
    allowOfflineBypass = true;
  } else if (loadBekreftSending() && !(await _visSendBekreftelse(utvalg))) {
    return;
  }

  // Funn merkte med excludeReporter (t.d. frå fellestur der brukaren fjerna
  // haka på seg sjølv) krev minst éin medobservatør og må sendast via AO3,
  // sidan AO2-import alltid legg til den innlogga rapportøren som observatør.
  const harExcludeReporter = utvalg.some((o) => Boolean(o && o.excludeReporter));
  if (harExcludeReporter) {
    const utenMedobs = utvalg.find((o) => {
      if (!o || !o.excludeReporter) return false;
      const gyldige = Array.isArray(o.coObservers)
        ? o.coObservers.filter((c) => {
            const n = c && typeof c === 'object' ? (c.name || c.alias || '') : String(c || '');
            return n.trim() !== '';
          })
        : [];
      return gyldige.length === 0;
    });
    if (utenMedobs) {
      const navn = speciesDisplayName(utenMedobs.species) || (utenMedobs.species && utenMedobs.species.taxonName) || t('export.future_obs_fallback');
      dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:${_statusColor('error')};`;
      dom.aoDirectStatus.textContent = t('export.exclude_reporter_missing_coobs', { name: navn });
      return;
    }
    if (!hasAo3) {
      const loggInnAo3 = document.createElement('a');
      loggInnAo3.href = '/profil.html?krever=ao3';
      loggInnAo3.className = 'btn btn-primary-action';
      loggInnAo3.textContent = t('export.ao3_login_add_btn');
      visAo3Valg(dom, t('export.exclude_reporter_requires_ao3'), loggInnAo3);
      return;
    }
  }

  const ao2Vurdering = finnAo2FelterForLista(utvalg);
  if (harExcludeReporter && ao2Vurdering.kreverAo2) {
    const feltTekst = hentAo2FeltLabels(ao2Vurdering.feltNokler).join(', ');
    dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:${_statusColor('error')};`;
    dom.aoDirectStatus.textContent = t('export.exclude_reporter_ao2_conflict', { fields: feltTekst });
    return;
  }
  if (harExcludeReporter && innhentet) {
    dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:${_statusColor('error')};`;
    dom.aoDirectStatus.textContent = t('export.exclude_reporter_copied_not_supported');
    return;
  }

  const harEpostBrukarnamn = username.includes('@');
  const kanBrukaAo3Primert = hasAo3 && !innhentet && !ao2Vurdering.kreverAo2;

  const abortController = typeof AbortController === 'function' ? new AbortController() : null;
  let brukarAvbrot = false;
  dom.aoDirectBtn.disabled = true;
  const sendKnapp = _startSendKnapp(dom, {
    total,
    onCancel: () => {
      brukarAvbrot = true;
      abortController?.abort();
    },
  });

  const extraHeaders = allowOfflineBypass ? { 'X-Allow-Offline-Network': '1' } : {};
  const listeVedStart = JSON.stringify(observations);
  let awaitingImportReceipt = false;
  let importKallStartet = false;
  let importAvvistFørInnsending = false;
  let ao3AlleredeForsokt = false;
  let sisteAo3Feil = '';
  senderTilAo = true;

  // Tøm listen automatisk ved vellykket sending dersom innstillingen er aktivert
  const doClearList = (forventetListe) => {
    if (!sammeListe() || JSON.stringify(observations) !== forventetListe) return;
    try {
      if (callbacks.lesLagretListe && JSON.stringify(callbacks.lesLagretListe()) !== forventetListe) return;
    } catch {
      return;
    }
    observations.splice(0, observations.length);
    callbacks.doRenderObservations();
    callbacks.saveState();
    if (dom.aoDirectStatus) {
      dom.aoDirectStatus.style.display = 'none';
    }
  };

  const scheduleClearList = () => {
    const forventetListe = JSON.stringify(observations);
    const shouldAutoClear = Boolean(
      (dom.aoDirectAutoClear && dom.aoDirectAutoClear.checked) ||
      loadAoDirectAutoClear()
    );
    if (shouldAutoClear) {
      setTimeout(() => {
        doClearList(forventetListe);
      }, 800);
    } else {
      setTimeout(async () => {
        try {
          const okClear = await showConfirmDialog({
            id: 'export-clear-after-send-dialog',
            title: t('export.clear_after_send_title'),
            message: t('export.confirm_clear_after_send'),
            cancelText: t('export.keep_list_btn'),
            confirmText: t('export.clear.confirm_btn'),
            danger: true,
          });
          if (okClear) {
            doClearList(forventetListe);
          }
        } catch (_) {}
      }, 500);
    }
  };

  const _oppdaterOpprettedeLokaliteter = (createdSites) =>
    oppdaterOpprettedeLokaliteterIKo(createdSites, observations);

  const merkSomSendt = (funn) => {
    oppdaterUavklarteFunn(funn, false);
    const sendtTidspunkt = new Date().toISOString();
    funn.forEach((o) => { o.sentTs = sendtTidspunkt; });
    appendSentBatch(funn.map((o) => {
      const { photo, _photoMarker, ...rest } = o;
      return photo ? { ...rest, hadPhoto: true } : rest;
    }));
    if (sammeListe() && observations.length) {
      callbacks.doRenderObservations();
      callbacks.saveState();
    }
  };

  const completeSuccessfulSend = (res) => {
    const count = (res && res.count) || total;
    dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);color:${_statusColor('success')};`;
    const mottaker = res?.via === 'ao3' ? 'AO3' : 'AO';
    const ord = observasjonsord(count);
    let statusText = t('export.sent_success', { count, ord, target: mottaker });
    if (res && res.imagesFailed && res.imagesFailed.length) {
      statusText += t('export.images_failed_warning', { list: res.imagesFailed.join(', ') });
    }
    dom.aoDirectStatus.textContent = statusText;
    dom.aoDirectBtn.disabled = false;
    fetch('/api/log-export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'direct' }) }).catch(() => {});

    const tomKandidat = sammeListe() && sammeKontoKontekst(konto) && JSON.stringify(observations) === listeVedStart;
    _oppdaterOpprettedeLokaliteter(res && res.createdSites);
    merkSomSendt(utvalg);
    if (tomKandidat && sammeListe() && observations.length) scheduleClearList();
  };

  const reserveGyldig = () => sammeListe() && sammeKontoKontekst(konto)
    && JSON.stringify(observations) === listeVedStart;

  const sendViaAo3Direkte = async (aktivKnapp = sendKnapp, aktivAbort = abortController, erAvbroten = () => brukarAvbrot) => {
    aktivKnapp.oppdater(t('export.sending_btn_progress', { done: 0, total }), null);
    oppdaterUavklarteFunn(utvalg, true);
    let resultat;
    let ao3PubliseringStarta = false;
    try {
      const mediaLicense = localStorage.getItem('ao_media_license') || undefined;
      const svar = await fetch('/api/ao3-import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          ...extraHeaders,
        },
        ...(aktivAbort ? { signal: aktivAbort.signal } : {}),
        body: JSON.stringify({
          username,
          ...(password ? { password } : {}),
          ...(tokens.ao3Cookies ? { ao3Cookies: tokens.ao3Cookies } : {}),
          ...(tokens.ao3UserId ? { ao3UserId: tokens.ao3UserId } : {}),
          observations: utvalg,
          ...(mediaLicense ? { mediaLicense } : {}),
        }),
      });
      const contentType = svar.headers?.get?.('content-type') || '';
      if (contentType.includes('text/event-stream') && svar.body) {
        let ao3Buf = '';
        if (typeof svar.body.getReader === 'function') {
          const reader = svar.body.getReader();
          const decoder = new TextDecoder();
          let ferdig = false;
          while (!ferdig) {
            const { done, value } = await reader.read();
            if (done) break;
            ao3Buf += decoder.decode(value, { stream: true });
            let sep;
            while ((sep = ao3Buf.indexOf('\n\n')) >= 0) {
              const rawEvent = ao3Buf.slice(0, sep);
              ao3Buf = ao3Buf.slice(sep + 2);
              const dataLine = rawEvent.split('\n').find((l) => l.startsWith('data:'));
              if (!dataLine) continue;
              let evt;
              try { evt = JSON.parse(dataLine.slice(5).trim()); } catch (_) { continue; }
              if (evt.phase === 'importing') {
                const tot = evt.total || total;
                const d = typeof evt.done === 'number' ? evt.done : Math.max(0, tot - (evt.remaining || 0));
                const pct = tot ? Math.round((d / tot) * 90) : null;
                aktivKnapp.oppdater(t('export.sending_btn_progress', { done: d, total: tot }), pct);
              } else if (evt.phase === 'publishing') {
                ao3PubliseringStarta = true;
                const tot = evt.total || total;
                aktivKnapp.oppdater(t('export.sending_btn_publishing', { total: tot }), 95);
              } else if (evt.phase === 'done' || evt.phase === 'error') {
                resultat = evt;
                ferdig = true;
                break;
              }
            }
          }
          if (ferdig) {
            try { await reader.cancel(); } catch (_) {}
          }
        } else {
          ao3Buf = await svar.text();
        }
        if (!resultat && ao3Buf.trim()) {
          const evts = _parseSseEvents(ao3Buf);
          resultat = [...evts].reverse().find((e) => e.phase === 'done' || e.phase === 'error');
        }
      } else {
        resultat = await svar.json();
      }
    } catch {
      // En avbrutt forespørsel kan ha opprettet utkast eller publisert funn.
    }
    if (resultat?.cancelled || resultat?.code === 'ao3_cancelled' || (erAvbroten() && !ao3PubliseringStarta)) {
      oppdaterUavklarteFunn(utvalg.filter((o) => !uavklarte.has(_aoFunnNøkkel(o))), false);
      return 'cancelled';
    }
    if (erAvbroten()) {
      return 'cancelled_uncertain';
    }
    if (resultat?.via === 'ao3' && resultat.published === true && resultat.count === total) {
      aktivKnapp.avslutt();
      completeSuccessfulSend(resultat);
      return 'published';
    }
    if (resultat?.needsLogin || resultat?.code === 'ao3_needs_login') {
      oppdaterUavklarteFunn(utvalg.filter((o) => !uavklarte.has(_aoFunnNøkkel(o))), false);
      return 'needsLogin';
    }
    if (resultat?.code === 'ao3_manual') {
      sisteAo3Feil = typeof resultat.error === 'string' ? resultat.error : '';
      oppdaterUavklarteFunn(utvalg.filter((o) => !uavklarte.has(_aoFunnNøkkel(o))), false);
      return 'manual';
    }
    aktivKnapp.avslutt();
    markObservationsAo3Pending(utvalg);
    callbacks?.saveState?.();
    callbacks?.doRenderObservations?.();
    syncAo3PendingConfirmBanner(observations, dom, {
      ...callbacks,
      appendSentBatch,
      showToast,
    });
    dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:${_statusColor('error')};`;
    dom.aoDirectStatus.textContent = t('export.ao3_unconfirmed');
    dom.aoDirectBtn.disabled = false;
    return 'unconfirmed';
  };

  const sendTilAo3 = async () => {
    if (senderTilAo) return;
    const sisteUavklarte = lesUavklarteFunn();
    if (!reserveGyldig() || utvalg.some((o) => {
      const nøkkel = _aoFunnNøkkel(o);
      return sisteUavklarte.has(nøkkel) && !uavklarte.has(nøkkel);
    })) {
      dom.aoDirectStatus.textContent = t('export.ao3_list_changed');
      return;
    }
    senderTilAo = true;
    dom.aoDirectBtn.disabled = true;
    const fallbackAbort = typeof AbortController === 'function' ? new AbortController() : null;
    let fallbackAvbrot = false;
    const fallbackKnapp = _startSendKnapp(dom, {
      total,
      onCancel: () => {
        fallbackAvbrot = true;
        fallbackAbort?.abort();
      },
    });
    let utfall = 'unconfirmed';
    try {
      utfall = await sendViaAo3Direkte(fallbackKnapp, fallbackAbort, () => fallbackAvbrot);
    } finally {
      fallbackKnapp.avslutt();
      senderTilAo = false;
      dom.aoDirectBtn.disabled = false;
    }
    if (utfall === 'cancelled') {
      showToast(t('export.send_cancelled'));
    } else if (utfall === 'cancelled_uncertain') {
      dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(234,179,8,0.12);border:1px solid rgba(234,179,8,0.4);color:${_statusColor('error')};`;
      dom.aoDirectStatus.textContent = t('export.send_cancelled_check_ao');
    } else if (utfall === 'needsLogin') {
      dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:${_statusColor('error')};`;
      dom.aoDirectStatus.textContent = t('export.ao3_session_expired');
    } else if (utfall === 'manual' && reserveGyldig()) {
      visAo3Reserve(dom, utvalg, reserveGyldig, { ao2Utilgjengeleg: true }, callbacks);
    }
  };

  try {
    if (kanBrukaAo3Primert) {
      const utfall = await sendViaAo3Direkte();
      if (utfall === 'published' || utfall === 'unconfirmed') {
        return;
      }
      if (utfall === 'cancelled') {
        sendKnapp.avslutt();
        dom.aoDirectBtn.disabled = false;
        showToast(t('export.send_cancelled'));
        return;
      }
      if (utfall === 'cancelled_uncertain') {
        sendKnapp.avslutt();
        dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(234,179,8,0.12);border:1px solid rgba(234,179,8,0.4);color:${_statusColor('error')};`;
        dom.aoDirectStatus.textContent = t('export.send_cancelled_check_ao');
        dom.aoDirectBtn.disabled = false;
        return;
      }
      ao3AlleredeForsokt = true;
      if (!reserveGyldig()) {
        throw new Error(t('export.list_or_account_changed'));
      }
      if (harExcludeReporter) {
        // Aldri fall tilbake til AO2 når eit funn skal sendast utan rapportøren,
        // sidan AO2 alltid legg til innlogga brukar som observatør.
        if (utfall === 'needsLogin') {
          const loggInnAo3 = document.createElement('a');
          loggInnAo3.href = '/profil.html?krever=ao3';
          loggInnAo3.className = 'btn btn-primary-action';
          loggInnAo3.textContent = t('export.ao3_login_add_btn');
          visAo3Valg(dom, t('export.ao3_session_expired'), loggInnAo3);
          dom.aoDirectBtn.disabled = false;
          return;
        }
        throw new Error(sisteAo3Feil || t('export.exclude_reporter_ao3_failed'));
      }
      if (!hasAo2 && !password) {
        if (utfall === 'needsLogin') {
          throw new Error(t('export.ao3_session_expired'));
        }
        throw feilVedAoSending({ code: 'ao2_unavailable_before_import' }, t('export.ao2_login_failed'));
      }
      sendKnapp.oppdater(t('export.sending_btn_progress', { done: 0, total }), null);
    }

    const hasAo3Now = Boolean(tokens.ao3Cookies && tokens.ao3UserId);
    if (!hasAo2 && !hasAo3Now && !password) {
      if (innhentet) {
        throw new Error(t('export.ao2_login_failed'));
      }
      throw feilVedAoSending({ code: 'ao2_login_via_ao3' }, t('export.ao2_login_failed'));
    }

    // Brukaren er innlogga på berre AO3, men sendinga krev AO2 (AO2-felt eller innhenta liste)
    if (!hasAo2 && hasAo3Now && !password && (ao2Vurdering.kreverAo2 || innhentet)) {
      const { ao2ErNede } = hentAoStatusTilstand();
      const feltTekst = hentAo2FeltLabels(ao2Vurdering.feltNokler).join(', ');
      let melding;
      if (innhentet) {
        melding = t(ao2ErNede === true ? 'export.ao2_required_copied_down' : 'export.ao2_required_copied');
      } else {
        melding = t(
          ao2ErNede === true ? 'export.ao2_required_fields_down' : 'export.ao2_required_fields_login',
          { fields: feltTekst }
        );
      }
      const loggInnAo2 = document.createElement('a');
      loggInnAo2.href = '/profil.html?krever=ao2';
      loggInnAo2.className = 'btn btn-primary-action';
      loggInnAo2.textContent = t('export.ao2_login_add_btn');
      const knappar = [loggInnAo2];
      if (!innhentet) {
        const kopier = document.createElement('button');
        kopier.type = 'button';
        kopier.className = 'btn btn-secondary-action';
        kopier.textContent = t('export.ao3_copy_open_btn');
        kopier.addEventListener('click', () => handleCopyAo3(utvalg, dom));
        knappar.push(kopier);
      }
      visAo3Valg(dom, melding, ...knappar);
      dom.aoDirectBtn.disabled = false;
      return;
    }

    if (password) {
      const loginResp = await fetch('/api/ao-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...extraHeaders },
        ...(abortController ? { signal: abortController.signal } : {}),
        body: JSON.stringify({
          username, password,
          ...(innhentet ? { arbeidslisteEier: innhentet.eier } : { allowAo3: harEpostBrukarnamn }),
        }),
      });
      const loginResult = await loginResp.json();
      if (!loginResp.ok || !loginResult.success) {
        throw feilVedAoSending(loginResult, t('export.login_failed'));
      }
      if (!sammeListe() || !sammeKontoKontekst(konto)) {
        throw new Error(t('export.list_or_account_changed'));
      }

      if (loginResult.via === 'ao3') {
        if (loginResult.ao3Cookies) tokens.ao3Cookies = loginResult.ao3Cookies;
        if (loginResult.ao3UserId) {
          tokens.ao3UserId = loginResult.ao3UserId;
          tokens.userId = String(loginResult.ao3UserId);
        }
      } else {
        tokens.loginToken = loginResult.loginToken;
        tokens.authCookie = loginResult.authCookie;
        tokens.userId = tokens.mapUserId || loginResult.userId;
      }
      if (!innhentet) {
        localStorage.setItem('ao_tokens', JSON.stringify(tokens));
        // Fersk sesjon: en cache med private lokaliteter hentet under den forrige,
        // eventuelt døde, sesjonen skal ikke overleve (se api.js, 09.11.2026).
        localStorage.removeItem('ao_private_sites');
      }
    }

    sendKnapp.oppdater(t('export.sending_btn_progress', { done: 0, total }), null);

    // Serveren fullfører sendingen selv om siden lukkes mens strømmen pågår.
    oppdaterUavklarteFunn(utvalg, true);
    importKallStartet = awaitingImportReceipt = true;
    const importResp = await fetch('/api/ao-import-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...extraHeaders },
      ...(abortController ? { signal: abortController.signal } : {}),
      body: JSON.stringify({
        observations: utvalg,
        loginToken: tokens.loginToken,
        authCookie: tokens.authCookie,
        ...(tokens.ao3Cookies ? { ao3Cookies: tokens.ao3Cookies } : {}),
        areaId: localStorage.getItem('ao_area') ? JSON.parse(localStorage.getItem('ao_area')).id : '',
      }),
    });

    // Feil før strømmen starter (f.eks. 400-validering) kommer som vanlig JSON
    if (!importResp.ok) {
      let msg = t('export.import_failed');
      let feilObj = null;
      try {
        const j = await importResp.json();
        if (j && j.code) feilObj = j;
        msg = (j && j.error) || msg;
      } catch (_) {
        try {
          const txt = await importResp.text();
          if (txt && txt.trim()) msg = txt.trim();
        } catch (__) { /* ignorer */ }
      }
      if (feilObj) {
        awaitingImportReceipt = false;
        throw feilVedAoSending(feilObj, msg);
      }
      // En gatewayfeil fra appens proxy sier ikke om AO2 mottok importen.
      awaitingImportReceipt = importResp.status >= 500;
      importAvvistFørInnsending = importResp.status >= 400 && importResp.status < 500;
      throw new Error(msg);
    }

    let buffer = '';
    let importResult = null;

    // Et tomt svar bekrefter aldri at AO tok imot observasjonene.
    if (importResp.status === 204 || !importResp.body) {
      throw new Error(t('export.unconfirmed_send'));
    } else if (typeof importResp.body.getReader !== 'function') {
      // Fallback for miljøer der getReader ikke er tilgjengelig: les hele kroppen som tekst
      const fullText = await importResp.text();
      const events = _parseSseEvents(fullText);
      const doneEvt = [...events].reverse().find((e) => e.phase === 'done');
      if (doneEvt) {
        importResult = doneEvt;
      } else {
        const errorEvt = [...events].reverse().find((e) => e.phase === 'error');
        if (errorEvt) {
          awaitingImportReceipt = false;
          throw feilVedAoSending(errorEvt, t('export.import_failed'));
        }
        throw new Error(t('export.import_failed'));
      }
    } else {
      // Les SSE-strømmen og oppdater fremdrift i sanntid
      const reader = importResp.body.getReader();
      const decoder = new TextDecoder();
      let streamDone = false;

      while (!streamDone) {
        let readResult;
        try {
          readResult = await reader.read();
        } catch (streamErr) {
          // Firefox, Safari og visse proxyer/nettverkslag kaster feil
          // som "TypeError: Error in input stream" eller "The operation was aborted"
          // når socketen lukkes fra serversiden ved strømslutt.
          try {
            buffer += decoder.decode();
          } catch (_) {}

          const bufferedEvents = _parseSseEvents(buffer);
          const doneEvt = [...bufferedEvents].reverse().find((e) => e.phase === 'done');
          if (doneEvt) {
            importResult = doneEvt;
            streamDone = true;
            break;
          }

          const errorEvt = [...bufferedEvents].reverse().find((e) => e.phase === 'error');
          if (errorEvt) {
            awaitingImportReceipt = false;
            throw feilVedAoSending(errorEvt, t('export.import_failed'));
          }

          throw streamErr;
        }

        const { done, value } = readResult;
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        let sep;
        while ((sep = buffer.indexOf('\n\n')) >= 0) {
          const rawEvent = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const dataLine = rawEvent.split('\n').find((l) => l.startsWith('data:'));
          if (!dataLine) continue;
          let evt;
          try { evt = JSON.parse(dataLine.slice(5).trim()); } catch (_) { continue; }

          if (evt.phase === 'importing') {
            const tot = evt.total || total;
            const behandlet = typeof evt.done === 'number' ? evt.done : Math.max(0, tot - (evt.remaining || 0));
            const pct = tot ? Math.round((behandlet / tot) * 90) : null;
            sendKnapp.oppdater(t('export.sending_btn_progress', { done: behandlet, total: tot }), pct);
          } else if (evt.phase === 'uploading-images') {
            const tot = evt.total || 0;
            const d = evt.done || 0;
            const pct = tot ? Math.round((d / tot) * 100) : null;
            sendKnapp.oppdater(t('export.progress_uploading_images', { done: d, total: tot }), pct);
          } else if (evt.phase === 'publishing') {
            const tot = evt.total || total;
            sendKnapp.oppdater(t('export.sending_btn_publishing', { total: tot }), 95);
          } else if (evt.phase === 'done') {
            importResult = evt;
            streamDone = true;
            break;
          } else if (evt.phase === 'error') {
            awaitingImportReceipt = false;
            throw feilVedAoSending(evt, t('export.import_failed'));
          }
        }
      }

      if (streamDone) {
        try { await reader.cancel(); } catch (_) { /* ignorer */ }
      }
    }

    // Hvis strømmen ble brutt før siste \n\n ble nådd, sjekk om ferdig-event ligger i bufferen
    if (!importResult && buffer.trim()) {
      const bufferedEvents = _parseSseEvents(buffer);
      const doneEvt = [...bufferedEvents].reverse().find((e) => e.phase === 'done');
      if (doneEvt) {
        importResult = doneEvt;
      } else {
        const errorEvt = [...bufferedEvents].reverse().find((e) => e.phase === 'error');
        if (errorEvt) {
          awaitingImportReceipt = false;
          throw feilVedAoSending(errorEvt, t('export.import_failed'));
        }

      }
    }

    if (importResult && typeof importResult.success === 'boolean') {
      awaitingImportReceipt = false;
    }
    if (!importResult || importResult.success !== true) {
      throw new Error((importResult && importResult.error) || t('export.import_failed'));
    }

    if (importResult.refreshedAuthCookie && !innhentet) {
      const t = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
      t.authCookie = importResult.refreshedAuthCookie;
      localStorage.setItem('ao_tokens', JSON.stringify(t));
    }

    const notPublished = importResult.notPublished || [];
    if (notPublished.length || importResult.heldBack) {
      if (_oppdaterOpprettedeLokaliteter(importResult.createdSites) && sammeListe() && observations.length) {
        callbacks.doRenderObservations();
        callbacks.saveState();
      }
      // Berre funn serveren er sikker på, blir merkte som sende. Resten beheld dublettvernet.
      const publiserte = (importResult.publisertNr || []).map((i) => utvalg[i]).filter(Boolean);
      if (publiserte.length) merkSomSendt(publiserte);
      visDelvisSending(dom, importResult, publiserte.length);
      dom.aoDirectBtn.disabled = false;
      return;
    }

    sendKnapp.avslutt();
    completeSuccessfulSend(importResult);
  } catch (error) {
    sendKnapp.avslutt();
    if (brukarAvbrot) {
      if (!importKallStartet) {
        dom.aoDirectBtn.disabled = false;
        showToast(t('export.send_cancelled'));
        return;
      }
      dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(234,179,8,0.12);border:1px solid rgba(234,179,8,0.4);color:${_statusColor('error')};`;
      dom.aoDirectStatus.textContent = t('export.send_cancelled_check_ao');
      dom.aoDirectBtn.disabled = false;
      return;
    }
    if (error.code === 'ao2_unavailable_before_import') {
      settAo2NedeLokalt(true);
    }
    const innloggetViaAo3 = error.code === 'ao2_login_via_ao3';
    const kanBrukeReserve = innloggetViaAo3 || error.code === 'ao2_unavailable_before_import';
    if (importKallStartet && (kanBrukeReserve || importAvvistFørInnsending)) {
      oppdaterUavklarteFunn(utvalg.filter((o) => !uavklarte.has(_aoFunnNøkkel(o))), false);
    }
    if (kanBrukeReserve && reserveGyldig()) {
      if (!harEpostBrukarnamn) {
        const loggInn = document.createElement('a');
        loggInn.href = '/profil.html#ao-username';
        loggInn.className = 'btn btn-secondary-action';
        loggInn.textContent = t('export.ao3_login_btn');
        visAo3Valg(dom, t('export.ao3_email_required'), loggInn);
      } else if (ao3AlleredeForsokt || innhentet || !password) {
        if (ao2Vurdering.harUstottetFelt) {
          const grunn = innloggetViaAo3 ? t('export.ao3_login_failed_prefix') : t('export.ao3_unavailable_prefix');
          const melding = t('export.ao2_unavailable_with_fields', {
            reason: grunn,
            fields: hentAo2FeltLabels(ao2Vurdering.feltNokler).join(', '),
          });
          const kopier = document.createElement('button');
          kopier.type = 'button';
          kopier.className = 'btn btn-primary-action';
          kopier.textContent = t('export.ao3_copy_open_btn');
          kopier.addEventListener('click', () => handleCopyAo3(utvalg, dom));
          visAo3Valg(dom, melding, kopier);
        } else {
          visAo3Reserve(dom, utvalg, reserveGyldig, { ao2Utilgjengeleg: true });
        }
      } else {
        const fortsett = document.createElement('button');
        fortsett.type = 'button';
        fortsett.className = 'btn btn-primary-action';
        fortsett.textContent = t('export.ao3_publish_btn');
        fortsett.addEventListener('click', sendTilAo3);
        const grunn = innloggetViaAo3 ? t('export.ao3_login_failed_prefix') : t('export.ao3_unavailable_prefix');
        const melding = ao2Vurdering.harUstottetFelt
          ? t('export.ao2_unavailable_with_fields', {
              reason: grunn,
              fields: hentAo2FeltLabels(ao2Vurdering.feltNokler).join(', '),
            })
          : t('export.ao3_publish_prompt', { reason: grunn });
        visAo3Valg(dom, melding, fortsett);
      }
      dom.aoDirectBtn.disabled = false;
      return;
    }
    // Brudd uten fullstendig done-kvittering er usikkert, aldri grunnlag for å tømme listen.
    const uavklart = awaitingImportReceipt || error.code === 'ao2_import_unconfirmed';
    const message = uavklart
      ? t('export.unconfirmed_send')
      : error.message;
    dom.aoDirectStatus.style.cssText = `display:block;margin-top:8px;padding:10px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:${_statusColor('error')};`;
    dom.aoDirectStatus.textContent = `❌ ${message}`;
    dom.aoDirectBtn.disabled = false;
  } finally {
    sendKnapp.avslutt();
    senderTilAo = false;
  }
}

export async function handleClear(observations, dom, callbacks) {
  if (!observations.length) return;
  const ok = await _visBekreftDialog({
    id: 'clear-observations-confirm-modal',
    title: t('export.clear.title'),
    body: t('export.clear.confirm'),
    confirmText: t('export.clear.confirm_btn'),
    danger: true,
  });
  if (!ok) return;
  const clearedSnapshot = observations.slice();
  observations.splice(0, observations.length);
  try { window.nyttaar?.onObservationsCleared?.(clearedSnapshot); } catch { /* Ignorer */ }
  callbacks.doRenderObservations();
  callbacks.saveState();
  showToast(t('export.clear.toast'));
}
