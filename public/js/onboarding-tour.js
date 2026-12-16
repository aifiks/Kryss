/**
 * Interaktiv «prøv sjølv»-omvising (20 steg med spotlight-overlegg) for hovudsida.
 *
 * Ren JS utan eksterne avhengigheiter, så ho fungerer 100 % offline.
 * Stylinga ligg i public/css/7-page-specific.css (.kt-*).
 *
 * Hovudprinsipp:
 *  - Opnar automatisk ved første besøk (localStorage `kryss_onboarding_done`).
 *  - Kan startast på nytt frå Meny → «Start omvising» (`kryss:start-tour`).
 *  - Tvingande steg (`force: true`) bruker 4 `.kt-blocker`-flater rundt det
 *    opplyste målet slik at peikar-, rulle- og tastaturhendingar slepp inn til
 *    målelementet medan resten av skjermen er dimma og sperra.
 *  - Alle demo-data (demo-posisjon, demo-art, 20 demo-observasjonar, skjul-dato)
 *    blir isolerte via `adapter.backupUserState()` / `restoreUserState()` og rydda
 *    skikkeleg opp ved fullføring, Hopp over, Escape eller pagehide.
 */
import { t } from './i18n.js?v=0.15.1';

export const ONBOARDING_STORAGE_KEY = 'kryss_onboarding_done';
export const TOUR_START_EVENT = 'kryss:start-tour';

/**
 * Dei 20 stega i den interaktive omvisinga.
 * `force: true` betyr at brukaren må utføra handlinga før steget går vidare.
 */
export const TOUR_STEPS = [
  { id: 'login', force: false, groups: [['#ao-status-dot']], fallback: ['.header-actions'] },
  { id: 'species-group', force: true, groups: [['#species-group-trigger']], fallback: ['.header-actions'] },
  { id: 'pick-birds', force: true, groups: [['.species-group-menu-item[data-group-id="8"]']], fallback: ['.species-group-menu'] },
  { id: 'gps', force: true, groups: [['#felt-mini-map-recenter']], fallback: ['.felt-mini-map-controls', '#felt-location-map-card'] },
  { id: 'select-site', force: true, groups: [['#felt-location-map-card']], fallback: ['#loc-pinned', '#felt-site-empty-card'] },
  { id: 'select-species', force: true, groups: [['#results', '#art-antall-row', '#felt-thumb-kb']], fallback: ['#art-antall-row', '#search-wrap'] },
  { id: 'activities', force: true, groups: [['#felt-activity-grid']], fallback: ['#felt-activity-block'] },
  { id: 'open-extra', force: true, groups: [['#felt-btn-extra']], fallback: ['#felt-cockpit-grid'] },
  { id: 'hide-until', force: true, groups: [['#extra-hide-until-label', '#extra-hide-until']], fallback: ['#extra-hide-until', '#extra-fields-modal > div'] },
  { id: 'scroll-close-extra', force: true, groups: [['#extra-fields-scroll-body']], fallback: ['#extra-fields-modal > div'] },
  { id: 'register-obs', force: true, groups: [['#felt-activity-grid']], fallback: ['#felt-activity-block'] },
  { id: 'open-list', force: true, groups: [['[data-felt-nav="list"]']], fallback: ['#felt-bottom-nav'] },
  { id: 'demo-list', force: false, groups: [['#felt-sheet-header', '#obs-list-toolbar', '#obs-list']], fallback: ['#felt-sheet'] },
  { id: 'delete-one', force: true, firstOnly: true, groups: [['#obs-list .delete-obs-btn']], fallback: ['#obs-list', '#felt-sheet'] },
  { id: 'scroll-send', force: false, groups: [['.section-handlinger']], fallback: ['#felt-sheet'] },
  { id: 'clear-list', force: true, groups: [['#clear-btn']], fallback: ['.section-handlinger', '#felt-sheet'] },
  { id: 'voice', force: false, multiArrows: true, groups: [['.tale-knapp[data-tale-felt="art"]'], ['[data-felt-nav="snakk"]']], fallback: ['#search-wrap', '#felt-bottom-nav'] },
  { id: 'open-menu', force: true, groups: [['[data-felt-nav="menu"]']], fallback: ['#felt-bottom-nav'] },
  { id: 'settings-info', force: false, groups: [['#felt-sheet-body a[href="/settings.html"]']], fallback: ['#felt-sheet'] },
  { id: 'finish', force: true, hideBadge: true, groups: [['#felt-sheet-body a[href="/settings.html"]']], fallback: ['#felt-sheet'] },
];

const HOLE_PAD = 6;
const HOLE_RADIUS = 14;
const EDGE = 8;
const GAP = 14;
const WATCH_MS = 250;
const GPS_FALLBACK_TIMEOUT_MS = 4500;
const SVG_NS = 'http://www.w3.org/2000/svg';

let tour = null;
let listenersReady = false;
let autoTimer = null;
let startTimer = null;
let pagehideReady = false;
let registeredAdapter = null;

// ---------------------------------------------------------------------------
// Lagring
// ---------------------------------------------------------------------------

export function hasCompletedOnboarding() {
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch (e) {
    return false;
  }
}

function markOnboardingDone() {
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
  } catch (e) {
    /* ignorer */
  }
}

export function resetOnboarding() {
  try {
    window.localStorage.removeItem(ONBOARDING_STORAGE_KEY);
  } catch (e) {
    /* ignorer */
  }
}

// ---------------------------------------------------------------------------
// Hjelpefunksjonar for dato, synlegheit og geometri
// ---------------------------------------------------------------------------

function targetHideUntilDate() {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return { iso: `${yyyy}-${mm}-${dd}`, date: `${dd}.${mm}.${yyyy}` };
}

function formatIsoToNb(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return String(iso || '');
  return `${m[3]}.${m[2]}.${m[1]}`;
}

function isVisible(el) {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  let cur = el;
  while (cur && cur !== document.documentElement) {
    const cs = window.getComputedStyle(cur);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (cur.hidden) return false;
    cur = cur.parentElement;
  }
  return true;
}

function unionRect(rects) {
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function resolveGroupElements(selectors, firstOnly = false) {
  const found = [];
  selectors.forEach((sel) => {
    document.querySelectorAll(sel).forEach((el) => {
      if (firstOnly && found.length > 0) return;
      if (!found.includes(el) && isVisible(el)) found.push(el);
    });
  });
  return firstOnly ? found.slice(0, 1) : found;
}

function mergeTouching(targets) {
  const out = targets.slice();
  const m = HOLE_PAD * 2;
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i += 1) {
      for (let j = i + 1; j < out.length && !merged; j += 1) {
        const a = out[i].rect;
        const b = out[j].rect;
        if (a.left < b.right + m && b.left < a.right + m && a.top < b.bottom + m && b.top < a.bottom + m) {
          out[i] = { els: [...out[i].els, ...out[j].els], rect: unionRect([a, b]) };
          out.splice(j, 1);
          merged = true;
        }
      }
    }
  }
  return out;
}

function resolveStepSpec(step) {
  const runtime = tour?.stepRuntime;
  if (runtime && typeof runtime.getTargetSpec === 'function') {
    const dynamicSpec = runtime.getTargetSpec();
    if (dynamicSpec) return { ...step, ...dynamicSpec };
  }
  return step;
}

function clippedBoundingRect(el) {
  const raw = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  if (cs.position === 'fixed') return raw;
  let { left, top, right, bottom } = raw;
  let waitForContainingBlock = cs.position === 'absolute';
  let cur = el.parentElement;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const pcs = window.getComputedStyle(cur);
    if (waitForContainingBlock) {
      if (pcs.position !== 'static') {
        waitForContainingBlock = false;
      } else {
        cur = cur.parentElement;
        continue;
      }
    }
    const ox = pcs.overflowX;
    const oy = pcs.overflowY;
    const clipX = ox === 'auto' || ox === 'scroll' || ox === 'overlay';
    const clipY = oy === 'auto' || oy === 'scroll' || oy === 'overlay';
    if (clipX || clipY) {
      const pr = cur.getBoundingClientRect();
      if (pr.width > 0 && pr.height > 0) {
        if (clipX) {
          left = Math.max(left, pr.left);
          right = Math.min(right, pr.right);
        }
        if (clipY) {
          top = Math.max(top, pr.top);
          bottom = Math.min(bottom, pr.bottom);
        }
      }
    }
    cur = cur.parentElement;
  }
  if (right <= left || bottom <= top) return raw;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function resolveTargets(step) {
  const spec = resolveStepSpec(step);
  let groups = (spec.groups || []).map((g) => resolveGroupElements(g, Boolean(spec.firstOnly))).filter((els) => els.length > 0);
  if (groups.length === 0 && spec.fallback) {
    const els = resolveGroupElements(spec.fallback, Boolean(spec.firstOnly));
    if (els.length > 0) groups = [els];
  }
  return {
    spec,
    targets: mergeTouching(
      groups.map((els) => ({
        els,
        rect: unionRect(els.map((el) => clippedBoundingRect(el))),
      })),
    ),
  };
}

