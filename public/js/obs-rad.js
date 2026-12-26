/**
 * Felles observasjonsrad-komponent for både Liste/Send (Lista di og Fellestur-fana)
 * og detaljloggen på Fellestur-sida.
 *
 * Sikrar identisk vising og omsetjing av art, aktivitet, eining, alder, kjønn og
 * metode, samt felles «− 1 +»-teljeknappar, redigering og sletting som automatisk
 * speglar seg med høgre/venstre tommel-innstillinga (`data-hand`).
 */

import {
  speciesDisplayName,
  activityDisplayName,
  ageDisplayName,
  genderDisplayName,
  genderBokmalName,
  unitDisplayName,
  discoveryMethodDisplayName,
  loadAllowUnknownCount,
} from './storage.js';
import { showToast } from './ui.js';
import { t } from './i18n.js';
import { isValidPairCount } from './form-state.js';
import { isSkjermingOnlyMessage } from './rarity.js';

function erParObservasjon(obs) {
  return !!(obs && genderBokmalName(obs.gender || '') === 'I par');
}

/**
 * Formater aktivitet på aktivt språk (nynorsk/bokmål) via felles omsetjingslogikk.
 * @param {string} activity
 * @returns {string}
 */
export function formatObservationActivity(activity) {
  if (!activity) return '';
  return activityDisplayName(activity);
}

/**
 * Formater klokkeslett (HH:MM) for ei observasjonsrad frå ISO-timestamp eller unix-sekund.
 * @param {Object} obs
 * @returns {string}
 */
