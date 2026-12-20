/**
 * Skjematilstand-modul for progressiv aktivering av felter
 */

import { checkRarity } from './rarity.js';
import { preloadKommuneRarity } from './species-search.js';
import { t } from './i18n.js';
import { activityBokmalName, genderDisplayName, genderBokmalName, speciesDisplayName } from './storage.js';
import { showNoticeDialog } from './ui.js';
import { getActiveSearchGroupIds } from './species-group-prefs.js';

const PENDING_SPECIES_DRAFT_KEY = 'kryss_pending_species_draft_v1';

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
    dom.sectionObservasjon.classList.toggle('dimmed', false);
    dom.sectionObservasjon.dataset.registrationState = state.selectedSpecies
      ? (hasLocation ? 'ready' : 'location')
      : 'species';
    const lockedHint = dom.sectionObservasjon.querySelector('#registration-locked-hint');
    if (lockedHint) lockedHint.hidden = !!state.selectedSpecies;
    dom.input.disabled = false;
    const activeSearchGroupIds = getActiveSearchGroupIds(
      state.selectedSpeciesGroup || '8',
      state.enabledSpeciesGroups || null
    );
    const readyPlaceholder = activeSearchGroupIds.length > 1
      ? t('species_group.search_placeholder_multi')
      : (state.searchPlaceholder
        || (String(state.selectedSpeciesGroup || '8') === '11'
          ? t('index.search_placeholder_mammals')
          : t('index.search_placeholder')));
    dom.input.placeholder = readyPlaceholder;
    if (dom.input) dom.input.classList.toggle('species-selected', !!state.selectedSpecies);
    dom.countInput.disabled = !state.selectedSpecies || unknownCount;
    dom.activitySelect.disabled = !state.selectedSpecies || !countOk;
    dom.activitySubmitBtn.disabled = dom.activitySelect.disabled;
    if (!hasLocation) {
      dom.ageSelect.disabled = !state.selectedSpecies;
      dom.genderSelect.disabled = !state.selectedSpecies;
      if (dom.unitSelect) dom.unitSelect.disabled = false;
      if (dom.discoveryMethodSelect) dom.discoveryMethodSelect.disabled = false;
    } else if (state._preserveSpeciesWithoutLocation) {
      delete state._preserveSpeciesWithoutLocation;
    }
  }
  const hasCount = !!state.selectedSpecies && countOk;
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
  dom.ageSelect.disabled = !state.selectedSpecies;
  dom.genderSelect.disabled = !state.selectedSpecies;
  // Einig og metode er førehandsvalde for artsgruppa (t.d. Individ / Observasjon)
  // og skal ikkje låsast når art eller lokalitet manglar.
  if (dom.unitSelect) dom.unitSelect.disabled = false;
  if (dom.discoveryMethodSelect) dom.discoveryMethodSelect.disabled = false;

  if (!state.selectedSpecies) {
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
 * Vis OK-vindauge når brukaren prøver å lagra observasjon før lokalitet er vald.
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
 * Koplar klikk/trykk på artssøkeboks som eksplisitt er sett disabled til
 * varselvindauget «Vel lokalitet fyrst». Når søkefeltet er ope utan lokalitet,
 * slepp alle klikk rett gjennom til tastatur og søk.
 * @param {object} dom
 */
export function bindLockedSpeciesSearchPrompt(dom) {
  const input = dom?.input;
  if (!input) return;
  const searchWrap = input.closest('.input-wrap') || input.parentElement;
  if (!searchWrap || searchWrap.dataset.lockedSearchBound === '1') return;
  searchWrap.dataset.lockedSearchBound = '1';

  searchWrap.addEventListener('click', (e) => {
    if (!input.disabled) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    showPickLocationFirstDialog();
  });
}

/**
 * Lagra førebels valt art og feltdetaljar i sessionStorage før navigering til
 * fullskjermkartet, slik at brukaren ikkje mistar innskriven art når lokalitet
 * blir vald i /map.html.
 * @param {object} state
 * @param {object} dom
 */
export function savePendingSpeciesDraft(state, dom) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (!state?.selectedSpecies) {
      sessionStorage.removeItem(PENDING_SPECIES_DRAFT_KEY);
      return;
    }
    const actSel = dom?.activitySelect;
    const actOpt = actSel && actSel.selectedIndex >= 0 ? actSel.options[actSel.selectedIndex] : null;
    const draft = {
      speciesGroupId: String(state.selectedSpeciesGroup || state.selectedSpecies.speciesGroupId || '8').trim(),
      selectedSpecies: state.selectedSpecies,
      countValue: dom?.countInput ? dom.countInput.value : '1',
      countIsDefault: dom?.countInput?.dataset?.isDefault === '1',
      countEstimated: Boolean(dom?.countEstimatedCheckbox?.checked),
      countUnknown: Boolean(dom?.countUnknownCheckbox?.checked),
      activityValue: actSel ? actSel.value : '',
      activityLabel: actOpt?.dataset?.canonicalLabel || '',
      ageValue: dom?.ageSelect ? dom.ageSelect.value : '',
      genderValue: dom?.genderSelect ? dom.genderSelect.value : '',
      unitValue: dom?.unitSelect ? dom.unitSelect.value : '',
      discoveryMethodValue: dom?.discoveryMethodSelect ? dom.discoveryMethodSelect.value : '',
    };
    sessionStorage.setItem(PENDING_SPECIES_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignorer i miljø utan sessionStorage
  }
}

