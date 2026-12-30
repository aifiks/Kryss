/**
 * Isolert Web Push-abonnement og hendingslyttar for Nyttårskryss (nx.ifix.no).
 *
 * Registrerer eigen Service Worker på scope `/nx/` (`/nx/sw.js`) slik at
 * push-abonnementet mot nx.ifix.no sin VAPID-nøkkel aldri kjem i konflikt med
 * Kryss sin eigen Service Worker på scope `/` (`/sw.js`).
 *
 * Innkomande push-hendingar vert mottekne på tvers av heile appen via:
 * 1. BroadcastChannel (`kryss-nx-push`) — når alle opne faner uavhengig av SW-scope
 * 2. navigator.serviceWorker `message` — fallback
 * 3. Cache API-kø (`nyttaar-push-events-v1`) — ved retur frå bakgrunnen/varselklikk
 */

import { t, getLanguage } from './i18n.js';
import { getSelectedRegion, isNyttaarModeActive } from './nyttaar-mode.js';
import {
  triggerNyttaarEffect,
  showPushCelebrationTicker,
  formatPushEventSpeciesName,
  hasCelebratedKey,
  markCelebratedKey,
  pickHighestEffectType,
} from './nyttaar-effects.js';

export const NYTTAAR_PUSH_SW_URL = '/nx/sw.js';
export const NYTTAAR_PUSH_SW_SCOPE = '/nx/';
export const NYTTAAR_PUSH_CACHE = 'nyttaar-push-events-v1';
export const NYTTAAR_PUSH_QUEUE_URL = '/__nyttaar_pending_push_events__';
export const NYTTAAR_PUSH_CHANNEL = 'kryss-nx-push';
export const NYTTAAR_PUSH_ENABLED_KEY = 'nyttaar_push_enabled_v1';

let deferredPushEvents = [];
let listenersBound = false;
let broadcastChannel = null;

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

export function getPushEventKey(ev) {
  if (!ev || typeof ev !== 'object') return '';
  const tid = ev.species_id || ev.taxonId || ev.id || '';
  const reg = String(ev.region || '').trim();
  const name = String(ev.species_name || ev.norwegianName || ev.name || '').trim().toLowerCase();
  if (!reg && !tid && !name) return '';
  return `${reg}:${tid || name}`;
}

function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent || '')
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true);
}

export function getNyttaarPushSupport() {
  if (
    typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
    && window.isSecureContext !== false
  ) {
    return { supported: true };
  }
  if (isIosDevice() && !isStandalonePwa()) {
    return { supported: false, reason: t('nyttaar.push.ios_install') };
  }
  return { supported: false, reason: t('nyttaar.push.unsupported') };
}

function sendLanguageToNxWorker(reg) {
  try {
    const lang = getLanguage();
    const target = reg?.active || reg?.waiting || reg?.installing;
    target?.postMessage({ type: 'SET_APP_LANGUAGE', lang });
  } catch {
    // Ignorer
  }
}

/**
 * Hentar eller registrerer den isolerte Nyttårs-X Service Workeren på scope `/nx/`.
 * Rører ALDRI Kryss sin rot-SW på scope `/`.
 */
export async function ensureNyttaarPushServiceWorker(timeoutMs = 5000) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  let reg = await navigator.serviceWorker.getRegistration(NYTTAAR_PUSH_SW_SCOPE).catch(() => null);
  if (!reg && typeof navigator.serviceWorker.register === 'function') {
    reg = await navigator.serviceWorker
      .register(NYTTAAR_PUSH_SW_URL, { scope: NYTTAAR_PUSH_SW_SCOPE })
      .catch(() => null);
  }
  if (!reg) return null;

  if (!reg.active) {
    const pending = reg.installing || reg.waiting;
    if (pending && pending.state !== 'redundant') {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        pending.addEventListener('statechange', () => {
          if (pending.state === 'activated' || pending.state === 'redundant') {
            clearTimeout(timer);
            resolve();
          }
        });
      });
    }
  }
  if (reg.active) {
    sendLanguageToNxWorker(reg);
  }
  return reg;
}

/**
 * Sjekkar om denne eininga faktisk har eit aktivt push-abonnement mot nx.ifix.no på `/nx/`.
 */
