/**
 * ao3-health.js — Førehandssjekk (pre-flight) mot Artsobservasjoner 3 (AO3)
 * og to-stegs stadfesting etter eksport/publisering.
 *
 * Sjekkar https://mobil.artsobservasjoner.no/core/Sightings direkte frå nettlesaren
 * med credentials: 'omit' (AO3 mobil sender Access-Control-Allow-Origin: *).
 */

export const AO3_HEALTH_URL_BASE = 'https://mobil.artsobservasjoner.no/core/Sightings';
export const AO3_HEALTH_TIMEOUT_MS = 4000;

/**
 * Køyrer ein lettvekts førehandssjekk mot AO3 mobil.
 *
 * - status >= 500 -> { available: false, reason: 'server_error', status, traceId }
 * - nettverksfeil / tidsavbrot -> { available: false, reason: 'unreachable', status: 0, traceId: null }
 * - andre statuskodar (t.d. 200, 204, 401, 403, 405) -> { available: true, status }
 *
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 * @returns {Promise<{ available: boolean, status: number, reason?: 'server_error' | 'unreachable', traceId?: string | null }>}
 */
export async function checkAo3Availability(options = {}) {
  const doFetch = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) {
    return { available: false, reason: 'unreachable', status: 0, traceId: null };
  }

  const timeoutMs = options.timeoutMs ?? AO3_HEALTH_TIMEOUT_MS;
  const url = `${AO3_HEALTH_URL_BASE}?time=${Date.now()}`;

  let signal;
  let fallbackTimer = null;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    signal = AbortSignal.timeout(timeoutMs);
  } else if (typeof AbortController !== 'undefined') {
    const controller = new AbortController();
    signal = controller.signal;
    fallbackTimer = setTimeout(() => controller.abort(), timeoutMs);
  }

  try {
    const res = await doFetch(url, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      ...(signal ? { signal } : {}),
    });

    if (res.status >= 500) {
      let traceId = null;
      try {
        const body = await res.json();
        if (body && typeof body.traceId === 'string' && body.traceId.trim()) {
          traceId = body.traceId.trim();
        }
      } catch {
        // Ignorer manglande eller ugyldig JSON-kropp
      }
      return {
        available: false,
        reason: 'server_error',
        status: res.status,
        traceId,
      };
    }

    return {
      available: true,
      status: res.status,
    };
  } catch {
    return {
      available: false,
      reason: 'unreachable',
      status: 0,
      traceId: null,
    };
  } finally {
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
    }
  }
}

/**
 * Formaterer nynorsk varselmelding når AO3 ikkje er tilgjengeleg.
 *
 * @param {{ reason?: string, status?: number, traceId?: string | null }} result
 * @returns {string}
 */
export function formatAo3UnavailableMessage(result) {
  if (result?.reason === 'server_error') {
    const statusLabel = result.status ? ` (${result.status})` : '';
    return `Artsobservasjonar svarar med serverfeil${statusLabel} akkurat no. Funna dine er trygt lagra lokalt – prøv att seinare.`;
  }
  return 'Får ikkje kontakt med Artsobservasjonar akkurat no. Funna dine er trygt lagra lokalt – prøv att seinare.';
}

function getExportContainer(dom) {
  const anchor = dom?.copyAo3Btn || dom?.aoDirectBtn || (typeof document !== 'undefined' ? document.getElementById('copy-ao3-btn') : null);
  return anchor?.closest?.('.section-handlinger') || anchor?.parentElement || null;
}

function ensureBanner(dom, id, beforeEl = null) {
  if (typeof document === 'undefined') return null;
  let el = document.getElementById(id);
  if (el) return el;
  const container = getExportContainer(dom);
  if (!container) return null;
  el = document.createElement('div');
  el.id = id;
  el.style.display = 'none';
  if (beforeEl && beforeEl.parentElement === container) {
    container.insertBefore(el, beforeEl);
  } else {
    const exportRow = container.querySelector('.export-row');
    if (exportRow) {
      container.insertBefore(el, exportRow);
    } else {
      container.appendChild(el);
    }
  }
  return el;
}

/**
 * Deaktiverer eller aktiverer AO3-eksport/publiseringsknappar.
 *
 * @param {object} dom
 * @param {boolean} blocked
 * @param {{ hasObservations?: boolean, blockDirectBtn?: boolean }} [opts]
 */
export function setAo3ButtonsBlocked(dom, blocked, opts = {}) {
  const hasObs = opts.hasObservations ?? true;
  const copyAo3Btn = dom?.copyAo3Btn || (typeof document !== 'undefined' ? document.getElementById('copy-ao3-btn') : null);
  const aoDirectBtn = dom?.aoDirectBtn || (typeof document !== 'undefined' ? document.getElementById('ao-direct-btn') : null);

  if (copyAo3Btn) {
    if (blocked) {
      copyAo3Btn.dataset.ao3Blocked = 'true';
      copyAo3Btn.disabled = true;
    } else {
      delete copyAo3Btn.dataset.ao3Blocked;
      copyAo3Btn.disabled = !hasObs;
    }
  }

  if (aoDirectBtn && (opts.blockDirectBtn || !blocked)) {
    if (blocked) {
      aoDirectBtn.dataset.ao3Blocked = 'true';
      aoDirectBtn.disabled = true;
    } else {
      delete aoDirectBtn.dataset.ao3Blocked;
      aoDirectBtn.disabled = !hasObs;
    }
  }
}

