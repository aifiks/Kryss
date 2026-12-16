/**
 * whisper-settings-ui.js — Innstillings-UI for «Offline taleattkjenning» (NB-Whisper).
 *
 * Styrer oversikt over modellvariantar (CPU WASM / GPU WebGPU), status og lagringsstorleik
 * frå Cache Storage, byte av aktiv modell, nedlasting med sanntids framdrift per modell
 * og sletting av éin og éin modell.
 */

import { t } from './i18n.js?v=v1.75.5';
import {
    getWhisperModelStatus,
    getWhisperModelsStatus,
    selectWhisperModelVariant,
    downloadWhisperModel,
    downloadWhisperModelVariant,
    deleteWhisperModel,
    deleteWhisperModelVariant,
    formatBytesToMB,
    getPreferredWhisperBackend,
    setPreferredWhisperBackend,
    warmUpWhisperWorker,
    readLastWhisperDiagnostics,
    readLastRecordingDiagnostics,
} from './whisper-manager.js';

const TALE_KEY = 'taleKommandoer_v1';

/**
 * Formaterer MB med norsk desimalkomma.
 *
 * @param {number} bytes
 * @returns {string}
 */
function formatMbNo(bytes) {
    return formatBytesToMB(bytes).replace(/\s*MB$/i, '');
}

function formatBackendSummary(device, dtype, numThreads) {
    if (!device) return '';
    if (device === 'webgpu') {
        return `GPU (WebGPU · ${dtype || 'fp32/q4'})`;
    }
    const threads = Number(numThreads) || 1;
    const threadLabel = threads === 1 ? '1 tråd' : `${threads} trådar`;
    return `CPU (WASM · ${dtype || 'q8'} · ${threadLabel})`;
}

/**
 * Initialiserer seksjonen «Offline taleattkjenning» i settings.html.
 *
 * @param {Document | HTMLElement} [root=document]
 * @returns {{ refresh: () => Promise<void> } | null}
 */
