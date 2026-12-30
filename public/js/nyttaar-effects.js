/**
 * Nyttårskryss visuelle og auditive effektar + rullande toppbanner for Kryss.
 *
 * Tilpassa einhands mobilbruk i Kryss:
 * - Canvas-effektar (bombe, rakett, konfetti) brukar pointer-events: none så dei
 *   aldri blokkerer tommeltastaturet eller botnmenyen, og kan avbrytast med eitt trykk.
 * - Toppbanneret (`#nyttaar-push-ticker`) set `body.nyttaar-ticker-visible` slik at
 *   headeren og trykkflatene i Kryss ikkje vert blokkerte.
 * - Respekterer `prefers-reduced-motion`, stansar flamme-rAF i bakgrunnen (0 % CPU),
 *   og lukkar AudioContext etter avspeling (hindrar iOS/iPadOS maskinvaresus).
 */

import { celebrateConfetti } from './celebrate.js';
import { speciesDisplayName, ventPaaArtsnavn } from './storage.js';
import { getSpeciesMeta } from './species_offline.js';
import { t, getLanguage } from './i18n.js';

const CELEBRATED_STORAGE_KEY = 'nyttaar_celebrated_species_v1';

function readCelebrationLevel() {
  try {
    const raw = localStorage.getItem('nyttaar_celebration_level_v1');
    if (raw !== null && raw !== '') {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 10) return n;
    }
  } catch {
    // Ignorer
  }
  return 5;
}

function readBoolEffectSetting(key, defaultVal) {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return raw === 'true';
  } catch {
    // Ignorer
  }
  return defaultVal;
}

const celebratedKeys = new Set();
let celebratedLoaded = false;

function ensureCelebratedKeysLoaded() {
  if (celebratedLoaded) return;
  celebratedLoaded = true;
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(CELEBRATED_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const k of parsed) {
        if (typeof k === 'string' && k) celebratedKeys.add(k);
      }
    }
  } catch {
    // Ignorer
  }
}

function persistCelebratedKeys() {
  try {
    if (typeof localStorage === 'undefined') return;
    const arr = Array.from(celebratedKeys).slice(-500);
    localStorage.setItem(CELEBRATED_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // Ignorer
  }
}

export function hasCelebratedKey(key) {
  if (!key) return false;
  ensureCelebratedKeysLoaded();
  return celebratedKeys.has(key);
}

export function markCelebratedKey(key) {
  if (!key) return;
  ensureCelebratedKeysLoaded();
  celebratedKeys.add(key);
  persistCelebratedKeys();
}

export function unmarkCelebratedKey(key) {
  if (!key) return;
  ensureCelebratedKeysLoaded();
  celebratedKeys.delete(key);
  persistCelebratedKeys();
}

export function resetCelebratedKeysForTests() {
  celebratedKeys.clear();
  celebratedLoaded = false;
  enrichedNameCache.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CELEBRATED_STORAGE_KEY);
    }
  } catch {
    // Ignorer
  }
  dismissPushCelebrationTicker();
  stopCurrentAnimation();
}

// =========================================================================
// Rullande toppbanner / ticker for nye funn i eigen region
// =========================================================================

let tickerEl = null;
let tickerTimer = null;
let activeTickerEvents = [];
let tickerRegion = '';
let tickerLangListenerBound = false;
const enrichedNameCache = new Map();

function getEventIcon(type) {
  if (type === 'bombe') return '💣';
  if (type === 'rakett') return '🚀';
  return '🎉';
}

export function pickHighestEffectType(events) {
  if (!Array.isArray(events) || events.length === 0) return 'konfetti';
  if (events.some((ev) => ev && ev.type === 'bombe')) return 'bombe';
  if (events.some((ev) => ev && ev.type === 'rakett')) return 'rakett';
  return events[events.length - 1]?.type || 'konfetti';
}

function getRawEventNames(ev) {
  const rawNob = String(
    ev.species_name || ev.norwegianName || ev.taxonName || ev.nameNob || ev.norwegian || ev.name || '',
  ).trim();
  const rawNno = String(
    ev.nynorskName || ev.nynorsk_name || ev.nameNno || ev.nynorsk || '',
  ).trim();
  const rawEng = String(
    ev.nameEng || ev.english_name || ev.englishName || '',
  ).trim();
  const rawSci = String(
    ev.scientific_name || ev.scientificName || ev.latinName || ev.latin || '',
  ).trim();
  return { rawNob, rawNno, rawEng, rawSci };
}

function getEventCacheKey(ev) {
  if (!ev || typeof ev !== 'object') return '';
  const { rawNob, rawSci } = getRawEventNames(ev);
  const id = ev.species_id || ev.taxonId || ev.id || '';
  if (id) return `id:${id}`;
  if (rawSci) return `sci:${rawSci.toLowerCase()}`;
  if (rawNob) return `nob:${rawNob.toLowerCase()}`;
  return '';
}

function getTickerEventDedupKey(ev, resolvedRegion) {
  const { rawNob, rawNno, rawSci } = getRawEventNames(ev);
  const id = ev.species_id || ev.taxonId || ev.id || rawSci.toLowerCase() || rawNob.toLowerCase() || rawNno.toLowerCase();
  return `${id}:${ev.region || resolvedRegion}`;
}

export function formatPushEventSpeciesName(ev) {
  if (!ev || typeof ev !== 'object') return 'Ny art';
  const { rawNob, rawNno, rawEng, rawSci } = getRawEventNames(ev);
  const cacheKey = getEventCacheKey(ev);
  const cached = cacheKey ? enrichedNameCache.get(cacheKey) : null;
  const effectiveNob = rawNob || cached?.nameNob || '';
  const cleanNno = (rawNno && rawNno.toLowerCase() !== effectiveNob.toLowerCase())
    ? rawNno
    : (cached?.nameNno || undefined);
  const effectiveEng = rawEng || cached?.nameEng || undefined;

  try {
    return speciesDisplayName({
      taxonId: ev.species_id || ev.taxonId || ev.id,
      taxonName: effectiveNob,
      nameNob: effectiveNob,
      norwegian: effectiveNob,
      nameNno: cleanNno,
      nynorsk: cleanNno,
      nameEng: effectiveEng,
      scientificName: rawSci,
    }) || effectiveNob || cleanNno || 'Ny art';
  } catch {
    return effectiveNob || cleanNno || 'Ny art';
  }
}