function resolveUndimHoles(spec, vw, vh) {
  if (!spec.undimSelectors || !spec.undimSelectors.length) return [];
  const els = resolveGroupElements(spec.undimSelectors, false);
  if (!els.length) return [];
  return [holeFromRect(unionRect(els.map((el) => clippedBoundingRect(el))), vw, vh)];
}

function viewportSize() {
  const vv = window.visualViewport;
  return {
    w: Math.round(vv ? vv.width : window.innerWidth),
    h: Math.round(vv ? vv.height : window.innerHeight),
  };
}

function clamp(val, min, max) {
  if (max < min) return min;
  return Math.min(Math.max(val, min), max);
}

function holeFromRect(rect, vw, vh) {
  const left = clamp(rect.left - HOLE_PAD, 0, vw);
  const top = clamp(rect.top - HOLE_PAD, 0, vh);
  const right = clamp(rect.right + HOLE_PAD, 0, vw);
  const bottom = clamp(rect.bottom + HOLE_PAD, 0, vh);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function readInsets(root) {
  const cs = window.getComputedStyle(root);
  return {
    top: parseFloat(cs.paddingTop) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
  };
}

// ---------------------------------------------------------------------------
// Scrolling
// ---------------------------------------------------------------------------

function scrollParent(el) {
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const oy = window.getComputedStyle(node).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight + 1) {
      return node;
    }
    node = node.parentElement;
  }
  const root = document.scrollingElement;
  return root && root.scrollHeight > root.clientHeight + 1 ? root : null;
}

function scrollElementsIntoView(targets) {
  targets.forEach(({ els }) => {
    try {
      els[0].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    } catch (e) {
      /* ignorer */
    }
  });
}

function makeRoomForCard(targets, cardH, vh) {
  if (targets.length === 0) return false;
  const u = unionRect(targets.map((x) => x.rect));
  const need = u.height + cardH + GAP + EDGE * 2;
  if (need > vh) return false;
  const desiredTop = Math.max(EDGE, Math.round((vh - need) / 2) + EDGE);
  const delta = u.top - desiredTop;
  if (Math.abs(delta) < 2) return false;
  const sc = scrollParent(targets[0].els[0]);
  if (!sc) return false;
  const before = sc.scrollTop;
  sc.scrollTop = before + delta;
  return sc.scrollTop !== before;
}

// ---------------------------------------------------------------------------
// Tilstandssjekkar for eksterne UI-komponentar
// ---------------------------------------------------------------------------

function getFeltSheet() {
  return document.getElementById('felt-sheet') || document.querySelector('.felt-sheet');
}

function getFeltSheetBody() {
  return document.getElementById('felt-sheet-body') || document.querySelector('#felt-sheet .felt-sheet-body, .felt-sheet .felt-sheet-body');
}

function isSpeciesGroupMenuOpen() {
  const menu = document.querySelector('.species-group-menu');
  if (!menu) return false;
  if (menu.classList.contains('open')) return true;
  return menu.style.display !== 'none' && isVisible(menu);
}

