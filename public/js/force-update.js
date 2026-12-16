/**
 * «Hent nyeste versjon» i footer på rapporteringssidene (index.html og arter.html).
 *
 * Fjerner service worker + app-cacher (uten å slette nedlastede offline-kartfliser)
 * og laster siden ferskt fra serveren, med offline-beskyttelse og fremdriftsdialog.
 */

import { clearAppCachesPreservingMapTiles } from './offline-db.js?v=v1.75.5';
import { t } from './i18n.js?v=v1.75.5';

function isAppOffline() {
  try {
    const netMode = (localStorage.getItem('network_mode_v1') || '').trim().toLowerCase();
    if (netMode === 'offline') return true;
    if (localStorage.getItem('offline_mode_v1') === '1') return true;
  } catch (_) {}
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

function ensureOfflineModal() {
  let modal = document.getElementById('offline-update-modal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'offline-update-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'offline-update-title');
  modal.style.cssText = 'display:none;position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,0.75);backdrop-filter:blur(4px);align-items:center;justify-content:center;padding:16px;';

  const box = document.createElement('div');
  box.style.cssText = 'background:var(--card-bg,#0f172a);color:var(--text,#e5e7eb);border:1px solid rgba(239,68,68,0.45);border-radius:14px;max-width:420px;width:100%;padding:22px 20px;box-shadow:0 20px 40px rgba(0,0,0,0.45);text-align:center;';

  const icon = document.createElement('div');
  icon.style.cssText = 'font-size:2.2em;margin-bottom:10px;';
  icon.textContent = '⚠️';

  const title = document.createElement('h3');
  title.id = 'offline-update-title';
  title.style.cssText = 'margin:0 0 10px 0;font-size:1.1em;color:#ef4444;font-weight:700;';
  title.textContent = t('settings.update.offline_title');

  const body = document.createElement('p');
  body.id = 'offline-update-text';
  body.style.cssText = 'margin:0 0 20px 0;font-size:0.95em;line-height:1.45;color:var(--text,#e5e7eb);';
  body.textContent = t('settings.update.offline_body');

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:10px;justify-content:center;';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'offline-update-close-btn';
  closeBtn.style.cssText = 'padding:10px 24px;border-radius:8px;border:none;background:#3b82f6;color:white;font-weight:600;font-size:0.95em;cursor:pointer;';
  closeBtn.textContent = t('common.ok');
  closeBtn.addEventListener('click', () => {
    modal.style.display = 'none';
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.style.display = 'none';
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'flex') {
      modal.style.display = 'none';
    }
  });

  actions.appendChild(closeBtn);
  box.append(icon, title, body, actions);
  modal.appendChild(box);
  document.body.appendChild(modal);
  return modal;
}

function ensureProgressModal(onClose, onRetry) {
  let modal = document.getElementById('update-progress-modal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'update-progress-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'update-progress-title');
  modal.style.cssText = 'display:none;position:fixed;inset:0;z-index:9999;background:rgba(2,6,23,0.75);backdrop-filter:blur(4px);align-items:center;justify-content:center;padding:16px;';

  const box = document.createElement('div');
  box.style.cssText = 'background:var(--card-bg,#0f172a);color:var(--text,#e5e7eb);border:1px solid rgba(59,130,246,0.45);border-radius:14px;max-width:420px;width:100%;padding:22px 20px;box-shadow:0 20px 40px rgba(0,0,0,0.45);text-align:center;';

  const icon = document.createElement('div');
  icon.id = 'update-progress-icon';
  icon.style.cssText = 'font-size:2.2em;margin-bottom:10px;';
  icon.textContent = '🔄';

  const title = document.createElement('h3');
  title.id = 'update-progress-title';
  title.style.cssText = 'margin:0 0 10px 0;font-size:1.1em;color:#3b82f6;font-weight:700;';
  title.textContent = t('settings.update.progress_title');

  const text = document.createElement('p');
  text.id = 'update-progress-text';
  text.style.cssText = 'margin:0;font-size:0.95em;line-height:1.45;color:var(--text,#e5e7eb);';
  text.textContent = t('settings.update.checking_server');

  const actions = document.createElement('div');
  actions.id = 'update-progress-actions';
  actions.style.cssText = 'display:none;gap:10px;justify-content:center;margin-top:18px;';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'update-progress-close-btn';
  closeBtn.style.cssText = 'padding:10px 16px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:transparent;color:var(--text,#e5e7eb);font-size:0.95em;cursor:pointer;';
  closeBtn.textContent = t('common.close');
  closeBtn.addEventListener('click', onClose);

  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.id = 'update-progress-retry-btn';
  retryBtn.style.cssText = 'padding:10px 16px;border-radius:8px;border:none;background:#3b82f6;color:white;font-weight:600;font-size:0.95em;cursor:pointer;';
  retryBtn.textContent = t('settings.update.retry_btn');
  retryBtn.addEventListener('click', onRetry);

  actions.append(closeBtn, retryBtn);
  box.append(icon, title, text, actions);
  modal.appendChild(box);
  document.body.appendChild(modal);
  return modal;
}