function renderActiveTickerContent() {
  if (!tickerEl || activeTickerEvents.length === 0) return '';
  const viewportEl = tickerEl.querySelector('.nyttaar-push-ticker-viewport');
  const textEl = tickerEl.querySelector('#nyttaar-push-ticker-text');
  const closeBtn = tickerEl.querySelector('.nyttaar-push-ticker-close');

  if (viewportEl) {
    viewportEl.setAttribute('aria-label', t('nyttaar.open_dashboard_aria'));
  }
  if (closeBtn) {
    closeBtn.setAttribute('aria-label', t('nyttaar.close_ticker_aria'));
    closeBtn.title = t('nyttaar.close');
  }

  const highestType = pickHighestEffectType(activeTickerEvents);
  const topIcon = getEventIcon(highestType);
  const itemParts = activeTickerEvents.map((ev) => {
    const spName = formatPushEventSpeciesName(ev);
    const muni = String(ev.municipality || '').trim();
    const evIcon = getEventIcon(ev.type);
    const spText = muni ? `${spName} (${muni})` : spName;
    return activeTickerEvents.length > 1 ? `${evIcon} ${spText}` : spText;
  });

  const regionLabel = tickerRegion ? ` for ${tickerRegion}` : '';
  const message = activeTickerEvents.length === 1
    ? t('nyttaar.ticker.single', { topIcon, regionLabel, item: itemParts[0] })
    : t('nyttaar.ticker.multiple', { topIcon, regionLabel, itemsStr: itemParts.join('  ·  ') });

  if (textEl) {
    textEl.textContent = message;
  }
  return message;
}

function bindTickerLanguageListener() {
  if (tickerLangListenerBound || typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
    return;
  }
  tickerLangListenerBound = true;
  document.addEventListener('i18n:language-changed', () => {
    if (!tickerEl || tickerEl.style.display === 'none' || activeTickerEvents.length === 0) return;
    renderActiveTickerContent();
    enrichTickerEvents(activeTickerEvents);
  });
}

function enrichTickerEvents(events) {
  if (!Array.isArray(events) || events.length === 0) return;
  const lang = getLanguage();
  if (lang === 'en') {
    ventPaaArtsnavn().then(() => {
      if (tickerEl && tickerEl.style.display !== 'none' && activeTickerEvents.length > 0) {
        renderActiveTickerContent();
      }
    }).catch(() => {});
    return;
  }
  if (lang !== 'nn') return;

  const missing = events.filter((ev) => {
    if (!ev || typeof ev !== 'object') return false;
    const { rawNob, rawNno, rawSci } = getRawEventNames(ev);
    if (!rawNob && !rawSci) return false;
    if (rawNno && rawNno.toLowerCase() !== rawNob.toLowerCase()) return false;
    const key = getEventCacheKey(ev);
    return !(key && enrichedNameCache.has(key));
  });
  if (missing.length === 0) return;

  Promise.all(missing.map(async (ev) => {
    const { rawNob, rawSci } = getRawEventNames(ev);
    const key = getEventCacheKey(ev);
    try {
      const meta = await getSpeciesMeta(rawSci, rawNob);
      if (!key) return false;
      const nameNno = meta?.nameNno || meta?.nynorsk || null;
      const nameNob = meta?.nameNob || rawNob || null;
      enrichedNameCache.set(key, { nameNob, nameNno });
      return Boolean(nameNno && nameNno.toLowerCase() !== (nameNob || '').toLowerCase());
    } catch {
      return false;
    }
  })).then((results) => {
    if (results.some(Boolean) && tickerEl && tickerEl.style.display !== 'none' && activeTickerEvents.length > 0) {
      renderActiveTickerContent();
    }
  }).catch(() => {});
}

export function dismissPushCelebrationTicker() {
  if (tickerTimer) {
    clearTimeout(tickerTimer);
    tickerTimer = null;
  }
  activeTickerEvents = [];
  tickerRegion = '';
  if (typeof document !== 'undefined') {
    const el = tickerEl || document.getElementById('nyttaar-push-ticker');
    if (el) {
      el.style.display = 'none';
    }
    if (document.body) {
      document.body.classList.remove('nyttaar-ticker-visible');
    }
  }
}

/**
 * Viser eller utvidar toppbanneret med nye funn i eigen region.
 * Aktivt på tvers av alle sider i Kryss, utan å dekka over header-knappane.
 */
export function showPushCelebrationTicker(events, region = '') {
  if (typeof document === 'undefined' || !document.body || !Array.isArray(events) || events.length === 0) return;

  bindTickerLanguageListener();

  const resolvedRegion = String(region || events[0]?.region || '').trim();
  if (resolvedRegion && tickerRegion && resolvedRegion !== tickerRegion) {
    activeTickerEvents = [];
  }
  if (resolvedRegion) {
    tickerRegion = resolvedRegion;
  }

  for (const ev of events) {
    if (!ev) continue;
    const itemId = getTickerEventDedupKey(ev, resolvedRegion);
    const exists = activeTickerEvents.some(
      (existing) => getTickerEventDedupKey(existing, resolvedRegion) === itemId,
    );
    if (!exists) {
      activeTickerEvents.push(ev);
    }
  }

  if (activeTickerEvents.length === 0) return;

  if (!tickerEl || !tickerEl.isConnected) {
    tickerEl = document.getElementById('nyttaar-push-ticker');
    if (!tickerEl) {
      tickerEl = document.createElement('div');
      tickerEl.id = 'nyttaar-push-ticker';
      tickerEl.className = 'nyttaar-push-ticker';
      tickerEl.setAttribute('role', 'status');
      tickerEl.setAttribute('aria-live', 'polite');

      const viewport = document.createElement('button');
      viewport.type = 'button';
      viewport.className = 'nyttaar-push-ticker-viewport';
      viewport.setAttribute('aria-label', t('nyttaar.open_dashboard_aria'));
      viewport.addEventListener('click', () => {
        if (typeof window !== 'undefined' && window.nyttaar && typeof window.nyttaar.openDashboard === 'function') {
          window.nyttaar.openDashboard();
        }
      });

      const track = document.createElement('div');
      track.className = 'nyttaar-push-ticker-track';

      const textSpan = document.createElement('span');
      textSpan.className = 'nyttaar-push-ticker-text';
      textSpan.id = 'nyttaar-push-ticker-text';

      track.appendChild(textSpan);
      viewport.appendChild(track);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'nyttaar-push-ticker-close';
      closeBtn.setAttribute('aria-label', t('nyttaar.close_ticker_aria'));
      closeBtn.title = t('nyttaar.close');
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dismissPushCelebrationTicker();
      });

      tickerEl.appendChild(viewport);
      tickerEl.appendChild(closeBtn);
      document.body.appendChild(tickerEl);
    }
  }

  const viewportEl = tickerEl.querySelector('.nyttaar-push-ticker-viewport');
  const trackEl = tickerEl.querySelector('.nyttaar-push-ticker-track');
  const textEl = tickerEl.querySelector('#nyttaar-push-ticker-text');

  const message = renderActiveTickerContent();

  tickerEl.style.display = 'flex';
  document.body.classList.add('nyttaar-ticker-visible');

  enrichTickerEvents(activeTickerEvents);

  let durationSec = 14;
  const restartMarquee = () => {
    if (prefersReducedMotion() || !viewportEl || !trackEl || !textEl) return;
    const vpWidth = viewportEl.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 360) || 360;
    const txtWidth = textEl.scrollWidth || textEl.offsetWidth || message.length * 9;
    const totalDist = vpWidth + txtWidth;
    durationSec = Math.max(9, Math.min(26, totalDist / 78));
    trackEl.style.animation = 'none';
    void trackEl.offsetWidth;
    trackEl.style.animation = '';
    trackEl.style.animationDuration = `${durationSec.toFixed(2)}s`;
  };

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(restartMarquee);
  } else {
    restartMarquee();
  }

  if (tickerTimer) clearTimeout(tickerTimer);
  tickerTimer = setTimeout(dismissPushCelebrationTicker, Math.max(15000, Math.round(durationSec * 1000 * 1.4)));
}

