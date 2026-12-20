/**
 * Brukargrensesnitt og livssyklus for utvida taleregistrering via ekstern
 * KI-assistent på brukaren si eiga eining (Copilot, Gemini, iPhone Snarvegar).
 *
 * Halde tydeleg skilt frå den lokale offline-talegjenkjenninga i `tale.js`.
 * Alle data frå URL-parametrar vert handsama som utrygg inndata og rendra
 * utelukkande med `textContent` / trygg DOM-bygging.
 */

import { t, getLanguage, isNynorsk } from './i18n.js';
import {
  activityDisplayName,
  ageDisplayName,
  genderDisplayName,
  unitDisplayName,
  discoveryMethodDisplayName,
} from './storage.js';
import {
  loadOfflineSpecies,
  loadOfflineGroupSpecies,
} from './species_offline.js';
import { getAllOfflineLocations } from './offline-db.js';
import { getCachedPrivateSites } from './api.js';
import {
  KI_SPECIES_GROUPS,
  KI_ERROR_CODES,
  hasKiImportDeepLink,
  parseKiImportUrl,
  readStoredLocalLocations,
  collectLocalLocations,
  validateKiImportDraft,
  validateReturnUrl,
  buildAssistantReturnPayload,
  buildAssistantReturnUrl,
  formatVoiceFollowupText,
  buildAssistantInstructions,
  buildKiImportDeepLink,
  formatValidatedSpeciesName,
  speciesGroupLabel,
} from './ki-tale-import.js';

export const KI_PREFS_STORAGE_KEY = 'ki_assistant_prefs_v1';

const DEFAULT_PREFS = Object.freeze({
  assistant: 'gemini',
  returnUrl: '',
  autoReturn: true,
});

