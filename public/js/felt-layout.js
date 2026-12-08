/**
 * Kontroller for tommelførst feltlayout (aktiveres når ao_layout_v1 === 'tommel').
 *
 * Bygger på den EKTE DOM-en, appState og alle modulene i main.js:
 *  - Ingen duplisert lagring, validering, sjeldenhetssjekk eller AO-sending.
 *  - Asymmetrisk to-kolonners cockpit (speilvendes for venstre hånd):
 *      * Sidefelt (venstre for høyrehendte): Felt +, Ukjent (hvis aktivert),
 *        Medobs (nest nederst) og Flere … (nederst). Underarter er alltid
 *        aktivt i søket uten egen knapp.
 *      * Tommelsone (høyre ~72%): tydelig Antal + «ca.», Alder + Kjønn, og
 *        ALLE konfigurerte aktivitetspiller med egen overskrift — skalert
 *        etter bredden på forkortelsen og med 1-trykks registrering.
 *  - Artssøk ligger nederst i arbeidsflaten (rett over tastaturet/navigasjonen)
 *    med trefflista oppover rett over skrivefeltet og beste treff nærmest feltet.
 *  - Bunn-arkene flytter inn ekte ① Lokasjon, ③ Lista di (+ ④ Send inn under
 *    lista) og ④ Send inn og setter dem alltid ryddig tilbake ved lukking, mens
 *    navigasjonslinja alltid forblir synlig nederst.
 */

import { t } from './i18n.js?v=v1.75.5';
import {
  loadActivityPills,
  activityDisplayName,
  activityBokmalName,
  speciesDisplayName,
  loadAllowUnknownCount,
  loadMedobs,
} from './storage.js?v=v1.75.5';

const COMMON_AGES = ['1K', '1K+', '2K', '2K+'];

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getCurrentHand() {
  try {
    return localStorage.getItem('ao_hand_v1') === 'left' ? 'left' : 'right';
  } catch {
    return 'right';
  }
}

function setCurrentHand(hand) {
  const norm = hand === 'left' ? 'left' : 'right';
  document.body.dataset.hand = norm;
  try {
    localStorage.setItem('ao_hand_v1', norm);
  } catch {
    // Ignorer ved full lagring
  }
}