export async function isNyttaarPushActive() {
  try {
    if (!getNyttaarPushSupport().supported) return false;
    if (Notification.permission !== 'granted') return false;
    const reg = await navigator.serviceWorker.getRegistration(NYTTAAR_PUSH_SW_SCOPE).catch(() => null);
    if (!reg || !reg.pushManager) return false;
    const sub = await reg.pushManager.getSubscription();
    return Boolean(sub);
  } catch {
    return false;
  }
}

/**
 * Aktiverer Web Push frå nx.ifix.no for vald region på det isolerte `/nx/`-scopet.
 */
export async function registerNyttaarPush(region = getSelectedRegion()) {
  try {
    const support = getNyttaarPushSupport();
    if (!support.supported) {
      return { success: false, error: support.reason };
    }

    let permission = Notification.permission;
    if (permission !== 'granted') {
      try {
        permission = await Notification.requestPermission();
      } catch {
        return { success: false, code: 'denied', error: t('nyttaar.push.denied') };
      }
    }
    if (permission !== 'granted') {
      return { success: false, code: 'denied', error: t('nyttaar.push.denied') };
    }

    const reg = await ensureNyttaarPushServiceWorker(5000);
    if (!reg || !reg.pushManager || !reg.active) {
      return { success: false, error: t('nyttaar.push.sw_error') };
    }

    let keyRes = await fetch('/api/nyttars-x/push/key');
    if (!keyRes.ok) {
      keyRes = await fetch('/api/nyttaar-vapid-public-key');
    }
    if (!keyRes.ok) {
      return { success: false, error: t('nyttaar.push.vapid_error') };
    }
    const { publicKey } = await keyRes.json();
    if (!publicKey) {
      return { success: false, error: t('nyttaar.push.vapid_error') };
    }

    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey) {
      const existingKey = new Uint8Array(sub.options.applicationServerKey);
      const sameKey = existingKey.length === applicationServerKey.length
        && existingKey.every((b, i) => b === applicationServerKey[i]);
      if (!sameKey) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const payload = JSON.stringify({
      subscription: sub.toJSON(),
      region,
    });
    let saveRes = await fetch('/api/nyttars-x/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    if (saveRes.status === 404) {
      saveRes = await fetch('/api/nyttaar-push-subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
    }

    if (saveRes.ok) {
      try { localStorage.setItem(NYTTAAR_PUSH_ENABLED_KEY, 'true'); } catch { /* Ignorer */ }
      return { success: true, region };
    }
    const errData = await saveRes.json().catch(() => ({}));
    return { success: false, error: errData.error || t('nyttaar.push.save_error') };
  } catch (err) {
    return {
      success: false,
      error: t('nyttaar.push.generic_error', { error: err?.message || String(err) }),
    };
  }
}

/**
 * Avsluttar Web Push-abonnementet mot nx.ifix.no utan å røra Kryss sitt eige push-abonnement.
 */
export async function unregisterNyttaarPush() {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window) {
      const reg = await navigator.serviceWorker.getRegistration(NYTTAAR_PUSH_SW_SCOPE).catch(() => null);
      if (reg && reg.pushManager) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await fetch('/api/nyttars-x/push/unsubscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          }).catch(() => {});
          await sub.unsubscribe().catch(() => {});
        }
      }
    }
    try { localStorage.setItem(NYTTAAR_PUSH_ENABLED_KEY, 'false'); } catch { /* Ignorer */ }
    return { success: true };
  } catch (err) {
    try { localStorage.setItem(NYTTAAR_PUSH_ENABLED_KEY, 'false'); } catch { /* Ignorer */ }
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Oppdaterer region hjå nx.ifix.no dersom brukaren allereie har aktivt NX-pushvarsel.
 */
export async function updateNyttaarPushRegion(region = getSelectedRegion()) {
  if (await isNyttaarPushActive()) {
    return registerNyttaarPush(region);
  }
  return { success: false, skipped: true };
}

/**
 * Feirer innkomande hendingar for vald region og rullar toppbanneret.
 * Køyrest berre når Nyttårskryss-modus er aktiv.
 */
export function celebratePushedSpecies(events, options = {}) {
  if (!isNyttaarModeActive() && !options.force) return [];
  if (!Array.isArray(events) || events.length === 0) return [];
  const { selectedRegion = getSelectedRegion(), blurKeyboard = false } = options;

  const matching = [];
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    if (selectedRegion && ev.region && ev.region !== selectedRegion) continue;
    const key = getPushEventKey(ev);
    if (key && hasCelebratedKey(key)) continue;
    if (key) markCelebratedKey(key);
    matching.push(ev);
  }

  if (matching.length === 0) return [];

  const effectType = pickHighestEffectType(matching);
  const firstEv = matching[0];
  const hasFirstName = Boolean(
    firstEv && (
      firstEv.species_name
      || firstEv.norwegianName
      || firstEv.taxonName
      || firstEv.nameNob
      || firstEv.norwegian
      || firstEv.nynorsk_name
      || firstEv.nynorskName
      || firstEv.nameNno
      || firstEv.nynorsk
      || firstEv.nameEng
      || firstEv.name
    ),
  );
  const firstName = hasFirstName ? formatPushEventSpeciesName(firstEv) : '';
  triggerNyttaarEffect(effectType, {
    blurKeyboard,
    respectActivePriority: true,
    speciesName: firstName,
  });
  showPushCelebrationTicker(matching, selectedRegion || matching[0]?.region || '');
  return matching;
}