export function loadKiAssistantPrefs() {
  try {
    const raw = localStorage.getItem(KI_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    return {
      assistant: ['gemini', 'copilot', 'shortcuts', 'custom'].includes(parsed?.assistant)
        ? parsed.assistant
        : DEFAULT_PREFS.assistant,
      returnUrl: typeof parsed?.returnUrl === 'string' ? parsed.returnUrl.trim().slice(0, 2048) : '',
      autoReturn: parsed?.autoReturn !== false,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveKiAssistantPrefs(next) {
  const merged = {
    ...loadKiAssistantPrefs(),
    ...(next && typeof next === 'object' ? next : {}),
  };
  try {
    localStorage.setItem(KI_PREFS_STORAGE_KEY, JSON.stringify(merged));
  } catch { /* ignorer ved full lagring */ }
  return merged;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = String(v);
    else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) {
        if (dv != null) node.dataset[dk] = String(dv);
      }
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, '');
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child == null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else if (child instanceof Node) {
      node.appendChild(child);
    }
  }
  return node;
}

function stripImportParamsFromUrl() {
  try {
    const url = new URL(window.location.href);
    const hashClean = (url.hash || '').replace(/^#/, '');
    if (/^(?:\/)?(?:import|ki-import|ki)(?:\/)?(?:\?.*)?$/i.test(hashClean)) {
      url.hash = '';
    }
    const importKeys = [
      'import', 'ki', 'ki_import', 'art', 'species', 'taxon', 'taxonId', 'taxon_id',
      'lokalitet', 'sted', 'stad', 'place', 'site', 'siteId', 'site_id', 'placeId', 'place_id',
      'artsgruppe', 'group', 'speciesGroup', 'speciesGroupId',
      'aktivitet', 'activity', 'atferd', 'alder', 'stadium', 'livsstadium', 'age', 'stage',
      'kjonn', 'kjønn', 'gender', 'sex', 'antall', 'antal', 'count', 'quantity', 'qty',
      'ca', 'cirka', 'estimert', 'estimated', 'ukjent', 'ukjentAntall', 'unknownCount',
      'enhet', 'eining', 'unit', 'metode', 'funnmate', 'method', 'discoveryMethod',
      'kommentar', 'merknad', 'comment', 'privatKommentar', 'privateComment',
      'dato', 'date', 'fra', 'tid', 'kl', 'time', 'til', 'timeTo',
      'assistent', 'assistant', 'returnUrl', 'return_url', 'callback', 'callbackUrl', 'replyUrl',
      'autoReturn', 'auto_return', 'requestId', 'request_id', 'state', 'nonce',
    ];
    for (const k of importKeys) url.searchParams.delete(k);
    const cleanPath = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', cleanPath || '/');
  } catch { /* ignorer i restriktive miljø */ }
}

async function copyTextSafe(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

const _groupListsCache = new Map();

async function loadLocalGroupLists(groupId) {
  const gid = String(groupId || '8').trim();
  if (_groupListsCache.has(gid)) return _groupListsCache.get(gid);
  try {
    if (gid === '8') {
      const resp = await fetch('/data/activities.json');
      const activities = resp.ok ? await resp.json() : [];
      const data = { activities: Array.isArray(activities) ? activities : [] };
      _groupListsCache.set(gid, data);
      return data;
    }
    const resp = await fetch(`/data/artsgrupper/gruppe_${encodeURIComponent(gid)}.json`);
    const data = resp.ok ? await resp.json() : {};
    _groupListsCache.set(gid, data);
    return data;
  } catch {
    return gid === '8' ? { activities: [] } : {};
  }
}

async function loadLocalSpeciesForGroup(groupId) {
  const gid = String(groupId || '8').trim();
  if (gid === '8') {
    const list = await loadOfflineSpecies();
    return Array.isArray(list) ? list : [];
  }
  const list = await loadOfflineGroupSpecies(gid);
  return Array.isArray(list) ? list : [];
}

function setSelectByValueOrLabel(selectEl, option) {
  if (!selectEl) return;
  if (!option) {
    selectEl.value = '';
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const opts = Array.from(selectEl.options || []);
  // Match på value, deretter dataset.aoLabel / tekst
  const hit = opts.find((o) => o.value === String(option.value) || o.value === String(option.label))
    || opts.find((o) => (o.dataset?.aoLabel || o.textContent || '').trim().toLowerCase() === String(option.label || '').trim().toLowerCase());
  if (hit) {
    selectEl.value = hit.value;
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function formatLocationBadge(loc, lang) {
  const nn = lang === 'nn';
  if (!loc) return { text: '', kind: 'unknown' };
  if (loc.isMine) {
    return { text: nn ? 'Eigen privat' : 'Egen privat', kind: 'private' };
  }
  if (loc.isPrivate) {
    return { text: nn ? 'Privat' : 'Privat', kind: 'private' };
  }
  if (loc.isSuper) {
    return { text: nn ? 'Superlokalitet' : 'Superlokalitet', kind: 'super' };
  }
  return { text: nn ? 'Offentleg' : 'Offentlig', kind: 'public' };
}

function formatLocationSource(loc, usedCurrent, lang) {
  const nn = lang === 'nn';
  if (usedCurrent) return nn ? 'Vald i Kryss' : 'Valgt i Kryss';
  if (!loc) return '';
  if (loc.source === 'offline') return nn ? 'Offline-lager' : 'Offline-lager';
  if (loc.source === 'private') return nn ? 'Lagra privat' : 'Lagret privat';
  if (loc.source === 'live') return nn ? 'Nyleg henta' : 'Nylig hentet';
  return nn ? 'Lokalt mellomlager' : 'Lokalt mellomlager';
}

function formatErrorHeadline(code, lang) {
  const nn = lang === 'nn';
  const map = {
    [KI_ERROR_CODES.MISSING_REQUIRED_FIELDS]: nn ? 'Manglar påkravde felt' : 'Mangler påkrevde felt',
    [KI_ERROR_CODES.INVALID_GROUP]: nn ? 'Ukjend artsgruppe' : 'Ukjent artsgruppe',
    [KI_ERROR_CODES.SPECIES_NOT_FOUND]: nn ? 'Fann ikkje arten lokalt' : 'Fant ikke arten lokalt',
    [KI_ERROR_CODES.SPECIES_AMBIGUOUS]: nn ? 'Fleire artar passar' : 'Flere arter passer',
    [KI_ERROR_CODES.LOCATION_NOT_FOUND]: nn ? 'Fann ikkje lokaliteten lokalt' : 'Fant ikke lokaliteten lokalt',
    [KI_ERROR_CODES.LOCATION_AMBIGUOUS]: nn ? 'Fleire lokalitetar passar' : 'Flere lokaliteter passer',
    [KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE]: nn ? 'Krev eigen privat lokalitet' : 'Krever egen privat lokalitet',
    [KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP]: nn ? 'Feltet finst ikkje for artsgruppa' : 'Feltet finnes ikke for artsgruppen',
    [KI_ERROR_CODES.INVALID_ACTIVITY]: nn ? 'Ugyldig aktivitet for artsgruppa' : 'Ugyldig aktivitet for artsgruppen',
    [KI_ERROR_CODES.AMBIGUOUS_ACTIVITY]: nn ? 'Fleire aktivitetar passar' : 'Flere aktiviteter passer',
    [KI_ERROR_CODES.INVALID_STAGE]: nn ? 'Ugyldig alder / livsstadium' : 'Ugyldig alder / livsstadium',
    [KI_ERROR_CODES.AMBIGUOUS_STAGE]: nn ? 'Fleire stadium passar' : 'Flere stadier passer',
    [KI_ERROR_CODES.INVALID_GENDER]: nn ? 'Ugyldig kjønn for artsgruppa' : 'Ugyldig kjønn for artsgruppen',
    [KI_ERROR_CODES.INVALID_PAIR_COUNT]: nn ? '«I par» krev partal' : '«I par» krever partall',
    [KI_ERROR_CODES.INVALID_COUNT]: nn ? 'Ugyldig antal' : 'Ugyldig antall',
    [KI_ERROR_CODES.INVALID_UNIT]: nn ? 'Ugyldig eining for artsgruppa' : 'Ugyldig enhet for artsgruppen',
    [KI_ERROR_CODES.INVALID_METHOD]: nn ? 'Ugyldig metode for artsgruppa' : 'Ugyldig metode for artsgruppen',
    [KI_ERROR_CODES.INVALID_DATETIME]: nn ? 'Ugyldig dato eller klokkeslett' : 'Ugyldig dato eller klokkeslett',
  };
  return map[code] || (nn ? 'Treng avklaring før registrering' : 'Trenger avklaring før registrering');
}

/**
 * Initialiser KI-assistent-import på hovudsida (`main.js`) eller artsgruppesida (`arter.js`).
 */
export function initKiTaleImport(config = {}) {
  const {
    state,
    dom,
    getSpeciesGroup = () => '8',
    byttGruppe,
    velgArt,
    velgLokalitet,
    hentLokaliteter,
    registrerObservasjon,
    oppdaterSkjema,
    varsle,
    returnUrlNavigator = (url) => { window.location.assign(url); },
  } = config;

  let activeBackdrop = null;
  let activeAutoReturnTimer = null;

  function clearAutoReturnTimer() {
    if (activeAutoReturnTimer) {
      clearInterval(activeAutoReturnTimer);
      activeAutoReturnTimer = null;
    }
  }

  function closeModal() {
    clearAutoReturnTimer();
    if (activeBackdrop && activeBackdrop.parentNode) {
      activeBackdrop.remove();
    }
    activeBackdrop = null;
    document.body.classList.remove('ki-modal-open');
  }

  async function gatherAllLocalLocations() {
    const stored = readStoredLocalLocations();
    const cachedPrivate = typeof getCachedPrivateSites === 'function' ? (getCachedPrivateSites() || []) : [];
    const offlineSites = await getAllOfflineLocations().catch(() => []);
    const liveSites = [];
    if (typeof hentLokaliteter === 'function') {
      const fromHook = await Promise.resolve(hentLokaliteter()).catch(() => []);
      if (Array.isArray(fromHook)) liveSites.push(...fromHook);
    } else if (state) {
      liveSites.push(
        ...(state.currentAoSites || []),
        ...(state.unfilteredAoSites || []),
        ...(state.lastBboxSites || []),
      );
    }

    return collectLocalLocations({
      liveSites,
      privateSites: [...cachedPrivate, ...stored.privateSites],
      bboxSites: stored.bboxSites,
      offlineSites: Array.isArray(offlineSites) ? offlineSites : [],
      currentPosition: state?.currentPosition || null,
    });
  }

  function getCurrentSelectedLocation() {
    if (!state?.currentPlaceName) return null;
    const coords = state.currentPlaceCoords || {};
    return {
      id: state.currentPlaceId ?? coords._placeId ?? null,
      name: state.currentPlaceName,
      lat: coords.lat ?? null,
      lon: coords.lon ?? null,
      acc: coords.acc ?? null,
      polygon: coords.polygon ?? null,
      isMine: Boolean(state.currentPlaceIsMine || coords.isMine),
      isPrivate: Boolean(state.currentPlaceIsMine || coords.isMine || coords.isPrivate),
      isSuper: Boolean(coords.isSuper),
      source: 'current',
    };
  }

  /**
   * Fyll ut Kryss-skjemaet med dei validerte verdiane og byt artsgruppe om nødvendig.
   * Committar berre dersom `commit === true` (etter eksplisitt brukarstadfesting).
   */
  async function applyResolvedToForm(validation, { commit = false } = {}) {
    const res = validation?.resolved;
    if (!res) return false;

    const targetGroupId = String(res.groupId || '8');
    const currentGroupId = String(getSpeciesGroup() || '8');
    if (targetGroupId !== currentGroupId && typeof byttGruppe === 'function') {
      await Promise.resolve(byttGruppe(targetGroupId));
    }

    // 1. Lokalitet
    if (res.location && typeof velgLokalitet === 'function') {
      velgLokalitet({
        id: res.location.id,
        name: res.location.name,
        lat: res.location.lat,
        lon: res.location.lon,
        acc: res.location.acc,
        polygon: res.location.polygon,
        isMine: res.location.isMine,
        isPrivate: res.location.isPrivate,
        isSuper: res.location.isSuper,
      });
    }

    // 2. Art
    if (res.species && typeof velgArt === 'function') {
      velgArt({
        taxonId: res.species.taxonId,
        taxonName: res.species.taxonName,
        scientificName: res.species.scientificName,
        nynorsk: res.species.nynorsk || undefined,
        speciesGroupId: Number(targetGroupId),
        ...(res.species.raw || {}),
      });
    }

    // 3. Antal, ca. og ukjent antal
    if (dom?.countUnknownCheckbox) {
      dom.countUnknownCheckbox.checked = Boolean(res.unknownCount);
      dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (dom?.countInput) {
      dom.countInput.value = res.unknownCount ? '' : String(res.count ?? 1);
      dom.countInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const estEl = dom?.countEstimatedCheckbox || dom?.countApproxCheckbox || document.getElementById('count-estimated');
    if (estEl) {
      estEl.checked = Boolean(res.estimated);
      estEl.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // 4. Artsgruppetilpassa felt (aktivitet, alder/livsstadium, kjønn, eining, metode)
    if (dom?.activitySelect) {
      setSelectByValueOrLabel(dom.activitySelect, res.activity);
    }
    if (dom?.ageSelect) {
      setSelectByValueOrLabel(dom.ageSelect, res.stage);
    }
    if (dom?.genderSelect) {
      setSelectByValueOrLabel(dom.genderSelect, res.gender);
    }
    if (dom?.unitSelect && res.unit) {
      setSelectByValueOrLabel(dom.unitSelect, res.unit);
    }
    if (dom?.discoveryMethodSelect && res.discoveryMethod) {
      setSelectByValueOrLabel(dom.discoveryMethodSelect, res.discoveryMethod);
    }

    // 5. Kommentarar og eventuelle dato-/tidspunkt
    const commentEl = dom?.extraComment || dom?.commentInput || document.getElementById('extra-comment');
    if (commentEl) {
      commentEl.value = res.comment || '';
      commentEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const privateCommentEl = dom?.extraPrivateComment || dom?.privateCommentInput || document.getElementById('extra-private-comment');
    if (privateCommentEl && res.privateComment) {
      privateCommentEl.value = res.privateComment;
      privateCommentEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const dateEl = dom?.obsDate || dom?.dateInput || document.getElementById('obs-date');
    if (res.date && dateEl) {
      dateEl.value = res.date;
      dateEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const timeEl = dom?.obsTime || dom?.timeInput || document.getElementById('obs-time');
    if (res.time && timeEl) {
      timeEl.value = res.time;
      timeEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const timeToEl = dom?.obsTimeTo || dom?.timeToInput || document.getElementById('obs-time-to');
    if (res.timeTo && timeToEl) {
      timeToEl.value = res.timeTo;
      timeToEl.dispatchEvent(new Event('change', { bubbles: true }));
    }

    if (typeof oppdaterSkjema === 'function') {
      oppdaterSkjema();
    }

    if (commit && typeof registrerObservasjon === 'function') {
      registrerObservasjon();
      return true;
    }
    return true;
  }

  /**
   * Opna oppsett- og testdialog for utvida taleregistrering med eigen KI-assistent
   * (tydeleg skilt frå lokal NB-Whisper offline-tale).
   */
  function openSetupModal() {
    closeModal();
    const lang = getLanguage();
    const nn = isNynorsk();
    const prefs = loadKiAssistantPrefs();
    let selectedAssistant = prefs.assistant;
    const origin = window.location.origin || 'https://kryss.ifix.no';

    const backdrop = el('div', {
      className: 'ki-modal-backdrop',
      id: 'ki-setup-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'ki-setup-title',
    });

    const card = el('div', { className: 'ki-modal-card' });

    const header = el('div', { className: 'ki-modal-header' }, [
      el('div', { className: 'ki-modal-title-wrap' }, [
        el('h2', { id: 'ki-setup-title', className: 'ki-modal-title', textContent: t('ki_tale.setup.title') }),
        el('p', { className: 'ki-modal-subtitle', textContent: t('ki_tale.setup.subtitle') }),
      ]),
      el('button', {
        type: 'button',
        className: 'ki-modal-close',
        'aria-label': t('ki_tale.close'),
        textContent: '✕',
        onClick: closeModal,
      }),
    ]);

    // Tydeleg skille mot lokal offline-tale (NB-Whisper)
    const contrastNote = el('div', { className: 'ki-info-banner' }, [
      el('strong', { textContent: t('ki_tale.setup.separation_heading') }),
      el('p', { textContent: t('ki_tale.setup.separation_body') }),
    ]);

    // Assistentveljar (Gemini, Copilot, iPhone Snarvegar, Eigendefinert)
    const assistants = [
      { id: 'gemini', label: 'Gemini' },
      { id: 'copilot', label: 'Copilot' },
      { id: 'shortcuts', label: nn ? 'iPhone Snarvegar' : 'iPhone Snarveier' },
      { id: 'custom', label: nn ? 'Eigendefinert' : 'Egendefinert' },
    ];

    const tabBar = el('div', { className: 'ki-seg-tabs', role: 'tablist', 'aria-label': t('ki_tale.setup.choose_assistant') });
    const guideText = el('p', { className: 'ki-helper-text' });
    const returnUrlInput = el('input', {
      type: 'url',
      id: 'ki-return-url-input',
      className: 'ki-input',
      value: prefs.returnUrl,
      placeholder: 'shortcuts://run-shortcut?name=Kryss%20KI',
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const returnUrlHint = el('div', { className: 'ki-field-hint' });
    const autoReturnCb = el('input', {
      type: 'checkbox',
      id: 'ki-auto-return-cb',
      checked: prefs.autoReturn,
    });
    const promptPreview = el('textarea', {
      id: 'ki-prompt-preview',
      className: 'ki-textarea',
      readonly: true,
      rows: '6',
      'aria-label': t('ki_tale.setup.prompt_label'),
    });

    const platformHints = {
      gemini: nn
        ? 'Android og iPhone: Lim inn instruksjonen i ei Gemini-økt eller ein Gem. Be Gemini opna lenkja når du dikterer eit funn. Ved manglar kan du dela eller kopiera svaret rett tilbake.'
        : 'Android og iPhone: Lim inn instruksjonen i en Gemini-økt eller en Gem. Be Gemini åpne lenken når du dikterer et funn. Ved mangler kan du dele eller kopiere svaret rett tilbake.',
      copilot: nn
        ? 'Android og iPhone: Lim inn instruksjonen i Microsoft Copilot. Copilot tolkar naturleg tale for alle 10 artsgrupper og lagar djup lenkje til Kryss — heilt utan KI-kostnad for appen.'
        : 'Android og iPhone: Lim inn instruksjonen i Microsoft Copilot. Copilot tolker naturlig tale for alle 10 artsgrupper og lager dyp lenke til Kryss — helt uten KI-kostnad for appen.',
      shortcuts: nn
        ? 'iPhone (anbefalt for automatisk stemmeretur): Lag ein Apple Snarveg som dikterer/sender til assistenten din og opnar Kryss-lenkja. Sett retur-URL til shortcuts://run-shortcut?name=Kryss%20KI, så får snarvegen strukturert feilkode og oppfølgingsspørsmål tilbake automatisk.'
        : 'iPhone (anbefalt for automatisk stemmeretur): Lag en Apple Snarvei som dikterer/sender til assistenten din og åpner Kryss-lenken. Sett retur-URL til shortcuts://run-shortcut?name=Kryss%20KI, så får snarveien strukturert feilkode og oppfølgingsspørsmål tilbake automatisk.',
      custom: nn
        ? 'Bruk valfri KI-assistent eller automatisering (Tasker, Android-snarvegar, ChatGPT m.fl.). Oppgi ei trygg HTTPS- eller protokoll-lenkje som retur-URL om assistenten støttar automatisk retur.'
        : 'Bruk valgfri KI-assistent eller automatisering (Tasker, Android-snarveier, ChatGPT m.fl.). Oppgi en trygg HTTPS- eller protokoll-lenke som retur-URL hvis assistenten støtter automatisk retur.',
    };

    const syncPromptUI = () => {
      const customRet = returnUrlInput.value.trim();
      if (customRet) {
        const check = validateReturnUrl(customRet);
        if (check.valid) {
          returnUrlHint.textContent = t('ki_tale.setup.return_url_valid', { scheme: check.scheme });
          returnUrlHint.className = 'ki-field-hint is-ok';
        } else {
          returnUrlHint.textContent = t('ki_tale.setup.return_url_invalid');
          returnUrlHint.className = 'ki-field-hint is-error';
        }
      } else {
        returnUrlHint.textContent = t('ki_tale.setup.return_url_optional');
        returnUrlHint.className = 'ki-field-hint';
      }
      guideText.textContent = platformHints[selectedAssistant] || platformHints.gemini;
      promptPreview.value = buildAssistantInstructions(origin, {
        assistant: selectedAssistant,
        lang,
        returnUrl: customRet && validateReturnUrl(customRet).valid ? customRet : '',
      });
      saveKiAssistantPrefs({
        assistant: selectedAssistant,
        returnUrl: customRet,
        autoReturn: autoReturnCb.checked,
      });
    };

    for (const item of assistants) {
      const btn = el('button', {
        type: 'button',
        role: 'tab',
        className: `ki-seg-btn${item.id === selectedAssistant ? ' is-active' : ''}`,
        'aria-selected': item.id === selectedAssistant ? 'true' : 'false',
        dataset: { assistant: item.id },
        textContent: item.label,
        onClick: () => {
          selectedAssistant = item.id;
          tabBar.querySelectorAll('.ki-seg-btn').forEach((b) => {
            const active = b.dataset.assistant === selectedAssistant;
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          syncPromptUI();
        },
      });
      tabBar.appendChild(btn);
    }

    returnUrlInput.addEventListener('input', syncPromptUI);
    autoReturnCb.addEventListener('change', syncPromptUI);

    const copyFeedback = el('span', { className: 'ki-inline-status', role: 'status', 'aria-live': 'polite' });

    const copyBtn = el('button', {
      type: 'button',
      id: 'ki-copy-prompt-btn',
      className: 'ki-btn ki-btn-primary',
      textContent: t('ki_tale.setup.copy_prompt'),
      onClick: async () => {
        const ok = await copyTextSafe(promptPreview.value);
        copyFeedback.textContent = ok ? t('ki_tale.copied') : t('ki_tale.copy_failed');
        setTimeout(() => { copyFeedback.textContent = ''; }, 2500);
      },
    });

    const promptActions = el('div', { className: 'ki-btn-row' }, [copyBtn]);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      promptActions.appendChild(el('button', {
        type: 'button',
        className: 'ki-btn ki-btn-secondary',
        textContent: t('ki_tale.setup.share_prompt'),
        onClick: () => {
          navigator.share({
            title: t('ki_tale.setup.title'),
            text: promptPreview.value,
          }).catch(() => {});
        },
      }));
    }

    // Lim inn / test djup lenkje direkte
    const pasteInput = el('input', {
      type: 'text',
      id: 'ki-paste-link-input',
      className: 'ki-input',
      placeholder: `${origin}/#import?art=Bl%C3%A5meis&lokalitet=...`,
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const pasteError = el('div', { className: 'ki-field-hint is-error', hidden: true });

    const openPastedLink = () => {
      const raw = pasteInput.value.trim();
      const parsed = parseKiImportUrl(raw);
      if (!parsed) {
        pasteError.textContent = t('ki_tale.setup.paste_invalid');
        pasteError.hidden = false;
        return;
      }
      pasteError.hidden = true;
      handleParsedDraft(parsed, { fromUrl: false });
    };

    const pasteRow = el('div', { className: 'ki-paste-section' }, [
      el('label', { for: 'ki-paste-link-input', className: 'ki-field-label', textContent: t('ki_tale.setup.paste_label') }),
      pasteInput,
      pasteError,
      el('div', { className: 'ki-btn-row' }, [
        el('button', {
          type: 'button',
          id: 'ki-open-pasted-btn',
          className: 'ki-btn ki-btn-secondary',
          textContent: t('ki_tale.setup.open_pasted'),
          onClick: openPastedLink,
        }),
        el('button', {
          type: 'button',
          id: 'ki-test-example-btn',
          className: 'ki-btn ki-btn-ghost',
          textContent: t('ki_tale.setup.fill_example'),
          onClick: () => {
            const locName = state?.currentPlaceName || 'Østensjøvannet';
            pasteInput.value = buildKiImportDeepLink(origin, {
              species: 'Blåmeis',
              location: locName,
              group: '8',
              activity: 'Sang/spill i hekketid og passende hekkebiotop',
              stage: 'Adult',
              gender: 'Hann',
              count: '2',
              comment: nn ? 'Høyrd i bjørka' : 'Hørt i bjørka',
              assistant: selectedAssistant,
              returnUrl: returnUrlInput.value.trim(),
              autoReturn: false,
            });
            pasteError.hidden = true;
          },
        }),
      ]),
    ]);

    const body = el('div', { className: 'ki-modal-body' }, [
      contrastNote,
      el('div', { className: 'ki-field-block' }, [
        el('span', { className: 'ki-field-label', textContent: t('ki_tale.setup.choose_assistant') }),
        tabBar,
        guideText,
      ]),
      el('div', { className: 'ki-field-block' }, [
        el('label', { for: 'ki-return-url-input', className: 'ki-field-label', textContent: t('ki_tale.setup.return_url_label') }),
        returnUrlInput,
        returnUrlHint,
        el('label', { className: 'ki-checkbox-row' }, [
          autoReturnCb,
          el('span', { textContent: t('ki_tale.setup.auto_return_label') }),
        ]),
      ]),
      el('div', { className: 'ki-field-block' }, [
        el('label', { for: 'ki-prompt-preview', className: 'ki-field-label', textContent: t('ki_tale.setup.prompt_label') }),
        promptPreview,
        promptActions,
        copyFeedback,
      ]),
      pasteRow,
    ]);

    card.appendChild(header);
    card.appendChild(body);
    backdrop.appendChild(card);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        closeModal();
        document.removeEventListener('keydown', onKeyDown);
      }
    };
    document.addEventListener('keydown', onKeyDown);

    syncPromptUI();
    document.body.appendChild(backdrop);
    document.body.classList.add('ki-modal-open');
    activeBackdrop = backdrop;
  }

  /**
   * Valider eit utkast lokalt og vis stadfestings- eller feil-/returmeldingsdialog.
   */
  async function handleParsedDraft(draft, { fromUrl = true } = {}) {
    if (!draft) return;

    const lang = getLanguage();
    const nn = isNynorsk();
    const prefs = loadKiAssistantPrefs();
    const effectiveReturnUrl = draft.returnUrl || prefs.returnUrl || '';
    const effectiveAutoReturn = Boolean(
      effectiveReturnUrl && draft.autoReturn !== false && prefs.autoReturn !== false
    );

    const localLocations = await gatherAllLocalLocations();
    const currentSelectedLocation = getCurrentSelectedLocation();
    const allowOthersPrivate = (() => {
      try { return localStorage.getItem('showPrivateSitesOnMap') === '1'; } catch { return false; }
    })();

    const validation = await validateKiImportDraft(draft, {
      activeGroupId: String(getSpeciesGroup() || '8'),
      localLocations,
      currentSelectedLocation,
      allowOthersPrivate,
      loadGroupSpecies: loadLocalSpeciesForGroup,
      loadGroupLists: loadLocalGroupLists,
    });

    renderValidationModal(validation, {
      fromUrl,
      lang,
      nn,
      effectiveReturnUrl,
      effectiveAutoReturn,
    });
  }

  function renderValidationModal(validation, {
    fromUrl = true,
    lang = 'nn',
    nn = true,
    effectiveReturnUrl = '',
    effectiveAutoReturn = false,
  }) {
    closeModal();

    const origin = window.location.origin || 'https://kryss.ifix.no';
    const returnCheck = effectiveReturnUrl ? validateReturnUrl(effectiveReturnUrl) : { valid: false };
    const payload = buildAssistantReturnPayload(validation, { lang, origin });
    const returnHref = returnCheck.valid ? buildAssistantReturnUrl(effectiveReturnUrl, payload) : null;

    const backdrop = el('div', {
      className: 'ki-modal-backdrop',
      id: 'ki-import-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'ki-import-title',
      dataset: {
        status: validation.status,
        code: validation.primaryCode,
      },
    });

    const card = el('div', { className: 'ki-modal-card' });

    const statusBadgeText = validation.ok
      ? t('ki_tale.review.status_ready')
      : formatErrorHeadline(validation.primaryCode, lang);

    const header = el('div', { className: 'ki-modal-header' }, [
      el('div', { className: 'ki-modal-title-wrap' }, [
        el('div', {
          className: `ki-status-line ${validation.ok ? 'is-ok' : 'is-warn'}`,
        }, [
          el('span', { className: 'ki-status-icon', 'aria-hidden': 'true', textContent: validation.ok ? '✓' : '!' }),
          el('span', { textContent: statusBadgeText }),
        ]),
        el('h2', {
          id: 'ki-import-title',
          className: 'ki-modal-title',
          textContent: validation.ok ? t('ki_tale.review.confirm_title') : t('ki_tale.review.fix_title'),
        }),
      ]),
      el('button', {
        type: 'button',
        className: 'ki-modal-close',
        'aria-label': t('ki_tale.close'),
        textContent: '✕',
        onClick: () => {
          if (fromUrl) stripImportParamsFromUrl();
          closeModal();
        },
      }),
    ]);

    const body = el('div', { className: 'ki-modal-body' });

    // Oversikt over tolka og validerte felt
    const summaryList = el('dl', { className: 'ki-summary-grid' });
    const addSummaryRow = (label, value, { badge = null, meta = null, isMissing = false } = {}) => {
      const dd = el('dd', { className: `ki-summary-val${isMissing ? ' is-missing' : ''}` }, [
        el('span', { textContent: value }),
      ]);
      if (badge) {
        dd.appendChild(el('span', {
          className: `ki-loc-tag is-${badge.kind}`,
          textContent: badge.text,
        }));
      }
      if (meta) {
        dd.appendChild(el('span', { className: 'ki-summary-meta', textContent: meta }));
      }
      summaryList.appendChild(el('dt', { className: 'ki-summary-key', textContent: label }));
      summaryList.appendChild(dd);
    };

    const res = validation.resolved;
    const grpLabel = `${validation.group.icon} ${speciesGroupLabel(validation.group.id, lang)}`;
    addSummaryRow(t('ki_tale.field.group'), grpLabel);

    if (res.species) {
      const spDisplay = formatValidatedSpeciesName(res.species, lang);
      addSummaryRow(t('ki_tale.field.species'), spDisplay, {
        meta: res.species.scientificName || null,
      });
    } else {
      addSummaryRow(
        t('ki_tale.field.species'),
        validation.draft?.species || t('ki_tale.value_missing'),
        { isMissing: true },
      );
    }

    if (res.location) {
      const badge = formatLocationBadge(res.location, lang);
      const src = formatLocationSource(res.location, res.usedCurrentLocation, lang);
      addSummaryRow(t('ki_tale.field.location'), res.location.name, { badge, meta: src });
    } else {
      const locFallback = validation.draft?.location || t('ki_tale.value_missing');
      const disallowedNote = res.matchedDisallowedLocation
        ? (nn ? 'Offentleg – ikkje tillate for denne artsgruppa' : 'Offentlig – ikke tillatt for denne artsgruppen')
        : null;
      addSummaryRow(t('ki_tale.field.location'), locFallback, { isMissing: true, meta: disallowedNote });
    }

    const countText = res.unknownCount
      ? (nn ? 'Ukjent antal' : 'Ukjent antall')
      : `${res.estimated ? 'ca. ' : ''}${res.count ?? 1}`;
    addSummaryRow(t('ki_tale.field.count'), countText);

    if (res.activity) {
      addSummaryRow(t('ki_tale.field.activity'), activityDisplayName(res.activity.label, lang));
    } else if (validation.draft?.activity) {
      addSummaryRow(t('ki_tale.field.activity'), validation.draft.activity, { isMissing: true });
    }

    if (res.stage) {
      addSummaryRow(t('ki_tale.field.stage'), ageDisplayName(res.stage.label, lang));
    } else if (validation.draft?.stage) {
      addSummaryRow(t('ki_tale.field.stage'), validation.draft.stage, { isMissing: true });
    }

    if (res.gender) {
      addSummaryRow(t('ki_tale.field.gender'), genderDisplayName(res.gender.label, lang));
    } else if (validation.draft?.gender) {
      addSummaryRow(t('ki_tale.field.gender'), validation.draft.gender, { isMissing: true });
    }

    if (res.unit) {
      addSummaryRow(t('ki_tale.field.unit'), unitDisplayName(res.unit.label, lang));
    }
    if (res.discoveryMethod) {
      addSummaryRow(t('ki_tale.field.method'), discoveryMethodDisplayName(res.discoveryMethod.label, lang));
    }
    if (res.comment) {
      addSummaryRow(t('ki_tale.field.comment'), res.comment);
    }
    if (res.privateComment) {
      addSummaryRow(t('ki_tale.field.private_comment'), res.privateComment);
    }
    if (res.date || res.time || res.timeTo) {
      const dtText = [res.date, res.time && res.timeTo ? `${res.time}–${res.timeTo}` : (res.time || '')]
        .filter(Boolean)
        .join(' · ');
      addSummaryRow(t('ki_tale.field.datetime'), dtText);
    }

    body.appendChild(summaryList);

    // Dersom valideringa fann avvik, manglar eller tvetydigheit
    if (!validation.ok) {
      const issueBox = el('div', { className: 'ki-issue-box', role: 'alert' }, [
        el('div', { className: 'ki-issue-code-row' }, [
          el('span', { className: 'ki-code-label', textContent: validation.primaryCode }),
        ]),
        el('p', { className: 'ki-issue-followup', textContent: payload.followupQuestion }),
      ]);

      // Varsel dersom retur-URL vart avvist av tryggleiksreglane
      if (effectiveReturnUrl && !returnCheck.valid) {
        issueBox.appendChild(el('p', {
          className: 'ki-field-hint is-error',
          textContent: t('ki_tale.review.unsafe_return_blocked'),
        }));
      }

      body.appendChild(issueBox);

      // Interaktive forslag direkte i Kryss slik at brukaren kan løysa tvetydigheit med eitt trykk
      const renderCandidateGroup = (title, items, onPick) => {
        if (!Array.isArray(items) || items.length === 0) return;
        const wrap = el('div', { className: 'ki-candidates-block' }, [
          el('div', { className: 'ki-field-label', textContent: title }),
        ]);
        const list = el('div', { className: 'ki-candidate-list' });
        for (const item of items) {
          const btn = el('button', {
            type: 'button',
            className: 'ki-candidate-btn',
            onClick: () => {
              clearAutoReturnTimer();
              onPick(item);
            },
          }, [
            el('span', { className: 'ki-candidate-main', textContent: item.primaryText }),
            item.subText ? el('span', { className: 'ki-candidate-sub', textContent: item.subText }) : null,
          ]);
          list.appendChild(btn);
        }
        wrap.appendChild(list);
        body.appendChild(wrap);
      };

      if (validation.rawCandidates?.locations?.length) {
        renderCandidateGroup(
          t('ki_tale.review.pick_location'),
          validation.rawCandidates.locations.map((loc) => ({
            raw: loc,
            primaryText: loc.name,
            subText: [
              formatLocationBadge(loc, lang).text,
              Number.isFinite(loc.distanceKm) ? `${loc.distanceKm.toFixed(1)} km` : null,
            ].filter(Boolean).join(' · '),
          })),
          (picked) => {
            const nextDraft = {
              ...validation.draft,
              location: picked.raw.name,
              siteId: picked.raw.id || '',
              autoReturn: false,
            };
            handleParsedDraft(nextDraft, { fromUrl });
          },
        );
      }

      if (validation.rawCandidates?.species?.length) {
        renderCandidateGroup(
          t('ki_tale.review.pick_species'),
          validation.rawCandidates.species.map((sp) => ({
            raw: sp,
            primaryText: formatValidatedSpeciesName(sp, lang),
            subText: [sp.scientificName, speciesGroupLabel(sp.speciesGroupId, lang)].filter(Boolean).join(' · '),
          })),
          (picked) => {
            const nextDraft = {
              ...validation.draft,
              species: picked.raw.taxonName,
              taxonId: picked.raw.taxonId != null ? String(picked.raw.taxonId) : '',
              group: picked.raw.speciesGroupId || validation.draft.group,
              autoReturn: false,
            };
            handleParsedDraft(nextDraft, { fromUrl });
          },
        );
      }

      if (validation.candidates?.activities?.length) {
        renderCandidateGroup(
          t('ki_tale.review.pick_activity'),
          validation.candidates.activities.map((a) => ({
            raw: a,
            primaryText: activityDisplayName(a.label, lang),
          })),
          (picked) => {
            const nextDraft = { ...validation.draft, activity: picked.raw.value || picked.raw.label, autoReturn: false };
            handleParsedDraft(nextDraft, { fromUrl });
          },
        );
      }

      if (validation.candidates?.stages?.length) {
        renderCandidateGroup(
          t('ki_tale.review.pick_stage'),
          validation.candidates.stages.map((s) => ({
            raw: s,
            primaryText: ageDisplayName(s.label, lang),
          })),
          (picked) => {
            const nextDraft = { ...validation.draft, stage: picked.raw.value || picked.raw.label, autoReturn: false };
            handleParsedDraft(nextDraft, { fromUrl });
          },
        );
      }

      // Automatisk returflyt med tydeleg og avbrytbar nedteljing
      if (returnHref && effectiveAutoReturn) {
        let remaining = 3;
        const countdownText = el('span', {
          id: 'ki-autoreturn-countdown',
          textContent: t('ki_tale.review.auto_return_in', { sec: remaining }),
        });
        const stopBtn = el('button', {
          type: 'button',
          className: 'ki-btn ki-btn-ghost ki-btn-compact',
          textContent: t('ki_tale.review.stop_auto_return'),
          onClick: () => {
            clearAutoReturnTimer();
            countdownBanner.remove();
          },
        });
        const countdownBanner = el('div', { className: 'ki-autoreturn-banner', role: 'status', 'aria-live': 'polite' }, [
          countdownText,
          stopBtn,
        ]);
        body.appendChild(countdownBanner);

        activeAutoReturnTimer = setInterval(() => {
          remaining -= 1;
          if (remaining <= 0) {
            clearAutoReturnTimer();
            if (fromUrl) stripImportParamsFromUrl();
            returnUrlNavigator(returnHref);
          } else {
            countdownText.textContent = t('ki_tale.review.auto_return_in', { sec: remaining });
          }
        }, 1000);
      }
    } else {
      // Klar til stadfesting
      body.appendChild(el('p', {
        className: 'ki-confirm-note',
        textContent: t('ki_tale.review.confirm_hint'),
      }));
    }

    // Handlingar i tommelsona nedst i modalen
    const footer = el('div', { className: 'ki-modal-footer' });
    const statusFeedback = el('div', { className: 'ki-inline-status', role: 'status', 'aria-live': 'polite' });

    if (validation.ok) {
      footer.appendChild(el('button', {
        type: 'button',
        id: 'ki-confirm-add-btn',
        className: 'ki-btn ki-btn-primary ki-btn-full',
        textContent: t('ki_tale.review.confirm_and_add'),
        onClick: async () => {
          const ok = await applyResolvedToForm(validation, { commit: true });
          if (fromUrl) stripImportParamsFromUrl();
          closeModal();
          if (ok && typeof varsle === 'function') {
            varsle(t('ki_tale.review.added_toast', {
              species: formatValidatedSpeciesName(res.species, lang),
            }), { raw: true, duration: 3000 });
          }
          if (ok && returnCheck.valid) {
            const confirmedPayload = buildAssistantReturnPayload(validation, {
              statusOverride: 'confirmed',
              lang,
              origin,
            });
            const confirmedHref = buildAssistantReturnUrl(effectiveReturnUrl, confirmedPayload);
            if (confirmedHref && effectiveAutoReturn) {
              setTimeout(() => returnUrlNavigator(confirmedHref), 450);
            }
          }
        },
      }));

      footer.appendChild(el('div', { className: 'ki-btn-row' }, [
        el('button', {
          type: 'button',
          id: 'ki-prefill-edit-btn',
          className: 'ki-btn ki-btn-secondary',
          textContent: t('ki_tale.review.prefill_only'),
          onClick: async () => {
            await applyResolvedToForm(validation, { commit: false });
            if (fromUrl) stripImportParamsFromUrl();
            closeModal();
          },
        }),
        el('button', {
          type: 'button',
          id: 'ki-cancel-import-btn',
          className: 'ki-btn ki-btn-ghost',
          textContent: t('ki_tale.cancel'),
          onClick: () => {
            if (fromUrl) stripImportParamsFromUrl();
            closeModal();
          },
        }),
      ]));
    } else {
      // Feil / manglar / tvetydigheit: retur til assistent + trygg fallback (Del / Kopier / Rett i skjema)
      if (returnHref) {
        footer.appendChild(el('button', {
          type: 'button',
          id: 'ki-return-assistant-btn',
          className: 'ki-btn ki-btn-primary ki-btn-full',
          textContent: t('ki_tale.review.send_back_assistant'),
          onClick: () => {
            clearAutoReturnTimer();
            if (fromUrl) stripImportParamsFromUrl();
            returnUrlNavigator(returnHref);
          },
        }));
      }

      const fallbackRow = el('div', { className: 'ki-btn-row' });

      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        fallbackRow.appendChild(el('button', {
          type: 'button',
          id: 'ki-share-feedback-btn',
          className: returnHref ? 'ki-btn ki-btn-secondary' : 'ki-btn ki-btn-primary',
          textContent: t('ki_tale.review.share_to_assistant'),
          onClick: () => {
            clearAutoReturnTimer();
            navigator.share({
              title: t('ki_tale.setup.title'),
              text: formatVoiceFollowupText(payload, lang),
            }).catch(() => {});
          },
        }));
      }

      fallbackRow.appendChild(el('button', {
        type: 'button',
        id: 'ki-copy-feedback-btn',
        className: 'ki-btn ki-btn-secondary',
        textContent: t('ki_tale.review.copy_followup'),
        onClick: async () => {
          clearAutoReturnTimer();
          const ok = await copyTextSafe(formatVoiceFollowupText(payload, lang));
          statusFeedback.textContent = ok ? t('ki_tale.copied') : t('ki_tale.copy_failed');
        },
      }));

      footer.appendChild(fallbackRow);

      footer.appendChild(el('div', { className: 'ki-btn-row' }, [
        el('button', {
          type: 'button',
          id: 'ki-manual-fix-btn',
          className: 'ki-btn ki-btn-ghost',
          textContent: t('ki_tale.review.edit_in_form'),
          onClick: async () => {
            clearAutoReturnTimer();
            await applyResolvedToForm(validation, { commit: false });
            if (fromUrl) stripImportParamsFromUrl();
            closeModal();
          },
        }),
        el('button', {
          type: 'button',
          className: 'ki-btn ki-btn-ghost',
          textContent: t('ki_tale.close'),
          onClick: () => {
            if (fromUrl) stripImportParamsFromUrl();
            closeModal();
          },
        }),
      ]));
      footer.appendChild(statusFeedback);
    }

    card.appendChild(header);
    card.appendChild(body);
    card.appendChild(footer);
    backdrop.appendChild(card);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        if (fromUrl) stripImportParamsFromUrl();
        closeModal();
      }
    });

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (fromUrl) stripImportParamsFromUrl();
        closeModal();
        document.removeEventListener('keydown', onKeyDown);
      }
    };
    document.addEventListener('keydown', onKeyDown);

    document.body.appendChild(backdrop);
    document.body.classList.add('ki-modal-open');
    activeBackdrop = backdrop;
  }

  function checkCurrentLocationForImport() {
    const hashRaw = (window.location.hash || '').replace(/^#/, '').trim().toLowerCase();
    if (hashRaw === 'ki-oppsett' || hashRaw === 'ki-setup') {
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      } catch { /* ignorer */ }
      openSetupModal();
      return;
    }
    if (hasKiImportDeepLink(window.location)) {
      const draft = parseKiImportUrl(window.location);
      if (draft) {
        handleParsedDraft(draft, { fromUrl: true });
      }
    }
  }

  // Lytt på meny-hendinga frå felt-layout.js og header-menyen
  const onOpenEvent = () => openSetupModal();
  document.addEventListener('kryss:open-ki-tale', onOpenEvent);

  const navBtn = document.getElementById('ki-tale-nav-btn');
  if (navBtn) {
    navBtn.addEventListener('click', () => {
      const headerMenu = document.getElementById('header-menu');
      if (headerMenu) headerMenu.open = false;
      openSetupModal();
    });
  }

  // Handter både direkte innlasting og nye hash-lenkjer i open PWA
  const onHashChange = () => checkCurrentLocationForImport();
  window.addEventListener('hashchange', onHashChange);

  // Sjekk ved oppstart (etter at resten av oppstarten har lagt inn initial state)
  setTimeout(checkCurrentLocationForImport, 80);

  return {
    openSetupModal,
    handleUrl: (urlStr) => {
      const draft = parseKiImportUrl(urlStr);
      if (draft) return handleParsedDraft(draft, { fromUrl: false });
      return Promise.resolve(null);
    },
    closeModal,
    destroy: () => {
      closeModal();
      document.removeEventListener('kryss:open-ki-tale', onOpenEvent);
      window.removeEventListener('hashchange', onHashChange);
    },
  };
}