let activePreflightPromise = null;

/**
 * Køyrer førehandssjekk mot AO3 og oppdaterer lastetilstand / varsel / knappar i eksportvisinga.
 *
 * @param {object} dom
 * @param {{
 *   observations?: Array<object>,
 *   checkFn?: typeof checkAo3Availability,
 *   blockDirectBtn?: boolean,
 * }} [options]
 * @returns {Promise<{ available: boolean, status: number, reason?: string, traceId?: string | null }>}
 */
export async function runAo3PreflightCheck(dom, options = {}) {
  if (activePreflightPromise) return activePreflightPromise;

  const checkFn = options.checkFn || checkAo3Availability;
  const hasObs = Array.isArray(options.observations) ? options.observations.length > 0 : true;
  const banner = ensureBanner(dom, 'ao3-health-banner');

  const renderLoading = () => {
    if (!banner) return;
    banner.style.cssText = 'display:block;margin:0 0 10px;padding:10px 12px;border-radius:8px;font-size:0.9rem;background:rgba(59,130,246,0.1);border:1px solid rgba(59,130,246,0.3);color:var(--text,#e5e7eb);';
    banner.setAttribute('role', 'status');
    banner.textContent = 'Sjekkar tilgjenge hos Artsobservasjoner…';
  };

  const renderUnavailable = (res) => {
    if (!banner) return;
    banner.style.cssText = 'display:block;margin:0 0 10px;padding:10px 12px;border-radius:8px;font-size:0.9rem;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.4);color:var(--text,#e5e7eb);';
    banner.setAttribute('role', 'alert');

    const msg = document.createElement('p');
    msg.style.cssText = 'margin:0 0 8px;line-height:1.4;';
    msg.textContent = formatAo3UnavailableMessage(res);

    const children = [msg];

    if (res.traceId) {
      const traceEl = document.createElement('p');
      traceEl.className = 'ao3-trace-id';
      traceEl.style.cssText = 'margin:0 0 8px;font-size:0.82em;font-family:monospace;opacity:0.9;word-break:break-all;';
      traceEl.textContent = `Feil-ID (traceId): ${res.traceId}`;
      children.push(traceEl);
    }

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.id = 'ao3-retry-health-btn';
    retryBtn.className = 'btn btn-secondary-action';
    retryBtn.style.cssText = 'min-height:44px;padding:8px 14px;font-size:0.88em;';
    retryBtn.textContent = 'Prøv sjekk på nytt';
    retryBtn.addEventListener('click', () => {
      void runAo3PreflightCheck(dom, options);
    });
    children.push(retryBtn);

    banner.replaceChildren(...children);
  };

  const hideBanner = () => {
    if (!banner) return;
    banner.style.display = 'none';
    banner.replaceChildren();
  };

  renderLoading();

  const runner = (async () => {
    const res = await checkFn();
    if (!res.available) {
      setAo3ButtonsBlocked(dom, true, { hasObservations: hasObs, blockDirectBtn: options.blockDirectBtn });
      renderUnavailable(res);
    } else {
      setAo3ButtonsBlocked(dom, false, { hasObservations: hasObs, blockDirectBtn: options.blockDirectBtn });
      hideBanner();
    }
    return res;
  })();

  activePreflightPromise = runner;
  try {
    return await runner;
  } finally {
    activePreflightPromise = null;
  }
}

let lastAutoPreflightTs = 0;
const AUTO_PREFLIGHT_COOLDOWN_MS = 60 * 1000;

/**
 * Køyrer førehandssjekk automatisk når eksportvisinga har observasjonar
 * (hoppar over i offline-modus og under omvising).
 *
 * @param {Array<object>} observations
 * @param {object} dom
 * @param {{ isOffline?: boolean, checkFn?: typeof checkAo3Availability, nowMs?: number }} [options]
 */
export function maybeRunAo3PreflightOnView(observations, dom, options = {}) {
  if (!Array.isArray(observations) || observations.length === 0) return;
  if (options.isOffline) return;
  if (typeof document !== 'undefined' && document.body?.dataset?.kryssTour === '1') return;
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem('network_mode_v1') === 'offline') return;
  } catch {
    // Ignorer
  }
  const nowMs = options.nowMs ?? Date.now();
  if (lastAutoPreflightTs > 0 && (nowMs - lastAutoPreflightTs) < AUTO_PREFLIGHT_COOLDOWN_MS) {
    return;
  }
  lastAutoPreflightTs = nowMs;
  void runAo3PreflightCheck(dom, { observations, checkFn: options.checkFn });
}