function closeSpeciesGroupMenu() {
  const menu = document.querySelector('.species-group-menu');
  const trigger = document.getElementById('species-group-trigger');
  if (menu) {
    menu.classList.remove('open');
    if (menu.style.display && menu.style.display !== 'none') {
      menu.style.display = 'none';
    }
  }
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function isExtraModalOpen() {
  const modal = document.getElementById('extra-fields-modal');
  if (!modal || !modal.isConnected) return false;
  const cs = window.getComputedStyle(modal);
  return modal.style.display !== 'none' && cs.display !== 'none';
}

function ensureExtraModalOpen() {
  if (isExtraModalOpen()) return;
  const openBtn = document.getElementById('felt-btn-extra') || document.getElementById('extra-fields-open-btn');
  if (openBtn) openBtn.click();
  const modal = document.getElementById('extra-fields-modal');
  if (modal && !isExtraModalOpen()) {
    modal.style.display = 'flex';
  }
}

function closeExtraModal() {
  const modal = document.getElementById('extra-fields-modal');
  if (modal && isExtraModalOpen()) {
    modal.style.display = 'none';
  }
}

function isSheetOpen(typeClass) {
  const backdrop = document.getElementById('felt-sheet-backdrop');
  const sheet = getFeltSheet();
  if (!backdrop || backdrop.hidden || !sheet) return false;
  if (typeClass && !sheet.classList.contains(typeClass)) return false;
  return true;
}

function isConfirmModalOpen() {
  const modal = document.getElementById('clear-observations-confirm-modal');
  return Boolean(modal && isVisible(modal));
}

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

function svgEl(name, attrs) {
  const el = document.createElementNS(SVG_NS, name);
  Object.entries(attrs || {}).forEach(([k, v]) => el.setAttribute(k, String(v)));
  return el;
}

function nudgeRings() {
  if (!tour) return;
  const rings = tour.dom.rings.querySelectorAll('.kt-ring');
  rings.forEach((ring) => {
    ring.classList.remove('is-nudge');
    void ring.offsetWidth;
    ring.classList.add('is-nudge');
  });
}

function buildDom() {
  const root = document.createElement('div');
  root.className = 'kt-root';
  root.id = 'kryss-tour';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', t('tour.dialog_label'));

  const svg = svgEl('svg', { class: 'kt-dim', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
  const defs = svgEl('defs');
  const mask = svgEl('mask', { id: 'kt-cut', maskUnits: 'userSpaceOnUse' });
  const maskBase = svgEl('rect', { x: 0, y: 0, fill: '#fff' });
  const holes = svgEl('g');
  mask.append(maskBase, holes);
  defs.appendChild(mask);
  const dim = svgEl('rect', { x: 0, y: 0, class: 'kt-dim-fill', mask: 'url(#kt-cut)' });
  svg.append(defs, dim);

  const blockers = document.createElement('div');
  blockers.className = 'kt-blockers';
  blockers.setAttribute('aria-hidden', 'true');

  const rings = document.createElement('div');
  rings.className = 'kt-rings';
  rings.setAttribute('aria-hidden', 'true');

  const card = document.createElement('div');
  card.className = 'kt-card';
  card.innerHTML = `
    <div class="kt-scroll" aria-live="polite">
      <div class="kt-head">
        <span class="kt-counter"></span>
        <h2 class="kt-title" id="kt-title"></h2>
        <span class="kt-badge" hidden></span>
      </div>
      <p class="kt-body" id="kt-body"></p>
      <ul class="kt-checklist" hidden></ul>
      <div class="kt-hint" hidden></div>
    </div>
    <div class="kt-footer">
      <button type="button" class="kt-btn kt-btn-skip" data-kt="skip"></button>
      <button type="button" class="kt-btn" data-kt="prev"></button>
      <button type="button" class="kt-btn kt-btn-primary" data-kt="next"></button>
    </div>`;
  root.setAttribute('aria-labelledby', 'kt-title');
  root.setAttribute('aria-describedby', 'kt-body');

  const arrowsSvg = svgEl('svg', { class: 'kt-arrows', 'aria-hidden': 'true' });
  const arrowDefs = svgEl('defs');
  const arrowMarker = svgEl('marker', {
    id: 'kt-arrowhead',
    viewBox: '0 0 12 12',
    refX: 9.5,
    refY: 6,
    markerWidth: 11,
    markerHeight: 11,
    orient: 'auto',
    markerUnits: 'userSpaceOnUse',
  });
  arrowMarker.appendChild(svgEl('path', { d: 'M1.5 1.5 L10.5 6 L1.5 10.5 L3.6 6 Z', class: 'kt-arrowhead-path' }));
  arrowDefs.appendChild(arrowMarker);
  const arrowList = svgEl('g', { class: 'kt-arrow-list' });
  arrowsSvg.append(arrowDefs, arrowList);

  root.append(svg, blockers, rings, card, arrowsSvg);
  return {
    root,
    svg,
    maskBase,
    holes,
    dim,
    blockers,
    rings,
    card,
    arrowsSvg,
    arrowList,
    scroll: card.querySelector('.kt-scroll'),
    counter: card.querySelector('.kt-counter'),
    title: card.querySelector('.kt-title'),
    badge: card.querySelector('.kt-badge'),
    body: card.querySelector('.kt-body'),
    checklist: card.querySelector('.kt-checklist'),
    hint: card.querySelector('.kt-hint'),
    skipBtn: card.querySelector('[data-kt="skip"]'),
    prevBtn: card.querySelector('[data-kt="prev"]'),
    nextBtn: card.querySelector('[data-kt="next"]'),
  };
}

// ---------------------------------------------------------------------------
// Blocker-flater rundt spotlight-utskjeringa
// ---------------------------------------------------------------------------

function makeBlockerPanel(left, top, width, height) {
  const el = document.createElement('div');
  el.className = 'kt-blocker';
  el.style.cssText = `left:${Math.round(left)}px;top:${Math.round(top)}px;width:${Math.max(0, Math.round(width))}px;height:${Math.max(0, Math.round(height))}px;`;
  const stopAndNudge = (e) => {
    e.preventDefault();
    e.stopPropagation();
    nudgeRings();
  };
  el.addEventListener('pointerdown', stopAndNudge);
  el.addEventListener('click', stopAndNudge);
  el.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
  return el;
}

function drawBlockers(holesList, vw, vh, force) {
  const d = tour.dom;
  d.blockers.replaceChildren();

  if (!force) {
    d.blockers.appendChild(makeBlockerPanel(0, 0, vw, vh));
    return;
  }

  if (!holesList.length) return;
  // Tvingande steg har alltid eitt samla opplyst hol som brukaren får trykkja/rulla i.
  const h = holesList[0];
  const right = h.left + h.width;
  const bottom = h.top + h.height;

  if (h.top > 0) d.blockers.appendChild(makeBlockerPanel(0, 0, vw, h.top));
  if (bottom < vh) d.blockers.appendChild(makeBlockerPanel(0, bottom, vw, vh - bottom));
  if (h.left > 0) d.blockers.appendChild(makeBlockerPanel(0, h.top, h.left, h.height));
  if (right < vw) d.blockers.appendChild(makeBlockerPanel(right, h.top, vw - right, h.height));
}

// ---------------------------------------------------------------------------
// Utteikning av spotlight, piler og boks
// ---------------------------------------------------------------------------

function drawSpotlight(holesList, vw, vh, undimHoles = []) {
  const d = tour.dom;
  d.svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  [d.maskBase, d.dim].forEach((r) => {
    r.setAttribute('width', vw);
    r.setAttribute('height', vh);
  });
  d.holes.replaceChildren();
  d.rings.replaceChildren();
  [...undimHoles, ...holesList].forEach((h) => {
    d.holes.appendChild(
      svgEl('rect', { x: h.left, y: h.top, width: h.width, height: h.height, rx: HOLE_RADIUS, fill: '#000' }),
    );
  });
  holesList.forEach((h) => {
    const ring = document.createElement('div');
    ring.className = 'kt-ring';
    ring.style.cssText = `left:${h.left}px;top:${h.top}px;width:${h.width}px;height:${h.height}px;`;
    d.rings.appendChild(ring);
  });
}

function clearArrows() {
  if (!tour) return;
  tour.dom.arrowList.replaceChildren();
}

function drawArrows(cardRect, holesList, vw, vh) {
  const d = tour.dom;
  d.arrowsSvg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  d.arrowList.replaceChildren();

  const cLeft = cardRect.left;
  const cTop = cardRect.top;
  const cRight = cardRect.left + cardRect.width;
  const cBottom = cardRect.top + cardRect.height;
  const cCy = cTop + cardRect.height / 2;
  const padCorner = 24;
  const tipGap = 5;

  holesList.forEach((h) => {
    const hRight = h.left + h.width;
    const hBottom = h.top + h.height;
    const hCx = h.left + h.width / 2;
    const hCy = h.top + h.height / 2;

    let startX;
    let startY;
    let endX;
    let endY;
    let c1x;
    let c1y;
    let c2x;
    let c2y;
    let dir;

    if (hBottom <= cTop + 4) {
      dir = 'up';
      endX = clamp(hCx, h.left + 8, hRight - 8);
      endY = hBottom + tipGap;
      startX = clamp(endX, cLeft + padCorner, cRight - padCorner);
      startY = cTop;
      const dy = Math.max(16, (startY - endY) * 0.5);
      c1x = startX;
      c1y = startY - dy;
      c2x = endX;
      c2y = endY + dy;
    } else if (h.left >= cRight - 4) {
      dir = 'right';
      endX = h.left - tipGap;
      endY = clamp((cCy + hCy) / 2, h.top + 8, hBottom - 8);
      startX = cRight;
      startY = clamp(endY, cTop + padCorner, cBottom - padCorner);
      const dx = Math.max(14, (endX - startX) * 0.5);
      c1x = startX + dx;
      c1y = startY;
      c2x = endX - dx;
      c2y = endY;
    } else if (hRight <= cLeft + 4) {
      dir = 'left';
      endX = hRight + tipGap;
      endY = clamp((cCy + hCy) / 2, h.top + 8, hBottom - 8);
      startX = cLeft;
      startY = clamp(endY, cTop + padCorner, cBottom - padCorner);
      const dx = Math.max(14, (startX - endX) * 0.5);
      c1x = startX - dx;
      c1y = startY;
      c2x = endX + dx;
      c2y = endY;
    } else {
      dir = 'down';
      endX = clamp(hCx, h.left + 8, hRight - 8);
      endY = h.top - tipGap;
      startX = clamp(endX, cLeft + padCorner, cRight - padCorner);
      startY = cBottom;
      const dy = Math.max(16, Math.abs(endY - startY) * 0.5);
      c1x = startX;
      c1y = startY + dy;
      c2x = endX;
      c2y = endY - dy;
    }

    const dPath = `M ${Math.round(startX)} ${Math.round(startY)} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${Math.round(endX)} ${Math.round(endY)}`;
    const group = svgEl('g', { class: 'kt-arrow', 'data-dir': dir });
    group.append(
      svgEl('path', { d: dPath, class: 'kt-arrow-halo' }),
      svgEl('path', { d: dPath, class: 'kt-arrow-line', 'marker-end': 'url(#kt-arrowhead)' }),
      svgEl('circle', { cx: Math.round(startX), cy: Math.round(startY), r: 3.5, class: 'kt-arrow-dot' }),
    );
    d.arrowList.appendChild(group);
  });
}

function measureCardSize(maxScrollH = '') {
  const d = tour.dom;
  d.scroll.style.maxHeight = maxScrollH;
  return {
    w: d.card.offsetWidth || Math.min(360, viewportSize().w - EDGE * 2),
    h: d.card.offsetHeight || 190,
  };
}

function placeAndComputeHoles(spec, targets, vw, vh) {
  const d = tour.dom;
  const card = d.card;
  const insets = readInsets(d.root);
  const minY = EDGE + insets.top;
  const maxY = vh - EDGE - insets.bottom;

  card.style.width = '';
  card.style.maxHeight = '';
  d.scroll.style.maxHeight = '';
  delete card.dataset.arrows;
  clearArrows();

  let holesList = targets.map(({ rect }) => holeFromRect(rect, vw, vh));

  // Spesialplassering A: tekstboks øvst medan brukaren må scrolla nedi eit høgt vindauge/ark.
  if (spec.cardOverlay === 'top-scroll' && holesList.length > 0) {
    const availH = maxY - minY;
    const footerH = card.querySelector('.kt-footer')?.offsetHeight || 52;
    const maxCardH = Math.max(150, Math.floor(availH * 0.42));
    let { w: cardW, h: cardH } = measureCardSize('');
    if (cardH > maxCardH) {
      card.style.maxHeight = `${maxCardH}px`;
      ({ w: cardW, h: cardH } = measureCardSize(`${Math.max(64, maxCardH - footerH - 36)}px`));
    }
    const left = clamp(Math.round((vw - cardW) / 2), EDGE, Math.max(EDGE, vw - cardW - EDGE));
    const top = minY;
    card.dataset.place = 'above';
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.style.setProperty('--kt-arrow-x', `${Math.round(cardW / 2)}px`);

    const minHoleTop = top + cardH + GAP;
    if (spec.constrainExtraModal) {
      const extraModal = document.getElementById('extra-fields-modal');
      const extraDialog = document.querySelector('#extra-fields-modal > div');
      if (extraModal && extraDialog) {
        const dialogTop = Math.round(minHoleTop + HOLE_PAD);
        const maxDialogH = Math.max(140, Math.floor(maxY - dialogTop - HOLE_PAD));
        extraModal.style.alignItems = 'flex-start';
        extraDialog.style.marginTop = `${dialogTop}px`;
        extraDialog.style.maxHeight = `${maxDialogH}px`;
        // Mål målelementa på nytt etter at dialogen er plassert under omvisingsboksen
        holesList = targets.map(({ els }) => holeFromRect(unionRect(els.map((el) => clippedBoundingRect(el))), vw, vh));
      }
    }
    holesList = holesList
      .map((h) => {
        const clippedTop = Math.max(h.top, minHoleTop);
        const clippedBottom = Math.min(h.top + h.height, maxY);
        const clippedH = clippedBottom - clippedTop;
        return {
          left: h.left,
          top: clippedTop,
          width: h.width,
          height: clippedH > 0 ? clippedH : 0,
        };
      })
      .filter((h) => h.height > 10);
    return holesList;
  }

  // Spesialplassering B: klipp utskjeringa nedst så tekstboksen får god plass under utan kollisjon.
  if (spec.cardOverlay === 'bottom-clip' && holesList.length > 0) {
    const footerH = card.querySelector('.kt-footer')?.offsetHeight || 52;
    let { w: cardW, h: cardH } = measureCardSize('');
    const maxAllowedCardH = Math.max(160, Math.floor((maxY - minY) * 0.48));
    if (cardH > maxAllowedCardH) {
      card.style.maxHeight = `${maxAllowedCardH}px`;
      ({ w: cardW, h: cardH } = measureCardSize(`${Math.max(96, maxAllowedCardH - footerH - 36)}px`));
    }
    const cardTop = clamp(maxY - cardH, minY + 120, Math.max(minY, maxY - cardH));

    if (spec.constrainMenuMaxHeight) {
      const menu = document.querySelector('.species-group-menu');
      if (menu) {
        const menuRect = menu.getBoundingClientRect();
        const availMenuH = Math.max(120, Math.floor(cardTop - GAP - HOLE_PAD - menuRect.top));
        menu.style.maxHeight = `${availMenuH}px`;
        const updatedRect = menu.getBoundingClientRect();
        holesList = [holeFromRect(updatedRect, vw, vh)];
      }
    }

    const combined = holesList.reduce(
      (acc, h) => ({
        left: Math.min(acc.left, h.left),
        top: Math.min(acc.top, h.top),
        right: Math.max(acc.right, h.left + h.width),
        bottom: Math.max(acc.bottom, h.top + h.height),
      }),
      { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );

    const holeBottom = Math.min(combined.bottom, cardTop - GAP);
    const holeHeight = Math.max(96, holeBottom - combined.top);
    holesList = [
      {
        left: combined.left,
        top: combined.top,
        width: Math.max(0, combined.right - combined.left),
        height: holeHeight,
      },
    ];

    const left = clamp(Math.round((vw - cardW) / 2), EDGE, Math.max(EDGE, vw - cardW - EDGE));
    card.dataset.place = 'below';
    card.style.left = `${left}px`;
    card.style.top = `${cardTop}px`;
    card.style.setProperty('--kt-arrow-x', `${Math.round(cardW / 2)}px`);
    return holesList;
  }

  const { w: cardW, h: cardH } = measureCardSize('');
  if (holesList.length === 0) {
    card.dataset.place = 'center';
    card.style.left = `${Math.max(EDGE, Math.round((vw - cardW) / 2))}px`;
    card.style.top = `${Math.max(minY, Math.round((vh - cardH) / 2))}px`;
    return holesList;
  }

  const u = unionRect(targets.map((x) => x.rect));
  const below = maxY - (u.bottom + HOLE_PAD + GAP);
  const above = u.top - HOLE_PAD - GAP - minY;

  let place;
  if (below >= cardH) place = 'below';
  else if (above >= cardH) place = 'above';
  else place = below >= above ? 'below' : 'above';

  const availViewportH = Math.max(200, maxY - minY);
  const rawRoom = place === 'below' ? below : above;
  const maxOverlayCardH = Math.max(200, Math.floor(availViewportH * 0.46));
  const room = rawRoom >= cardH ? rawRoom : Math.max(rawRoom, Math.min(cardH, maxOverlayCardH));
  if (cardH > room) {
    const footerH = card.querySelector('.kt-footer')?.offsetHeight || 52;
    card.style.maxHeight = `${Math.floor(room)}px`;
    d.scroll.style.maxHeight = `${Math.max(96, Math.floor(room - footerH - 32))}px`;
  }
  const finalH = card.offsetHeight || Math.min(cardH, room);
  const centerX = (u.left + u.right) / 2;
  const left = clamp(Math.round(centerX - cardW / 2), EDGE, Math.max(EDGE, vw - cardW - EDGE));
  const rawTop =
    rawRoom < finalH
      ? place === 'below'
        ? maxY - finalH
        : minY
      : place === 'below'
        ? Math.round(u.bottom + HOLE_PAD + GAP)
        : Math.round(u.top - HOLE_PAD - GAP - finalH);
  const top = clamp(rawTop, minY, Math.max(minY, maxY - finalH));

  if (rawRoom < finalH && !spec.multiArrows) {
    if (place === 'below') {
      const maxHoleBottom = top - GAP;
      holesList = holesList.map((h) => {
        if (h.height > 120 && h.top + h.height > maxHoleBottom && maxHoleBottom - h.top >= 80) {
          return { ...h, height: maxHoleBottom - h.top };
        }
        return h;
      });
    } else {
      const minHoleTop = top + finalH + GAP;
      holesList = holesList.map((h) => {
        if (h.height > 120 && h.top < minHoleTop && h.top + h.height - minHoleTop >= 80) {
          return { ...h, top: minHoleTop, height: h.top + h.height - minHoleTop };
        }
        return h;
      });
    }
  }

  card.dataset.place = place;
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;

  if (spec.multiArrows && holesList.length >= 2) {
    card.dataset.arrows = 'svg';
    drawArrows({ left, top, width: cardW, height: finalH }, holesList, vw, vh);
  } else {
    card.style.setProperty('--kt-arrow-x', `${clamp(Math.round(centerX - left), 22, Math.max(22, cardW - 22))}px`);
  }

  return holesList;
}

function layout({ allowScroll = false } = {}) {
  if (!tour) return;
  const step = TOUR_STEPS[tour.index];
  const { w: vw, h: vh } = viewportSize();

  let { spec, targets } = resolveTargets(step);
  if (allowScroll && targets.length > 0 && !spec.cardOverlay) {
    scrollElementsIntoView(targets);
    ({ spec, targets } = resolveTargets(step));
    for (let i = 0; i < 2; i += 1) {
      const cardH = tour.dom.card.offsetHeight;
      const u = unionRect(targets.map((x) => x.rect));
      const insets = readInsets(tour.dom.root);
      const below = vh - EDGE - insets.bottom - (u.bottom + HOLE_PAD + GAP);
      const above = u.top - HOLE_PAD - GAP - EDGE - insets.top;
      if (below >= cardH || above >= cardH) break;
      if (!makeRoomForCard(targets, cardH, vh)) break;
      ({ spec, targets } = resolveTargets(step));
    }
  }

  const holesList = placeAndComputeHoles(spec, targets, vw, vh);
  const undimHoles = resolveUndimHoles(spec, vw, vh);
  tour.dom.badge.hidden = !spec.force || Boolean(spec.hideBadge);
  drawSpotlight(holesList, vw, vh, undimHoles);
  const blockerHoles = spec.allowUndimInteraction && undimHoles.length > 0 ? undimHoles : holesList;
  drawBlockers(blockerHoles, vw, vh, Boolean(spec.force));
  tour.signature = signature(targets, vw, vh);
}

function signature(targets, vw, vh) {
  const targetSig = targets
    .map((x) => `${Math.round(x.rect.left)},${Math.round(x.rect.top)},${Math.round(x.rect.width)},${Math.round(x.rect.height)}`)
    .join(';');
  return `${vw}x${vh}|${targetSig}`;
}

// ---------------------------------------------------------------------------
// Kort-oppdateringar (hint, sjekkliste, knappar)
// ---------------------------------------------------------------------------

function setCardBody(text) {
  if (!tour) return;
  tour.dom.body.textContent = text;
}

function showHint(text, actionBtn = null) {
  if (!tour) return;
  const { hint } = tour.dom;
  hint.replaceChildren();
  if (!text) {
    hint.hidden = true;
    scheduleRelayout();
    return;
  }
  const p = document.createElement('span');
  p.textContent = text;
  hint.appendChild(p);
  if (actionBtn) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kt-hint-btn';
    btn.dataset.ktAction = actionBtn.action;
    btn.textContent = actionBtn.label;
    btn.addEventListener('click', actionBtn.onClick);
    hint.appendChild(btn);
  }
  hint.hidden = false;
  scheduleRelayout();
}

function renderChecklist(items) {
  if (!tour) return;
  const { checklist } = tour.dom;
  checklist.replaceChildren();
  if (!items || items.length === 0) {
    checklist.hidden = true;
    return;
  }
  items.forEach((item) => {
    const li = document.createElement('li');
    li.className = `kt-check-item${item.done ? ' is-done' : ''}`;
    li.dataset.task = item.id;
    const icon = document.createElement('span');
    icon.className = 'kt-check-icon';
    icon.textContent = item.done ? '✓' : '○';
    const label = document.createElement('span');
    label.textContent = item.label;
    li.append(icon, label);
    checklist.appendChild(li);
  });
  checklist.hidden = false;
}

function setStepReadyToAdvance(ready) {
  if (!tour) return;
  tour.stepDone = Boolean(ready);
  tour.dom.nextBtn.disabled = false;
}

// ---------------------------------------------------------------------------
// Steg-logikk for dei 20 interaktive stega
// ---------------------------------------------------------------------------

function setupStepController(step) {
  const cleanups = [];
  const adapter = tour.adapter;
  const indexOfCurrent = tour.index;
  let completed = false;

  const on = (target, eventName, handler, options) => {
    if (!target) return;
    target.addEventListener(eventName, handler, options);
    cleanups.push(() => target.removeEventListener(eventName, handler, options));
  };

  const observe = (target, options, cb) => {
    if (!target || typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(cb);
    obs.observe(target, options);
    cleanups.push(() => obs.disconnect());
  };

  const completeAndAdvance = (delayMs = 0) => {
    if (!tour || tour.index !== indexOfCurrent || completed) return;
    completed = true;
    tour.completedStepIds.add(step.id);
    setStepReadyToAdvance(true);
    if (delayMs > 0) {
      const tid = window.setTimeout(() => {
        if (tour && tour.index === indexOfCurrent) goNext({ forceAllowed: true });
      }, delayMs);
      cleanups.push(() => window.clearTimeout(tid));
    } else {
      goNext({ forceAllowed: true });
    }
  };

  const defaultReady = !step.force || tour.completedStepIds.has(step.id);
  setStepReadyToAdvance(defaultReady);

  switch (step.id) {
    case 'login': {
      closeSpeciesGroupMenu();
      closeExtraModal();
      adapter?.closeSheet?.();
      adapter?.closeKeyboard?.();
      break;
    }

    case 'species-group': {
      closeExtraModal();
      adapter?.closeSheet?.();
      const getMenu = () => document.querySelector('.species-group-menu');
      let observedMenu = null;
      let prevMenuMaxHeight = '';

      const attachMenuObserver = () => {
        const m = getMenu();
        if (!m || m === observedMenu) return;
        observedMenu = m;
        prevMenuMaxHeight = m.style.maxHeight || '';
        observe(m, { attributes: true, attributeFilter: ['class', 'style'] }, syncUi);
      };

      cleanups.push(() => {
        if (observedMenu) observedMenu.style.maxHeight = prevMenuMaxHeight;
      });

      const getPhaseTarget = () =>
        isSpeciesGroupMenuOpen()
          ? {
              groups: [['.species-group-menu']],
              fallback: ['.species-group-menu-list'],
              cardOverlay: 'bottom-clip',
              constrainMenuMaxHeight: true,
            }
          : { groups: [['#species-group-trigger']], fallback: ['.header-actions'] };

      const syncUi = () => {
        attachMenuObserver();
        const open = isSpeciesGroupMenuOpen();
        if (!open && observedMenu) {
          observedMenu.style.maxHeight = prevMenuMaxHeight;
        }
        setCardBody(open ? t('tour.step.species-group.body_reorder') : t('tour.step.species-group.body'));
        scheduleRelayout();
      };

      attachMenuObserver();
      on(document.getElementById('species-group-trigger'), 'click', () => window.setTimeout(syncUi, 20));
      on(document, 'speciesgroup:reordered', () => completeAndAdvance(120));
      syncUi();

      return {
        getTargetSpec: getPhaseTarget,
        cleanup: () => cleanups.forEach((fn) => fn()),
      };
    }

    case 'pick-birds': {
      closeExtraModal();
      adapter?.closeSheet?.();
      const trigger = document.getElementById('species-group-trigger');
      if (!isSpeciesGroupMenuOpen() && trigger) {
        trigger.click();
      }
      const menu = document.querySelector('.species-group-menu');
      const birdItem = document.querySelector('.species-group-menu-item[data-group-id="8"]');
      if (birdItem && typeof birdItem.scrollIntoView === 'function') {
        try {
          birdItem.scrollIntoView({ block: 'nearest' });
        } catch (_) {}
      }
      scheduleRelayout();
      const finishPick = () => {
        closeSpeciesGroupMenu();
        completeAndAdvance(100);
      };
      on(document, 'speciesgroup:tour-selected', (e) => {
        if (!e.detail?.groupId || String(e.detail.groupId) === '8') finishPick();
      });
      on(birdItem, 'click', (e) => {
        if (e.target?.closest?.('.species-group-checkbox') || birdItem.querySelector('.species-group-checkbox')) return;
        finishPick();
      });
      on(menu, 'change', (e) => {
        const cb = e.target?.closest?.('.species-group-checkbox');
        if (cb && cb.dataset.groupId === '8' && cb.checked) finishPick();
      });
      break;
    }

    case 'gps': {
      closeSpeciesGroupMenu();
      closeExtraModal();
      adapter?.closeSheet?.();
      adapter?.closeKeyboard?.();
      let gpsTimeout = null;
      let triggered = false;

      const showGpsFallback = () => {
        window.clearTimeout(gpsTimeout);
        showHint(t('tour.demo_gps_failed'), {
          action: 'demo-gps',
          label: t('tour.demo_gps_btn'),
          onClick: () => {
            adapter?.applyDemoPosition?.();
            completeAndAdvance(80);
          },
        });
      };

      cleanups.push(() => window.clearTimeout(gpsTimeout));

      on(document.getElementById('felt-mini-map-recenter'), 'click', () => {
        if (triggered) return;
        triggered = true;
        setCardBody(t('tour.step.gps.body_waiting'));
        gpsTimeout = window.setTimeout(showGpsFallback, GPS_FALLBACK_TIMEOUT_MS);
      });

      on(document, 'felt:gps-located', () => {
        window.clearTimeout(gpsTimeout);
        const spinner = document.getElementById('felt-mini-map-spinner');
        if (!spinner || spinner.hidden) {
          adapter?.ensureDemoSitesAroundPosition?.();
        }
        completeAndAdvance(120);
      });

      on(document, 'felt:gps-failed', showGpsFallback);
      break;
    }

    case 'select-site': {
      closeSpeciesGroupMenu();
      closeExtraModal();
      adapter?.prepareSiteStep?.();

      const getSiteTarget = () =>
        isSheetOpen('is-site')
          ? { groups: [['#felt-sheet']], cardOverlay: 'bottom-clip', fallback: ['#felt-location-map-card'] }
          : { groups: [['#felt-location-map-card']], fallback: ['#loc-pinned', '#felt-site-empty-card'] };

      const sheet = getFeltSheet();
      const backdrop = document.getElementById('felt-sheet-backdrop');
      observe(sheet, { attributes: true, attributeFilter: ['class'] }, () => scheduleRelayout());
      observe(backdrop, { attributes: true, attributeFilter: ['hidden'] }, () => scheduleRelayout());
      on(document, 'lokalitet:valgt', () => {
        adapter?.closeSheet?.();
        completeAndAdvance(120);
      });

      return {
        getTargetSpec: getSiteTarget,
        cleanup: () => cleanups.forEach((fn) => fn()),
      };
    }

    case 'select-species': {
      closeSpeciesGroupMenu();
      closeExtraModal();
      adapter?.closeSheet?.();
      const preserveIfCompleted = tour.completedStepIds.has('select-species');
      adapter?.prepareSpeciesStep?.({ preserveIfCompleted });

      const finishSpecies = () => {
        adapter?.closeKeyboard?.();
        completeAndAdvance(120);
      };

      const resultsEl = document.getElementById('results');
      const thumbKbEl = document.getElementById('felt-thumb-kb');
      observe(resultsEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] }, () => {
        scheduleRelayout();
      });
      observe(thumbKbEl, { attributes: true, attributeFilter: ['hidden'] }, () => {
        scheduleRelayout();
      });
      observe(document.body, { attributes: true, attributeFilter: ['class'] }, () => {
        scheduleRelayout();
      });

      on(document, 'species:selected', () => {
        finishSpecies();
      });
      on(resultsEl, 'click', (e) => {
        if (!e.target?.closest?.('.result-item')) return;
        window.setTimeout(() => {
          const searchInput = document.getElementById('search');
          if (adapter?.hasSelectedSpecies?.() || searchInput?.classList?.contains('species-selected')) {
            finishSpecies();
          }
        }, 40);
      });
      break;
    }

    case 'activities': {
      closeExtraModal();
      adapter?.closeSheet?.();
      adapter?.closeKeyboard?.();
      adapter?.ensureSixPillsForStep6?.();

      const tasks = {
        sameRow: tour.completedStepIds.has('activities'),
        crossRow: tour.completedStepIds.has('activities'),
        scroll: tour.completedStepIds.has('activities'),
      };

      const renderTasks = () => {
        renderChecklist([
          { id: 'same-row', label: t('tour.step.activities.task_same_row'), done: tasks.sameRow },
          { id: 'cross-row', label: t('tour.step.activities.task_cross_row'), done: tasks.crossRow },
          { id: 'scroll', label: t('tour.step.activities.task_scroll'), done: tasks.scroll },
        ]);
        scheduleRelayout();
      };

      const maybeFinish = () => {
        renderTasks();
        if (tasks.sameRow && tasks.crossRow && tasks.scroll) {
          completeAndAdvance(420);
        }
      };

      on(document, 'felt:activity-reordered', (e) => {
        const d = e.detail || {};
        if (d.sameRow) tasks.sameRow = true;
        if (d.crossRow) tasks.crossRow = true;
        if (!d.sameRow && !d.crossRow) tasks.sameRow = true;
        maybeFinish();
      });

      on(document, 'felt:activity-scrolled', () => {
        if (!tasks.scroll) {
          tasks.scroll = true;
          maybeFinish();
        }
      });

      const grid = document.getElementById('felt-activity-grid');
      if (grid) {
        on(
          grid,
          'scroll',
          (e) => {
            const row = e.target?.closest?.('.felt-activity-row');
            if (row && (row.scrollLeft || 0) > 6 && !tasks.scroll) {
              tasks.scroll = true;
              maybeFinish();
            }
          },
          true,
        );
      }

      renderTasks();
      break;
    }

    case 'open-extra': {
      closeExtraModal();
      adapter?.closeSheet?.();
      adapter?.closeKeyboard?.();
      adapter?.ensureDemoLocationSelected?.();
      const extraModal = document.getElementById('extra-fields-modal');
      observe(extraModal, { attributes: true, attributeFilter: ['style', 'hidden'] }, () => {
        if (isExtraModalOpen()) completeAndAdvance(100);
      });
      on(document.getElementById('felt-btn-extra'), 'click', () => {
        window.setTimeout(() => {
          if (isExtraModalOpen()) completeAndAdvance(80);
        }, 50);
      });
      break;
    }

    case 'hide-until': {
      ensureExtraModalOpen();
      const target = targetHideUntilDate();
      setCardBody(t('tour.step.hide-until.body', { date: target.date, iso: target.iso }));

      const input = document.getElementById('extra-hide-until');
      if (input && typeof input.scrollIntoView === 'function') {
        try {
          input.scrollIntoView({ block: 'center' });
        } catch (_) {}
      }
      scheduleRelayout();

      const checkDate = () => {
        const val = (input?.value || '').trim();
        if (!val) {
          showHint('');
          return;
        }
        if (val === target.iso) {
          showHint('');
          completeAndAdvance(150);
        } else {
          showHint(t('tour.hide_until_wrong', { chosen: formatIsoToNb(val), date: target.date }));
        }
      };

      on(input, 'input', checkDate);
      on(input, 'change', checkDate);
      break;
    }

    case 'scroll-close-extra': {
      ensureExtraModalOpen();
      const scrollBody = document.getElementById('extra-fields-scroll-body');
      const extraModal = document.getElementById('extra-fields-modal');
      const extraDialog = document.querySelector('#extra-fields-modal > div');
      const closeBtn = document.getElementById('extra-fields-close-btn');
      const prevModalAlignItems = extraModal?.style.alignItems || '';
      const prevDialogMarginTop = extraDialog?.style.marginTop || '';
      const prevDialogMaxHeight = extraDialog?.style.maxHeight || '';
      cleanups.push(() => {
        if (extraModal) extraModal.style.alignItems = prevModalAlignItems;
        if (extraDialog) {
          extraDialog.style.marginTop = prevDialogMarginTop;
          extraDialog.style.maxHeight = prevDialogMaxHeight;
        }
      });
      let phaseB = !scrollBody || scrollBody.scrollHeight <= scrollBody.clientHeight + 8;

      const updatePhase = () => {
        setCardBody(phaseB ? t('tour.step.scroll-close-extra.body_close') : t('tour.step.scroll-close-extra.body'));
        scheduleRelayout();
      };

      const checkScroll = () => {
        if (phaseB || !scrollBody) return;
        const atBottom = scrollBody.scrollTop + scrollBody.clientHeight >= scrollBody.scrollHeight - 24;
        if (atBottom) {
          phaseB = true;
          updatePhase();
        }
      };

      if (!phaseB && scrollBody) {
        scrollBody.scrollTop = 0;
        on(scrollBody, 'scroll', checkScroll);
      }

      observe(extraModal, { attributes: true, attributeFilter: ['style', 'hidden'] }, () => {
        if (!isExtraModalOpen()) completeAndAdvance(80);
      });
      on(closeBtn, 'click', () => {
        window.setTimeout(() => {
          if (!isExtraModalOpen()) completeAndAdvance(60);
        }, 40);
      });

      updatePhase();
      return {
        getTargetSpec: () =>
          phaseB
            ? {
                groups: [['#extra-fields-close-btn']],
                fallback: ['#extra-fields-modal > div'],
                cardOverlay: 'top-scroll',
                constrainExtraModal: true,
                undimSelectors: ['#extra-fields-modal > div'],
                allowUndimInteraction: true,
              }
            : {
                groups: [['#extra-fields-scroll-body']],
                fallback: ['#extra-fields-modal > div'],
                cardOverlay: 'top-scroll',
                constrainExtraModal: true,
                undimSelectors: ['#extra-fields-modal > div'],
              },
        cleanup: () => cleanups.forEach((fn) => fn()),
      };
    }

    case 'register-obs': {
      closeExtraModal();
      adapter?.closeSheet?.();
      const initialCount = adapter?.getObservationCount?.() ?? document.querySelectorAll('#obs-list .delete-obs-btn').length;
      if (typeof adapter?.prepareRegisterObsStep === 'function') {
        adapter.prepareRegisterObsStep();
      } else {
        adapter?.ensureDemoSpeciesSelected?.();
      }
      const checkRegistered = () => {
        const currentCount = adapter?.getObservationCount?.() ?? document.querySelectorAll('#obs-list .delete-obs-btn').length;
        if (currentCount > initialCount) {
          completeAndAdvance(140);
        }
      };
      on(document, 'observation:committed', () => completeAndAdvance(140));
      observe(document.getElementById('obs-list'), { childList: true, subtree: true }, checkRegistered);
      on(document.getElementById('felt-activity-grid'), 'click', () => {
        window.setTimeout(checkRegistered, 40);
      });
      break;
    }

    case 'open-list': {
      closeExtraModal();
      adapter?.closeSheet?.();
      adapter?.closeKeyboard?.();
      const sheet = getFeltSheet();
      const backdrop = document.getElementById('felt-sheet-backdrop');
      const listNavBtn = document.querySelector('[data-felt-nav="list"]');
      const checkOpen = () => {
        if (
          isSheetOpen('is-list') ||
          Boolean(listNavBtn && (listNavBtn.classList.contains('is-active') || listNavBtn.getAttribute('aria-pressed') === 'true'))
        ) {
          completeAndAdvance(100);
        }
      };
      on(document, 'felt:sheet-opened', (e) => {
        if (!e.detail?.kind || e.detail.kind === 'list') completeAndAdvance(100);
      });
      observe(sheet, { attributes: true, attributeFilter: ['class'] }, checkOpen);
      observe(backdrop, { attributes: true, attributeFilter: ['hidden'] }, checkOpen);
      observe(listNavBtn, { attributes: true, attributeFilter: ['class', 'aria-pressed'] }, checkOpen);
      on(listNavBtn, 'click', () => window.setTimeout(checkOpen, 40));
      break;
    }

    case 'demo-list': {
      closeExtraModal();
      adapter?.openListSheet?.();
      adapter?.populateDemoObservations20?.();
      const sheetBody = getFeltSheetBody();
      if (sheetBody) sheetBody.scrollTop = 0;
      scheduleRelayout();
      return {
        getTargetSpec: () => ({
          groups: [['#felt-sheet-header', '#obs-list-toolbar', '#obs-list']],
          cardOverlay: 'bottom-clip',
          fallback: ['#felt-sheet'],
        }),
        cleanup: () => cleanups.forEach((fn) => fn()),
      };
    }

    case 'delete-one': {
      closeExtraModal();
      adapter?.openListSheet?.();
      if ((adapter?.getObservationCount?.() ?? 0) === 0) {
        adapter?.populateDemoObservations20?.();
      }
      const sheetBody = getFeltSheetBody();
      if (sheetBody) sheetBody.scrollTop = 0;
      const initialCount = adapter?.getObservationCount?.() ?? document.querySelectorAll('#obs-list .delete-obs-btn').length;
      const firstDel = document.querySelector('#obs-list .delete-obs-btn');
      if (firstDel && typeof firstDel.scrollIntoView === 'function') {
        try {
          firstDel.scrollIntoView({ block: 'center' });
        } catch (_) {}
      }
      scheduleRelayout();
      const checkDeleted = () => {
        const currentCount = adapter?.getObservationCount?.() ?? document.querySelectorAll('#obs-list .delete-obs-btn').length;
        if (currentCount < initialCount) {
          adapter?.refreshListTitle?.();
          completeAndAdvance(140);
        }
      };
      observe(document.getElementById('obs-list'), { childList: true, subtree: true }, checkDeleted);
      on(document.getElementById('obs-list'), 'click', () => window.setTimeout(checkDeleted, 40));
      break;
    }

    case 'scroll-send': {
      closeExtraModal();
      adapter?.openListSheet?.();
      if ((adapter?.getObservationCount?.() ?? 0) === 0) {
        adapter?.populateDemoObservations20?.();
      }
      const sheetBody = getFeltSheetBody();
      const sendSection = document.querySelector('.section-handlinger');
      const scrollToBottom = () => {
        if (sheetBody) {
          sheetBody.scrollTop = sheetBody.scrollHeight;
        }
        if (sendSection && typeof sendSection.scrollIntoView === 'function') {
          try {
            sendSection.scrollIntoView({ block: 'end' });
          } catch (_) {}
        }
      };
      scrollToBottom();
      let rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (!tour || tour.index !== indexOfCurrent) return;
        scrollToBottom();
        layout();
      });
      cleanups.push(() => {
        if (rafId) window.cancelAnimationFrame(rafId);
      });
      tour.completedStepIds.add('scroll-send');
      setCardBody(t('tour.step.scroll-send.body_explain'));
      setStepReadyToAdvance(true);
      return {
        getTargetSpec: () => ({ force: false, groups: [['.section-handlinger']], fallback: ['#felt-sheet'] }),
        cleanup: () => cleanups.forEach((fn) => fn()),
      };
    }

    case 'clear-list': {
      closeExtraModal();
      adapter?.openListSheet?.();
      if ((adapter?.getObservationCount?.() ?? 0) === 0) {
        adapter?.populateDemoObservations20?.();
      }
      const sheetBody = getFeltSheetBody();
      const clearBtn = document.getElementById('clear-btn');
      const scrollClearIntoView = () => {
        if (sheetBody) sheetBody.scrollTop = sheetBody.scrollHeight;
        if (clearBtn && typeof clearBtn.scrollIntoView === 'function') {
          try {
            clearBtn.scrollIntoView({ block: 'center' });
          } catch (_) {}
        }
      };
      scrollClearIntoView();
      let rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (!tour || tour.index !== indexOfCurrent) return;
        scrollClearIntoView();
        layout();
      });
      cleanups.push(() => {
        if (rafId) window.cancelAnimationFrame(rafId);
        const confirmModal = document.getElementById('clear-observations-confirm-modal');
        if (confirmModal) {
          confirmModal.querySelector('[data-confirm-action="cancel"]')?.click();
          confirmModal.remove();
        }
      });

      const syncClearUi = () => {
        const confirmOpen = isConfirmModalOpen();
        setCardBody(confirmOpen ? t('tour.step.clear-list.body_confirm') : t('tour.step.clear-list.body'));
        const count = adapter?.getObservationCount?.() ?? document.querySelectorAll('#obs-list .delete-obs-btn').length;
        if (count === 0) {
          adapter?.refreshListTitle?.();
          completeAndAdvance(140);
          return;
        }
        scheduleRelayout();
      };

      observe(document.body, { childList: true }, syncClearUi);
      observe(document.getElementById('obs-list'), { childList: true, subtree: true }, syncClearUi);
      on(document, 'click', (e) => {
        if (e.target?.closest?.('#clear-btn, #clear-observations-confirm-modal button')) {
          window.setTimeout(syncClearUi, 40);
        }
      });

      syncClearUi();
      return {
        getTargetSpec: () =>
          isConfirmModalOpen()
            ? {
                groups: [['#clear-observations-confirm-modal [data-confirm-action="ok"]']],
                fallback: ['#clear-observations-confirm-modal'],
              }
            : {
                groups: [['#clear-btn']],
                fallback: ['.section-handlinger', '#felt-sheet'],
              },
        cleanup: () => cleanups.forEach((fn) => fn()),
      };
    }

    case 'voice': {
      closeExtraModal();
      adapter?.closeSheet?.();
      adapter?.closeKeyboard?.();
      break;
    }

    case 'open-menu': {
      closeExtraModal();
      adapter?.closeSheet?.();
      adapter?.closeKeyboard?.();
      const sheet = getFeltSheet();
      const backdrop = document.getElementById('felt-sheet-backdrop');
      const checkOpen = () => {
        if (isSheetOpen('is-menu') || isVisible(document.querySelector('#felt-sheet-body a[href="/settings.html"]'))) {
          completeAndAdvance(100);
        }
      };
      on(document, 'felt:sheet-opened', (e) => {
        if (!e.detail?.kind || e.detail.kind === 'menu') completeAndAdvance(100);
      });
      observe(sheet, { attributes: true, attributeFilter: ['class'] }, checkOpen);
      observe(backdrop, { attributes: true, attributeFilter: ['hidden'] }, checkOpen);
      on(document.querySelector('[data-felt-nav="menu"]'), 'click', () => window.setTimeout(checkOpen, 40));
      break;
    }

    case 'settings-info': {
      closeExtraModal();
      adapter?.openMenuSheet?.();
      const settingsLink = document.querySelector('#felt-sheet-body a[href="/settings.html"]');
      if (settingsLink && typeof settingsLink.scrollIntoView === 'function') {
        try {
          settingsLink.scrollIntoView({ block: 'center' });
        } catch (_) {}
      }
      scheduleRelayout();
      break;
    }

    case 'finish': {
      closeExtraModal();
      adapter?.openMenuSheet?.();
      markOnboardingDone();
      const settingsLink = document.querySelector('#felt-sheet-body a[href="/settings.html"]');
      if (settingsLink && typeof settingsLink.scrollIntoView === 'function') {
        try {
          settingsLink.scrollIntoView({ block: 'center' });
        } catch (_) {}
      }
      scheduleRelayout();
      on(settingsLink, 'click', () => {
        if (!tour) return;
        tour.completedStepIds.add('finish');
        closeTour({ fromFinishNavigation: true });
      });
      break;
    }

    default:
      break;
  }

  return { cleanup: () => cleanups.forEach((fn) => fn()) };
}