// =========================================================================
// Lydsyntese (Web Audio API) og fullskjerm Canvas-animasjonar
// =========================================================================

let audioCtx = null;
let audioCloseTimer = null;
let animationId = null;
let canvas = null;
let ctx = null;
let activeEffectPriority = 0;
let activeEffectUntilMs = 0;

function scheduleAudioContextCleanup() {
  if (audioCloseTimer) {
    clearTimeout(audioCloseTimer);
  }
  audioCloseTimer = setTimeout(() => {
    if (audioCtx) {
      const ctxToClose = audioCtx;
      audioCtx = null;
      try {
        if (ctxToClose.state !== 'closed') {
          ctxToClose.close().catch(() => {});
        }
      } catch {
        // Ignorer
      }
    }
    audioCloseTimer = null;
  }, 1200);
}

function getAudioContext() {
  if (audioCloseTimer) {
    clearTimeout(audioCloseTimer);
    audioCloseTimer = null;
  }
  if (!audioCtx || audioCtx.state === 'closed') {
    const AudioContextClass = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playBirdChirp() {
  try {
    const soundEnabled = localStorage.getItem('nyttaar_sound_enabled_v1') !== 'false';
    if (!soundEnabled) return;

    const actx = getAudioContext();
    if (!actx) return;

    const now = actx.currentTime;

    const osc1 = actx.createOscillator();
    const gain1 = actx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(2400, now);
    osc1.frequency.exponentialRampToValueAtTime(2900, now + 0.08);
    gain1.gain.setValueAtTime(0, now);
    gain1.gain.linearRampToValueAtTime(0.2, now + 0.02);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc1.connect(gain1);
    gain1.connect(actx.destination);
    osc1.start(now);
    osc1.stop(now + 0.08);

    const osc2 = actx.createOscillator();
    const gain2 = actx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(2700, now + 0.09);
    osc2.frequency.exponentialRampToValueAtTime(3400, now + 0.18);
    gain2.gain.setValueAtTime(0, now + 0.09);
    gain2.gain.linearRampToValueAtTime(0.25, now + 0.11);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc2.connect(gain2);
    gain2.connect(actx.destination);
    osc2.start(now + 0.09);
    osc2.stop(now + 0.18);
    scheduleAudioContextCleanup();
  } catch {
    // Stille toleranse ved lydblokkering
  }
}

export function playBombExplosion() {
  try {
    const soundEnabled = localStorage.getItem('nyttaar_sound_enabled_v1') !== 'false';
    if (!soundEnabled) return;
    const actx = getAudioContext();
    if (!actx) return;
    const now = actx.currentTime;

    const osc = actx.createOscillator();
    const gain = actx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.45);
    gain.gain.setValueAtTime(0.4, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc.connect(gain);
    gain.connect(actx.destination);
    osc.start(now);
    osc.stop(now + 0.5);
    scheduleAudioContextCleanup();
  } catch {
    // Stille toleranse
  }
}

export function playRocketExplosion() {
  try {
    const soundEnabled = localStorage.getItem('nyttaar_sound_enabled_v1') !== 'false';
    if (!soundEnabled) return;
    const actx = getAudioContext();
    if (!actx) return;
    const now = actx.currentTime;

    const osc = actx.createOscillator();
    const gain = actx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(35, now + 0.4);
    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(gain);
    gain.connect(actx.destination);
    osc.start(now);
    osc.stop(now + 0.45);
    scheduleAudioContextCleanup();
  } catch {
    // Stille toleranse
  }
}

function ensureCanvas() {
  if (!canvas || !canvas.isConnected) {
    canvas = document.getElementById('nyttaar-effects-canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'nyttaar-effects-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(canvas);
    }
    ctx = canvas.getContext('2d');
  }

  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.style.display = 'block';
  return { canvas, ctx };
}

export function stopCurrentAnimation() {
  activeEffectPriority = 0;
  activeEffectUntilMs = 0;
  if (animationId) {
    cancelAnimationFrame(animationId);
    animationId = null;
  }
  if (canvas) {
    canvas.style.display = 'none';
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function spawnNyttaarBanner(text, icon = '🎉') {
  try {
    const oldBanners = document.querySelectorAll('.rarity-celebration-banner, .nyttaar-celebration-banner');
    oldBanners.forEach((el) => el.remove());

    const banner = document.createElement('div');
    banner.className = 'rarity-celebration-banner nyttaar-celebration-banner';
    banner.setAttribute('aria-hidden', 'true');
    banner.textContent = `${icon} ${text}!`;
    document.body.appendChild(banner);
    setTimeout(() => banner.remove(), 3200);
  } catch {
    // Ignorer
  }
}

/**
 * 1. Konfetti for ny art i eigen region.
 */
export function triggerConfetti(options = {}) {
  const { speciesName = '' } = options;
  if (prefersReducedMotion()) {
    spawnNyttaarBanner(
      speciesName ? t('nyttaar.banner.confetti', { sp: speciesName }) : t('nyttaar.banner.confetti_empty'),
      '🎉',
    );
    return;
  }
  stopCurrentAnimation();
  celebrateConfetti();
}

/**
 * 2. Bombe for ny art i konkurransen si historie (utanfor 175-lista).
 */
export function triggerBomb(options = {}) {
  const { speciesName = '' } = options;
  if (prefersReducedMotion()) {
    playBombExplosion();
    spawnNyttaarBanner(
      speciesName ? t('nyttaar.banner.bomb', { sp: speciesName }) : t('nyttaar.banner.bomb_empty'),
      '💣',
    );
    return;
  }
  const { canvas: c, ctx: g } = ensureCanvas();
  stopCurrentAnimation();
  if (!g) return;
  c.style.display = 'block';

  const startTime = performance.now();
  const VIBRATE_DURATION = 2000;
  let exploded = false;
  const particles = [];
  const sparks = [];
  let shockwaveRadius = 15;
  let shockwaveAlpha = 0.95;
  let flashAlpha = 0;

  try {
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([40, 100, 50, 80, 60, 60, 80, 40, 150]);
    }
  } catch {
    // Ignorer
  }

  function render(now) {
    const elapsed = now - startTime;
    g.clearRect(0, 0, c.width, c.height);

    const cx = c.width / 2;
    const cy = c.height / 2;

    if (elapsed < VIBRATE_DURATION) {
      const p = Math.min(1, Math.max(0, elapsed / VIBRATE_DURATION));
      const freq = 12 + 65 * Math.pow(p, 2.2);
      const amp = 2 + 12 * Math.pow(p, 1.8);
      const angle = elapsed * 0.001 * freq * Math.PI * 2;
      const shakeX = Math.sin(angle) * amp + (Math.random() - 0.5) * amp * 0.8;
      const shakeY = Math.cos(angle * 1.1) * amp * 0.7 + (Math.random() - 0.5) * amp * 0.8;
      const shakeRot = Math.sin(angle * 0.7) * (0.04 + 0.18 * Math.pow(p, 2));

      const baseRadius = Math.max(44, Math.min(65, Math.min(c.width, c.height) * 0.13));
      const scale = 1 + 0.08 * Math.pow(p, 2) * Math.sin(elapsed * 0.03);

      g.save();
      g.translate(cx + shakeX, cy + shakeY);
      g.rotate(shakeRot);
      g.scale(scale, scale);

      const r = baseRadius;

      if (p > 0.35) {
        g.save();
        g.beginPath();
        g.arc(0, 0, r + 18 * p, 0, Math.PI * 2);
        g.fillStyle = `rgba(239, 68, 68, ${0.15 + 0.35 * Math.sin(elapsed * 0.04) * p})`;
        g.fill();
        g.restore();
      }

      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      const grad = g.createRadialGradient(-r * 0.35, -r * 0.35, r * 0.1, 0, 0, r);
      if (p < 0.6) {
        grad.addColorStop(0, '#4b5563');
        grad.addColorStop(0.55, '#1f2937');
        grad.addColorStop(1, '#0b0f19');
      } else {
        const redMix = (p - 0.6) / 0.4;
        grad.addColorStop(0, '#f87171');
        grad.addColorStop(0.5, redMix > 0.5 ? '#b91c1c' : '#374151');
        grad.addColorStop(1, '#180303');
      }
      g.fillStyle = grad;
      g.fill();

      g.save();
      g.beginPath();
      g.ellipse(-r * 0.35, -r * 0.35, r * 0.28, r * 0.16, -Math.PI / 4, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255, 255, 255, 0.45)';
      g.fill();
      g.restore();

      g.fillStyle = '#6b7280';
      g.fillRect(-r * 0.2, -r - r * 0.16, r * 0.4, r * 0.18);

      const fuseProgress = 1 - p;
      const fuseLength = (r * 0.65) * fuseProgress;
      const fuseStartX = 0;
      const fuseStartY = -r - r * 0.16;
      const fuseEndX = fuseLength * 0.75;
      const fuseEndY = fuseStartY - fuseLength;

      if (fuseLength > 2) {
        g.beginPath();
        g.moveTo(fuseStartX, fuseStartY);
        g.quadraticCurveTo(fuseLength * 0.3, fuseStartY - fuseLength * 0.8, fuseEndX, fuseEndY);
        g.strokeStyle = '#d97706';
        g.lineWidth = 4;
        g.stroke();

        g.beginPath();
        g.arc(fuseEndX, fuseEndY, 4 + Math.random() * 3, 0, Math.PI * 2);
        g.fillStyle = Math.random() > 0.3 ? '#fef08a' : '#f97316';
        g.fill();

        if (Math.random() > 0.35) {
          sparks.push({
            x: cx + shakeX + fuseEndX,
            y: cy + shakeY + fuseEndY,
            vx: (Math.random() - 0.5) * 6,
            vy: (Math.random() - 0.8) * 6,
            life: 1,
            decay: 0.05 + Math.random() * 0.04,
            color: Math.random() > 0.5 ? '#fde047' : '#ea580c',
          });
        }
      }

      g.restore();

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.life -= s.decay;
        if (s.life <= 0) {
          sparks.splice(i, 1);
        } else {
          g.save();
          g.globalAlpha = Math.max(0, s.life);
          g.beginPath();
          g.arc(s.x, s.y, 2.5 * s.life, 0, Math.PI * 2);
          g.fillStyle = s.color;
          g.fill();
          g.restore();
        }
      }

      animationId = requestAnimationFrame(render);
    } else {
      if (!exploded) {
        exploded = true;
        flashAlpha = 0.85;
        playBombExplosion();
        try {
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([180, 60, 120]);
          }
        } catch {
          // Ignorer
        }

        const count = 120;
        const colors = ['#ffffff', '#fef08a', '#facc15', '#f97316', '#ef4444', '#b91c1c', '#6b7280'];
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = Math.random() * 16 + 3;
          particles.push({
            x: cx,
            y: cy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            radius: Math.random() * 6 + 3,
            color: colors[Math.floor(Math.random() * colors.length)],
            life: 1,
            decay: Math.random() * 0.02 + 0.012,
            gravity: 0.12,
          });
        }
      }

      if (flashAlpha > 0) {
        g.fillStyle = `rgba(255, 247, 237, ${flashAlpha})`;
        g.fillRect(0, 0, c.width, c.height);
        flashAlpha -= 0.06;
      }

      if (shockwaveAlpha > 0) {
        g.save();
        g.beginPath();
        g.arc(cx, cy, shockwaveRadius, 0, Math.PI * 2);
        g.strokeStyle = `rgba(239, 68, 68, ${shockwaveAlpha})`;
        g.lineWidth = Math.max(2, 6 * (1 - shockwaveRadius / (c.width || 400)));
        g.stroke();

        g.beginPath();
        g.arc(cx, cy, shockwaveRadius * 0.65, 0, Math.PI * 2);
        g.strokeStyle = `rgba(249, 115, 22, ${shockwaveAlpha * 0.8})`;
        g.lineWidth = 3;
        g.stroke();
        g.restore();

        shockwaveRadius += 14;
        shockwaveAlpha -= 0.028;
      }

      let alive = false;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.vx *= 0.95;
        p.vy *= 0.95;
        p.life -= p.decay;

        if (p.life > 0) {
          alive = true;
          g.save();
          g.globalAlpha = Math.max(0, p.life);
          g.beginPath();
          g.arc(p.x, p.y, p.radius * p.life, 0, Math.PI * 2);
          g.fillStyle = p.color;
          g.fill();
          g.restore();
        }
      }

      if (alive || shockwaveAlpha > 0 || flashAlpha > 0) {
        animationId = requestAnimationFrame(render);
      } else {
        stopCurrentAnimation();
      }
    }
  }

  animationId = requestAnimationFrame(render);
}

