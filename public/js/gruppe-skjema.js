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
} from './storage.js?v=v1.75.5';
import { t } from './i18n.js?v=v1.75.5';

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
 * Fyll nedtrekksmenyer for en ikke-fugl artsgruppe basert på verdilister fra JSON.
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