// ---------------------------------------------------------------------------
// Steg-navigasjon
// ---------------------------------------------------------------------------

function showStep(index) {
  if (!tour) return;
  if (tour.stepRuntime?.cleanup) {
    tour.stepRuntime.cleanup();
    tour.stepRuntime = null;
  }

  const total = TOUR_STEPS.length;
  tour.index = clamp(index, 0, total - 1);
  const step = TOUR_STEPS[tour.index];
  const d = tour.dom;
  const isFirst = tour.index === 0;
  const isLast = tour.index === total - 1;

  d.counter.textContent = `${tour.index + 1}/${total}`;
  d.counter.setAttribute('aria-label', t('tour.step_aria', { n: tour.index + 1, total }));
  d.title.textContent = t(`tour.step.${step.id}.title`);
  d.body.textContent = t(`tour.step.${step.id}.body`);
  d.badge.textContent = t('tour.force_badge');
  d.badge.hidden = !step.force || Boolean(step.hideBadge);

  d.checklist.replaceChildren();
  d.checklist.hidden = true;
  d.hint.replaceChildren();
  d.hint.hidden = true;

  d.skipBtn.textContent = t('tour.skip');
  d.prevBtn.textContent = t('tour.prev');
  d.nextBtn.textContent = isLast ? t('tour.done') : t('tour.next');
  d.prevBtn.disabled = isFirst;
  d.skipBtn.hidden = false;

  tour.stepRuntime = setupStepController(step);

  d.card.classList.remove('kt-card-in');
  void d.card.offsetWidth;
  d.card.classList.add('kt-card-in');

  layout({ allowScroll: true });
  if (!d.nextBtn.disabled) {
    d.nextBtn.focus({ preventScroll: true });
  } else {
    d.skipBtn.focus({ preventScroll: true });
  }
}