export function initFeltLayout(appState, dom, callbacks) {
  if (!document.body.classList.contains('layout-tommel')) return null;

  const card = document.querySelector('.shell.shell-main > .card');
  const listCol = document.querySelector('.tablet-list-column');
  const obsSection = document.querySelector('.section-observasjon');
  const locSection = document.querySelector('.section-lokasjon');
  const listSection = document.querySelector('.section-liste');
  const sendSection = document.querySelector('.section-handlinger');
  const clearWrap = document.getElementById('clear-btn')?.parentElement || null;
  const locPinned = document.getElementById('loc-pinned');
  const headerActions = document.querySelector('.header-actions');

  if (!card || !listCol || !obsSection) return null;

  // Underarter skal alltid være aktivt i søket i tommel-layout
  const subtaxaCb = document.getElementById('include-subtaxa');
  if (subtaxaCb && !subtaxaCb.checked) {
    subtaxaCb.checked = true;
  }

  // Lagre opprinnelige foreldre slik at ekte seksjoner alltid returneres ryddig
  const locHomeParent = locSection?.parentElement || null;
  const locHomeNext = locSection?.nextSibling || null;
  const listHomeParent = listSection?.parentElement || null;
  const listHomeNext = listSection?.nextSibling || null;
  const sendHomeParent = sendSection?.parentElement || null;
  const sendHomeNext = sendSection?.nextSibling || null;
  const clearHomeParent = clearWrap?.parentElement || null;
  const clearHomeNext = clearWrap?.nextSibling || null;

  let activeSheetKind = null;
  let baselineHeight = typeof window !== 'undefined' ? window.innerHeight : 0;

  // ------------------------------------------------------------------
  // 1. Flytt #loc-pinned øverst i lesesonen + legg inn ren tomt-kort
  // ------------------------------------------------------------------
  const emptySiteCard = document.createElement('div');
  emptySiteCard.className = 'felt-site-empty-card';
  emptySiteCard.id = 'felt-site-empty-card';
  emptySiteCard.innerHTML = `
    <span class="felt-site-empty-text" id="felt-site-empty-text"></span>
    <button type="button" class="felt-site-empty-btn" id="felt-site-empty-btn"></button>
  `;
  listCol.prepend(emptySiteCard);
  if (locPinned) {
    listCol.prepend(locPinned);
  }

  // ------------------------------------------------------------------
  // 2. Toppknapper (H/V tommelgrep og lys/mørk modus)
  // ------------------------------------------------------------------
  const handBtn = document.createElement('button');
  handBtn.type = 'button';
  handBtn.className = 'felt-top-btn';
  handBtn.id = 'felt-hand-btn';

  const themeBtn = document.createElement('button');
  themeBtn.type = 'button';
  themeBtn.className = 'felt-top-btn';
  themeBtn.id = 'felt-theme-btn';
  themeBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

  if (headerActions) {
    headerActions.prepend(themeBtn);
    headerActions.prepend(handBtn);
  }

  // ------------------------------------------------------------------
  // 3. Asymmetrisk tommel-cockpit i ② Registrer art
  // ------------------------------------------------------------------
  // Tøm-knapp og skjul-tastatur-knapp inne i søkefeltet (i flex-flyt, null overlapp!)
  const searchWrap = dom.input?.closest('.input-wrap');
  const clearSearchBtn = document.createElement('button');
  clearSearchBtn.type = 'button';
  clearSearchBtn.className = 'felt-clear-search';
  clearSearchBtn.id = 'felt-clear-search';
  clearSearchBtn.textContent = '×';
  clearSearchBtn.hidden = true;

  const kbHideBtn = document.createElement('button');
  kbHideBtn.type = 'button';
  kbHideBtn.className = 'felt-kb-hide-btn';
  kbHideBtn.id = 'felt-kb-hide-btn';
  kbHideBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  if (searchWrap) {
    const taleBtn = searchWrap.querySelector('.tale-knapp');
    if (taleBtn) {
      searchWrap.insertBefore(clearSearchBtn, taleBtn);
    } else {
      searchWrap.appendChild(clearSearchBtn);
    }
    searchWrap.appendChild(kbHideBtn);
  }

  // Asymmetrisk 2-kolonners arbeidsflate:
  // - Sidefelt (venstre for høyrehendte): Felt +, Ukjent (hvis aktivert),
  //   Medobs (nest nederst) og Flere … (nederst).
  // - Tommelsone (høyre ~72%): Antal + ca., Alder + Kjønn, Aktivitetspiller (1-trykk!)
  const cockpitGrid = document.createElement('div');
  cockpitGrid.className = 'felt-cockpit-grid';
  cockpitGrid.id = 'felt-cockpit-grid';
  cockpitGrid.innerHTML = `
    <div class="felt-side-rail" id="felt-side-rail">
      <button type="button" class="felt-rail-btn" id="felt-btn-extra"></button>
      <button type="button" class="felt-rail-btn" id="felt-btn-unknown" hidden></button>
      <button type="button" class="felt-rail-btn is-medobs" id="felt-btn-medobs"></button>
      <button type="button" class="felt-rail-btn is-more" id="felt-act-more"></button>
    </div>
    <div class="felt-thumb-col" id="felt-thumb-col">
      <div class="felt-count-block" id="felt-count-cockpit">
        <div class="felt-section-head">
          <span class="felt-section-title" id="felt-count-title"></span>
          <span class="felt-section-sub" id="felt-count-status"></span>
        </div>
        <div class="felt-count-top">
          <button type="button" class="felt-count-readout" id="felt-count-readout">
            <span class="felt-count-readout-val" id="felt-count-val">1</span>
            <span class="felt-count-readout-tag">123</span>
          </button>
          <button type="button" class="felt-ca-btn" id="felt-btn-ca" aria-pressed="false"></button>
          <button type="button" class="felt-count-key is-muted" data-felt-delta="-1">−1</button>
          <button type="button" class="felt-count-key is-delta" data-felt-delta="1">+1</button>
        </div>
        <div class="felt-count-presets" role="group">
          <button type="button" class="felt-count-key" data-felt-count="1">1</button>
          <button type="button" class="felt-count-key" data-felt-count="2">2</button>
          <button type="button" class="felt-count-key" data-felt-count="3">3</button>
          <button type="button" class="felt-count-key" data-felt-count="5">5</button>
          <button type="button" class="felt-count-key" data-felt-count="10">10</button>
        </div>
      </div>

      <div class="felt-attr-row" id="felt-attr-row">
        <button type="button" class="felt-attr-btn" id="felt-btn-age"></button>
        <button type="button" class="felt-attr-btn" id="felt-btn-gender"></button>
      </div>

      <div class="felt-activity-block" id="felt-activity-block">
        <div class="felt-section-head">
          <span class="felt-section-title" id="felt-activity-title"></span>
          <span class="felt-section-sub" id="felt-activity-hint"></span>
        </div>
        <div class="felt-activity-grid" id="felt-activity-grid" role="group"></div>
      </div>
    </div>
  `;
  obsSection.prepend(cockpitGrid);

  const countCockpit = cockpitGrid.querySelector('#felt-count-cockpit');
  const countTitle = cockpitGrid.querySelector('#felt-count-title');
  const countStatus = cockpitGrid.querySelector('#felt-count-status');
  const attrRow = cockpitGrid.querySelector('#felt-attr-row');
  const activityBlock = cockpitGrid.querySelector('#felt-activity-block');
  const activityTitle = cockpitGrid.querySelector('#felt-activity-title');
  const activityHint = cockpitGrid.querySelector('#felt-activity-hint');
  const activityGrid = cockpitGrid.querySelector('#felt-activity-grid');
  const caBtn = cockpitGrid.querySelector('#felt-btn-ca');
  const unknownBtn = cockpitGrid.querySelector('#felt-btn-unknown');
  const moreActBtn = cockpitGrid.querySelector('#felt-act-more');

  // ------------------------------------------------------------------
  // 4. Fast 5-faners bunnmeny (alltid synlig) + bunn-ark (Bottom Sheet)
  // ------------------------------------------------------------------
  const bottomNav = document.createElement('nav');
  bottomNav.className = 'felt-bottom-nav';
  bottomNav.id = 'felt-bottom-nav';
  bottomNav.innerHTML = `
    <button type="button" class="felt-nav-tab is-active" data-felt-nav="register">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg></span>
      <span data-felt-nav-label="register"></span>
    </button>
    <button type="button" class="felt-nav-tab" data-felt-nav="site">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg></span>
      <span data-felt-nav-label="site"></span>
    </button>
    <button type="button" class="felt-nav-tab" data-felt-nav="list">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg></span>
      <span data-felt-nav-label="list"></span>
      <span class="felt-nav-badge" id="felt-nav-list-badge" hidden>0</span>
    </button>
    <button type="button" class="felt-nav-tab" data-felt-nav="send">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg></span>
      <span data-felt-nav-label="send"></span>
    </button>
    <button type="button" class="felt-nav-tab" data-felt-nav="menu">
      <span class="felt-nav-icon"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></span>
      <span data-felt-nav-label="menu"></span>
    </button>
  `;
  card.appendChild(bottomNav);

  const sheetBackdrop = document.createElement('div');
  sheetBackdrop.className = 'felt-sheet-backdrop';
  sheetBackdrop.id = 'felt-sheet-backdrop';
  sheetBackdrop.hidden = true;
  sheetBackdrop.innerHTML = `
    <div class="felt-sheet" role="dialog" aria-modal="true" aria-labelledby="felt-sheet-title">
      <div class="felt-sheet-handle" aria-hidden="true"></div>
      <div class="felt-sheet-header">
        <h2 class="felt-sheet-title" id="felt-sheet-title"></h2>
        <button type="button" class="felt-sheet-close" id="felt-sheet-close"></button>
      </div>
      <div id="felt-sheet-body" class="felt-sheet-body"></div>
    </div>
  `;
  document.body.appendChild(sheetBackdrop);

  const sheetEl = sheetBackdrop.querySelector('.felt-sheet');
  const sheetTitle = sheetBackdrop.querySelector('#felt-sheet-title');
  const sheetClose = sheetBackdrop.querySelector('#felt-sheet-close');
  const sheetBody = sheetBackdrop.querySelector('#felt-sheet-body');
  const navListBadge = bottomNav.querySelector('#felt-nav-list-badge');

  // ------------------------------------------------------------------
  // 5. Tastatur-tilpasset visualViewport-håndtering (mobil)
  // ------------------------------------------------------------------
  function isCompactMobile() {
    return typeof window !== 'undefined' && window.innerWidth < 900;
  }

  function updateKeyboardViewport() {
    if (!isCompactMobile()) {
      document.body.classList.remove('felt-kb-open');
      document.documentElement.style.removeProperty('--felt-vvh');
      document.documentElement.style.removeProperty('--felt-vvt');
      return;
    }

    const vv = window.visualViewport;
    if (vv && vv.height > baselineHeight) {
      baselineHeight = vv.height;
    } else if (!vv && window.innerHeight > baselineHeight) {
      baselineHeight = window.innerHeight;
    }

    const vvh = vv ? vv.height : window.innerHeight;
    const vvt = vv ? vv.offsetTop : 0;
    const shrunk = baselineHeight > 0 && vvh < baselineHeight - 110;
    const searchFocused = document.activeElement === dom.input;
    const isTouch = typeof navigator !== 'undefined' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
    const kbOpen = (shrunk && (searchFocused || !sheetBackdrop.hidden)) || (searchFocused && isTouch);

    document.body.classList.toggle('felt-kb-open', kbOpen);
    if (kbOpen) {
      document.documentElement.style.setProperty('--felt-vvh', `${Math.round(vvh)}px`);
      document.documentElement.style.setProperty('--felt-vvt', `${Math.round(vvt)}px`);
    } else {
      document.documentElement.style.removeProperty('--felt-vvh');
      document.documentElement.style.removeProperty('--felt-vvt');
    }
  }

  if (typeof window !== 'undefined') {
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateKeyboardViewport);
      window.visualViewport.addEventListener('scroll', updateKeyboardViewport);
    }
    window.addEventListener('resize', updateKeyboardViewport);
  }

  if (dom.input) {
    dom.input.addEventListener('focus', () => {
      updateKeyboardViewport();
      setTimeout(updateKeyboardViewport, 120);
    });
    dom.input.addEventListener('blur', () => {
      setTimeout(updateKeyboardViewport, 120);
    });
  }

  // ------------------------------------------------------------------
  // 6. Hjelpefunksjoner for bunn-ark og sikker retur av ekte seksjoner
  // ------------------------------------------------------------------
  function restoreMountedSections() {
    if (locSection && locHomeParent && locSection.parentElement !== locHomeParent) {
      locHomeParent.insertBefore(locSection, locHomeNext);
    }
    if (listSection && listHomeParent && listSection.parentElement !== listHomeParent) {
      listHomeParent.insertBefore(listSection, listHomeNext);
    }
    if (sendSection && sendHomeParent && sendSection.parentElement !== sendHomeParent) {
      sendHomeParent.insertBefore(sendSection, sendHomeNext);
    }
    if (clearWrap && clearHomeParent && clearWrap.parentElement !== clearHomeParent) {
      clearHomeParent.insertBefore(clearWrap, clearHomeNext);
    }
    sheetEl.classList.remove('is-tall');
  }

  function setActiveTab(name) {
    bottomNav.querySelectorAll('.felt-nav-tab').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.feltNav === name);
    });
  }

  function dismissKeyboardIfFocused() {
    if (dom.input && document.activeElement === dom.input) {
      dom.input.blur();
    }
    document.body.classList.remove('felt-kb-open');
    document.documentElement.style.removeProperty('--felt-vvh');
    document.documentElement.style.removeProperty('--felt-vvt');
  }

  function closeSheet() {
    restoreMountedSections();
    sheetBody.innerHTML = '';
    sheetBackdrop.hidden = true;
    activeSheetKind = null;
    setActiveTab('register');
    syncAll();
  }

  function openCustomSheet(kind, title, html, onMount, { tall = false } = {}) {
    dismissKeyboardIfFocused();
    restoreMountedSections();
    activeSheetKind = kind;
    sheetEl.classList.toggle('is-tall', tall);
    sheetTitle.textContent = title;
    sheetClose.textContent = t('felt.sheet.done');
    sheetBody.innerHTML = html;
    sheetBackdrop.hidden = false;
    if (typeof onMount === 'function') onMount(sheetBody);
  }

  function openSiteSheet() {
    if (activeSheetKind === 'site') {
      closeSheet();
      return;
    }
    dismissKeyboardIfFocused();
    restoreMountedSections();
    activeSheetKind = 'site';
    setActiveTab('site');
    sheetTitle.textContent = t('felt.sheet.site_title');
    sheetClose.textContent = t('felt.sheet.done');
    sheetBody.innerHTML = '';
    if (locSection) {
      sheetBody.appendChild(locSection);
      locSection.style.display = 'block';
    }
    sheetBackdrop.hidden = false;
    if (typeof callbacks.expandLocation === 'function') {
      callbacks.expandLocation();
    }
  }

  function openListSheet() {
    if (activeSheetKind === 'list') {
      closeSheet();
      return;
    }
    dismissKeyboardIfFocused();
    restoreMountedSections();
    activeSheetKind = 'list';
    setActiveTab('list');
    sheetEl.classList.add('is-tall');
    const n = (appState.observations || []).length;
    sheetTitle.textContent = t('felt.sheet.list_title', { n });
    sheetClose.textContent = t('felt.sheet.done');
    sheetBody.innerHTML = '';
    if (listSection) {
      sheetBody.appendChild(listSection);
    }
    // Vis også Send inn-boksen rett under lista i Lista-arket
    if (sendSection) {
      sheetBody.appendChild(sendSection);
    }
    if (clearWrap) {
      sheetBody.appendChild(clearWrap);
    }
    sheetBackdrop.hidden = false;
    sheetBody.scrollTop = 0;
  }

  function openSendSheet() {
    if (activeSheetKind === 'send') {
      closeSheet();
      return;
    }
    dismissKeyboardIfFocused();
    restoreMountedSections();
    activeSheetKind = 'send';
    setActiveTab('send');
    sheetTitle.textContent = t('felt.sheet.send_title');
    sheetClose.textContent = t('felt.sheet.done');
    sheetBody.innerHTML = '';
    if (sendSection) sheetBody.appendChild(sendSection);
    if (clearWrap) sheetBody.appendChild(clearWrap);
    sheetBackdrop.hidden = false;
  }

  // ------------------------------------------------------------------
  // 7. Registrer direkte via aktivitetspill (samme logikk som standard-pills)
  // ------------------------------------------------------------------
  function commitWithActivityOption(matchValue, matchCanonicalNb) {
    if (!dom.activitySelect) return;
    const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
    const hasSpecies = !!appState.selectedSpecies;
    if (!hasLocation || !hasSpecies) return;

    dom.activitySelect.disabled = false;
    for (let i = 0; i < dom.activitySelect.options.length; i++) {
      const opt = dom.activitySelect.options[i];
      const matchesVal = matchValue !== undefined && matchValue !== null && opt.value === matchValue;
      const matchesNb =
        matchCanonicalNb &&
        (opt.dataset?.canonicalLabel === matchCanonicalNb ||
          activityBokmalName((opt.text || opt.textContent || '').trim()) === matchCanonicalNb);
      if (matchesVal || matchesNb) {
        dom.activitySelect.selectedIndex = i;
        break;
      }
    }

    if (typeof callbacks.doCommit === 'function') {
      callbacks.doCommit();
    } else if (dom.activitySubmitBtn) {
      dom.activitySubmitBtn.disabled = false;
      dom.activitySubmitBtn.click();
    }
    syncAll();
  }

  // ------------------------------------------------------------------
  // 8. Synkronisering med ekte tilstand
  // ------------------------------------------------------------------
  function setCountValue(nextVal) {
    if (!dom.countInput) return;
    if (dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked) {
      dom.countUnknownCheckbox.checked = false;
      dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const clean = Math.max(1, Math.min(99999, parseInt(nextVal, 10) || 1));
    dom.countInput.value = String(clean);
    delete dom.countInput.dataset.isDefault;
    dom.countInput.dispatchEvent(new Event('input', { bubbles: true }));
    syncAll();
  }

  function syncNavAndLabels() {
    bottomNav.querySelector('[data-felt-nav-label="register"]').textContent = t('felt.nav.register');
    bottomNav.querySelector('[data-felt-nav-label="site"]').textContent = t('felt.nav.site');
    bottomNav.querySelector('[data-felt-nav-label="list"]').textContent = t('felt.nav.list');
    bottomNav.querySelector('[data-felt-nav-label="send"]').textContent = t('felt.nav.send');
    bottomNav.querySelector('[data-felt-nav-label="menu"]').textContent = t('felt.nav.menu');

    const hand = getCurrentHand();
    document.body.dataset.hand = hand;
    handBtn.textContent = hand === 'left' ? 'V' : 'H';
    handBtn.classList.toggle('is-active', hand === 'left');
    handBtn.title = `${t('felt.menu.hand')}: ${hand === 'left' ? t('felt.menu.hand_left') : t('felt.menu.hand_right')}`;

    const isDark = !document.body.classList.contains('theme-light');
    themeBtn.classList.toggle('is-active', isDark);

    const locChangeBtn = document.getElementById('loc-change-btn');
    if (locChangeBtn) locChangeBtn.textContent = t('felt.site.change');

    emptySiteCard.querySelector('#felt-site-empty-text').textContent = t('felt.site.none');
    emptySiteCard.querySelector('#felt-site-empty-btn').textContent = t('felt.site.pick');
    kbHideBtn.title = t('felt.kb.hide');
    kbHideBtn.setAttribute('aria-label', t('felt.kb.hide'));

    // Hold underarter alltid påslått i søket
    const cb = document.getElementById('include-subtaxa');
    if (cb && !cb.checked) {
      cb.checked = true;
    }
  }

  function syncLocationVisibility() {
    const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
    emptySiteCard.style.display = hasLocation ? 'none' : 'flex';
    if (locPinned) {
      locPinned.style.display = hasLocation ? 'flex' : 'none';
    }
    if (activeSheetKind === 'site' && hasLocation && locSection && locSection.style.display === 'none') {
      closeSheet();
    }
  }

  function syncCountUI() {
    const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
    const hasSpecies = !!appState.selectedSpecies;
    const unknown = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
    const estimated = !!(dom.countEstimatedCheckbox && dom.countEstimatedCheckbox.checked);
    const rawCount = parseInt(dom.countInput?.value, 10);
    const countNum = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 0;
    const isDefaultCount = dom.countInput?.dataset?.isDefault === 'true';

    countCockpit.classList.toggle('is-disabled', !hasLocation || !hasSpecies);
    countCockpit.classList.toggle('needs-attention', hasLocation && hasSpecies && !unknown && (isDefaultCount || countNum <= 0));

    countTitle.textContent = t('felt.count.heading');
    if (!hasLocation || !hasSpecies) {
      countStatus.textContent = '';
    } else if (unknown) {
      countStatus.textContent = t('felt.count.unknown');
    } else if (isDefaultCount || countNum <= 0) {
      countStatus.textContent = t('felt.count.hint_required');
    } else {
      countStatus.textContent = estimated ? `${t('felt.count.ca_short')} ${countNum}` : String(countNum);
    }

    countCockpit.querySelector('#felt-count-val').textContent = unknown
      ? '–'
      : countNum > 0
        ? (estimated ? `~${countNum}` : String(countNum))
        : '0';

    caBtn.textContent = t('felt.count.ca_short');
    caBtn.classList.toggle('is-active', estimated);
    caBtn.setAttribute('aria-pressed', String(estimated));
    caBtn.title = t('index.count_estimated_title');

    countCockpit.querySelectorAll('[data-felt-count]').forEach((btn) => {
      const v = Number(btn.dataset.feltCount);
      btn.classList.toggle('is-active', !unknown && countNum === v);
    });
  }

  function syncActivityUI() {
    const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
    const hasSpecies = !!appState.selectedSpecies;
    const unknown = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
    const countOk = unknown || (parseInt(dom.countInput?.value, 10) > 0);
    const ready = hasLocation && hasSpecies && countOk;

    activityBlock.classList.toggle('is-disabled', !ready);
    moreActBtn.disabled = !ready;

    activityTitle.textContent = t('felt.activity.heading');
    if (!hasLocation) {
      activityHint.textContent = t('felt.submit.pick_location');
    } else if (!hasSpecies) {
      activityHint.textContent = t('felt.submit.pick_species');
    } else {
      const spName = speciesDisplayName(appState.selectedSpecies);
      activityHint.textContent = t('felt.activity.tap_to_register', { art: spName });
    }

    const activeGroupId = document.getElementById('species-group-select')?.value || appState.selectedSpeciesGroup || '8';
    const pills = loadActivityPills(String(activeGroupId));

    // Hver pill skalerer naturlig etter bredden på egen etikett/forkortelse
    activityGrid.innerHTML = pills
      .map((p) => {
        const labelNb = p.label ?? '';
        const translated = activityDisplayName(labelNb);
        const short = (p.short || '').trim();
        const display = short || translated;
        const isShort = display.length <= 3;
        return `<button type="button" class="felt-act-btn${isShort ? ' is-short-pill' : ''}" data-felt-act-val="${escapeHtml(p.value ?? '')}" data-felt-act-nb="${escapeHtml(labelNb)}" title="${escapeHtml(translated)}">${escapeHtml(display)}</button>`;
      })
      .join('');
  }

  function syncAttributesAndRail() {
    const hasLocation = !!(dom.placeInput && dom.placeInput.value.trim());
    const hasSpecies = !!appState.selectedSpecies;

    // Alder & Kjønn rett over aktivitetspillene (bestemmes før 1-trykks registrering)
    const ageVal = dom.ageSelect?.value || '';
    const ageBtn = attrRow.querySelector('#felt-btn-age');
    ageBtn.textContent = ageVal ? `${t('felt.detail.age')}: ${ageVal}` : `${t('felt.detail.age')} ▾`;
    ageBtn.classList.toggle('has-value', Boolean(ageVal));
    ageBtn.disabled = !hasLocation || !hasSpecies;

    const genderOpt = dom.genderSelect?.options?.[dom.genderSelect.selectedIndex];
    const genderVal = dom.genderSelect?.value || '';
    const genderBtn = attrRow.querySelector('#felt-btn-gender');
    genderBtn.textContent = genderVal
      ? `${t('felt.detail.gender')}: ${genderOpt?.textContent || genderVal}`
      : `${t('felt.detail.gender')} ▾`;
    genderBtn.classList.toggle('has-value', Boolean(genderVal));
    genderBtn.disabled = !hasLocation || !hasSpecies;

    // Sidefeltet: Felt +, Ukjent (hvis på), Medobs (nest nederst), Flere … (nederst)
    const extraBtn = cockpitGrid.querySelector('#felt-btn-extra');
    const hasExtra = document.getElementById('extra-fields-open-btn')?.classList.contains('has-extra');
    extraBtn.textContent = t('felt.detail.extra');
    extraBtn.classList.toggle('has-value', Boolean(hasExtra));

    const medobsBtn = cockpitGrid.querySelector('#felt-btn-medobs');
    const activeMedobsCount = loadMedobs().filter((m) => m && m.active && m.name).length;
    medobsBtn.textContent = activeMedobsCount > 0 ? `${t('felt.detail.medobs')} (${activeMedobsCount})` : t('felt.detail.medobs');
    medobsBtn.classList.toggle('has-value', activeMedobsCount > 0);

    const showUnknown = loadAllowUnknownCount();
    unknownBtn.hidden = !showUnknown;
    if (showUnknown) {
      const isUnk = !!(dom.countUnknownCheckbox && dom.countUnknownCheckbox.checked);
      unknownBtn.textContent = t('felt.count.unknown');
      unknownBtn.classList.toggle('has-value', isUnk);
    }

    moreActBtn.textContent = t('felt.activity.more');

    clearSearchBtn.hidden = !(dom.input && dom.input.value.trim().length > 0);

    const countObs = (appState.observations || []).length;
    navListBadge.hidden = countObs === 0;
    navListBadge.textContent = String(countObs);
    if (activeSheetKind === 'list') {
      sheetTitle.textContent = t('felt.sheet.list_title', { n: countObs });
    }
  }

  function syncAll() {
    syncNavAndLabels();
    syncLocationVisibility();
    syncCountUI();
    syncActivityUI();
    syncAttributesAndRail();
  }

  // ------------------------------------------------------------------
  // 9. Bunn-ark for 123-tallpad, aktivitet, alder, kjønn og meny
  // ------------------------------------------------------------------
  function openNumpadSheet() {
    let buffer = dom.countInput?.value || '1';
    let fresh = true;
    const allowUnk = loadAllowUnknownCount();

    const html = `
      <div class="felt-numpad-wrap">
        <div class="felt-numpad-display">
          <span style="font-size:12px;color:var(--felt-ink-muted);font-weight:600;">${escapeHtml(t('felt.count.label'))}</span>
          <span class="felt-numpad-val" id="felt-np-val">${escapeHtml(buffer)}</span>
        </div>
        <div class="felt-numpad-grid">
          ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK']
            .map((k) => `<button type="button" class="felt-numpad-key${k === 'OK' ? ' is-ok' : ''}" data-np="${k}">${k}</button>`)
            .join('')}
        </div>
        <button type="button" class="felt-chip-btn${dom.countEstimatedCheckbox?.checked ? ' is-active' : ''}" id="felt-np-est">${escapeHtml(dom.countEstimatedCheckbox?.checked ? t('felt.count.estimated_active') : t('felt.count.estimated_toggle'))}</button>
        ${allowUnk ? `<button type="button" class="felt-chip-btn${dom.countUnknownCheckbox?.checked ? ' is-active' : ''}" id="felt-np-unk">${escapeHtml(dom.countUnknownCheckbox?.checked ? t('felt.count.unknown_active') : t('felt.count.unknown_toggle'))}</button>` : ''}
      </div>
    `;

    openCustomSheet('numpad', t('felt.count.numpad_title'), html, (body) => {
      const valEl = body.querySelector('#felt-np-val');
      body.querySelectorAll('[data-np]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.np;
          if (k === 'OK') {
            setCountValue(buffer);
            closeSheet();
            return;
          }
          if (k === '⌫') {
            buffer = fresh ? '' : buffer.slice(0, -1);
            fresh = false;
          } else {
            buffer = fresh ? k : `${buffer}${k}`.slice(0, 5);
            fresh = false;
          }
          valEl.textContent = buffer || '0';
        });
      });

      const estBtn = body.querySelector('#felt-np-est');
      if (estBtn && dom.countEstimatedCheckbox) {
        estBtn.addEventListener('click', () => {
          dom.countEstimatedCheckbox.checked = !dom.countEstimatedCheckbox.checked;
          dom.countEstimatedCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
          estBtn.classList.toggle('is-active', dom.countEstimatedCheckbox.checked);
          estBtn.textContent = dom.countEstimatedCheckbox.checked ? t('felt.count.estimated_active') : t('felt.count.estimated_toggle');
          syncAll();
        });
      }

      const unkBtn = body.querySelector('#felt-np-unk');
      if (unkBtn && dom.countUnknownCheckbox) {
        unkBtn.addEventListener('click', () => {
          dom.countUnknownCheckbox.checked = !dom.countUnknownCheckbox.checked;
          dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
          syncAll();
          closeSheet();
        });
      }
    });
  }

  function openActivitiesSheet() {
    const sel = dom.activitySelect;
    if (!sel) return;
    const options = Array.from(sel.options).map((opt, idx) => ({
      idx,
      value: opt.value,
      canonical: opt.dataset?.canonicalLabel || activityBokmalName((opt.textContent || '').trim()),
      label: opt.textContent?.trim() || '',
    }));

    const html = `
      <div class="felt-option-list">
        ${options
          .map(
            (o) => `
              <button type="button" class="felt-option-btn" data-act-idx="${o.idx}" data-act-val="${escapeHtml(o.value)}" data-act-nb="${escapeHtml(o.canonical)}">
                <span>${escapeHtml(o.label)}</span>
                <span class="felt-option-sub">→</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;
    openCustomSheet('activity', t('felt.activity.sheet_commit_title'), html, (body) => {
      body.querySelectorAll('[data-act-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.actVal;
          const nb = btn.dataset.actNb;
          closeSheet();
          commitWithActivityOption(val, nb);
        });
      });
    });
  }

  // Alder: mest brukte (1K, 1K+, 2K, 2K+) plasseres NEDERST, nærmest tommelen
  function openAgeSheet() {
    const selectEl = dom.ageSelect;
    if (!selectEl) return;
    const allOptions = Array.from(selectEl.options).map((opt, idx) => ({
      idx,
      value: opt.value,
      label: opt.textContent?.trim() || '',
      active: idx === selectEl.selectedIndex,
      disabled: opt.disabled,
    }));

    const common = COMMON_AGES
      .map((code) => allOptions.find((o) => o.value === code))
      .filter(Boolean);
    const commonSet = new Set(common.map((o) => o.idx));
    const others = allOptions.filter((o) => !commonSet.has(o.idx));

    const html = `
      <div class="felt-age-sheet-wrap">
        <div class="felt-sheet-sublabel">${escapeHtml(t('felt.age.other_label'))}</div>
        <div class="felt-chip-grid felt-age-other-grid">
          ${others
            .map(
              (o) => `<button type="button" class="felt-chip-btn${o.active ? ' is-active' : ''}" data-sel-idx="${o.idx}" ${o.disabled ? 'disabled' : ''}>${escapeHtml(o.label)}</button>`
            )
            .join('')}
        </div>
        ${
          common.length > 0
            ? `
          <div class="felt-sheet-sublabel is-common">${escapeHtml(t('felt.age.common_label'))}</div>
          <div class="felt-age-common-row" id="felt-age-common-row">
            ${common
              .map(
                (o) => `<button type="button" class="felt-chip-btn is-common-age${o.active ? ' is-active' : ''}" data-sel-idx="${o.idx}" ${o.disabled ? 'disabled' : ''}>${escapeHtml(o.label)}</button>`
              )
              .join('')}
          </div>
        `
            : ''
        }
      </div>
    `;
    openCustomSheet('age', t('felt.detail.age'), html, (body) => {
      body.querySelectorAll('[data-sel-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectEl.selectedIndex = Number(btn.dataset.selIdx);
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          closeSheet();
        });
      });
    });
  }

  // Kjønn: vertikal liste langs høyre side av skjermen (lett tilgjengelig for tommelen)
  function openGenderSheet() {
    const selectEl = dom.genderSelect;
    if (!selectEl) return;
    const options = Array.from(selectEl.options).map((opt, idx) => ({
      idx,
      label: opt.textContent?.trim() || '',
      active: idx === selectEl.selectedIndex,
      disabled: opt.disabled,
    }));

    const html = `
      <div class="felt-option-list felt-gender-list" id="felt-gender-list">
        ${options
          .map(
            (o) => `
              <button type="button" class="felt-option-btn${o.active ? ' is-active' : ''}" data-sel-idx="${o.idx}" ${o.disabled ? 'disabled' : ''}>
                <span>${escapeHtml(o.label)}</span>
                <span class="felt-option-sub">${o.active ? '✓' : ''}</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;
    openCustomSheet('gender', t('felt.detail.gender'), html, (body) => {
      body.querySelectorAll('[data-sel-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectEl.selectedIndex = Number(btn.dataset.selIdx);
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          closeSheet();
        });
      });
    });
  }

  function openMenuSheet() {
    if (activeSheetKind === 'menu') {
      closeSheet();
      return;
    }
    setActiveTab('menu');
    const modeText = document.getElementById('mode-pill-text')?.textContent?.trim() || '';
    const netText = document.getElementById('offline-mode-toggle-text')?.textContent?.trim() || '';
    const aoStatusText = document.getElementById('ao-status-dot')?.textContent?.trim() || '';
    const hand = getCurrentHand();
    const isDark = !document.body.classList.contains('theme-light');

    const html = `
      <div class="felt-option-list">
        <button type="button" class="felt-option-btn" id="felt-m-mode">
          <span>${escapeHtml(t('felt.menu.mode'))}</span>
          <span class="felt-option-sub">${escapeHtml(modeText)} ⇄</span>
        </button>
        <button type="button" class="felt-option-btn" id="felt-m-net">
          <span>${escapeHtml(t('felt.menu.network'))}</span>
          <span class="felt-option-sub">${escapeHtml(netText)} ⇄</span>
        </button>
        <button type="button" class="felt-option-btn" id="felt-m-hand">
          <span>${escapeHtml(t('felt.menu.hand'))}</span>
          <span class="felt-option-sub">${escapeHtml(hand === 'left' ? t('felt.menu.hand_left') : t('felt.menu.hand_right'))} ⇄</span>
        </button>
        <button type="button" class="felt-option-btn" id="felt-m-theme">
          <span>${escapeHtml(t('felt.menu.theme'))}</span>
          <span class="felt-option-sub">${escapeHtml(isDark ? t('settings.theme.dark') : t('settings.theme.light'))} ⇄</span>
        </button>
        <button type="button" class="felt-option-btn" id="felt-m-group">
          <span>${escapeHtml(t('felt.menu.species_group'))}</span>
          <span class="felt-option-sub">${escapeHtml(document.getElementById('species-group-icon')?.textContent || '🦉')} →</span>
        </button>
        <a href="/profil.html" class="felt-option-btn">
          <span>${escapeHtml(t('felt.menu.account'))}</span>
          <span class="felt-option-sub">${escapeHtml(aoStatusText)} →</span>
        </a>
        <a href="/fellestur.html" class="felt-option-btn">
          <span>${escapeHtml(t('main.nav.fellestur'))}</span>
          <span class="felt-option-sub">→</span>
        </a>
        <a href="/artsobservasjoner.html" class="felt-option-btn">
          <span>${escapeHtml(t('main.nav.artsobservasjoner'))}</span>
          <span class="felt-option-sub">→</span>
        </a>
        <a href="/varsler.html" class="felt-option-btn">
          <span>${escapeHtml(t('index.varsler_link'))}</span>
          <span class="felt-option-sub">→</span>
        </a>
        <a href="/settings.html" class="felt-option-btn">
          <span>${escapeHtml(t('settings.title'))}</span>
          <span class="felt-option-sub">→</span>
        </a>
        <button type="button" class="felt-option-btn" id="felt-m-standard">
          <span>${escapeHtml(t('felt.menu.standard_layout'))}</span>
          <span class="felt-option-sub">→</span>
        </button>
      </div>
    `;

    openCustomSheet('menu', t('felt.sheet.menu_title'), html, (body) => {
      body.querySelector('#felt-m-mode').addEventListener('click', () => {
        document.getElementById('mode-pill')?.click();
        setTimeout(() => { activeSheetKind = null; openMenuSheet(); }, 40);
      });
      body.querySelector('#felt-m-net').addEventListener('click', () => {
        document.getElementById('offline-mode-toggle')?.click();
        setTimeout(() => { activeSheetKind = null; openMenuSheet(); }, 40);
      });
      body.querySelector('#felt-m-hand').addEventListener('click', () => {
        setCurrentHand(getCurrentHand() === 'right' ? 'left' : 'right');
        syncAll();
        activeSheetKind = null;
        openMenuSheet();
      });
      body.querySelector('#felt-m-theme').addEventListener('click', () => {
        toggleQuickTheme();
        activeSheetKind = null;
        openMenuSheet();
      });
      body.querySelector('#felt-m-group').addEventListener('click', () => {
        closeSheet();
        document.getElementById('species-group-trigger')?.click();
      });
      body.querySelector('#felt-m-standard').addEventListener('click', () => {
        try { localStorage.setItem('ao_layout_v1', 'standard'); } catch { /* ignorer */ }
        window.location.reload();
      });
    });
  }

  function toggleQuickTheme() {
    const isLight = document.body.classList.contains('theme-light');
    if (isLight) {
      document.body.classList.remove('theme-light', 'theme-clean');
      try { localStorage.setItem('ao_theme', 'dark'); } catch { /* ignorer */ }
    } else {
      document.body.classList.add('theme-light');
      document.body.classList.remove('theme-clean');
      try { localStorage.setItem('ao_theme', 'light'); } catch { /* ignorer */ }
    }
    syncAll();
  }

  // ------------------------------------------------------------------
  // 10. Event-koblinger
  // ------------------------------------------------------------------
  handBtn.addEventListener('click', () => {
    setCurrentHand(getCurrentHand() === 'right' ? 'left' : 'right');
    syncAll();
  });

  themeBtn.addEventListener('click', toggleQuickTheme);

  emptySiteCard.querySelector('#felt-site-empty-btn').addEventListener('click', openSiteSheet);

  const locChangeBtn = document.getElementById('loc-change-btn');
  const locPinnedLabel = document.getElementById('loc-pinned-label');
  if (locChangeBtn) {
    locChangeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSiteSheet();
    }, true);
  }
  if (locPinnedLabel) {
    locPinnedLabel.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSiteSheet();
    }, true);
  }

  // Tøm søkefelt og skjul tastatur
  clearSearchBtn.addEventListener('mousedown', (e) => e.preventDefault());
  clearSearchBtn.addEventListener('click', () => {
    if (!dom.input) return;
    dom.input.value = '';
    dom.input.dispatchEvent(new Event('input', { bubbles: true }));
    dom.input.focus();
    syncAll();
  });

  kbHideBtn.addEventListener('click', () => {
    dom.input?.blur();
    dismissKeyboardIfFocused();
  });

  // Hindre at hurtigtrykk på antall/ca./aktivitetspiller lukker aktivt tastatur under registrering
  [countCockpit, activityGrid].forEach((el) => {
    el.addEventListener('mousedown', (e) => {
      const btn = e.target.closest('button');
      if (document.activeElement === dom.input && btn && btn.id !== 'felt-count-readout') {
        e.preventDefault();
      }
    });
  });

  // Antall-knapper og ca.-knapp
  countCockpit.querySelector('#felt-count-readout').addEventListener('click', openNumpadSheet);
  caBtn.addEventListener('click', () => {
    if (!dom.countEstimatedCheckbox) return;
    dom.countEstimatedCheckbox.checked = !dom.countEstimatedCheckbox.checked;
    dom.countEstimatedCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    syncAll();
  });
  countCockpit.addEventListener('click', (e) => {
    const setBtn = e.target.closest('[data-felt-count]');
    if (setBtn) {
      setCountValue(setBtn.dataset.feltCount);
      return;
    }
    const deltaBtn = e.target.closest('[data-felt-delta]');
    if (deltaBtn) {
      const cur = parseInt(dom.countInput?.value, 10) || 1;
      setCountValue(cur + Number(deltaBtn.dataset.feltDelta));
    }
  });

  // Aktivitetspiller -> REGISTRERER FUNNET UMIDDELBART VED TRYKK
  activityGrid.addEventListener('click', (e) => {
    const actBtn = e.target.closest('[data-felt-act-nb]');
    if (!actBtn) return;
    commitWithActivityOption(actBtn.dataset.feltActVal, actBtn.dataset.feltActNb);
  });

  // Alder (1K/1K+/2K/2K+ nærmest tommel) og Kjønn (liste til høyre)
  attrRow.querySelector('#felt-btn-age').addEventListener('click', openAgeSheet);
  attrRow.querySelector('#felt-btn-gender').addEventListener('click', openGenderSheet);

  // Sidefelt-knapper (Felt +, Ukjent, Medobs nest nederst, Flere … nederst)
  cockpitGrid.querySelector('#felt-btn-extra').addEventListener('click', () => {
    document.getElementById('extra-fields-open-btn')?.click();
  });
  cockpitGrid.querySelector('#felt-btn-medobs').addEventListener('click', () => {
    document.getElementById('medobs-open-btn')?.click();
  });
  unknownBtn.addEventListener('click', () => {
    if (!dom.countUnknownCheckbox) return;
    dom.countUnknownCheckbox.checked = !dom.countUnknownCheckbox.checked;
    dom.countUnknownCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    syncAll();
  });
  moreActBtn.addEventListener('click', openActivitiesSheet);

  // Bunnmeny (alltid synlig og klikkbar)
  bottomNav.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-felt-nav]');
    if (!tab) return;
    const target = tab.dataset.feltNav;
    if (target === 'register') {
      closeSheet();
      if (!(dom.placeInput && dom.placeInput.value.trim())) {
        openSiteSheet();
      } else {
        dom.input?.focus();
      }
    } else if (target === 'site') {
      openSiteSheet();
    } else if (target === 'list') {
      openListSheet();
    } else if (target === 'send') {
      openSendSheet();
    } else if (target === 'menu') {
      openMenuSheet();
    }
  });

  // Lukk bunn-ark
  sheetClose.addEventListener('click', closeSheet);
  sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === sheetBackdrop) closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !sheetBackdrop.hidden) closeSheet();
  });

  // Reager på alle ekte skjema-, liste- og språkhendelser
  const syncEvents = ['input', 'change'];
  [
    dom.input,
    dom.countInput,
    dom.countEstimatedCheckbox,
    dom.countUnknownCheckbox,
    dom.activitySelect,
    dom.ageSelect,
    dom.genderSelect,
    dom.placeInput,
  ].forEach((el) => {
    if (!el) return;
    syncEvents.forEach((ev) => el.addEventListener(ev, syncAll));
  });

  const mo = new MutationObserver(() => syncAll());
  if (dom.obsListEl) mo.observe(dom.obsListEl, { childList: true, subtree: true });
  if (dom.activitySubmitBtn) mo.observe(dom.activitySubmitBtn, { attributes: true, attributeFilter: ['disabled'] });
  if (locSection) mo.observe(locSection, { attributes: true, attributeFilter: ['style'] });
  if (dom.activitySelect) mo.observe(dom.activitySelect, { childList: true, attributes: true });
  const extraBtnReal = document.getElementById('extra-fields-open-btn');
  if (extraBtnReal) mo.observe(extraBtnReal, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('i18n:language-changed', syncAll);
  document.addEventListener('obs:utkast-gjenopprettet', syncAll);
  document.addEventListener('obs:extra-felt-nullstilt', syncAll);

  syncAll();

  return { syncAll, openSiteSheet, openListSheet, openAgeSheet, openGenderSheet, closeSheet, updateKeyboardViewport };
}
