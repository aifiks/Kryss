/**
 * Dedikert Service Worker for Nyttårskryss-pushvarsel (scope: /nx/).
 *
 * Køyrd isolert på scope `/nx/` slik at push-abonnementet mot nx.ifix.no
 * (eigen VAPID-nøkkel) aldri kolliderer med Kryss sin eigen Service Worker
 * på scope `/` (`/sw.js`, med eigen VAPID-nøkkel for app-nyhende og AO-meldingar).
 *
 * Når eit nytt funn kjem via Web Push frå nx.ifix.no:
 * - Send hendinga til alle opne Kryss-faner via både BroadcastChannel og
 *   WindowClient.postMessage slik at toppbanneret/tickeren rullar uansett kvar
 *   brukaren er i appen.
 * - Lagra hendinga i Cache API-køen (`nyttaar-push-events-v1`) dersom ingen
 *   synleg, fokusert fane er open, og vis systemvarsel (OS notification).
 */

const NYTTAAR_PUSH_CACHE_NAME = 'nyttaar-push-events-v1';
const NYTTAAR_PUSH_QUEUE_URL = '/__nyttaar_pending_push_events__';
const NYTTAAR_LANG_CACHE_URL = '/__nyttaar_app_lang__';
const NYTTAAR_PUSH_CHANNEL = 'kryss-nx-push';

let cachedLang = 'nn';

async function readAppLanguage() {
  try {
    const cache = await caches.open(NYTTAAR_PUSH_CACHE_NAME);
    const resp = await cache.match(NYTTAAR_LANG_CACHE_URL);
    if (resp) {
      const lang = (await resp.text()).trim();
      if (lang === 'nn' || lang === 'nb' || lang === 'en') {
        cachedLang = lang;
      }
    }
  } catch {
    // Ignorer lesefeil
  }
  return cachedLang;
}

async function saveAppLanguage(lang) {
  const clean = lang === 'nb' || lang === 'en' ? lang : 'nn';
  cachedLang = clean;
  try {
    const cache = await caches.open(NYTTAAR_PUSH_CACHE_NAME);
    await cache.put(
      NYTTAAR_LANG_CACHE_URL,
      new Response(clean, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
    );
  } catch {
    // Ignorer lagringsfeil
  }
}

async function queuePushEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  try {
    const cache = await caches.open(NYTTAAR_PUSH_CACHE_NAME);
    let existing = [];
    const prev = await cache.match(NYTTAAR_PUSH_QUEUE_URL);
    if (prev) {
      const parsed = await prev.json().catch(() => []);
      if (Array.isArray(parsed)) existing = parsed;
    }
    existing.push(ev);
    if (existing.length > 100) existing = existing.slice(-100);
    await cache.put(
      NYTTAAR_PUSH_QUEUE_URL,
      new Response(JSON.stringify(existing), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }),
    );
  } catch {
    // Ignorer lagringsfeil
  }
}

function formatSpeciesName(ev, lang) {
  if (!ev || typeof ev !== 'object') return 'Ny art';
  const nn = String(ev.nynorsk_name || ev.nynorskName || '').trim();
  const nb = String(ev.species_name || ev.norwegianName || ev.name || '').trim();
  return lang === 'nb' ? (nb || nn || 'Ny art') : (nn || nb || 'Ny art');
}

function broadcastPushEvent(payload) {
  try {
    if (typeof BroadcastChannel === 'function') {
      const ch = new BroadcastChannel(NYTTAAR_PUSH_CHANNEL);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // Fallback er WindowClient.postMessage + Cache API-kø
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (data && data.type === 'SET_APP_LANGUAGE') {
    event.waitUntil(saveAppLanguage(data.lang));
  }
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = {};
      try {
        data = event.data ? event.data.json() : {};
      } catch {
        data = { body: event.data ? event.data.text() : '' };
      }

      const lang = await readAppLanguage();
      const ev = data.event || null;
      const speciesName = ev ? formatSpeciesName(ev, lang) : '';
      const region = (ev && (ev.region || ev.municipality)) || '';
      const title = data.title || (speciesName ? `🎇 Nyttårs-X: ${speciesName}` : '🎇 Nyttårs-X');
      const body = data.body || (region ? `${speciesName} observert i ${region}` : 'Ny observasjon i Nyttårs-X');
      const targetUrl = '/#nyttaar';

      const msgPayload = {
        type: 'NYTTAAR_PUSH_EVENT',
        event: ev,
        fromNotificationClick: false,
      };

      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      let hasVisibleFocusedClient = false;
      for (const client of clients) {
        if (client.visibilityState === 'visible' && client.focused) {
          hasVisibleFocusedClient = true;
        }
        try {
          client.postMessage(msgPayload);
        } catch {
          // Ignorer meldingssendingsfeil til einskildklient
        }
      }

      broadcastPushEvent(msgPayload);

      if (!hasVisibleFocusedClient && ev) {
        await queuePushEvent(ev);
      }

      // Vis systemvarsel når ingen fane er aktiv og fokusert.
      if (!hasVisibleFocusedClient) {
        const tag = ev
          ? `nyttaar-${region || 'all'}-${ev.species_id || speciesName}`
          : (data.tag || 'nyttaar-push');
        await self.registration.showNotification(title, {
          body,
          icon: '/icon-192.png',
          badge: '/favicon.png',
          tag,
          renotify: true,
          data: { url: targetUrl, event: ev, isNyttaar: true },
        });
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const target = new URL(notifData.url || '/#nyttaar', self.location.origin);
  const url = target.origin === self.location.origin ? target.href : `${self.location.origin}/#nyttaar`;
  const ev = notifData.event || null;

  event.waitUntil(
    (async () => {
      if (ev) {
        await queuePushEvent(ev);
      }
      const clickPayload = {
        type: 'NYTTAAR_PUSH_EVENT',
        event: ev,
        fromNotificationClick: true,
      };
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const win of windows) {
        if (new URL(win.url).origin === self.location.origin && 'focus' in win) {
          await win.focus();
          try {
            win.postMessage(clickPayload);
          } catch {
            // Ignorer
          }
          broadcastPushEvent(clickPayload);
          if ('navigate' in win && !win.url.includes('#nyttaar')) {
            try {
              await win.navigate(url);
            } catch {
              // Broadcast/postMessage dekkjer dette
            }
          }
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