function goNext() {
  if (!tour) return;
  if (tour.index >= TOUR_STEPS.length - 1) closeTour();
  else showStep(tour.index + 1);
}

function goPrev() {
  if (!tour || tour.index === 0) return;
  showStep(tour.index - 1);
}

function onKeydown(e) {
  if (!tour) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeTour();
  } else if (e.key === 'ArrowRight') {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    e.stopPropagation();
    goNext();
  } else if (e.key === 'ArrowLeft') {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    e.stopPropagation();
    goPrev();
  } else if (e.key === 'Tab') {
    const buttons = Array.from(tour.dom.card.querySelectorAll('button')).filter((b) => !b.disabled && !b.hidden);
    if (buttons.length === 0) return;
    if (!tour.dom.card.contains(document.activeElement)) return;
    const i = buttons.indexOf(document.activeElement);
    e.preventDefault();
    const nextI = e.shiftKey ? (i <= 0 ? buttons.length - 1 : i - 1) : i === buttons.length - 1 ? 0 : i + 1;
    buttons[nextI].focus();
  }
}

function onDocumentClickGuard(e) {
  if (!tour) return;
  const target = e.target;
  if (!target || typeof target.closest !== 'function') return;
  const blocked = target.closest(
    '#ao-login-cta, #share-btn, #tidligere-sendt-link, #mine-delinger-link, #copy-btn, #export-btn, #copy-open-btn, #copy-ao3-btn, #ao-direct-btn',
  );
  if (blocked) {
    e.preventDefault();
    e.stopPropagation();
    showHint(t('tour.demo_send_blocked'));
  }
}

