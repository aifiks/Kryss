/**
 * Datadrevet skjemamodul for artsgrupper.
 *
 * Fyller nedtrekksmenyer (aktivitet, alder/stadium, kjønn, enhet, funnmåte)
 * ut fra verdilistene i public/data/artsgrupper/gruppe_<id>.json, og skjuler
 * automatisk felt som er tomme for den aktuelle artsgruppen (f.eks. mangler
 * karplanter og sopp kjønn). Dermed krever nye artsgrupper ingen ny skjemakode.
 */

import {
  activityDisplayName,
  activityBokmalName,
  ageDisplayName,
  ageBokmalName,
  genderDisplayName,
  genderBokmalName,
  unitDisplayName,
  unitBokmalName,
  discoveryMethodDisplayName,
  discoveryMethodBokmalName,
} from './storage.js';
import { t } from './i18n.js';
import {
  getCachedSpeciesGroupsIndex,
  getCachedSpeciesGroupLists,
  loadSpeciesGroupsIndex,
  loadSpeciesGroupLists,
} from './api.js';
import { renderActivityPills } from './observation-commit.js';

export const FUGL_STANDARD_LISTER = {
  stages: [
    'Adult', 'Egg', 'Pulli',
    '1K', '1K+',
    '2K', '2K+', '2K-',
    '3K', '3K+', '3K-',
    '4K', '4K+', '4K-',
    '5K', '5K+', '5K-',
    '6K', '6K+', '6K-',
    '7K', '7K+', '7K-',
  ].map((label) => ({ value: label, label })),
  genders: [
    { value: 'Hann', label: 'Hann' },
    { value: 'Hunn', label: 'Hunn' },
    { value: 'Hunnfarget', label: 'Hunnfarget' },
    { value: 'I par', label: 'I par' },
  ],
  units: [],
  discoveryMethods: [],
};

/**
 * Normaliser verdilister for ei artsgruppe slik at fugl ('8') alltid har fulle
 * lister for alder og kjønn sjølv om `/data/activities.json` berre inneheld aktivitetar.
 * @param {string|number} groupId
 * @param {Object|null} lister
 * @returns {Object}
 */
export function normaliserArtsgruppeLister(groupId, lister) {
  const gid = String(groupId || '8').trim() || '8';
  const base = lister && typeof lister === 'object' ? lister : {};
  if (gid !== '8') {
    return {
      speciesGroupId: Number(gid) || 8,
      name: base.name || `Artsgruppe ${gid}`,
      activities: Array.isArray(base.activities) ? base.activities : [],
      stages: Array.isArray(base.stages) ? base.stages : [],
      genders: Array.isArray(base.genders) ? base.genders : [],
      units: Array.isArray(base.units) ? base.units : [],
      discoveryMethods: Array.isArray(base.discoveryMethods) ? base.discoveryMethods : [],
    };
  }
  return {
    speciesGroupId: 8,
    name: base.name || 'Fugler',
    activities: Array.isArray(base.activities) ? base.activities : [],
    stages: Array.isArray(base.stages) && base.stages.length > 0 ? base.stages : FUGL_STANDARD_LISTER.stages,
    genders: Array.isArray(base.genders) && base.genders.length > 0 ? base.genders : FUGL_STANDARD_LISTER.genders,
    units: Array.isArray(base.units) ? base.units : FUGL_STANDARD_LISTER.units,
    discoveryMethods: Array.isArray(base.discoveryMethods)
      ? base.discoveryMethods
      : FUGL_STANDARD_LISTER.discoveryMethods,
  };
}

function settSynlighet(el, synlig, displayMode = '') {
  if (!el) return;
  el.style.display = synlig ? displayMode : 'none';
}

function fyllEnkelSelect(selectEl, rader, displayFn, prevValue, bokmalFn, allowDefaultSelected = true) {
  if (!selectEl) return;
  selectEl.innerHTML = '';

  const noneOpt = document.createElement('option');
  noneOpt.value = '';
  noneOpt.textContent = t('index.common.not_specified');
  selectEl.appendChild(noneOpt);

  const liste = Array.isArray(rader) ? rader : [];
  let defaultLabel = '';
  liste.forEach((rad) => {
    const label = (rad && rad.label ? String(rad.label) : '').trim();
    if (!label) return;
    if (!defaultLabel && rad.selected) {
      defaultLabel = label;
    }
    const opt = document.createElement('option');
    // Kanonisk bokmål i value — AO-import (CSV og AO3) slår opp på norsk etikettnavn
    opt.value = label;
    opt.dataset.canonicalLabel = label;
    opt.textContent = displayFn(label);
    selectEl.appendChild(opt);
  });

  if (selectEl.dataset) {
    selectEl.dataset.defaultValue = defaultLabel;
  }

  if (prevValue) {
    const targetNb = bokmalFn ? bokmalFn(String(prevValue).trim()) : String(prevValue).trim();
    const match = Array.from(selectEl.options).find(
      (o) => o.value === targetNb || (o.dataset && o.dataset.canonicalLabel === targetNb)
    );
    if (match) {
      selectEl.value = match.value;
    } else {
      selectEl.selectedIndex = 0;
    }
  } else if (prevValue !== '' && allowDefaultSelected && defaultLabel) {
    selectEl.value = defaultLabel;
  } else {
    selectEl.selectedIndex = 0;
  }
}