/**
 * 3. Rakett for ny art for sesongen i Hordaland.
 */
export function triggerRocket(options = {}) {
  const { blurKeyboard = false, speciesName = '' } = options;
  if (prefersReducedMotion()) {
    playRocketExplosion();
    spawnNyttaarBanner(
      speciesName ? t('nyttaar.banner.rocket', { sp: speciesName }) : t('nyttaar.banner.rocket_empty'),
      '🚀',
    );
    return;
  }
  const { canvas: c, ctx: g } = ensureCanvas();
  stopCurrentAnimation();
  if (!g) return;
  c.style.display = 'block';

  if (blurKeyboard) {
    try {
      if (typeof document !== 'undefined' && document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    } catch {
      // Ignorer
    }
  }

  const targetX = Math.max(20, c.width - 24);
  const targetY = 24;
  let remainingDist = (targetX + 80) * Math.SQRT2;
  let speed = 10;
  let exploded = false;

  const trailSparks = [];
  const smokePuffs = [];
  const explosionParticles = [];
  let shockwaveRadius = 12;
  let shockwaveAlpha = 0;
  let flashAlpha = 0;

  function render() {
    g.clearRect(0, 0, c.width, c.height);

    if (!exploded) {
      speed += 0.35;
      remainingDist -= speed;

      const curX = targetX - remainingDist * Math.SQRT1_2;
      const curY = targetY + remainingDist * Math.SQRT1_2;
      const tailX = curX - 22;
      const tailY = curY + 22;

      for (let i = 0; i < 4; i++) {
        trailSparks.push({
          x: tailX + (Math.random() - 0.5) * 8,
          y: tailY + (Math.random() - 0.5) * 8,
          vx: -Math.SQRT1_2 * (Math.random() * 6 + 4) + (Math.random() - 0.5) * 4,
          vy: Math.SQRT1_2 * (Math.random() * 6 + 4) + (Math.random() - 0.5) * 4,
          radius: Math.random() * 3.5 + 2,
          life: 1,
          decay: Math.random() * 0.04 + 0.03,
          color: Math.random() > 0.4 ? '#facc15' : (Math.random() > 0.5 ? '#f97316' : '#ef4444'),
        });
      }

      if (Math.random() > 0.35) {
        smokePuffs.push({
          x: tailX + (Math.random() - 0.5) * 6,
          y: tailY + (Math.random() - 0.5) * 6,
          vx: -Math.SQRT1_2 * 2 + (Math.random() - 0.5) * 2,
          vy: Math.SQRT1_2 * 2 + (Math.random() - 0.5) * 2,
          radius: Math.random() * 6 + 5,
          growth: 0.35,
          life: 0.6,
          decay: 0.02,
          color: 'rgba(210, 220, 235, 0.4)',
        });
      }

      g.save();
      g.font = '64px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('🚀', curX, curY);
      g.restore();

      if (remainingDist <= 0) {
        exploded = true;
        playRocketExplosion();
        try {
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([120, 50, 100]);
          }
        } catch {
          // Ignorer
        }

        flashAlpha = 0.85;
        shockwaveAlpha = 0.95;

        const fireworkColors = [
          '#ffffff', '#fef08a', '#facc15', '#f97316', '#ef4444',
          '#ec4899', '#a855f7', '#3b82f6', '#38bdf8', '#10b981',
        ];
        for (let i = 0; i < 100; i++) {
          const angle = Math.random() * Math.PI * 2;
          const spd = Math.random() * 16 + 2;
          explosionParticles.push({
            x: targetX,
            y: targetY,
            vx: Math.cos(angle) * spd,
            vy: Math.sin(angle) * spd,
            radius: Math.random() * 5 + 2,
            color: fireworkColors[Math.floor(Math.random() * fireworkColors.length)],
            life: 1,
            decay: Math.random() * 0.016 + 0.01,
            gravity: 0.16,
            sparkle: Math.random() > 0.4,
          });
        }
      }
    }

    for (let i = smokePuffs.length - 1; i >= 0; i--) {
      const sp = smokePuffs[i];
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.radius += sp.growth;
      sp.life -= sp.decay;
      if (sp.life <= 0) {
        smokePuffs.splice(i, 1);
      } else {
        g.save();
        g.globalAlpha = Math.max(0, sp.life);
        g.fillStyle = sp.color;
        g.beginPath();
        g.arc(sp.x, sp.y, sp.radius, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }

    for (let i = trailSparks.length - 1; i >= 0; i--) {
      const s = trailSparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.life -= s.decay;
      if (s.life <= 0) {
        trailSparks.splice(i, 1);
      } else {
        g.save();
        g.globalAlpha = Math.max(0, s.life);
        g.fillStyle = s.color;
        g.beginPath();
        g.arc(s.x, s.y, s.radius * s.life, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }

    if (exploded) {
      if (flashAlpha > 0) {
        g.save();
        const flashGrad = g.createRadialGradient(targetX, targetY, 0, targetX, targetY, 320);
        flashGrad.addColorStop(0, `rgba(255, 255, 255, ${flashAlpha})`);
        flashGrad.addColorStop(0.35, `rgba(254, 240, 138, ${flashAlpha * 0.7})`);
        flashGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        g.fillStyle = flashGrad;
        g.fillRect(0, 0, c.width, c.height);
        g.restore();
        flashAlpha -= 0.05;
      }

      if (shockwaveAlpha > 0) {
        g.save();
        g.beginPath();
        g.arc(targetX, targetY, shockwaveRadius, 0, Math.PI * 2);
        g.strokeStyle = `rgba(249, 115, 22, ${shockwaveAlpha})`;
        g.lineWidth = Math.max(2, 6 * (1 - shockwaveRadius / 350));
        g.stroke();

        g.beginPath();
        g.arc(targetX, targetY, shockwaveRadius * 0.7, 0, Math.PI * 2);
        g.strokeStyle = `rgba(254, 240, 138, ${shockwaveAlpha * 0.8})`;
        g.lineWidth = 3;
        g.stroke();
        g.restore();

        shockwaveRadius += 12;
        shockwaveAlpha -= 0.035;
      }

      for (let i = explosionParticles.length - 1; i >= 0; i--) {
        const p = explosionParticles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.life -= p.decay;

        if (p.life <= 0) {
          explosionParticles.splice(i, 1);
        } else {
          g.save();
          let alpha = Math.max(0, p.life);
          if (p.sparkle && Math.random() > 0.3) {
            alpha *= 0.6 + Math.random() * 0.4;
          }
          g.globalAlpha = alpha;
          g.beginPath();
          g.arc(p.x, p.y, p.radius * p.life, 0, Math.PI * 2);
          g.fillStyle = p.color;
          g.fill();
          g.restore();
        }
      }
    }

    const hasSparks = trailSparks.length > 0 || smokePuffs.length > 0;
    const hasExplosion = explosionParticles.length > 0 || shockwaveAlpha > 0 || flashAlpha > 0;

    if (!exploded || hasSparks || hasExplosion) {
      animationId = requestAnimationFrame(render);
    } else {
      stopCurrentAnimation();
    }
  }

  animationId = requestAnimationFrame(render);
}

export function triggerNyttaarEffect(eventType, options = {}) {
  const { blurKeyboard = false, respectActivePriority = false, speciesName = '' } = options;
  const prio = eventType === 'bombe' ? 3 : (eventType === 'rakett' ? 2 : 1);
  const now = Date.now();
  if (respectActivePriority && now < activeEffectUntilMs && prio <= activeEffectPriority) {
    return;
  }

  if (eventType === 'bombe' || eventType === 'rakett') {
    try {
      const oldCelebrations = document.querySelectorAll('.rarity-celebration, .rarity-celebration-banner');
      oldCelebrations.forEach((el) => el.remove());
    } catch {
      // Ignorer
    }
  }

  if (blurKeyboard) {
    try {
      if (typeof document !== 'undefined' && document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    } catch {
      // Ignorer
    }
  }

  playBirdChirp();
  if (eventType === 'bombe') {
    triggerBomb({ speciesName });
    activeEffectPriority = 3;
    activeEffectUntilMs = now + 3800;
  } else if (eventType === 'rakett') {
    triggerRocket({ blurKeyboard, speciesName });
    activeEffectPriority = 2;
    activeEffectUntilMs = now + 2800;
  } else {
    triggerConfetti({ speciesName });
    activeEffectPriority = 1;
    activeEffectUntilMs = now + 2500;
  }
}

// =========================================================================
// Levande flammekant under headeren og rundt stillingspilla
// =========================================================================

let headerFlameCanvas = null;
let headerFlameCtx = null;
let headerFlameActive = false;
let headerFlameAnimId = null;
let headerFlameTongues = [];
let headerFlameSparks = [];
let headerFlameLastW = 0;
let headerFlameLastFrameTs = 0;

function getHeaderFlameLevel() {
  try {
    const stored = localStorage.getItem('nyttaar_fire_amount_v1');
    if (stored !== null && stored !== '') {
      const raw = Number(stored);
      if (Number.isFinite(raw) && raw >= 0 && raw <= 10) return raw;
    }
  } catch {
    // Ignorer
  }
  return readCelebrationLevel();
}

export function isHeaderFlameEnabled() {
  return readBoolEffectSetting('nyttaar_fire_enabled_v1', readCelebrationLevel() > 0);
}

export function setHeaderFlameEnabled(enabled) {
  try {
    localStorage.setItem('nyttaar_fire_enabled_v1', enabled ? 'true' : 'false');
  } catch {
    // Ignorer
  }
  if (!enabled) {
    stopHeaderFlame();
    stopPillFlame();
  } else {
    startHeaderFlame();
    startPillFlame();
  }
}

function initHeaderFlameTongues(width) {
  const count = Math.max(16, Math.floor(width / 12));
  headerFlameTongues = [];
  for (let i = 0; i < count; i++) {
    const x = (i + 0.5) * (width / count) + (Math.random() - 0.5) * 6;
    headerFlameTongues.push({
      x,
      baseW: 7 + Math.random() * 8,
      baseH: 6 + Math.random() * 8,
      speed: 2.2 + Math.random() * 3.4,
      swaySpeed: 1.6 + Math.random() * 2.6,
      phase: Math.random() * Math.PI * 2,
      swayPhase: Math.random() * Math.PI * 2,
      swayAmp: 2.2 + Math.random() * 4.0,
    });
  }
  headerFlameLastW = width;
}

function renderHeaderFlameFrame(ts) {
  if (!headerFlameActive || !headerFlameCanvas || !headerFlameCtx) return;
  if (ts && headerFlameLastFrameTs && (ts - headerFlameLastFrameTs) < 34) {
    headerFlameAnimId = requestAnimationFrame(renderHeaderFlameFrame);
    return;
  }
  headerFlameLastFrameTs = ts || performance.now();

  const header = headerFlameCanvas.parentElement;
  if (!header) return;

  const intensity = Math.max(0, Math.min(10, getHeaderFlameLevel()));
  const w = Math.max(100, header.clientWidth || 320);
  const h = 18;
  const midY = h;

  if (headerFlameCanvas.width !== w || headerFlameCanvas.height !== h) {
    headerFlameCanvas.width = w;
    headerFlameCanvas.height = h;
  }
  if (Math.abs(w - headerFlameLastW) > 12 || headerFlameTongues.length === 0) {
    initHeaderFlameTongues(w);
  }

  const g = headerFlameCtx;
  g.clearRect(0, 0, w, h);

  const baseGrad = g.createLinearGradient(0, midY - 5, 0, midY);
  baseGrad.addColorStop(0, 'rgba(249, 115, 22, 0)');
  baseGrad.addColorStop(1, 'rgba(239, 68, 68, 0.45)');
  g.fillStyle = baseGrad;
  g.fillRect(0, midY - 5, w, 5);

  const tSec = (ts || performance.now()) * 0.001;
  const levelScale = 0.6 + intensity * 0.07;

  const outerGrad = g.createLinearGradient(0, midY, 0, 1);
  outerGrad.addColorStop(0, 'rgba(234, 88, 12, 0.68)');
  outerGrad.addColorStop(0.55, 'rgba(249, 115, 22, 0.46)');
  outerGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
  g.fillStyle = outerGrad;
  g.beginPath();
  for (let i = 0; i < headerFlameTongues.length; i++) {
    const f = headerFlameTongues[i];
    const flicker = 0.65 + 0.35 * Math.sin(tSec * f.speed + f.phase);
    const flameH = Math.max(4, Math.min(midY - 1, f.baseH * flicker * levelScale));
    const sway = Math.sin(tSec * f.swaySpeed + f.swayPhase) * f.swayAmp;
    const halfW = f.baseW * (0.45 + 0.12 * flicker);
    g.moveTo(f.x - halfW, midY);
    g.quadraticCurveTo(f.x - halfW * 0.35 + sway * 0.25, midY - flameH * 0.52, f.x + sway, midY - flameH);
    g.quadraticCurveTo(f.x + halfW * 0.35 + sway * 0.25, midY - flameH * 0.52, f.x + halfW, midY);
  }
  g.fill();

  const innerGrad = g.createLinearGradient(0, midY, 0, midY * 0.32);
  innerGrad.addColorStop(0, 'rgba(254, 240, 138, 0.68)');
  innerGrad.addColorStop(0.6, 'rgba(251, 191, 36, 0.40)');
  innerGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
  g.fillStyle = innerGrad;
  g.beginPath();
  for (let i = 0; i < headerFlameTongues.length; i++) {
    const f = headerFlameTongues[i];
    const flicker = 0.65 + 0.35 * Math.sin(tSec * f.speed + f.phase);
    const flameH = Math.max(3, Math.min(midY - 1, f.baseH * flicker * levelScale)) * 0.6;
    const sway = Math.sin(tSec * f.swaySpeed + f.swayPhase) * f.swayAmp;
    const halfW = f.baseW * (0.24 + 0.06 * flicker);
    g.moveTo(f.x - halfW, midY);
    g.quadraticCurveTo(f.x - halfW * 0.25 + sway * 0.2, midY - flameH * 0.55, f.x + sway * 0.65, midY - flameH);
    g.quadraticCurveTo(f.x + halfW * 0.25 + sway * 0.2, midY - flameH * 0.55, f.x + halfW, midY);
  }
  g.fill();

  if (headerFlameSparks.length < 10 && Math.random() < 0.22) {
    headerFlameSparks.push({
      x: Math.random() * w,
      y: midY - 3,
      vx: (Math.random() - 0.5) * 0.5,
      vy: -(0.35 + Math.random() * 0.5),
      life: 1,
      decay: 0.025 + Math.random() * 0.025,
      size: 0.9 + Math.random() * 1.0,
    });
  }
  const nextSparks = [];
  g.fillStyle = '#fde047';
  for (let i = 0; i < headerFlameSparks.length; i++) {
    const s = headerFlameSparks[i];
    s.x += s.vx;
    s.y += s.vy;
    s.life -= s.decay;
    if (s.life > 0 && s.y > 0) {
      nextSparks.push(s);
      g.globalAlpha = s.life * 0.85;
      g.fillRect(s.x - s.size, s.y - s.size, s.size * 2, s.size * 2);
    }
  }
  headerFlameSparks = nextSparks;
  g.globalAlpha = 1;

  if (headerFlameActive) {
    headerFlameAnimId = requestAnimationFrame(renderHeaderFlameFrame);
  }
}

export function startHeaderFlame(targetHeader = null) {
  if (typeof window === 'undefined' || prefersReducedMotion()) return;
  if (!isHeaderFlameEnabled() || getHeaderFlameLevel() <= 0) {
    stopHeaderFlame();
    return;
  }
  const header = targetHeader || document.querySelector('.app-header');
  if (!header) return;

  if (!headerFlameCanvas || !headerFlameCanvas.isConnected) {
    headerFlameCanvas = document.getElementById('nyttaar-header-flame-canvas');
    if (!headerFlameCanvas) {
      headerFlameCanvas = document.createElement('canvas');
      headerFlameCanvas.id = 'nyttaar-header-flame-canvas';
      headerFlameCanvas.setAttribute('aria-hidden', 'true');
      header.appendChild(headerFlameCanvas);
    }
    headerFlameCtx = headerFlameCanvas.getContext('2d');
  } else if (headerFlameCanvas.parentElement !== header) {
    header.appendChild(headerFlameCanvas);
  }
  headerFlameCanvas.style.display = 'block';
  if (!headerFlameActive) {
    headerFlameActive = true;
    if (!document.hidden) {
      headerFlameAnimId = requestAnimationFrame(renderHeaderFlameFrame);
    }
  }
}

export function stopHeaderFlame() {
  headerFlameActive = false;
  if (headerFlameAnimId) {
    cancelAnimationFrame(headerFlameAnimId);
    headerFlameAnimId = null;
  }
  if (headerFlameCanvas) {
    headerFlameCanvas.style.display = 'none';
    if (headerFlameCtx) {
      headerFlameCtx.clearRect(0, 0, headerFlameCanvas.width, headerFlameCanvas.height);
    }
  }
  headerFlameSparks = [];
}

// === Levande flammekant rundt Nyttårs-X-pilla ===
const PILL_FLAME_PAD = 8;
let pillFlameCanvas = null;
let pillFlameCtx = null;
let pillFlameActive = false;
let pillFlameAnimId = null;
let pillFlameTongues = [];
let pillFlameLastW = 0;
let pillFlameLastH = 0;
let pillFlameLastFrameTs = 0;

function samplePillPerimeter(s, pw, ph, pad) {
  const r = Math.min(pw, ph) / 2;
  const straight = Math.max(0, pw - 2 * r);
  const arcLen = Math.PI * r;

  if (s < straight) return { bx: pad + r + s, by: pad, nx: 0, ny: -1 };
  s -= straight;
  if (s < arcLen) {
    const a = -Math.PI / 2 + s / r;
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    return { bx: pad + pw - r + r * nx, by: pad + r + r * ny, nx, ny };
  }
  s -= arcLen;
  if (s < straight) return { bx: pad + pw - r - s, by: pad + ph, nx: 0, ny: 1 };
  s -= straight;
  const a = Math.PI / 2 + s / r;
  const nx = Math.cos(a);
  const ny = Math.sin(a);
  return { bx: pad + r + r * nx, by: pad + r + r * ny, nx, ny };
}

function initPillFlameTongues(pw, ph) {
  const r = Math.min(pw, ph) / 2;
  const perimeter = 2 * Math.max(0, pw - 2 * r) + 2 * Math.PI * r;
  const count = Math.max(18, Math.floor(perimeter / 8));
  pillFlameTongues = [];
  for (let i = 0; i < count; i++) {
    const s = ((i + 0.5) / count) * perimeter;
    const pt = samplePillPerimeter(s, pw, ph, PILL_FLAME_PAD);
    pillFlameTongues.push({
      bx: pt.bx,
      by: pt.by,
      nx: pt.nx,
      ny: pt.ny,
      tx: -pt.ny,
      ty: pt.nx,
      baseW: 3.2 + Math.random() * 2.8,
      outH: 3.0 + Math.random() * 4.0,
      speed: 2.6 + Math.random() * 3.4,
      swaySpeed: 1.8 + Math.random() * 2.6,
      phase: Math.random() * Math.PI * 2,
      swayPhase: Math.random() * Math.PI * 2,
      swayAmp: 0.9 + Math.random() * 1.4,
    });
  }
  pillFlameLastW = pw;
  pillFlameLastH = ph;
}

function renderPillFlameFrame(ts) {
  if (!pillFlameActive || !pillFlameCanvas || !pillFlameCtx) return;
  if (ts && pillFlameLastFrameTs && (ts - pillFlameLastFrameTs) < 36) {
    pillFlameAnimId = requestAnimationFrame(renderPillFlameFrame);
    return;
  }
  pillFlameLastFrameTs = ts || performance.now();

  const pill = pillFlameCanvas.parentElement;
  if (!pill) return;

  const rect = pill.getBoundingClientRect();
  const pw = Math.round(rect.width);
  const ph = Math.round(rect.height);
  if (pw < 10 || ph < 10) {
    if (pillFlameActive) pillFlameAnimId = requestAnimationFrame(renderPillFlameFrame);
    return;
  }

  const cw = pw + PILL_FLAME_PAD * 2;
  const ch = ph + PILL_FLAME_PAD * 2;
  if (pillFlameCanvas.width !== cw || pillFlameCanvas.height !== ch) {
    pillFlameCanvas.width = cw;
    pillFlameCanvas.height = ch;
  }
  if (Math.abs(pw - pillFlameLastW) > 3 || Math.abs(ph - pillFlameLastH) > 3 || pillFlameTongues.length === 0) {
    initPillFlameTongues(pw, ph);
  }

  const g = pillFlameCtx;
  g.clearRect(0, 0, cw, ch);
  g.save();

  const r = Math.min(pw, ph) / 2;
  g.strokeStyle = 'rgba(249, 115, 22, 0.38)';
  g.lineWidth = 2;
  g.beginPath();
  if (typeof g.roundRect === 'function') {
    g.roundRect(PILL_FLAME_PAD, PILL_FLAME_PAD, pw, ph, r);
  } else {
    g.rect(PILL_FLAME_PAD, PILL_FLAME_PAD, pw, ph);
  }
  g.stroke();

  g.globalCompositeOperation = 'lighter';
  const tSec = (ts || performance.now()) * 0.001;

  for (let i = 0; i < pillFlameTongues.length; i++) {
    const f = pillFlameTongues[i];
    const flicker = 0.65 + 0.35 * Math.sin(tSec * f.speed + f.phase);
    const len = Math.max(2, Math.min(PILL_FLAME_PAD - 1, f.outH * flicker));
    const sway = Math.sin(tSec * f.swaySpeed + f.swayPhase) * f.swayAmp;
    const halfW = f.baseW * (0.42 + 0.12 * flicker);
    const tipX = f.bx + f.nx * len + f.tx * sway;
    const tipY = f.by + f.ny * len + f.ty * sway;
    const midX = f.bx + f.nx * (len * 0.52) + f.tx * (sway * 0.25);
    const midY = f.by + f.ny * (len * 0.52) + f.ty * (sway * 0.25);

    const grad = g.createLinearGradient(f.bx, f.by, tipX, tipY);
    grad.addColorStop(0, 'rgba(234, 88, 12, 0.72)');
    grad.addColorStop(0.55, 'rgba(251, 191, 36, 0.45)');
    grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(f.bx - f.tx * halfW, f.by - f.ty * halfW);
    g.quadraticCurveTo(midX - f.tx * (halfW * 0.35), midY - f.ty * (halfW * 0.35), tipX, tipY);
    g.quadraticCurveTo(midX + f.tx * (halfW * 0.35), midY + f.ty * (halfW * 0.35), f.bx + f.tx * halfW, f.by + f.ty * halfW);
    g.closePath();
    g.fill();
  }
  g.restore();

  if (pillFlameActive) {
    pillFlameAnimId = requestAnimationFrame(renderPillFlameFrame);
  }
}

export function startPillFlame() {
  if (typeof window === 'undefined' || prefersReducedMotion()) return;
  if (!isHeaderFlameEnabled() || getHeaderFlameLevel() <= 0) {
    stopPillFlame();
    return;
  }
  const pill = document.getElementById('nyttaar-header-pill');
  if (!pill) return;

  if (!pillFlameCanvas || !pillFlameCanvas.isConnected) {
    pillFlameCanvas = document.getElementById('nyttaar-pill-flame-canvas');
    if (!pillFlameCanvas) {
      pillFlameCanvas = document.createElement('canvas');
      pillFlameCanvas.id = 'nyttaar-pill-flame-canvas';
      pillFlameCanvas.setAttribute('aria-hidden', 'true');
      pill.appendChild(pillFlameCanvas);
    }
    pillFlameCtx = pillFlameCanvas.getContext('2d');
  } else if (pillFlameCanvas.parentElement !== pill) {
    pill.appendChild(pillFlameCanvas);
  }
  pillFlameCanvas.style.display = 'block';
  if (!pillFlameActive) {
    pillFlameActive = true;
    if (!document.hidden) {
      pillFlameAnimId = requestAnimationFrame(renderPillFlameFrame);
    }
  }
}

export function stopPillFlame() {
  pillFlameActive = false;
  if (pillFlameAnimId) {
    cancelAnimationFrame(pillFlameAnimId);
    pillFlameAnimId = null;
  }
  if (pillFlameCanvas) {
    pillFlameCanvas.style.display = 'none';
    if (pillFlameCtx) {
      pillFlameCtx.clearRect(0, 0, pillFlameCanvas.width, pillFlameCanvas.height);
    }
  }
}

// Stans flammer i bakgrunnen for 0 % bakgrunns-CPU
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (headerFlameAnimId) {
        cancelAnimationFrame(headerFlameAnimId);
        headerFlameAnimId = null;
      }
      if (pillFlameAnimId) {
        cancelAnimationFrame(pillFlameAnimId);
        pillFlameAnimId = null;
      }
    } else {
      if (headerFlameActive && !headerFlameAnimId) {
        headerFlameAnimId = requestAnimationFrame(renderHeaderFlameFrame);
      }
      if (pillFlameActive && !pillFlameAnimId) {
        pillFlameAnimId = requestAnimationFrame(renderPillFlameFrame);
      }
    }
  });
}

if (typeof window !== 'undefined') {
  window.nyttaarEffects = {
    triggerEffect: triggerNyttaarEffect,
    triggerBomb,
    triggerRocket,
    triggerConfetti,
    playBirdChirp,
    playBombExplosion,
    playRocketExplosion,
    showPushCelebrationTicker,
    dismissPushCelebrationTicker,
    stopCurrentAnimation,
  };
}