let relayoutFrame = 0;
function scheduleRelayout() {
  if (!tour || relayoutFrame) return;
  relayoutFrame = window.requestAnimationFrame(() => {
    relayoutFrame = 0;
    layout();
  });
}

// ---------------------------------------------------------------------------
// Offentleg API
// ---------------------------------------------------------------------------

export function isTourActive() {
  return tour !== null;
}

/**
 * Start omvisinga. Gir false dersom ho allereie er open eller sida manglar DOM.
 * @param {{startAt?: number, adapter?: object}} [opts]
 */
export function startTour({ startAt = 0, adapter = registeredAdapter } = {}) {
  if (tour || typeof document === 'undefined' || !document.body) return false;
  window.clearTimeout(startTimer);

  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }

  document.body.dataset.kryssTour = '1';
  adapter?.backupUserState?.();

  const dom = buildDom();
  tour = {
    index: 0,
    dom,
    adapter: adapter || null,
    stepRuntime: null,
    stepDone: false,
    completedStepIds: new Set(),
    signature: '',
    previousFocus: document.activeElement,
    watch: null,
  };
  document.body.appendChild(dom.root);

  dom.skipBtn.addEventListener('click', () => closeTour());
  dom.prevBtn.addEventListener('click', goPrev);
  dom.nextBtn.addEventListener('click', () => goNext());
  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('click', onDocumentClickGuard, true);
  window.addEventListener('resize', scheduleRelayout);
  window.addEventListener('orientationchange', scheduleRelayout);
  window.addEventListener('scroll', scheduleRelayout, true);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleRelayout);

  tour.watch = window.setInterval(() => {
    if (!tour) return;
    const { w, h } = viewportSize();
    const { targets } = resolveTargets(TOUR_STEPS[tour.index]);
    const sig = signature(targets, w, h);
    if (sig !== tour.signature) layout();
  }, WATCH_MS);

  showStep(startAt);
  return true;
}