export async function readAndClearPendingPushEvents() {
  const collected = [];
  if (deferredPushEvents.length > 0) {
    collected.push(...deferredPushEvents);
    deferredPushEvents = [];
  }
  if (typeof caches === 'undefined') return collected;
  try {
    const cache = await caches.open(NYTTAAR_PUSH_CACHE);
    const resp = await cache.match(NYTTAAR_PUSH_QUEUE_URL);
    if (resp) {
      const parsed = await resp.json().catch(() => []);
      if (Array.isArray(parsed) && parsed.length > 0) {
        collected.push(...parsed);
      }
      await cache.delete(NYTTAAR_PUSH_QUEUE_URL);
    }
  } catch {
    // Stille toleranse ved manglande Cache API
  }
  return collected;
}

export async function consumePendingPushEvents(selectedRegion = getSelectedRegion(), options = {}) {
  if (!isNyttaarModeActive() && !options.force) return [];
  if (typeof document !== 'undefined' && document.hidden && !options.ignoreHidden) {
    return [];
  }
  const pending = await readAndClearPendingPushEvents();
  if (!pending.length) return [];
  return celebratePushedSpecies(pending, { selectedRegion, ...options });
}

/**
 * Koblar globale lyttarar for innkomande push-hendingar (BroadcastChannel, SW-melding og bakgrunnskø).
 */
export function setupNyttaarPushListeners(options = {}) {
  const isTypingFn = typeof options.isTypingFn === 'function' ? options.isTypingFn : () => false;

  if (listenersBound) return;
  listenersBound = true;

  const handleIncoming = async (ev, fromNotificationClick = false) => {
    if (!isNyttaarModeActive()) return;
    const region = getSelectedRegion();
    if (typeof document !== 'undefined' && document.hidden) {
      if (ev) deferredPushEvents.push(ev);
      if (fromNotificationClick) {
        setTimeout(() => {
          consumePendingPushEvents(getSelectedRegion(), {
            blurKeyboard: false,
            ignoreHidden: true,
          }).catch(() => {});
        }, 250);
      }
      return;
    }

    const cachedPending = await readAndClearPendingPushEvents();
    const combined = ev ? [...cachedPending, ev] : cachedPending;
    if (combined.length > 0) {
      celebratePushedSpecies(combined, {
        selectedRegion: region,
        blurKeyboard: fromNotificationClick && !isTypingFn(),
      });
    }
  };

  if (typeof BroadcastChannel === 'function') {
    try {
      broadcastChannel = new BroadcastChannel(NYTTAAR_PUSH_CHANNEL);
      broadcastChannel.addEventListener('message', (msgEvent) => {
        const data = msgEvent && msgEvent.data;
        if (!data || data.type !== 'NYTTAAR_PUSH_EVENT') return;
        handleIncoming(data.event || null, Boolean(data.fromNotificationClick));
      });
    } catch {
      // Ignorer
    }
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('message', (msgEvent) => {
      const data = msgEvent && msgEvent.data;
      if (!data || data.type !== 'NYTTAAR_PUSH_EVENT') return;
      handleIncoming(data.event || null, Boolean(data.fromNotificationClick));
    });
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isNyttaarModeActive()) {
        consumePendingPushEvents(getSelectedRegion(), {
          blurKeyboard: false,
        }).catch(() => {});
      }
    });
  }
}

export function resetPushListenersForTests() {
  deferredPushEvents = [];
  listenersBound = false;
  if (broadcastChannel) {
    try { broadcastChannel.close(); } catch { /* Ignorer */ }
    broadcastChannel = null;
  }
}
