/**
 * Interaktiv omvising (guided tour med spotlight-overlegg) for hovudsida.
 *
 * Ren JS utan eksterne avhengigheiter, så ho fungerer 100 % offline. Spotlighten
 * er eit inline SVG-overlegg med maske (éi utskjering per opplyst område), og
 * stylinga ligg i public/css/7-page-specific.css (.kt-*).
 *
 * Oppførsel:
 *  - Opnar automatisk berre ved første besøk (localStorage `kryss_onboarding_done`).
 *    Nøkkelen blir sett når omvisinga opnar, slik at ho ikkje dukkar opp igjen
 *    om brukaren lastar sida på nytt midt i.
 *  - Kan startast på nytt når som helst: Meny → «Start omvising» sender
 *    `kryss:start-tour` (felt-layout.js treng difor ikkje importere denne fila).
 *  - Kvart steg lyser opp éin eller fleire grupper element. Manglar elementa
 *    (t.d. skjult av tommeltastaturet), blir steget vist sentrert utan spotlight.
 *  - Elementet og tekstboksen blir haldne synlege: me scrollar element og
 *    scrollbare foreldre, og vel sida (over/under) som har plass til boksen.
 */
import { t } from './i18n.js?v=v1.75.27';

export const ONBOARDING_STORAGE_KEY = 'kryss_onboarding_done';
export const TOUR_START_EVENT = 'kryss:start-tour';

/**
 * Stega i omvisinga. `groups` er ei liste av grupper; kvar gruppe er ei liste
 * CSS-selektorar der alle SYNLEGE treff blir slått saman til éin utskjering.
 * `fallback` blir brukt dersom ingen av gruppene fann synlege element.
 */
export const TOUR_STEPS = [
  {
    id: 'modus',
    groups: [['#mode-pill', '#offline-mode-toggle'], ['.header-actions']],
    fallback: ['.app-header'],
  },
  {
    id: 'lokalitet',
    placement: 'map-overlay',
    groups: [['#loc-pinned', '#felt-site-empty-card'], ['.felt-mini-map-controls']],
    fallback: ['#felt-location-map-card'],
  },
  {
    id: 'art',
    groups: [['#art-antall-row']],
    fallback: ['.section-observasjon'],
  },
  {
    id: 'antal',
    groups: [['.felt-cockpit-top']],
    fallback: ['#felt-cockpit-grid'],
  },
  {
    id: 'alder',
    groups: [['#felt-attr-row']],
    fallback: ['#felt-cockpit-grid'],
  },
  {
    id: 'aktivitet',
    groups: [['#felt-activity-block']],
    fallback: ['#felt-cockpit-grid'],
  },
  {
    id: 'bunn',
    groups: [['#felt-bottom-nav']],
  },
];

const HOLE_PAD = 6; // luft rundt opplyst område (px)
const HOLE_RADIUS = 14;
const EDGE = 8; // minste avstand frå skjermkant til boksen
const GAP = 14; // avstand mellom opplyst område og boks
const SIDE_ARROW_GAP = 20; // horisontal plass til pil mellom boks og kartknappar
const TOP_ARROW_GAP = 22; // vertikal plass til pil mellom lokalitetsboks og tekstboks
const MIN_SIDE_CARD_W = 220; // minste breidd for tekstboks ved sida av kartknappane
const MAX_OVERLAY_CARD_W = 330; // maks breidd for tekstboks over kartet
const WATCH_MS = 500; // sjekk for layoutskift medan omvisinga er open
const SVG_NS = 'http://www.w3.org/2000/svg';

let tour = null; // aktiv omvising (null når ho er lukka)
let listenersReady = false;
let autoTimer = null;
let startTimer = null;

// ---------------------------------------------------------------------------
// Lagring
// ---------------------------------------------------------------------------