/**
 * Lukk omvisinga og gjenopprett brukaren sin ekte tilstand.
 * Å lukka (ferdig, hopp over eller Escape) markerer alltid omvisinga som sett.
 */
export function closeTour({ fromFinishNavigation = false } = {}) {
  if (!tour) return;
  const activeTour = tour;
  tour = null;

  if (activeTour.stepRuntime?.cleanup) {
    activeTour.stepRuntime.cleanup();
  }
  window.clearInterval(activeTour.watch);
  window.cancelAnimationFrame(relayoutFrame);
  relayoutFrame = 0;

  document.removeEventListener('keydown', onKeydown, true);
  document.removeEventListener('click', onDocumentClickGuard, true);
  window.removeEventListener('resize', scheduleRelayout);
  window.removeEventListener('orientationchange', scheduleRelayout);
  window.removeEventListener('scroll', scheduleRelayout, true);
  if (window.visualViewport) window.visualViewport.removeEventListener('resize', scheduleRelayout);

  activeTour.dom.root.remove();
  delete document.body.dataset.kryssTour;
  markOnboardingDone();

  activeTour.adapter?.restoreUserState?.();

  if (!fromFinishNavigation && activeTour.previousFocus && activeTour.previousFocus.isConnected && typeof activeTour.previousFocus.focus === 'function') {
    try {
      activeTour.previousFocus.focus({ preventScroll: true });
    } catch (e) {
      /* ignorer */
    }
  }
}

