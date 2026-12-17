/**
 * ao3-health.js — To-stegs stadfesting etter eksport/publisering mot
 * Artsobservasjoner 3 (AO3).
 *
 * Førehandssjekken om AO3 er oppe eller nede er fjerna inntil vidare slik at
 * brukaren aldri blir blokkert frå å publisera når AO3 faktisk fungerer.
 */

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
    const logBatch = typeof callbacks.appendSentBatch === 'function' ? callbacks.appendSentBatch : null;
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