/**
 * Fyll nedtrekksmenyer for en artsgruppe basert på verdilister fra JSON.
 *
 * @param {Object} lister - Verdilister fra loadSpeciesGroupLists(groupId)
 * @param {Object} els - DOM-elementer ({ activitySelect, ageSelect, genderSelect, unitSelect, discoveryMethodSelect, ageWrap, genderWrap, unitWrap, discoveryMethodWrap, ageGenderRow, extraRow })
 * @param {Object} [opts] - Valgfrie tidligere verdier ({ activity, age, gender, unit, discoveryMethod, allowDefaultSelected })
 */
export function fyllArtsgruppeSkjema(lister, els, opts = {}) {
  const data = lister && typeof lister === 'object' ? lister : {};
  const allowDefaultSelected = opts.allowDefaultSelected !== false;

  // Aktivitet
  if (els.activitySelect) {
    const aktiviteter = Array.isArray(data.activities) ? data.activities : [];
    els.activitySelect.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = t('index.common.not_specified');
    els.activitySelect.appendChild(noneOpt);

    const prevActNb = opts.activity ? activityBokmalName(String(opts.activity).trim()) : '';
    let restored = false;

    aktiviteter.forEach((a) => {
      const opt = document.createElement('option');
      opt.value = String(a.value ?? '');
      opt.dataset.canonicalLabel = a.label;
      if (a.group) opt.dataset.activityGroup = a.group;
      opt.textContent = activityDisplayName(a.label);
      if (prevActNb && a.label === prevActNb) {
        opt.selected = true;
        restored = true;
      } else if (!prevActNb && allowDefaultSelected && a.selected) {
        opt.selected = true;
      }
      els.activitySelect.appendChild(opt);
    });

    if (opts.activity === '' && !restored) {
      els.activitySelect.selectedIndex = 0;
    }
    settSynlighet(els.activityWrap, aktiviteter.length > 0);
  }

  // Alder / stadium
  const stages = Array.isArray(data.stages) ? data.stages : [];
  fyllEnkelSelect(els.ageSelect, stages, ageDisplayName, opts.age, ageBokmalName, allowDefaultSelected);
  settSynlighet(els.ageWrap, stages.length > 0);

  // Kjønn
  const genders = Array.isArray(data.genders) ? data.genders : [];
  fyllEnkelSelect(els.genderSelect, genders, genderDisplayName, opts.gender, genderBokmalName, allowDefaultSelected);
  settSynlighet(els.genderWrap, genders.length > 0);

  if (els.ageGenderRow) {
    settSynlighet(els.ageGenderRow, stages.length > 0 || genders.length > 0, 'flex');
  }

  // Enhet
  const units = Array.isArray(data.units) ? data.units : [];
  fyllEnkelSelect(els.unitSelect, units, unitDisplayName, opts.unit, unitBokmalName, allowDefaultSelected);
  settSynlighet(els.unitWrap, units.length > 0);

  // Funnmåte / metode
  const methods = Array.isArray(data.discoveryMethods) ? data.discoveryMethods : [];
  fyllEnkelSelect(
    els.discoveryMethodSelect,
    methods,
    discoveryMethodDisplayName,
    opts.discoveryMethod,
    discoveryMethodBokmalName,
    allowDefaultSelected
  );
  settSynlighet(els.discoveryMethodWrap, methods.length > 0);

  if (els.extraRow) {
    settSynlighet(els.extraRow, units.length > 0 || methods.length > 0, 'flex');
  }
}

function finnArtsgruppeMeta(groupId, state, indexObj) {
  const gid = String(groupId || '8').trim();
  const pools = [state?.enabledSpeciesGroups, indexObj?.groups];
  for (const pool of pools) {
    if (!Array.isArray(pool)) continue;
    const hit = pool.find((g) => g && String(g.id) === gid);
    if (hit) return hit;
  }
  return null;
}

function skjemaElementerFraDom(dom) {
  return {
    activitySelect: dom?.activitySelect || null,
    ageSelect: dom?.ageSelect || null,
    genderSelect: dom?.genderSelect || null,
    unitSelect: dom?.unitSelect || null,
    discoveryMethodSelect: dom?.discoveryMethodSelect || null,
    ageWrap: dom?.ageWrap || null,
    genderWrap: dom?.genderWrap || null,
    ageGenderRow: dom?.ageGenderRow || null,
    unitWrap: dom?.unitWrap || null,
    discoveryMethodWrap: dom?.discoveryMethodWrap || null,
    extraRow: dom?.extraGroupFieldsRow || null,
  };
}