// ---------------------------------------------------------------------------
// Oppstart
// ---------------------------------------------------------------------------

function pageIsBusy() {
  if (document.visibilityState === 'hidden') return true;
  if (document.getElementById('kryss-launch-splash')) return true;
  if (document.querySelector('.news-splash')) return true;
  const backdrop = document.getElementById('felt-sheet-backdrop');
  if (backdrop && !backdrop.hidden) return true;
  if (document.querySelector('dialog[open]')) return true;
  return false;
}

function pageIsReady() {
  const nav = document.getElementById('felt-bottom-nav');
  const grid = document.getElementById('felt-cockpit-grid');
  return Boolean(nav && grid && isVisible(nav) && isVisible(grid));
}

function whenIdle(fn, { timeoutMs = 20000, stableChecks = 2 } = {}) {
  window.clearInterval(autoTimer);
  const startedAt = Date.now();
  let stable = 0;
  autoTimer = window.setInterval(() => {
    if (Date.now() - startedAt > timeoutMs) {
      window.clearInterval(autoTimer);
      return;
    }
    if (tour || pageIsBusy() || !pageIsReady()) {
      stable = 0;
      return;
    }
    stable += 1;
    if (stable < stableChecks) return;
    window.clearInterval(autoTimer);
    fn();
  }, 300);
}

function isJsdom() {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
}

/**
 * Kobl på «Start omvising» (hending frå Meny) og opne omvisinga automatisk ved
 * første besøk. Trygt å kalle fleire gongar.
 * @param {{autoStart?: boolean, adapter?: object}} [opts]
 */
export function initOnboardingTour({ autoStart = true, adapter = null } = {}) {
  if (adapter) registeredAdapter = adapter;
  if (typeof document === 'undefined') return;

  if (!pagehideReady && typeof window !== 'undefined') {
    pagehideReady = true;
    window.addEventListener('pagehide', () => {
      if (tour) closeTour();
    });
  }

  if (!listenersReady) {
    listenersReady = true;
    document.addEventListener(TOUR_START_EVENT, () => {
      window.clearTimeout(startTimer);
      startTimer = window.setTimeout(() => {
        whenIdle(() => startTour({ adapter: registeredAdapter }), { timeoutMs: 5000, stableChecks: 1 });
      }, 150);
    });
  }

  if (autoStart && !isJsdom() && !hasCompletedOnboarding()) {
    whenIdle(() => {
      if (hasCompletedOnboarding()) return;
      startTour({ adapter: registeredAdapter });
    });
  }
}