/**
 * Les og fjern eventuelt lagra artsutkast frå sessionStorage.
 * @returns {object|null}
 */
export function consumePendingSpeciesDraft() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(PENDING_SPECIES_DRAFT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_SPECIES_DRAFT_KEY);
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Gjenopprett artsutkast i state og dom etter retur frå /map.html.
 * @param {object} draft
 * @param {object} state
 * @param {object} dom
 * @param {{ applyFieldsOnly?: boolean }} [options]
 * @returns {boolean}
 */
export function applyPendingSpeciesDraft(draft, state, dom, { applyFieldsOnly = false } = {}) {
  if (!draft || !draft.selectedSpecies || !state || !dom) return false;
  if (!applyFieldsOnly) {
    state.selectedSpecies = draft.selectedSpecies;
    state._preserveSpeciesWithoutLocation = true;
    if (dom.input) {
      dom.input.value = speciesDisplayName(draft.selectedSpecies) || draft.selectedSpecies.taxonName || '';
      dom.input.classList.add('species-selected');
    }
    if (dom.countUnknownCheckbox) {
      dom.countUnknownCheckbox.checked = Boolean(draft.countUnknown);
    }
    if (dom.countEstimatedCheckbox) {
      dom.countEstimatedCheckbox.checked = Boolean(draft.countEstimated);
    }
    if (dom.countInput) {
      dom.countInput.value = draft.countUnknown ? '' : (draft.countValue || '1');
      if (draft.countIsDefault && !draft.countUnknown) {
        dom.countInput.dataset.isDefault = '1';
      } else {
        delete dom.countInput.dataset.isDefault;
      }
    }
  }

  const restoreSelect = (sel, val, canonicalLabel = '') => {
    if (!sel || val == null) return;
    if (val !== '' && Array.from(sel.options || []).some((o) => o.value === val)) {
      sel.value = val;
      return;
    }
    if (canonicalLabel) {
      const match = Array.from(sel.options || []).find((o) => o.dataset?.canonicalLabel === canonicalLabel);
      if (match) sel.value = match.value;
    }
  };
  restoreSelect(dom.activitySelect, draft.activityValue, draft.activityLabel);
  restoreSelect(dom.ageSelect, draft.ageValue);
  restoreSelect(dom.genderSelect, draft.genderValue);
  restoreSelect(dom.unitSelect, draft.unitValue);
  restoreSelect(dom.discoveryMethodSelect, draft.discoveryMethodValue);
  return true;
}