export function formatObservationTime(obs) {
  if (!obs) return '';
  let d = null;
  if (obs.timestamp) {
    const parsed = new Date(obs.timestamp);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d && obs.created_ts) {
    const parsed = new Date(obs.created_ts * 1000);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Hent visningsnamn for art i ei observasjonsrad (tåler både objekt og rein streng).
 * @param {Object} obs
 * @returns {string}
 */
export function resolveObservationSpeciesName(obs) {
  if (!obs || !obs.species) return '';
  if (typeof obs.species === 'string') return obs.species;
  return speciesDisplayName(obs.species) || obs.species.taxonName || obs.species.norwegianName || '';
}

/**
 * Bygg éi komplett tabellrad (`<tr>`) for ei observasjonsrad med primærtekst,
 * «− 1 +»-teljar (med direkte inntasting ved trykk på talet), rediger- og sletteknapp.
 *
 * All brukartekst blir sett med `textContent` / `setAttribute`, aldri ukontrollert HTML.
 *
 * @param {Object} obs
 * @param {Object} opts
 * @param {HTMLElement} [opts.hostEl] - Container-element brukt for å vurdera breidde
 * @param {boolean} [opts.altBg] - Om rada skal ha annankvar bakgrunnsfarge
 * @param {boolean} [opts.showIncludeCheckbox] - Vis avkryssingsboks i Fellestur-fana
 * @param {Function} [opts.isIncluded] - `(obs) => boolean`
 * @param {Function} [opts.onToggleInclude] - `(obs, included) => void`
 * @param {boolean} [opts.showDetailMeta] - Vis lokalitet · klokkeslett · registrert av (for detaljloggen)
 * @param {Function} [opts.onCountChange] - `(obs, nextCount) => void | Promise<void>`
 * @param {Function} [opts.onEdit] - `(obs) => void`
 * @param {Function} [opts.onDelete] - `(obs) => void`
 * @param {string} [opts.rowId] - Valfritt data-id på rada
 * @returns {HTMLTableRowElement}
 */
export function buildObservationRow(obs, opts = {}) {
  const {
    hostEl = null,
    altBg = false,
    showIncludeCheckbox = false,
    isIncluded = null,
    onToggleInclude = null,
    showDetailMeta = false,
    onCountChange = null,
    onEdit = null,
    onDelete = null,
    rowId = null,
  } = opts;

  const tr = document.createElement('tr');
  tr.className = 'obs-row';
  const resolvedId = rowId != null ? rowId : (obs && (obs.id ?? obs.obsId));
  if (resolvedId != null && resolvedId !== '') {
    tr.dataset.id = String(resolvedId);
  }

  // Primærcelle: art (fet) – omsett aktivitet (dempa) + ev. merke og detaljlinje
  const primaryTd = document.createElement('td');
  primaryTd.className = 'obs-cell-primary';

  const inkluder = showIncludeCheckbox
    ? (typeof isIncluded === 'function' ? isIncluded(obs) : true)
    : true;
  if (showIncludeCheckbox && !inkluder) {
    tr.classList.add('is-excluded');
  }
  const erUtanRapportor = !showIncludeCheckbox && Boolean(obs.excludeReporter);
  if (erUtanRapportor) {
    tr.classList.add('is-reporter-excluded');
    tr.title = t('obs.exclude_reporter_tooltip');
  }

  const primaryWrap = document.createElement('div');
  primaryWrap.className = showIncludeCheckbox ? 'obs-primary-with-check' : 'obs-primary-content';

  const artNavn = resolveObservationSpeciesName(obs);

  if (showIncludeCheckbox) {
    const checkLabel = document.createElement('label');
    checkLabel.className = 'obs-include-wrap';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'obs-include-checkbox';
    checkbox.checked = !!inkluder;
    checkbox.setAttribute('aria-label', t('felt.sheet.fellestur_include_aria', { art: artNavn }));
    checkbox.title = checkbox.getAttribute('aria-label');
    checkbox.addEventListener('click', (e) => e.stopPropagation());
    checkbox.addEventListener('change', () => {
      const med = checkbox.checked;
      tr.classList.toggle('is-excluded', !med);
      if (typeof onToggleInclude === 'function') {
        onToggleInclude(obs, med);
      }
    });
    checkLabel.appendChild(checkbox);
    primaryWrap.appendChild(checkLabel);
  }

  const primaryTextWrap = document.createElement('div');
  primaryTextWrap.className = 'obs-primary-text';

  const primaryLine = document.createElement('div');
  primaryLine.className = 'obs-primary';

  const speciesSpan = document.createElement('span');
  speciesSpan.className = 'obs-species';
  speciesSpan.textContent = artNavn;
  primaryLine.appendChild(speciesSpan);

  if (obs.activity) {
    primaryLine.appendChild(document.createTextNode(' '));
    const words = formatObservationActivity(obs.activity).split(' ');
    const dashUnit = document.createElement('span');
    dashUnit.className = 'obs-activity-inline';
    dashUnit.style.whiteSpace = 'nowrap';
    dashUnit.textContent = `– ${words[0]}`;
    primaryLine.appendChild(dashUnit);
    if (words.length > 1) {
      const rest = document.createElement('span');
      rest.className = 'obs-activity-inline';
      rest.textContent = ' ' + words.slice(1).join(' ');
      primaryLine.appendChild(rest);
    }
  }

  if (
    obs.rarityWarning
    && (obs.rarityWarning.header || obs.rarityWarning.body)
    && !isSkjermingOnlyMessage(obs.rarityWarning.header, obs.rarityWarning.body)
  ) {
    const rarityMerke = document.createElement('span');
    rarityMerke.className = 'obs-rarity-badge';
    rarityMerke.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
    const titleParts = [];
    if (obs.rarityWarning.header) titleParts.push(obs.rarityWarning.header);
    if (obs.rarityWarning.body) titleParts.push(obs.rarityWarning.body);
    rarityMerke.title = titleParts.join('\n');
    rarityMerke.setAttribute('aria-label', `Sjeldenhetsvarsel: ${obs.rarityWarning.header || obs.rarityWarning.body}`);
    primaryLine.appendChild(rarityMerke);
  }

  if (obs.hideUntil) {
    const parts = obs.hideUntil.split('-');
    const full = parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : obs.hideUntil;
    const badge = document.createElement('span');
    badge.className = 'obs-hide-badge';
    badge.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    badge.title = t('obs.hidden_until_tooltip', { date: full });
    primaryLine.appendChild(badge);
  }

  if (obs.sentTs) {
    const sendtMerke = document.createElement('span');
    sendtMerke.className = 'obs-sent-badge';
    sendtMerke.textContent = '✓';
    sendtMerke.title = t('obs.already_sent');
    sendtMerke.setAttribute('aria-label', t('obs.already_sent'));
    primaryLine.appendChild(sendtMerke);
  } else if (obs.ao3PendingConfirm) {
    const ventarMerke = document.createElement('span');
    ventarMerke.className = 'obs-ao3-pending-badge';
    ventarMerke.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>';
    ventarMerke.title = 'Sendt til AO3 – ventar på stadfesting';
    ventarMerke.setAttribute('aria-label', 'Sendt til AO3 – ventar på stadfesting');
    primaryLine.appendChild(ventarMerke);
  }

  if (obs.comment || obs.privateComment) {
    const kommentarMerke = document.createElement('span');
    kommentarMerke.className = 'obs-comment-badge';
    kommentarMerke.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    const titleParts = [];
    if (obs.comment) titleParts.push(`Kommentar: ${obs.comment}`);
    if (obs.privateComment) titleParts.push(`Privat kommentar: ${obs.privateComment}`);
    kommentarMerke.title = titleParts.join('\n');
    kommentarMerke.setAttribute('aria-label', 'Kommentar lagt inn');
    primaryLine.appendChild(kommentarMerke);
  }

  if (obs.project && obs.project.name) {
    const prosjektMerke = document.createElement('span');
    prosjektMerke.className = 'obs-project-badge';
    prosjektMerke.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
    prosjektMerke.title = `Prosjekt: ${obs.project.name}`;
    prosjektMerke.setAttribute('aria-label', `Prosjekt: ${obs.project.name}`);
    primaryLine.appendChild(prosjektMerke);
  }

  primaryTextWrap.appendChild(primaryLine);

  // Underlinje: eining, alder, kjønn, metode og ev. funn utan rapportør
  const subParts = [];
  if (obs.unit) subParts.push(unitDisplayName(obs.unit));
  if (obs.age) subParts.push(ageDisplayName(obs.age));
  if (obs.gender) subParts.push(genderDisplayName(obs.gender));
  if (obs.discoveryMethod) subParts.push(discoveryMethodDisplayName(obs.discoveryMethod));
  if (subParts.length || erUtanRapportor) {
    const subline = document.createElement('div');
    subline.className = 'obs-subline';
    if (erUtanRapportor) {
      const medobsNamn = Array.isArray(obs.coObservers)
        ? obs.coObservers
            .map((c) => (c && typeof c === 'object' ? (c.name || c.alias || '') : String(c || '')).trim())
            .filter(Boolean)
        : [];
      const merke = document.createElement('span');
      merke.className = medobsNamn.length
        ? 'obs-subline-meta obs-subline-reporter-excluded'
        : 'obs-subline-meta obs-subline-reporter-excluded is-missing-coobs';
      merke.textContent = medobsNamn.length
        ? t('obs.exclude_reporter_subline', { names: medobsNamn.join(', ') })
        : t('obs.exclude_reporter_no_coobs');
      merke.title = t('obs.exclude_reporter_tooltip');
      subline.appendChild(merke);
    }
    if (subParts.length) {
      const meta = document.createElement('span');
      meta.className = 'obs-subline-meta';
      meta.textContent = subParts.join(', ');
      subline.appendChild(meta);
    }
    primaryTextWrap.appendChild(subline);
  }

  // Detalj-metadata for Fellestur-detaljloggen: lokalitet · klokkeslett · kven som registrerte
  if (showDetailMeta) {
    const detailParts = [];
    if (obs.placeName) detailParts.push(String(obs.placeName).trim());
    const tid = formatObservationTime(obs);
    if (tid) detailParts.push(tid);
    if (obs.registrert_av) detailParts.push(String(obs.registrert_av).trim());
    if (detailParts.length) {
      const detailLine = document.createElement('div');
      detailLine.className = 'obs-detail-meta';
      detailLine.textContent = detailParts.join(' · ');
      primaryTextWrap.appendChild(detailLine);
    }
  }

  primaryWrap.appendChild(primaryTextWrap);
  primaryTd.appendChild(primaryWrap);
  tr.appendChild(primaryTd);

  // Antall-celle med «− 1 +» og trykk på tal for direkte inntasting
  const countTd = document.createElement('td');
  countTd.className = 'obs-cell-count';

  function emitCountChange(nextCount) {
    if (typeof onCountChange === 'function') {
      onCountChange(obs, nextCount);
    }
  }

  function renderCountCell() {
    countTd.innerHTML = '';
    const countWrap = document.createElement('div');
    countWrap.className = 'obs-count-wrap';
    countWrap.style.display = 'flex';
    countWrap.style.alignItems = 'center';

    const hasFineMouse = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: fine) and (hover: hover)').matches
      : false;
    const hostWidth = hostEl?.closest?.('.felt-sheet, .shell-main, .shell')?.clientWidth || 0;
    const effectiveWidth = hostWidth > 0 ? hostWidth : (typeof window !== 'undefined' ? window.innerWidth : 390);
    const isLargeScreen = (hasFineMouse && effectiveWidth >= 600) || (effectiveWidth >= 768 && (typeof window !== 'undefined' ? window.innerHeight : 800) >= 500);
    const isNarrow = !hasFineMouse && effectiveWidth <= 420;

    const btnWidth = hasFineMouse ? '28px' : isNarrow ? '34px' : '40px';
    const btnHeight = hasFineMouse ? '28px' : isNarrow ? '32px' : '36px';
    const btnFontSize = hasFineMouse ? '1em' : '1.25em';
    countWrap.style.gap = hasFineMouse ? '3px' : isNarrow ? '3px' : '5px';
    countWrap.style.justifyContent = 'flex-end';

    const btnStyleWithDisplay = {
      width: btnWidth,
      height: btnHeight,
      minWidth: btnWidth,
      minHeight: btnHeight,
      maxWidth: btnWidth,
      maxHeight: btnHeight,
      flexShrink: '0',
      fontSize: btnFontSize,
      fontWeight: '700',
      borderRadius: '8px',
      border: '1px solid rgba(148,163,184,0.34)',
      background: 'rgba(100,116,139,0.10)',
      color: 'var(--text, #e5e7eb)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      cursor: 'pointer',
      userSelect: 'none',
      WebkitTapHighlightColor: 'transparent',
      touchAction: 'manipulation',
      boxSizing: 'border-box',
    };

    let minus10Btn = null;
    if (isLargeScreen) {
      minus10Btn = document.createElement('button');
      minus10Btn.type = 'button';
      minus10Btn.textContent = '«';
      minus10Btn.title = '−10';
      minus10Btn.className = 'count-btn';
      Object.assign(minus10Btn.style, btnStyleWithDisplay);
      minus10Btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (obs.count == null) return;
        const nextCount = obs.count > 10 ? obs.count - 10 : 1;
        if (erParObservasjon(obs) && !isValidPairCount(nextCount)) {
          showToast(t('observations.pair_requires_even'));
          return;
        }
        obs.count = nextCount;
        span.textContent = String(obs.count);
        emitCountChange(nextCount);
      });
    }

    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.textContent = '−';
    minusBtn.title = '−1';
    minusBtn.setAttribute('aria-label', '−1');
    minusBtn.className = 'count-btn obs-step-minus';
    Object.assign(minusBtn.style, btnStyleWithDisplay);
    minusBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (obs.count == null) return;
      if (obs.count > 1) {
        const nextCount = obs.count - 1;
        if (erParObservasjon(obs) && !isValidPairCount(nextCount)) {
          showToast(t('observations.pair_requires_even'));
          return;
        }
        obs.count = nextCount;
        span.textContent = String(obs.count);
        emitCountChange(nextCount);
      }
    });

    const span = document.createElement('span');
    span.className = 'obs-count-val';
    span.textContent = obs.count != null ? String(obs.count) : '–';
    Object.assign(span.style, {
      cursor: 'pointer',
      minWidth: isNarrow ? '22px' : '36px',
      textAlign: 'center',
      fontSize: isNarrow ? '1.22em' : '1.28em',
      fontWeight: '700',
      lineHeight: '1',
      padding: isNarrow ? '4px 3px' : '4px 6px',
      fontVariantNumeric: 'tabular-nums',
    });
    span.title = t('observations.count_click_title');
    span.addEventListener('click', (e) => {
      e.stopPropagation();
      showInput();
    });

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.textContent = '+';
    plusBtn.title = '+1';
    plusBtn.setAttribute('aria-label', '+1');
    plusBtn.className = 'count-btn obs-step-plus';
    Object.assign(plusBtn.style, btnStyleWithDisplay);
    plusBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextCount = (obs.count == null ? 0 : obs.count) + 1;
      if (erParObservasjon(obs) && !isValidPairCount(nextCount)) {
        showToast(t('observations.pair_requires_even'));
        return;
      }
      obs.count = nextCount;
      span.textContent = String(obs.count);
      emitCountChange(nextCount);
    });

    let plus10Btn = null;
    if (isLargeScreen) {
      plus10Btn = document.createElement('button');
      plus10Btn.type = 'button';
      plus10Btn.textContent = '»';
      plus10Btn.title = '+10';
      plus10Btn.className = 'count-btn';
      Object.assign(plus10Btn.style, btnStyleWithDisplay);
      plus10Btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextCount = (obs.count == null ? 0 : obs.count) + 10;
        if (erParObservasjon(obs) && !isValidPairCount(nextCount)) {
          showToast(t('observations.pair_requires_even'));
          return;
        }
        obs.count = nextCount;
        span.textContent = String(obs.count);
        emitCountChange(nextCount);
      });
    }

    if (minus10Btn) countWrap.appendChild(minus10Btn);
    countWrap.appendChild(minusBtn);
    countWrap.appendChild(span);
    countWrap.appendChild(plusBtn);
    if (plus10Btn) countWrap.appendChild(plus10Btn);
    countTd.appendChild(countWrap);
  }

  function showInput() {
    countTd.innerHTML = '';
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.inputMode = 'numeric';
    input.value = obs.count != null ? String(obs.count) : '';
    Object.assign(input.style, {
      width: '54px',
      fontSize: '0.98em',
      padding: '4px 6px',
      margin: '0',
      textAlign: 'center',
    });

    let done = false;
    function save() {
      if (done) return;
      done = true;
      const val = input.value.trim();
      if (!val) {
        if (!loadAllowUnknownCount()) {
          showToast(t('observations.validation.count'));
          renderCountCell();
          return;
        }
        if (erParObservasjon(obs)) {
          showToast(t('observations.pair_requires_even'));
          renderCountCell();
          return;
        }
        obs.count = null;
        renderCountCell();
        emitCountChange(null);
        return;
      }
      const num = parseInt(val, 10);
      if (Number.isNaN(num) || num <= 0) {
        renderCountCell();
        return;
      }
      if (erParObservasjon(obs) && !isValidPairCount(num)) {
        showToast(t('observations.pair_requires_even'));
        renderCountCell();
        return;
      }
      obs.count = num;
      renderCountCell();
      emitCountChange(num);
    }

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        save();
      } else if (e.key === 'Escape') {
        done = true;
        renderCountCell();
      }
    });
    input.addEventListener('blur', save);
    countTd.appendChild(input);
    input.focus();
    input.select();
  }

  renderCountCell();
  tr.appendChild(countTd);

  // Handlings-celle: rediger (blyant) og slett (bosspann)
  const actionTd = document.createElement('td');
  actionTd.className = 'action-td';
  actionTd.style.textAlign = 'center';

  if (typeof onEdit === 'function') {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'edit-obs-btn';
    if (resolvedId != null && resolvedId !== '') {
      editBtn.dataset.redigerId = String(resolvedId);
    }
    editBtn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    editBtn.title = t('obs.edit_aria');
    editBtn.setAttribute('aria-label', t('obs.edit_aria'));
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onEdit(obs);
    });
    actionTd.appendChild(editBtn);
  }

  if (typeof onDelete === 'function') {
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'delete-obs-btn';
    if (resolvedId != null && resolvedId !== '') {
      deleteBtn.dataset.slettId = String(resolvedId);
    }
    deleteBtn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>';
    deleteBtn.title = t('obs.delete_aria');
    deleteBtn.setAttribute('aria-label', t('obs.delete_aria'));
    deleteBtn.style.marginLeft = '4px';
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onDelete(obs);
    });
    actionTd.appendChild(deleteBtn);
  }

  tr.appendChild(actionTd);

  if (altBg) {
    tr.querySelectorAll('td').forEach((td) => {
      td.style.background = 'rgba(100,116,139,0.08)';
    });
  }

  return tr;
}