/**
 * Markerar observasjonar som sendte til AO3 og ventar på stadfesting.
 *
 * @param {Array<object>} observations
 */
export function markObservationsAo3Pending(observations) {
  if (!Array.isArray(observations)) return;
  for (const obs of observations) {
    if (obs && !obs.sentTs) {
      obs.ao3PendingConfirm = true;
    }
  }
}

/**
 * Stadfestar at ventande observasjonar vart lagra i AO3, eller set dei tilbake til klare for eksport.
 *
 * @param {Array<object>} observations
 * @param {boolean} confirmed
 * @param {{ saveState?: Function, doRenderObservations?: Function, appendSentBatch?: Function, showToast?: Function }} [callbacks]
 * @returns {Array<object>} dei oppdaterte observasjonane
 */
export function resolveAo3PendingObservations(observations, confirmed, callbacks = {}) {
  if (!Array.isArray(observations)) return [];
  const pending = observations.filter((o) => o && o.ao3PendingConfirm && !o.sentTs);
  if (!pending.length) return [];

  if (confirmed) {
    const sentTs = new Date().toISOString();
    for (const obs of pending) {
      delete obs.ao3PendingConfirm;
      obs.sentTs = sentTs;
    }
    const logBatch = typeof callbacks.appendSentBatch === 'function' ? callbacks.appendSentBatch : defaultAppendSentBatch;
    if (typeof logBatch === 'function') {
      logBatch(pending.map((o) => {
        const { photo, _photoMarker, ...rest } = o;
        return photo ? { ...rest, hadPhoto: true } : rest;
      }));
    }
    callbacks.showToast?.('✓ Funna er stadfesta som lagra i AO3');
  } else {
    for (const obs of pending) {
      delete obs.ao3PendingConfirm;
    }
    callbacks.showToast?.('Funna er behaldne som ikkje leverte');
  }

  callbacks.saveState?.();
  callbacks.doRenderObservations?.();
  return pending;
}

/**
 * Viser eller skjuler to-stegs stadfestingsdialog/-banner når observasjonar ventar på stadfesting frå AO3.
 *
 * @param {Array<object>} observations
 * @param {object} dom
 * @param {{ saveState?: Function, doRenderObservations?: Function, appendSentBatch?: Function, showToast?: Function }} [callbacks]
 */
export function syncAo3PendingConfirmBanner(observations, dom, callbacks = {}) {
  if (typeof document === 'undefined') return;
  const pending = Array.isArray(observations)
    ? observations.filter((o) => o && o.ao3PendingConfirm && !o.sentTs)
    : [];

  const existing = document.getElementById('ao3-confirm-banner');
  if (!pending.length) {
    if (existing) {
      existing.style.display = 'none';
      existing.replaceChildren();
    }
    return;
  }

  const banner = ensureBanner(dom, 'ao3-confirm-banner');
  if (!banner) return;

  banner.style.cssText = 'display:block;margin:0 0 10px;padding:12px;border-radius:8px;font-size:0.9rem;background:rgba(234,179,8,0.12);border:1px solid rgba(234,179,8,0.45);color:var(--text,#e5e7eb);';
  banner.setAttribute('role', 'region');
  banner.setAttribute('aria-label', 'Stadfest lagring i AO3');

  const count = pending.length;
  const title = document.createElement('p');
  title.style.cssText = 'margin:0 0 10px;font-weight:600;line-height:1.4;';
  title.textContent = `Sendt til AO3 – ventar på stadfesting (${count} ${count === 1 ? 'funn' : 'funn'})`;

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;flex-direction:column;gap:8px;';

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.id = 'ao3-confirm-saved-btn';
  confirmBtn.className = 'btn btn-primary-action';
  confirmBtn.style.cssText = 'min-height:44px;width:100%;';
  confirmBtn.textContent = 'Stadfest at funna er lagra i AO3';
  confirmBtn.addEventListener('click', () => {
    resolveAo3PendingObservations(observations, true, callbacks);
    syncAo3PendingConfirmBanner(observations, dom, callbacks);
  });

  const failedBtn = document.createElement('button');
  failedBtn.type = 'button';
  failedBtn.id = 'ao3-confirm-failed-btn';
  failedBtn.className = 'btn btn-secondary-action';
  failedBtn.style.cssText = 'min-height:44px;width:100%;';
  failedBtn.textContent = 'Lagring feila i AO3 – behald som ikkje levert';
  failedBtn.addEventListener('click', () => {
    resolveAo3PendingObservations(observations, false, callbacks);
    syncAo3PendingConfirmBanner(observations, dom, callbacks);
  });

  actions.appendChild(confirmBtn);
  actions.appendChild(failedBtn);
  banner.replaceChildren(title, actions);
}