export function initWhisperSettingsUI(root = document) {
    const section = root.querySelector('#whisper-settings-section');
    if (!section) return null;

    const statusBadge = section.querySelector('#whisper-status-badge');
    const statusText = section.querySelector('#whisper-status-text');
    const sizeInfo = section.querySelector('#whisper-size-info');
    const diagInfo = section.querySelector('#whisper-diag-info');
    const recDiagInfo = section.querySelector('#whisper-rec-diag-info');
    const modelsList = section.querySelector('#whisper-models-list');
    const backendSelect = section.querySelector('#whisper-backend-select');
    const progressWrap = section.querySelector('#whisper-progress-wrap');
    const progressBar = section.querySelector('#whisper-progress-bar');
    const progressText = section.querySelector('#whisper-progress-text');
    const downloadBtn = section.querySelector('#whisper-download-btn');
    const deleteBtn = section.querySelector('#whisper-delete-btn');
    const errorBox = section.querySelector('#whisper-error-box');

    let currentState = {
        status: 'not_downloaded', // 'not_downloaded' | 'downloading' | 'ready'
        downloadingVariantId: null,
        percent: 0,
        loadedBytes: 0,
        totalBytes: 0,
        cachedBytes: 0,
        device: null,
        dtype: null,
        numThreads: 1,
        models: [],
        errorMessage: '',
    };

    function activateTaleSetting() {
        try {
            localStorage.setItem(TALE_KEY, '1');
            const taleToggle = root.getElementById ? root.getElementById('tale-kommandoer') : document.getElementById('tale-kommandoer');
            if (taleToggle && 'checked' in taleToggle) {
                taleToggle.checked = true;
            }
        } catch {
            // Ignorer lagringsfeil
        }
    }

    function renderModelsList() {
        if (!modelsList) return;
        const models = Array.isArray(currentState.models) ? currentState.models : [];
        const isAnyDownloading = currentState.status === 'downloading';

        modelsList.innerHTML = '';
        for (const m of models) {
            const isThisDownloading = isAnyDownloading && currentState.downloadingVariantId === m.id;
            const row = document.createElement('div');
            row.className = 'whisper-model-row';
            row.dataset.variantId = m.id;
            row.style.cssText = [
                'display:flex',
                'flex-direction:column',
                'gap:6px',
                'padding:10px 12px',
                'border-radius:8px',
                `border:1px solid ${m.active ? 'rgba(52,211,153,0.55)' : 'rgba(148,163,184,0.28)'}`,
                `background:${m.active ? 'rgba(16,185,129,0.08)' : 'rgba(15,23,42,0.45)'}`,
            ].join(';');

            const top = document.createElement('div');
            top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';

            const left = document.createElement('div');
            left.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;';

            const titleLine = document.createElement('div');
            titleLine.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';

            const title = document.createElement('span');
            title.style.cssText = 'font-weight:600;font-size:0.88em;color:var(--text,#f8fafc);';
            title.textContent = m.label;
            titleLine.appendChild(title);

            if (m.active) {
                const activeBadge = document.createElement('span');
                activeBadge.className = 'whisper-model-active-badge';
                activeBadge.style.cssText = 'font-size:0.72em;font-weight:700;padding:1px 6px;border-radius:999px;background:rgba(16,185,129,0.22);color:#6ee7b7;border:1px solid rgba(52,211,153,0.45);';
                activeBadge.textContent = 'Aktiv';
                titleLine.appendChild(activeBadge);
            } else if (m.badge) {
                const tag = document.createElement('span');
                tag.style.cssText = 'font-size:0.72em;padding:1px 6px;border-radius:999px;background:rgba(148,163,184,0.16);color:var(--muted,#94a3b8);';
                tag.textContent = m.badge;
                titleLine.appendChild(tag);
            }

            const statusLine = document.createElement('div');
            statusLine.className = 'whisper-model-status-line';
            statusLine.style.cssText = 'font-size:0.78em;color:var(--muted,#94a3b8);';
            if (isThisDownloading) {
                const clamped = Math.max(0, Math.min(100, Math.round(currentState.percent || 0)));
                statusLine.textContent = currentState.totalBytes > 0
                    ? `Lastar ned… ${clamped} % (${formatMbNo(currentState.loadedBytes)} / ${formatMbNo(currentState.totalBytes)} MB)`
                    : `Lastar ned… ${clamped} %`;
            } else if (m.downloaded) {
                const sizeMb = m.cachedBytes > 0 ? formatMbNo(m.cachedBytes) : String(m.approxSizeMB);
                statusLine.textContent = `Lasta ned (${sizeMb} MB)`;
            } else {
                statusLine.textContent = `Ikkje lasta ned (~${m.approxSizeMB} MB)`;
            }

            left.appendChild(titleLine);
            left.appendChild(statusLine);

            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';

            if (m.downloaded) {
                if (!m.active) {
                    const useBtn = document.createElement('button');
                    useBtn.type = 'button';
                    useBtn.className = 'whisper-btn-primary';
                    useBtn.style.cssText = 'padding:5px 10px;font-size:0.78em;';
                    useBtn.dataset.action = 'select';
                    useBtn.dataset.variantId = m.id;
                    useBtn.disabled = isAnyDownloading;
                    useBtn.textContent = 'Bruk';
                    actions.appendChild(useBtn);
                }

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'whisper-btn-danger';
                delBtn.style.cssText = 'padding:5px 10px;font-size:0.78em;';
                delBtn.dataset.action = 'delete';
                delBtn.dataset.variantId = m.id;
                delBtn.disabled = isAnyDownloading;
                delBtn.textContent = 'Slett';
                actions.appendChild(delBtn);
            } else {
                const dlBtn = document.createElement('button');
                dlBtn.type = 'button';
                dlBtn.className = 'whisper-btn-primary';
                dlBtn.style.cssText = 'padding:5px 10px;font-size:0.78em;';
                dlBtn.dataset.action = 'download';
                dlBtn.dataset.variantId = m.id;
                dlBtn.disabled = isAnyDownloading;
                dlBtn.textContent = isThisDownloading ? 'Lastar ned…' : 'Last ned';
                actions.appendChild(dlBtn);
            }

            top.appendChild(left);
            top.appendChild(actions);
            row.appendChild(top);
            modelsList.appendChild(row);
        }
    }

    function render() {
        const { status, percent, loadedBytes, totalBytes, cachedBytes, errorMessage } = currentState;

        if (statusBadge) {
            statusBadge.dataset.status = status;
        }
        if (statusText) {
            if (status === 'downloading') {
                statusText.textContent = t('settings.whisper.status_downloading');
            } else if (status === 'ready') {
                statusText.textContent = t('settings.whisper.status_ready');
            } else {
                statusText.textContent = t('settings.whisper.status_not_downloaded');
            }
        }

        if (sizeInfo) {
            if (status === 'ready' && cachedBytes > 0) {
                const baseText = t('settings.whisper.cached_size', {
                    mb: formatMbNo(cachedBytes),
                });
                const summary = formatBackendSummary(currentState.device, currentState.dtype, currentState.numThreads);
                sizeInfo.textContent = summary ? `${baseText} · ${summary}` : baseText;
                sizeInfo.style.display = 'block';
            } else {
                sizeInfo.textContent = '';
                sizeInfo.style.display = 'none';
            }
        }

        if (diagInfo) {
            const diag = readLastWhisperDiagnostics();
            if (diag && typeof diag.durationMs === 'number') {
                const rawLabel = diag.rawText ? `«${diag.rawText}»` : '(tom)';
                const diagBackend = formatBackendSummary(diag.device, diag.dtype, diag.numThreads);
                diagInfo.textContent = `Siste måling: ${diag.durationMs} ms · ${rawLabel}${diagBackend ? ` · ${diagBackend}` : ''}`;
                diagInfo.style.display = 'block';
            } else {
                diagInfo.textContent = '';
                diagInfo.style.display = 'none';
            }
        }

        if (recDiagInfo) {
            const rec = readLastRecordingDiagnostics();
            if (rec) {
                const parts = [];
                if (typeof rec.rawDurationMs === 'number') {
                    parts.push(`${rec.rawDurationMs} ms → ${rec.trimmedDurationMs ?? 0} ms`);
                }
                if (typeof rec.peak === 'number' || typeof rec.rms === 'number') {
                    parts.push(`peak ${(rec.peak ?? 0).toFixed(4)} / rms ${(rec.rms ?? 0).toFixed(4)}`);
                }
                if (rec.source) {
                    parts.push(`${rec.source}${rec.blobSize ? ` (${rec.blobSize} B)` : ''}`);
                }
                if (rec.error) {
                    parts.push(`Feil: ${rec.error}`);
                }
                recDiagInfo.textContent = parts.length > 0 ? `Siste opptak: ${parts.join(' · ')}` : '';
                recDiagInfo.style.display = parts.length > 0 ? 'block' : 'none';
            } else {
                recDiagInfo.textContent = '';
                recDiagInfo.style.display = 'none';
            }
        }

        renderModelsList();

        if (backendSelect) {
            backendSelect.value = getPreferredWhisperBackend();
            backendSelect.disabled = status === 'downloading';
        }

        if (progressWrap) {
            const showProgress = status === 'downloading';
            progressWrap.style.display = showProgress ? 'block' : 'none';
            if (showProgress) {
                const clamped = Math.max(0, Math.min(100, Math.round(percent)));
                if (progressBar) {
                    progressBar.style.width = `${clamped}%`;
                    progressBar.setAttribute('aria-valuenow', String(clamped));
                }
                if (progressText) {
                    if (totalBytes > 0) {
                        progressText.textContent = t('settings.whisper.progress_with_total', {
                            percent: clamped,
                            loaded: formatMbNo(loadedBytes),
                            total: formatMbNo(totalBytes),
                        });
                    } else if (loadedBytes > 0) {
                        progressText.textContent = t('settings.whisper.progress_loaded_only', {
                            percent: clamped,
                            loaded: formatMbNo(loadedBytes),
                        });
                    } else {
                        progressText.textContent = t('settings.whisper.progress_starting');
                    }
                }
            }
        }

        if (downloadBtn) {
            if (status === 'ready') {
                downloadBtn.style.display = 'none';
            } else {
                downloadBtn.style.display = '';
                downloadBtn.disabled = status === 'downloading';
                downloadBtn.textContent = status === 'downloading'
                    ? t('settings.whisper.downloading_btn')
                    : t('settings.whisper.download_btn');
            }
        }

        if (deleteBtn) {
            const canDelete = status === 'ready' || (status !== 'downloading' && cachedBytes > 0);
            deleteBtn.style.display = canDelete ? '' : 'none';
            deleteBtn.disabled = status === 'downloading';
            deleteBtn.textContent = t('settings.whisper.delete_btn');
        }

        if (errorBox) {
            if (errorMessage) {
                errorBox.textContent = errorMessage;
                errorBox.style.display = 'block';
            } else {
                errorBox.textContent = '';
                errorBox.style.display = 'none';
            }
        }
    }

    async function refresh() {
        if (currentState.status === 'downloading') return;
        try {
            const [info, overview] = await Promise.all([
                getWhisperModelStatus(),
                typeof getWhisperModelsStatus === 'function' ? getWhisperModelsStatus() : Promise.resolve(null),
            ]);
            currentState.status = info.status === 'ready' || info.ready ? 'ready' : 'not_downloaded';
            currentState.cachedBytes = info.cachedBytes || 0;
            currentState.device = info.device || null;
            currentState.dtype = info.dtype || null;
            currentState.numThreads = info.numThreads || 1;
            currentState.models = Array.isArray(overview?.models) ? overview.models : [];
        } catch {
            currentState.status = 'not_downloaded';
            currentState.cachedBytes = 0;
            currentState.models = [];
        }
        render();
    }

    async function handleDownloadVariant(variantId) {
        if (currentState.status === 'downloading') return;

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            currentState.errorMessage = t('settings.whisper.error_offline');
            render();
            return;
        }

        currentState = {
            ...currentState,
            status: 'downloading',
            downloadingVariantId: variantId,
            percent: 0,
            loadedBytes: 0,
            totalBytes: 0,
            errorMessage: '',
        };
        render();

        try {
            const onProgress = (progress) => {
                currentState.percent = progress.percent || 0;
                currentState.loadedBytes = progress.loadedBytes || 0;
                currentState.totalBytes = progress.totalBytes || 0;
                render();
            };

            if (variantId && typeof downloadWhisperModelVariant === 'function') {
                await downloadWhisperModelVariant(variantId, { onProgress });
            } else {
                await downloadWhisperModel({ onProgress });
            }

            currentState.status = 'ready';
            currentState.downloadingVariantId = null;
            currentState.percent = 100;
            activateTaleSetting();
            await refresh();
        } catch (err) {
            currentState.status = currentState.models.some((m) => m.downloaded) ? 'ready' : 'not_downloaded';
            currentState.downloadingVariantId = null;
            currentState.errorMessage = t('settings.whisper.error_download', {
                msg: err?.message || t('common.unknown_error'),
            });
            await refresh();
        }
    }

    if (modelsList) {
        modelsList.addEventListener('click', async (event) => {
            const btn = event.target?.closest?.('button[data-action]');
            if (!btn) return;
            const action = btn.dataset.action;
            const variantId = btn.dataset.variantId;
            if (!variantId || currentState.status === 'downloading') return;

            currentState.errorMessage = '';
            if (action === 'download') {
                await handleDownloadVariant(variantId);
                return;
            }
            if (action === 'select') {
                try {
                    await selectWhisperModelVariant(variantId);
                    await refresh();
                    void warmUpWhisperWorker().then(() => refresh());
                } catch (err) {
                    currentState.errorMessage = err?.message || 'Kunne ikkje byta modell';
                    render();
                }
                return;
            }
            if (action === 'delete') {
                btn.disabled = true;
                try {
                    await deleteWhisperModelVariant(variantId);
                    await refresh();
                } catch (err) {
                    currentState.errorMessage = t('settings.whisper.error_delete', {
                        msg: err?.message || t('common.unknown_error'),
                    });
                    render();
                }
            }
        });
    }

    if (backendSelect) {
        backendSelect.addEventListener('change', () => {
            const chosen = setPreferredWhisperBackend(backendSelect.value);
            currentState.device = chosen;
            currentState.dtype = chosen === 'webgpu' ? 'fp32/q4' : 'q8';
            render();
            if (currentState.status === 'ready') {
                void warmUpWhisperWorker().then(() => refresh());
            }
        });
    }

    if (downloadBtn) {
        downloadBtn.addEventListener('click', async () => {
            await handleDownloadVariant(null);
        });
    }

    if (deleteBtn) {
        deleteBtn.addEventListener('click', async () => {
            if (currentState.status === 'downloading') return;
            deleteBtn.disabled = true;
            currentState.errorMessage = '';
            try {
                await deleteWhisperModel();
                currentState = {
                    status: 'not_downloaded',
                    downloadingVariantId: null,
                    percent: 0,
                    loadedBytes: 0,
                    totalBytes: 0,
                    cachedBytes: 0,
                    device: null,
                    dtype: null,
                    numThreads: 1,
                    models: [],
                    errorMessage: '',
                };
            } catch (err) {
                currentState.errorMessage = t('settings.whisper.error_delete', {
                    msg: err?.message || t('common.unknown_error'),
                });
            } finally {
                deleteBtn.disabled = false;
                render();
            }
        });
    }

    window.addEventListener('i18n:language-changed', render);
    window.addEventListener('whisper:status-changed', () => {
        refresh();
    });

    render();
    refresh();

    return { refresh };
}