export function initForceUpdate(forceUpdateBtn = document.getElementById('force-update-btn')) {
  if (!forceUpdateBtn || forceUpdateBtn.dataset.forceUpdateInit === 'true') return;
  forceUpdateBtn.dataset.forceUpdateInit = 'true';

  let updateStallTimer = null;

  function updateForceUpdateBtnState() {
    const offline = isAppOffline();
    if (offline) {
      forceUpdateBtn.setAttribute('aria-disabled', 'true');
      forceUpdateBtn.title = t('settings.update.offline_body');
      forceUpdateBtn.style.opacity = '0.5';
      forceUpdateBtn.style.cursor = 'not-allowed';
    } else {
      forceUpdateBtn.removeAttribute('aria-disabled');
      forceUpdateBtn.title = '';
      forceUpdateBtn.style.opacity = '';
      forceUpdateBtn.style.cursor = 'pointer';
    }
  }

  function openOfflineUpdateModal() {
    const modal = ensureOfflineModal();
    const titleEl = document.getElementById('offline-update-title');
    const bodyEl = document.getElementById('offline-update-text');
    const closeEl = document.getElementById('offline-update-close-btn');
    if (titleEl) titleEl.textContent = t('settings.update.offline_title');
    if (bodyEl) bodyEl.textContent = t('settings.update.offline_body');
    if (closeEl) closeEl.textContent = t('common.ok');
    modal.style.display = 'flex';
  }

  function closeUpdateProgressModal() {
    if (updateStallTimer) {
      clearTimeout(updateStallTimer);
      updateStallTimer = null;
    }
    const modal = document.getElementById('update-progress-modal');
    if (modal) modal.style.display = 'none';
  }

  function openUpdateProgressModal(text) {
    if (updateStallTimer) {
      clearTimeout(updateStallTimer);
      updateStallTimer = null;
    }
    const modal = ensureProgressModal(
      () => {
        closeUpdateProgressModal();
        forceUpdateBtn.disabled = false;
        forceUpdateBtn.textContent = t('settings.update.btn');
        updateForceUpdateBtnState();
      },
      () => runForceUpdate()
    );
    const icon = document.getElementById('update-progress-icon');
    const title = document.getElementById('update-progress-title');
    const textEl = document.getElementById('update-progress-text');
    const actions = document.getElementById('update-progress-actions');
    if (icon) icon.textContent = '🔄';
    if (title) {
      title.textContent = t('settings.update.progress_title');
      title.style.color = '#3b82f6';
    }
    if (actions) actions.style.display = 'none';
    if (textEl) textEl.textContent = text;
    modal.style.display = 'flex';
  }

  function setUpdateProgressText(text) {
    const textEl = document.getElementById('update-progress-text');
    if (textEl) textEl.textContent = text;
  }

  function showUpdateStalled() {
    updateStallTimer = null;
    const icon = document.getElementById('update-progress-icon');
    const title = document.getElementById('update-progress-title');
    const actions = document.getElementById('update-progress-actions');
    if (icon) icon.textContent = '⚠️';
    if (title) {
      title.textContent = t('settings.update.stalled_title');
      title.style.color = '#f59e0b';
    }
    setUpdateProgressText(t('settings.update.stalled'));
    if (actions) actions.style.display = 'flex';
    forceUpdateBtn.disabled = false;
    forceUpdateBtn.textContent = t('settings.update.btn');
    updateForceUpdateBtnState();
  }

  async function runForceUpdate(e) {
    if (isAppOffline()) {
      if (e) e.preventDefault();
      openOfflineUpdateModal();
      return;
    }

    forceUpdateBtn.disabled = true;
    forceUpdateBtn.textContent = t('settings.update.checking_network');
    openUpdateProgressModal(t('settings.update.checking_server'));
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 3500);
      const ping = await fetch('/health?_t=' + Date.now(), { cache: 'no-store', signal: ctrl.signal });
      clearTimeout(tid);
      if (!ping || !ping.ok) throw new Error(t('species.no_server_contact'));
    } catch (_) {
      closeUpdateProgressModal();
      forceUpdateBtn.disabled = false;
      forceUpdateBtn.textContent = t('settings.update.btn');
      updateForceUpdateBtnState();
      openOfflineUpdateModal();
      return;
    }

    forceUpdateBtn.textContent = t('settings.update.fetching');
    setUpdateProgressText(t('settings.update.clearing_cache'));

    // I enkelte nettlesere (bl.a. Firefox med aktiv/ventende SW eller låst Cache Storage)
    // kan getRegistrations()/unregister()/caches henge uten å svare. Tidsavbrudd sikrer
    // at vi alltid går videre til fersk omlasting.
    const RYDDING_MAKS_MS = 5000;
    const swRegs = [];
    const reloadTargets = new Set([
      '/',
      location.pathname || '/',
      `${location.pathname || '/'}${location.search || ''}`,
      '/sw.js',
      '/style.css',
      '/css/8-felt-layout.css',
    ]);

    try {
      const origin = location.origin;
      const leggTilUrl = (raw) => {
        if (!raw) return;
        try {
          const u = new URL(raw, origin);
          if (u.origin !== origin) return;
          if (u.pathname.startsWith('/api/') || u.pathname === '/health') return;
          reloadTargets.add(`${u.pathname}${u.search}`);
        } catch (_) {}
      };
      if (typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('script[src], link[rel="stylesheet"][href]').forEach((el) => {
          leggTilUrl(el.getAttribute('src') || el.getAttribute('href'));
        });
      }
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        for (const entry of performance.getEntriesByType('resource')) {
          leggTilUrl(entry && entry.name);
        }
      }
    } catch (_) {
      // Ignorer
    }

    const varsleSwTomCache = async (regs) => {
      if (!('serviceWorker' in navigator)) return;
      const workers = new Set();
      if (navigator.serviceWorker.controller) workers.add(navigator.serviceWorker.controller);
      for (const r of regs) {
        if (r?.active) workers.add(r.active);
        if (r?.waiting) workers.add(r.waiting);
        if (r?.installing) workers.add(r.installing);
      }
      const sends = Array.from(workers).map((w) => new Promise((resolve) => {
        try {
          if (typeof MessageChannel === 'function') {
            const ch = new MessageChannel();
            const timer = setTimeout(resolve, 400);
            ch.port1.onmessage = () => { clearTimeout(timer); resolve(); };
            w.postMessage({ type: 'FORCE_CLEAR_CACHES' }, [ch.port2]);
          } else {
            w.postMessage({ type: 'FORCE_CLEAR_CACHES' });
            resolve();
          }
        } catch (_) {
          resolve();
        }
      }));
      await Promise.allSettled(sends);
    };

    try {
      const ryddeTasks = [clearAppCachesPreservingMapTiles().catch(() => {})];
      if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
        ryddeTasks.push(
          navigator.serviceWorker.getRegistrations()
            .then(async (regs) => {
              swRegs.push(...regs);
              for (const r of regs) {
                for (const w of [r?.active, r?.waiting, r?.installing]) {
                  if (w?.scriptURL) {
                    try {
                      const u = new URL(w.scriptURL, location.origin);
                      if (u.origin === location.origin) reloadTargets.add(`${u.pathname}${u.search}`);
                    } catch (_) {}
                  }
                }
              }
              await varsleSwTomCache(regs);
            })
            .catch(() => {}),
        );
      } else if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        ryddeTasks.push(varsleSwTømCache([]));
      }
      await Promise.race([
        Promise.allSettled(ryddeTasks),
        new Promise((resolve) => setTimeout(resolve, RYDDING_MAKS_MS)),
      ]);
    } catch (_) {
      // Fortsett uansett — cache-bustet reload henter fersk versjon selv om oppryddingen delvis feilet
    }

    // Tving HTTP-cachen i nettleseren til å revalidere HTML, CSS, JS-moduler og SW før omlasting
    try {
      const revalCtrl = typeof AbortController === 'function' ? new AbortController() : null;
      const revalTimer = revalCtrl ? setTimeout(() => revalCtrl.abort(), 4000) : null;
      const targets = Array.from(reloadTargets);
      for (let i = 0; i < targets.length; i += 8) {
        const batch = targets.slice(i, i + 8);
        await Promise.allSettled(
          batch.map((p) => fetch(p, { cache: 'reload', signal: revalCtrl?.signal }).catch(() => {})),
        );
      }
      if (revalTimer) clearTimeout(revalTimer);
    } catch (_) {
      // Ignorer
    }

    // Avregistrer SW-er og tøm app-cacher én gang til etter revalidering,
    // slik at verken gammel SW eller mellomlagrede responser blir med inn i neste sidelast.
    try {
      const etterTasks = [
        clearAppCachesPreservingMapTiles().catch(() => {}),
        ...swRegs.map((r) => (typeof r?.unregister === 'function' ? r.unregister().catch(() => {}) : Promise.resolve())),
      ];
      await Promise.race([
        Promise.allSettled(etterTasks),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch (_) {
      // Ignorer
    }

    setUpdateProgressText(t('settings.update.reloading'));
    await new Promise((resolve) => setTimeout(resolve, 300));

    updateStallTimer = setTimeout(showUpdateStalled, 8000);

    const url = new URL(location.href);
    url.searchParams.set('_fresh', Date.now());
    location.replace(url.toString());
  }

  window.addEventListener('online', updateForceUpdateBtnState);
  window.addEventListener('offline', updateForceUpdateBtnState);
  window.addEventListener('storage', updateForceUpdateBtnState);
  window.addEventListener('network_mode_changed', updateForceUpdateBtnState);
  window.addEventListener('offline_mode_changed', updateForceUpdateBtnState);
  updateForceUpdateBtnState();

  forceUpdateBtn.addEventListener('click', runForceUpdate);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => initForceUpdate());
} else {
  initForceUpdate();
}
