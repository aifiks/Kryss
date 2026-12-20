/**
 * Skjematilstand-modul for progressiv aktivering av felter
 */

import { checkRarity } from './rarity.js';
import { preloadKommuneRarity } from './species-search.js';
import { t } from './i18n.js';
import { activityBokmalName, genderDisplayName, genderBokmalName } from './storage.js';
import { showNoticeDialog } from './ui.js';

export function isValidPairCount(count, { unknownCount = false } = {}) {
  if (unknownCount) return false;
  if (count == null || count === '') return false;
  let num;
  if (typeof count === 'number') {
    num = count;
  } else {
    const trimmed = String(count).trim();
    if (!/^\d+$/.test(trimmed)) return false;
    num = parseInt(trimmed, 10);
  }
  return Number.isInteger(num) && num >= 2 && num % 2 === 0;
}

export function syncPairGenderOption(genderSelect, countValue, { unknownCount = false, hintEl = null } = {}) {
  if (!genderSelect) return { allowed: false, cleared: false };
  const allowed = isValidPairCount(countValue, { unknownCount });
  const pairOpt = Array.from(genderSelect.options || []).find(
    (opt) => genderBokmalName(opt.value) === 'I par'
  );

  if (pairOpt) {
    pairOpt.disabled = !allowed;
    pairOpt.textContent = allowed
      ? genderDisplayName('I par')
      : t('index.common.gender_i_par_requires_even');
  }

  genderSelect.title = allowed ? '' : t('index.gender.pair_requires_even_hint');

  let cleared = false;
  if (!allowed && genderBokmalName(genderSelect.value) === 'I par') {
    genderSelect.value = '';
    cleared = true;
    if (hintEl) {
      hintEl.textContent = t('index.gender.pair_cleared_odd');
      hintEl.style.display = 'block';
    }
  } else if (allowed && hintEl) {
    hintEl.textContent = '';
    hintEl.style.display = 'none';
  }

  return { allowed, cleared };
}

export function updateSectionStates(state, dom) {
  const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
  // «Ukjent antall» (sticky avkrysning, se observation-commit.js) gjør antall-feltet
  // irrelevant — det skal da IKKE blokkere aktivitet/✓ selv om det står tomt.
  const unknownCount = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
  const countOk = unknownCount || (parseInt(dom.countInput?.value, 10) > 0);

  if (dom.sectionObservasjon) {
    dom.sectionObservasjon.classList.toggle('dimmed', !hasLocation);
    dom.sectionObservasjon.dataset.registrationState = !hasLocation ? 'location'
      : state.selectedSpecies ? 'ready' : 'species';
    const lockedHint = dom.sectionObservasjon.querySelector('#registration-locked-hint');
    if (lockedHint) lockedHint.hidden = !hasLocation || !!state.selectedSpecies;
    dom.input.disabled = !hasLocation;
    // Selvforklarende låst tilstand: feltet forteller hva som mangler.
    const readyPlaceholder = state.searchPlaceholder
      || (String(state.selectedSpeciesGroup || '8') === '11'
        ? t('index.search_placeholder_mammals')
        : t('index.search_placeholder'));
    dom.input.placeholder = hasLocation ? readyPlaceholder : t('index.search_placeholder_locked');
    dom.countInput.disabled = !hasLocation || !state.selectedSpecies || unknownCount;
    dom.activitySelect.disabled = !hasLocation || !state.selectedSpecies || !countOk;
    dom.activitySubmitBtn.disabled = dom.activitySelect.disabled;
    if (!hasLocation) {
      if (!state._preserveSpeciesWithoutLocation) {
        dom.input.value = '';
        dom.input.classList.remove('species-selected');
        dom.countInput.value = unknownCount ? '' : '1';
        state.selectedSpecies = null;
      } else if (dom.input && state.selectedSpecies) {
        dom.input.classList.add('species-selected');
      }
      dom.ageSelect.disabled = true;
      dom.genderSelect.disabled = true;
      if (dom.unitSelect) dom.unitSelect.disabled = false;
      if (dom.discoveryMethodSelect) dom.discoveryMethodSelect.disabled = false;
    } else if (state._preserveSpeciesWithoutLocation) {
      delete state._preserveSpeciesWithoutLocation;
    }
  }
  const hasCount = hasLocation && !!state.selectedSpecies && countOk;
  if (dom.sectionAktivitet) {
    dom.sectionAktivitet.classList.toggle('dimmed', !hasCount);
    const wasDisabled = dom.activitySelect.disabled;
    dom.activitySelect.disabled = !hasCount;
    dom.activitySubmitBtn.disabled = !hasCount;

    // Pre-select sist vald aktivitet per artsgruppe når feltet blir aktivert
    if (wasDisabled && !dom.activitySelect.disabled) {
      const gid = String(state.selectedSpeciesGroup || '8').trim() || '8';
      const lastActivity = localStorage.getItem(`lastActivity_${gid}`)
        ?? (gid === '8' ? localStorage.getItem('lastActivity') : null);
      if (lastActivity && dom.activitySelect) {
        const targetNb = activityBokmalName(lastActivity.trim());
        for (let i = 0; i < dom.activitySelect.options.length; i++) {
          const opt = dom.activitySelect.options[i];
          const optNb = (opt.dataset && opt.dataset.canonicalLabel)
            || activityBokmalName((opt.text || '').trim());
          if (optNb === targetNb) {
            dom.activitySelect.selectedIndex = i;
            break;
          }
        }
      }
    }
  }
  dom.ageSelect.disabled = !hasLocation || !state.selectedSpecies;
  dom.genderSelect.disabled = !hasLocation || !state.selectedSpecies;
  // Enhet og metode er forhåndsvalgt for artsgruppen (f.eks. Individer / Observasjon)
  // og skal ikke låses når art eller lokalitet mangler.
  if (dom.unitSelect) dom.unitSelect.disabled = false;
  if (dom.discoveryMethodSelect) dom.discoveryMethodSelect.disabled = false;

  if (!hasLocation || !state.selectedSpecies) {
    if (dom.genderPairHint) {
      dom.genderPairHint.textContent = '';
      dom.genderPairHint.style.display = 'none';
    }
  }
  syncPairGenderOption(
    dom.genderSelect,
    dom.countInput ? dom.countInput.value : '',
    { unknownCount, hintEl: dom.genderPairHint }
  );

  updateFieldHighlights(dom, state.selectedSpecies, hasCount);
  checkRarity(state, dom);
  preloadKommuneRarity(state);
}