/**
 * Byt aktiv artsgruppe dynamisk utan sidelasting når brukaren vel ein art frå ei
 * anna artsgruppe i fleirvalsøk. Oppdaterer skjema, aktivitetskategoriar,
 * aktivitetssnøggknappar, toppmeny-ikon og tommelmodus.
 *
 * @param {string|number} targetGroupId
 * @param {Object} state
 * @param {Object} dom
 * @param {Object} [options]
 * @returns {Promise<boolean>|boolean}
 */
export function byttAktivArtsgruppe(targetGroupId, state, dom, options = {}) {
  const raw = String(targetGroupId ?? '').trim();
  if (!/^\d+$/.test(raw) || !state || !dom) return false;
  const nextGid = raw;
  const prevGid = String(state.selectedSpeciesGroup || '8').trim();
  if (prevGid === nextGid && state.groupLists) return false;

  const seq = (state._groupSwitchSeq || 0) + 1;
  state._groupSwitchSeq = seq;

  const cachedIndex = getCachedSpeciesGroupsIndex();
  const meta = finnArtsgruppeMeta(nextGid, state, cachedIndex);
  state.selectedSpeciesGroup = nextGid;
  state.groupMeta = meta || { id: nextGid, icon: nextGid === '8' ? '🦉' : '🌿', defaultPills: [] };

  try {
    localStorage.setItem('activeSpeciesGroup_v1', nextGid);
  } catch (_) {}

  try {
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
      document.dispatchEvent(
        new CustomEvent('speciesgroup:active-changed', {
          detail: { groupId: nextGid, groupMeta: state.groupMeta },
        })
      );
    }
  } catch (_) {}

  const applyGroupLists = (rawLists) => {
    if (state._groupSwitchSeq !== seq || String(state.selectedSpeciesGroup || '') !== nextGid) {
      return false;
    }
    const normalized = normaliserArtsgruppeLister(nextGid, rawLists);
    state.groupLists = normalized;

    fyllArtsgruppeSkjema(normalized, skjemaElementerFraDom(dom), { allowDefaultSelected: true });
    if (dom.activityPillsEl && typeof options.commitFn === 'function') {
      renderActivityPills(dom, options.commitFn, nextGid, state.groupMeta?.defaultPills || null);
    }
    options.afterSwitch?.(nextGid, state.groupMeta, normalized);
    try {
      if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
        document.dispatchEvent(
          new CustomEvent('speciesgroup:switched', {
            detail: { groupId: nextGid, groupMeta: state.groupMeta, groupLists: normalized },
          })
        );
      }
    } catch (_) {}
    options.updateSectionStates?.();
    return true;
  };

  const cachedLists = getCachedSpeciesGroupLists(nextGid);
  if (cachedLists) {
    return applyGroupLists(cachedLists);
  }

  // Nullstill gamle val mellombels medan ny JSON blir henta så gamle aktivitetar
  // eller kjønn/stadium ikkje heng att eitt augneblink.
  state.groupLists = {
    speciesGroupId: Number(nextGid) || 8,
    name: state.groupMeta?.nameNb || `Artsgruppe ${nextGid}`,
    activities: Array.isArray(state.groupMeta?.defaultPills) ? state.groupMeta.defaultPills : [],
    stages: [],
    genders: [],
    units: [],
    discoveryMethods: [],
  };
  fyllArtsgruppeSkjema(
    { activities: [], stages: [], genders: [], units: [], discoveryMethods: [] },
    skjemaElementerFraDom(dom),
    { allowDefaultSelected: false }
  );
  if (dom.activityPillsEl && typeof options.commitFn === 'function') {
    renderActivityPills(dom, options.commitFn, nextGid, state.groupMeta?.defaultPills || null);
  }
  options.afterSwitch?.(nextGid, state.groupMeta, state.groupLists);
  try {
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
      document.dispatchEvent(
        new CustomEvent('speciesgroup:switched', {
          detail: { groupId: nextGid, groupMeta: state.groupMeta, groupLists: state.groupLists },
        })
      );
    }
  } catch (_) {}

  return Promise.all([
    loadSpeciesGroupsIndex().catch(() => null),
    loadSpeciesGroupLists(nextGid).catch(() => null),
  ]).then(([loadedIndex, loadedLists]) => {
    if (state._groupSwitchSeq !== seq || String(state.selectedSpeciesGroup || '') !== nextGid) {
      return false;
    }
    const refreshedMeta = finnArtsgruppeMeta(nextGid, state, loadedIndex || cachedIndex);
    if (refreshedMeta) {
      state.groupMeta = refreshedMeta;
    }
    return applyGroupLists(loadedLists || { speciesGroupId: Number(nextGid), activities: [] });
  });
}

/**
 * Returner visningsnavn for en artsgruppe fra index.json etter aktivt språk.
 * @param {Object} groupMeta
 * @param {boolean} isNn
 * @returns {string}
 */
export function artsgruppeVisningsnavn(groupMeta, isNn = false) {
  if (!groupMeta) return isNn ? 'Fuglar' : 'Fugler';
  return (isNn ? groupMeta.nameNn : groupMeta.nameNb) || groupMeta.nameNb || `Artsgruppe ${groupMeta.id}`;
}