export function hasCompletedOnboarding() {
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch (e) {
    // localStorage utilgjengeleg (privat modus) – behandle som ikkje sett,
    // men auto-start køyrer då berre éin gong per sidelasting.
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
// Måling
// ---------------------------------------------------------------------------

function isVisible(el) {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const cs = window.getComputedStyle(el);
  return cs.display !== 'none' && cs.visibility !== 'hidden';
}

function unionRect(rects) {
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** Synlege element for ei gruppe selektorar. */
function resolveGroupElements(selectors) {
  const found = [];
  selectors.forEach((sel) => {
    document.querySelectorAll(sel).forEach((el) => {
      if (!found.includes(el) && isVisible(el)) found.push(el);
    });
  });
  return found;
}

/** Finn utskjeringane (viewport-koordinatar) og elementa dei kjem frå. */
function resolveTargets(step) {
  let groups = step.groups.map(resolveGroupElements).filter((els) => els.length > 0);
  if (groups.length === 0 && step.fallback) {
    const els = resolveGroupElements(step.fallback);
    if (els.length > 0) groups = [els];
  }
  return mergeTouching(
    groups.map((els) => ({
      els,
      rect: unionRect(els.map((el) => el.getBoundingClientRect())),
    })),
  );
}

/** Slå saman utskjeringar som overlappar eller ligg tett inntil kvarandre (unngår doble ringar). */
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

function viewportSize() {
  const vv = window.visualViewport;
  return {
    w: Math.round(vv ? vv.width : window.innerWidth),
    h: Math.round(vv ? vv.height : window.innerHeight),
  };
}

function holeFromRect(rect, vw, vh) {
  const left = Math.max(0, rect.left - HOLE_PAD);
  const top = Math.max(0, rect.top - HOLE_PAD);
  const right = Math.min(vw, rect.right + HOLE_PAD);
  const bottom = Math.min(vh, rect.bottom + HOLE_PAD);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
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

/** Hent elementa inn i synsfeltet (alle scrollbare foreldre, begge retningar). */
function scrollElementsIntoView(targets) {
  targets.forEach(({ els }) => {
    try {
      els[0].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
    } catch (e) {
      /* eldre nettlesarar utan options-støtte */
    }
  });
}

/**
 * Når det opplyste området og boksen ikkje får plass på same side, scrollar me
 * nærmaste scrollbare forelder slik at båe får plass. Gir true dersom noko flytta seg.
 */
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
// DOM
// ---------------------------------------------------------------------------

function svgEl(name, attrs) {
  const el = document.createElementNS(SVG_NS, name);
  Object.entries(attrs || {}).forEach(([k, v]) => el.setAttribute(k, String(v)));
  return el;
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
      </div>
      <p class="kt-body" id="kt-body"></p>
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

  root.append(svg, rings, card, arrowsSvg);
  return {
    root,
    svg,
    maskBase,
    holes,
    dim,
    rings,
    card,
    arrowsSvg,
    arrowList,
    scroll: card.querySelector('.kt-scroll'),
    counter: card.querySelector('.kt-counter'),
    title: card.querySelector('.kt-title'),
    body: card.querySelector('.kt-body'),
    skipBtn: card.querySelector('[data-kt="skip"]'),
    prevBtn: card.querySelector('[data-kt="prev"]'),
    nextBtn: card.querySelector('[data-kt="next"]'),
  };
}

function readInsets(root) {
  const cs = window.getComputedStyle(root);
  return {
    top: parseFloat(cs.paddingTop) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
  };
}

// ---------------------------------------------------------------------------
// Utteikning
// ---------------------------------------------------------------------------

function drawSpotlight(targets, vw, vh) {
  const d = tour.dom;
  d.svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  [d.maskBase, d.dim].forEach((r) => {
    r.setAttribute('width', vw);
    r.setAttribute('height', vh);
  });
  d.holes.replaceChildren();
  d.rings.replaceChildren();
  targets.forEach(({ rect }) => {
    const h = holeFromRect(rect, vw, vh);
    d.holes.appendChild(
      svgEl('rect', { x: h.left, y: h.top, width: h.width, height: h.height, rx: HOLE_RADIUS, fill: '#000' }),
    );
    const ring = document.createElement('div');
    ring.className = 'kt-ring';
    ring.style.cssText = `left:${h.left}px;top:${h.top}px;width:${h.width}px;height:${h.height}px;`;
    d.rings.appendChild(ring);
  });
}

function clamp(val, min, max) {
  if (max < min) return min;
  return Math.min(Math.max(val, min), max);
}

function clearArrows() {
  if (!tour) return;
  tour.dom.arrowList.replaceChildren();
}

/**
 * Teiknar tydelege SVG-piler frå tekstboksen til kvart opplyst område.
 * Kvar pil får mørk kontrastkappe, blå linje med pilspiss og festepunkt på bokskanten.
 */
function drawArrows(cardRect, targets, vw, vh) {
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

  targets.forEach(({ rect }) => {
    const h = holeFromRect(rect, vw, vh);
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
      // Målet ligg over boksen: pil rett opp frå overkanten av boksen.
      dir = 'up';
      endX = clamp(hCx, h.left + 16, hRight - 16);
      endY = hBottom + tipGap;
      startX = clamp(endX, cLeft + padCorner, cRight - padCorner);
      startY = cTop;
      const dy = Math.max(16, (startY - endY) * 0.5);
      c1x = startX;
      c1y = startY - dy;
      c2x = endX;
      c2y = endY + dy;
    } else if (h.left >= cRight - 4) {
      // Målet ligg til høgre for boksen: pil ut frå høgre kant mot knappane.
      dir = 'right';
      endX = h.left - tipGap;
      endY = clamp((cCy + hCy) / 2, h.top + 20, hBottom - 20);
      startX = cRight;
      startY = clamp(endY, cTop + padCorner, cBottom - padCorner);
      const dx = Math.max(14, (endX - startX) * 0.5);
      c1x = startX + dx;
      c1y = startY;
      c2x = endX - dx;
      c2y = endY;
    } else if (hRight <= cLeft + 4) {
      // Målet ligg til venstre for boksen (venstrehandsmodus): pil mot venstre.
      dir = 'left';
      endX = hRight + tipGap;
      endY = clamp((cCy + hCy) / 2, h.top + 20, hBottom - 20);
      startX = cLeft;
      startY = clamp(endY, cTop + padCorner, cBottom - padCorner);
      const dx = Math.max(14, (startX - endX) * 0.5);
      c1x = startX - dx;
      c1y = startY;
      c2x = endX + dx;
      c2y = endY;
    } else {
      // Målet ligg under boksen (eller overlappar): pil ned mot målet.
      dir = 'down';
      endX = clamp(hCx, h.left + 16, hRight - 16);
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

function placeMapOverlayCard(targets, vw, vh, minY, maxY) {
  const d = tour.dom;
  const card = d.card;

  const ctrlTarget =
    targets.find((x) => x.els.some((el) => typeof el.matches === 'function' && el.matches('.felt-mini-map-controls'))) ||
    targets[1];
  const locTarget = targets.find((x) => x !== ctrlTarget) || targets[0];

  const locHole = holeFromRect(locTarget.rect, vw, vh);
  const ctrlHole = holeFromRect(ctrlTarget.rect, vw, vh);

  const mapEl = document.querySelector('#felt-location-map-card');
  const mapRect =
    mapEl && isVisible(mapEl)
      ? mapEl.getBoundingClientRect()
      : { left: 0, right: vw, top: locHole.top, bottom: ctrlHole.top + ctrlHole.height };

  const mapLeft = Math.max(0, mapRect.left);
  const mapRight = Math.min(vw, mapRect.right);
  const mapBottom = Math.min(maxY, mapRect.bottom);

  const leftSpace = Math.floor(ctrlHole.left - SIDE_ARROW_GAP - (mapLeft + EDGE));
  const rightSpace = Math.floor(mapRight - EDGE - (ctrlHole.left + ctrlHole.width + SIDE_ARROW_GAP));
  const putLeft = leftSpace >= rightSpace;
  const sideSpace = putLeft ? leftSpace : rightSpace;

  if (sideSpace < MIN_SIDE_CARD_W) {
    return null;
  }

  const overlayW = Math.min(MAX_OVERLAY_CARD_W, sideSpace);
  card.dataset.place = 'map-overlay';
  card.dataset.arrows = 'svg';
  card.style.width = `${overlayW}px`;

  const minTop = Math.max(minY, Math.round(locHole.top + locHole.height + TOP_ARROW_GAP));
  const availTotal = maxY - minTop;
  let measuredH = card.offsetHeight;
  if (measuredH > availTotal && availTotal > 0) {
    const footer = card.querySelector('.kt-footer').offsetHeight;
    d.scroll.style.maxHeight = `${Math.max(72, Math.floor(availTotal - footer - 24))}px`;
    measuredH = card.offsetHeight;
  }

  const finalW = card.offsetWidth || overlayW;
  const finalH = measuredH || 190;

  const mapAvailH = mapBottom - EDGE - minTop;
  let top;
  if (mapAvailH >= finalH) {
    const centered = minTop + Math.round((mapAvailH - finalH) / 2);
    top = clamp(centered, minTop, Math.round(mapBottom - EDGE - finalH));
  } else {
    top = Math.max(minY, Math.min(minTop, Math.round(maxY - finalH)));
  }

  const locCx = locHole.left + locHole.width / 2;
  const idealLeft = Math.round(locCx - finalW / 2);
  let left;
  if (putLeft) {
    const minLeft = Math.round(mapLeft + EDGE);
    const maxLeft = Math.round(ctrlHole.left - SIDE_ARROW_GAP - finalW);
    left = clamp(idealLeft, minLeft, maxLeft);
  } else {
    const minLeft = Math.round(ctrlHole.left + ctrlHole.width + SIDE_ARROW_GAP);
    const maxLeft = Math.round(mapRight - EDGE - finalW);
    left = clamp(idealLeft, minLeft, maxLeft);
  }

  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  drawArrows({ left, top, width: finalW, height: finalH }, [locTarget, ctrlTarget], vw, vh);
  return { cardH: finalH };
}

function placeCard(step, targets, vw, vh) {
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

  if (step.placement === 'map-overlay' && targets.length === 2) {
    const placed = placeMapOverlayCard(targets, vw, vh, minY, maxY);
    if (placed) return placed;
  }

  const cardW = card.offsetWidth;
  const cardH = card.offsetHeight;

  if (targets.length === 0) {
    // Ingen element å lyse opp: sentrert boks utan pil.
    card.dataset.place = 'center';
    card.style.left = `${Math.max(EDGE, Math.round((vw - cardW) / 2))}px`;
    card.style.top = `${Math.max(minY, Math.round((vh - cardH) / 2))}px`;
    return { cardH };
  }

  const u = unionRect(targets.map((x) => x.rect));
  const below = maxY - (u.bottom + HOLE_PAD + GAP);
  const above = u.top - HOLE_PAD - GAP - minY;

  let place;
  if (below >= cardH) place = 'below';
  else if (above >= cardH) place = 'above';
  else place = below >= above ? 'below' : 'above';

  // Får ikkje boksen plass i det heile, krympar me tekstområdet (knappane blir ståande).
  const room = place === 'below' ? below : above;
  if (cardH > room) {
    const footer = card.querySelector('.kt-footer').offsetHeight;
    d.scroll.style.maxHeight = `${Math.max(72, Math.floor(room - footer - 24))}px`;
  }
  const finalH = card.offsetHeight;

  const centerX = (u.left + u.right) / 2;
  const left = Math.min(Math.max(EDGE, Math.round(centerX - cardW / 2)), Math.max(EDGE, vw - cardW - EDGE));
  const top =
    place === 'below'
      ? Math.round(u.bottom + HOLE_PAD + GAP)
      : Math.max(minY, Math.round(u.top - HOLE_PAD - GAP - finalH));

  card.dataset.place = place;
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;

  if (step.placement === 'map-overlay' && targets.length >= 2) {
    // Smal skjerm der boksen fell tilbake under kartet: teikn likevel piler til båe måla.
    card.dataset.arrows = 'svg';
    drawArrows({ left, top, width: cardW || Math.min(360, vw - EDGE * 2), height: finalH || 190 }, targets, vw, vh);
  } else {
    card.style.setProperty('--kt-arrow-x', `${Math.min(Math.max(22, Math.round(centerX - left)), cardW - 22)}px`);
  }
  return { cardH };
}

function layout({ allowScroll = false } = {}) {
  if (!tour) return;
  const step = TOUR_STEPS[tour.index];
  const { w: vw, h: vh } = viewportSize();

  let targets = resolveTargets(step);
  if (allowScroll && targets.length > 0) {
    scrollElementsIntoView(targets);
    targets = resolveTargets(step);
    // Gi boksen plass: opptil to forsøk på å flytte scrollbare foreldre.
    if (step.placement !== 'map-overlay') {
      for (let i = 0; i < 2; i += 1) {
        const cardH = tour.dom.card.offsetHeight;
        const u = unionRect(targets.map((x) => x.rect));
        const insets = readInsets(tour.dom.root);
        const below = vh - EDGE - insets.bottom - (u.bottom + HOLE_PAD + GAP);
        const above = u.top - HOLE_PAD - GAP - EDGE - insets.top;
        if (below >= cardH || above >= cardH) break;
        if (!makeRoomForCard(targets, cardH, vh)) break;
        targets = resolveTargets(step);
      }
    }
  }

  drawSpotlight(targets, vw, vh);
  placeCard(step, targets, vw, vh);
  tour.signature = signature(targets, vw, vh);
}

function signature(targets, vw, vh) {
  return `${vw}x${vh}|${targets
    .map((x) => `${Math.round(x.rect.left)},${Math.round(x.rect.top)},${Math.round(x.rect.width)},${Math.round(x.rect.height)}`)
    .join(';')}`;
}

function showStep(index) {
  const total = TOUR_STEPS.length;
  tour.index = Math.min(Math.max(index, 0), total - 1);
  const step = TOUR_STEPS[tour.index];
  const d = tour.dom;
  const isFirst = tour.index === 0;
  const isLast = tour.index === total - 1;

  d.counter.textContent = `${tour.index + 1}/${total}`;
  d.counter.setAttribute('aria-label', t('tour.step_aria', { n: tour.index + 1, total }));
  d.title.textContent = t(`tour.step.${step.id}.title`);
  d.body.textContent = t(`tour.step.${step.id}.body`);
  d.skipBtn.textContent = t('tour.skip');
  d.prevBtn.textContent = t('tour.prev');
  d.nextBtn.textContent = isLast ? t('tour.done') : t('tour.next');
  d.prevBtn.disabled = isFirst;
  d.skipBtn.hidden = isLast;

  // Restart animasjonen slik at boksen "poppar" for kvart steg.
  d.card.classList.remove('kt-card-in');
  void d.card.offsetWidth;
  d.card.classList.add('kt-card-in');

  layout({ allowScroll: true });
  d.nextBtn.focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// Hendingar
// ---------------------------------------------------------------------------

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
    e.preventDefault();
    e.stopPropagation();
    goNext();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    e.stopPropagation();
    goPrev();
  } else if (e.key === 'Tab') {
    const buttons = Array.from(tour.dom.card.querySelectorAll('button')).filter((b) => !b.disabled && !b.hidden);
    if (buttons.length === 0) return;
    const i = buttons.indexOf(document.activeElement);
    e.preventDefault();
    const nextI = e.shiftKey ? (i <= 0 ? buttons.length - 1 : i - 1) : i === buttons.length - 1 ? 0 : i + 1;
    buttons[nextI].focus();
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
 * @param {{startAt?: number}} [opts]
 */
export function startTour({ startAt = 0 } = {}) {
  if (tour || typeof document === 'undefined' || !document.body) return false;
  window.clearTimeout(startTimer);

  // Unngå at iOS/Android held eit tastatur oppe bak overlegget.
  if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }

  const dom = buildDom();
  tour = {
    index: 0,
    dom,
    signature: '',
    previousFocus: document.activeElement,
    watch: null,
  };
  document.body.appendChild(dom.root);

  dom.skipBtn.addEventListener('click', () => closeTour());
  dom.prevBtn.addEventListener('click', goPrev);
  dom.nextBtn.addEventListener('click', goNext);
  document.addEventListener('keydown', onKeydown, true);
  window.addEventListener('resize', scheduleRelayout);
  window.addEventListener('orientationchange', scheduleRelayout);
  window.addEventListener('scroll', scheduleRelayout, true);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleRelayout);

  // Fangar layoutskift som ikkje gir hendingar (t.d. at kartet eller lista oppdaterer seg).
  tour.watch = window.setInterval(() => {
    if (!tour) return;
    const { w, h } = viewportSize();
    const sig = signature(resolveTargets(TOUR_STEPS[tour.index]), w, h);
    if (sig !== tour.signature) layout();
  }, WATCH_MS);

  showStep(startAt);
  return true;
}

/** Lukk omvisinga. Å lukke (ferdig, hopp over eller Escape) tel alltid som sett. */
export function closeTour() {
  if (!tour) return;
  const { dom, watch, previousFocus } = tour;
  window.clearInterval(watch);
  window.cancelAnimationFrame(relayoutFrame);
  relayoutFrame = 0;
  document.removeEventListener('keydown', onKeydown, true);
  window.removeEventListener('resize', scheduleRelayout);
  window.removeEventListener('orientationchange', scheduleRelayout);
  window.removeEventListener('scroll', scheduleRelayout, true);
  if (window.visualViewport) window.visualViewport.removeEventListener('resize', scheduleRelayout);
  dom.root.remove();
  tour = null;
  markOnboardingDone();
  if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
    try {
      previousFocus.focus({ preventScroll: true });
    } catch (e) {
      /* ignorer */
    }
  }
}

// ---------------------------------------------------------------------------
// Oppstart
// ---------------------------------------------------------------------------

/** Blokkerer noko anna sida no (splash, ark, dialog)? Då ventar me. */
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

/** Køyr `fn` så snart sida er klar og ledig. Gir opp etter `timeoutMs`. */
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
 * @param {{autoStart?: boolean}} [opts]
 */
export function initOnboardingTour({ autoStart = true } = {}) {
  if (typeof document === 'undefined') return;

  if (!listenersReady) {
    listenersReady = true;
    document.addEventListener(TOUR_START_EVENT, () => {
      // Menyarket lukkar seg med ein animasjon; vent til det er vekke.
      window.clearTimeout(startTimer);
      startTimer = window.setTimeout(() => {
        whenIdle(() => startTour(), { timeoutMs: 5000, stableChecks: 1 });
      }, 150);
    });
  }

  if (autoStart && !isJsdom() && !hasCompletedOnboarding()) {
    whenIdle(() => {
      if (hasCompletedOnboarding()) return;
      markOnboardingDone();
      startTour();
    });
  }
}