export function updateFieldHighlights(dom, selectedSpecies, hasCount) {
  dom.countInput.classList.remove('field-highlight');
  dom.activitySelect.classList.remove('field-highlight');
  dom.activitySubmitBtn.classList.remove('field-highlight');

  if (selectedSpecies && !hasCount) {
    dom.countInput.classList.add('field-highlight');
  } else if (hasCount) {
    dom.activitySelect.classList.add('field-highlight');
    // Fjernet highlight fra V-knappen - den skal være konsekvent grønn
  }
}

export function pulseSearchFieldAndFocus(state, dom, { skipFocus = false } = {}) {
  if (state.searchPulseTimeout) {
    clearTimeout(state.searchPulseTimeout);
    state.searchPulseTimeout = null;
  }

  dom.input.classList.remove('field-highlight');
  dom.input.style.removeProperty('animation');

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      dom.input.classList.add('field-highlight');
    });
  });

  if (!skipFocus) {
    dom.input.focus({ preventScroll: true });
  }

  state.searchPulseTimeout = setTimeout(() => {
    dom.input.classList.remove('field-highlight');
    state.searchPulseTimeout = null;
  }, 2500);
}

/**
 * Vis OK-vindauge når brukaren trykkjer i artssøkefeltet før lokalitet er vald.
 */
export function showPickLocationFirstDialog() {
  return showNoticeDialog({
    id: 'pick-location-first-modal',
    icon: '📍',
    title: t('index.pick_location_first_title'),
    message: t('index.pick_location_first_body'),
    okText: t('common.ok'),
    closeOnBackdrop: false,
  });
}

/**
 * Koplar klikk/trykk på låst artssøkeboks til varselvindauget «Vel lokalitet fyrst».
 * Fangar opp klikk på .input-wrap sidan #search:disabled har pointer-events: none.
 * @param {object} dom
 */
export function bindLockedSpeciesSearchPrompt(dom) {
  const input = dom?.input;
  if (!input) return;
  const searchWrap = input.closest('.input-wrap') || input.parentElement;
  if (!searchWrap || searchWrap.dataset.lockedSearchBound === '1') return;
  searchWrap.dataset.lockedSearchBound = '1';

  searchWrap.addEventListener('click', (e) => {
    const hasLocation = Boolean(dom.placeInput && dom.placeInput.value.trim());
    if (hasLocation && !input.disabled) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    showPickLocationFirstDialog();
  });
}
