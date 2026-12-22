/**
 * whisper-settings-ui.js — Innstillings-UI for «Offline taleattkjenning» (NB-Whisper).
 *
 * Styrer oversikt over modellvariantar (CPU WASM / GPU WebGPU), status og lagringsstorleik
 * frå Cache Storage, byte av aktiv modell, nedlasting med sanntids framdrift per modell
 * og sletting av éin og éin modell.
 */

import { t } from './i18n.js';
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
    readWhisperWorkerDiagnostics,
    WHISPER_DIAG_KEY,
    WHISPER_REC_DIAG_KEY,
    WHISPER_WORKER_DIAG_KEY,
} from './whisper-manager.js';
import {
    getLocalLearnedPairs,
    deleteLocalLearnedPair,
    clearAllLocalLearnedPairs,
    isSpeechSyncEnabled,
    setSpeechSyncEnabled,
    getSpeechSyncMeta,
    getSpeechSyncQueue,
    getSpeechSyncAuthStatus,
    confirmAoAccountForSpeechSync,
    syncSpeechPairsNow,
    deleteAllSyncedSpeechPairsFromServer,
    exportSpeechPairsJson,
    importSpeechPairsFromText,
} from './speech-learning.js';
import {
    MIC_PREF_KEY,
    MIC_MODE_AUTO_INTERNAL,
    MIC_MODE_DEFAULT,
    MIC_MODE_DEVICE,
    getMicrophonePreference,
    setMicrophonePreference,
    listAudioInputDevices,
    requestMicrophonePermissionForList,
} from './audio-recorder.js';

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
    const workerDiagInfo = section.querySelector('#whisper-worker-diag-info');
    const modelsList = section.querySelector('#whisper-models-list');
    const backendSelect = section.querySelector('#whisper-backend-select');
    const progressWrap = section.querySelector('#whisper-progress-wrap');
    const progressBar = section.querySelector('#whisper-progress-bar');
    const progressText = section.querySelector('#whisper-progress-text');
    const downloadBtn = section.querySelector('#whisper-download-btn');
    const deleteBtn = section.querySelector('#whisper-delete-btn');
    const errorBox = section.querySelector('#whisper-error-box');
    const micSelect = section.querySelector('#whisper-mic-select');
    const micRefreshBtn = section.querySelector('#whisper-mic-refresh-btn');
    const micStatus = section.querySelector('#whisper-mic-status');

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
        micDevices: [],
        micRefreshing: false,
        micStatusMessage: '',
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
            row.className = m.active ? 'whisper-model-row is-active' : 'whisper-model-row';
            row.dataset.variantId = m.id;
            row.style.cssText = [
                'display:flex',
                'flex-direction:column',
                'gap:6px',
                'padding:10px 12px',
                'border-radius:10px',
                `border:1px solid ${m.active ? 'var(--felt-positive-border, var(--felt-warm-border, rgba(16,185,129,0.45)))' : 'var(--felt-border, rgba(148,163,184,0.28))'}`,
                `background:${m.active ? 'var(--felt-positive-soft, var(--felt-subtle, #ebebea))' : 'var(--felt-surface, var(--card-bg, #ffffff))'}`,
            ].join(';');

            const top = document.createElement('div');
            top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';

            const left = document.createElement('div');
            left.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;';

            const titleLine = document.createElement('div');
            titleLine.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';

            const title = document.createElement('span');
            title.style.cssText = 'font-weight:600;font-size:0.88em;color:var(--felt-ink, var(--text, #141412));';
            title.textContent = m.label;
            titleLine.appendChild(title);

            const badgeLabel = m.badgeKey ? t(m.badgeKey) : m.badge;
            if (m.active) {
                const activeBadge = document.createElement('span');
                activeBadge.className = 'whisper-model-active-badge';
                activeBadge.style.cssText = 'font-size:0.72em;font-weight:700;padding:2px 7px;border-radius:999px;background:var(--felt-positive-soft, rgba(16,185,129,0.16));color:var(--felt-positive, #047857);border:1px solid var(--felt-positive-border, rgba(16,185,129,0.4));';
                activeBadge.textContent = 'Aktiv';
                titleLine.appendChild(activeBadge);
            }
            if (badgeLabel && (!m.active || m.recommended)) {
                const tag = document.createElement('span');
                tag.className = m.recommended ? 'whisper-model-recommended-badge' : 'whisper-model-alt-badge';
                tag.style.cssText = m.recommended
                    ? 'font-size:0.72em;font-weight:700;padding:2px 7px;border-radius:999px;background:var(--felt-warm-soft, rgba(22,22,20,0.08));color:var(--felt-warm, #161614);border:1px solid var(--felt-warm-border, rgba(22,22,20,0.34));'
                    : 'font-size:0.72em;font-weight:600;padding:2px 7px;border-radius:999px;background:var(--felt-subtle, #ebebea);color:var(--felt-ink-secondary, #2c2a25);border:1px solid var(--felt-border, #d8d8d6);';
                tag.textContent = badgeLabel;
                titleLine.appendChild(tag);
            }

            const statusLine = document.createElement('div');
            statusLine.className = 'whisper-model-status-line';
            statusLine.style.cssText = 'font-size:0.78em;color:var(--felt-ink-muted, var(--muted, #4a473f));';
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

            const descText = m.descriptionKey ? t(m.descriptionKey) : '';
            if (descText) {
                const descLine = document.createElement('div');
                descLine.className = 'whisper-model-desc';
                descLine.style.cssText = 'font-size:0.76em;line-height:1.35;color:var(--felt-ink-muted, var(--muted, #4a473f));margin-top:2px;';
                descLine.textContent = descText;
                left.appendChild(descLine);
            }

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

        if (workerDiagInfo) {
            const wDiag = typeof readWhisperWorkerDiagnostics === 'function'
                ? readWhisperWorkerDiagnostics()
                : null;
            const hasActivity = Boolean(
                wDiag && (
                    wDiag.attemptCount > 0 ||
                    (Array.isArray(wDiag.history) && wDiag.history.length > 0) ||
                    wDiag.workerStatus !== 'idle' ||
                    wDiag.sessionLoaded ||
                    wDiag.lastError
                )
            );
            if (hasActivity) {
                const statusLabel = wDiag.workerStatus || 'idle';
                const workerNum = wDiag.workerId > 0 ? `#${wDiag.workerId}` : '–';
                const sessionLabel = wDiag.sessionLoaded ? 'økt lasta' : 'økt ikkje lasta';
                const threads = Number(wDiag.numThreads) || 1;
                const isoParts = [
                    `${threads} ${threads === 1 ? 'tråd' : 'trådar'}`,
                    `COI:${wDiag.crossOriginIsolated ? '1' : '0'}`,
                    `SAB:${wDiag.hasSharedArrayBuffer ? '1' : '0'}`,
                ].join(' · ');
                const parts = [`Worker: ${statusLabel} (${workerNum}, ${sessionLabel}, ${isoParts})`];
                if (Array.isArray(wDiag.history) && wDiag.history.length > 0) {
                    const runs = wDiag.history.slice(0, 4).map((run) => {
                        const reuseTxt = run.sessionReused ? 'gjenbrukt' : 'ny';
                        if (run.status === 'transcribing' || run.status === 'loading') {
                            return `#${run.attempt}: ${run.status}… (${reuseTxt})`;
                        }
                        if (run.status === 'error') {
                            const ms = typeof run.durationMs === 'number' ? ` ${run.durationMs} ms` : '';
                            return `#${run.attempt}: error${ms} (${reuseTxt})`;
                        }
                        const ms = typeof run.durationMs === 'number' ? `${run.durationMs} ms` : '–';
                        return `#${run.attempt}: ${ms} (${reuseTxt})`;
                    });
                    parts.push(`Søk: ${runs.join(' · ')}`);
                }
                if (wDiag.lastError) {
                    parts.push(`Feil: ${wDiag.lastError}`);
                }
                workerDiagInfo.textContent = parts.join(' | ');
                workerDiagInfo.style.display = 'block';
            } else {
                workerDiagInfo.textContent = '';
                workerDiagInfo.style.display = 'none';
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

        renderMicrophoneSelector();
    }

    function encodeMicOptionValue(pref) {
        if (!pref || pref.mode === MIC_MODE_AUTO_INTERNAL) return MIC_MODE_AUTO_INTERNAL;
        if (pref.mode === MIC_MODE_DEFAULT) return MIC_MODE_DEFAULT;
        if (pref.mode === MIC_MODE_DEVICE && pref.deviceId) {
            return `${MIC_MODE_DEVICE}:${pref.deviceId}`;
        }
        return MIC_MODE_AUTO_INTERNAL;
    }

    function renderMicrophoneSelector() {
        if (!micSelect) return;
        const pref = getMicrophonePreference();
        const devices = Array.isArray(currentState.micDevices) ? currentState.micDevices : [];

        micSelect.innerHTML = '';

        const autoOpt = document.createElement('option');
        autoOpt.value = MIC_MODE_AUTO_INTERNAL;
        autoOpt.textContent = t('settings.whisper.mic_auto_internal');
        micSelect.appendChild(autoOpt);

        const defaultOpt = document.createElement('option');
        defaultOpt.value = MIC_MODE_DEFAULT;
        defaultOpt.textContent = t('settings.whisper.mic_default');
        micSelect.appendChild(defaultOpt);

        let savedDeviceFound = false;
        for (const dev of devices) {
            const opt = document.createElement('option');
            opt.value = `${MIC_MODE_DEVICE}:${dev.deviceId}`;
            opt.textContent = dev.label;
            opt.dataset.deviceLabel = dev.label;
            if (pref.mode === MIC_MODE_DEVICE && pref.deviceId === dev.deviceId) {
                savedDeviceFound = true;
            }
            micSelect.appendChild(opt);
        }

        if (pref.mode === MIC_MODE_DEVICE && pref.deviceId && !savedDeviceFound) {
            const disconnectedOpt = document.createElement('option');
            disconnectedOpt.value = `${MIC_MODE_DEVICE}:${pref.deviceId}`;
            const baseLabel = pref.label || pref.deviceId;
            disconnectedOpt.textContent = `${baseLabel} (${t('settings.whisper.mic_disconnected')})`;
            disconnectedOpt.dataset.deviceLabel = pref.label || '';
            micSelect.appendChild(disconnectedOpt);
        }

        micSelect.value = encodeMicOptionValue(pref);

        if (micRefreshBtn) {
            micRefreshBtn.disabled = currentState.micRefreshing;
            micRefreshBtn.textContent = currentState.micRefreshing
                ? t('settings.whisper.mic_refreshing_btn')
                : t('settings.whisper.mic_refresh_btn');
        }

        if (micStatus) {
            if (currentState.micStatusMessage) {
                micStatus.textContent = currentState.micStatusMessage;
                micStatus.style.display = 'block';
            } else {
                micStatus.textContent = '';
                micStatus.style.display = 'none';
            }
        }
    }

    async function refreshMicrophoneList({ requestPermission = false } = {}) {
        if (!micSelect) return;
        currentState.micRefreshing = requestPermission;
        if (requestPermission) {
            currentState.micStatusMessage = '';
            renderMicrophoneSelector();
        }
        try {
            let result = await listAudioInputDevices();
            if (requestPermission && (!result.hasLabels || result.devices.length === 0)) {
                result = await requestMicrophonePermissionForList();
            }
            currentState.micDevices = Array.isArray(result?.devices) ? result.devices : [];
            if (requestPermission) {
                currentState.micStatusMessage = currentState.micDevices.length > 0
                    ? t('settings.whisper.mic_found_count', { n: currentState.micDevices.length })
                    : t('settings.whisper.mic_none_found');
            }
        } catch (err) {
            if (requestPermission) {
                currentState.micStatusMessage = err?.code === 'permission_denied'
                    ? t('settings.whisper.mic_permission_needed')
                    : t('settings.whisper.mic_none_found');
            }
        } finally {
            currentState.micRefreshing = false;
            renderMicrophoneSelector();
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

    if (micSelect) {
        micSelect.addEventListener('change', () => {
            const val = String(micSelect.value || '');
            if (val === MIC_MODE_DEFAULT) {
                setMicrophonePreference({ mode: MIC_MODE_DEFAULT });
            } else if (val.startsWith(`${MIC_MODE_DEVICE}:`)) {
                const deviceId = val.slice(`${MIC_MODE_DEVICE}:`.length);
                const selectedOpt = micSelect.options[micSelect.selectedIndex];
                const label = selectedOpt?.dataset?.deviceLabel || '';
                setMicrophonePreference({ mode: MIC_MODE_DEVICE, deviceId, label });
            } else {
                setMicrophonePreference({ mode: MIC_MODE_AUTO_INTERNAL });
            }
            currentState.micStatusMessage = '';
            renderMicrophoneSelector();
        });
    }

    if (micRefreshBtn) {
        micRefreshBtn.addEventListener('click', () => {
            void refreshMicrophoneList({ requestPermission: true });
        });
    }

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
        navigator.mediaDevices.addEventListener('devicechange', () => {
            void refreshMicrophoneList({ requestPermission: false });
        });
    }

    if (typeof document !== 'undefined') {
        document.addEventListener('i18n:language-changed', render);
    }
    window.addEventListener('i18n:language-changed', render);
    window.addEventListener('whisper:status-changed', (e) => {
        if (e?.detail?.workerStatus && !e?.detail?.status) {
            render();
            return;
        }
        refresh();
    });
    window.addEventListener('storage', (e) => {
        if (
            e.key === WHISPER_DIAG_KEY ||
            e.key === WHISPER_REC_DIAG_KEY ||
            e.key === WHISPER_WORKER_DIAG_KEY ||
            e.key === MIC_PREF_KEY
        ) {
            render();
        }
    });

    render();
    refresh();
    void refreshMicrophoneList({ requestPermission: false });
    initSpeechLearningSettingsUI(root);

    return { refresh, refreshMicrophoneList };
}

/**
 * Formaterer ISO-tidsstempel til kort leseleg lokalt tidspunkt.
 *
 * @param {string | null} iso
 * @returns {string}
 */
function formatSyncTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try {
        return d.toLocaleString(undefined, {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return d.toISOString().slice(0, 16).replace('T', ' ');
    }
}

/**
 * Initialiserer seksjonen «Sjølvlærande talegjenkjenning» i settings.html.
 * Alle brukardata blir rendra med `textContent` (aldri HTML-injisering).
 *
 * @param {Document | HTMLElement} [root=document]
 * @returns {{ render: () => void } | null}
 */
export function initSpeechLearningSettingsUI(root = document) {
    const section = root.querySelector('#speech-learning-settings');
    if (!section) return null;

    const syncToggle = section.querySelector('#sync-speech-pairs');
    const syncControlsEl = section.querySelector('#speech-learning-sync-controls');
    const accountBadgeEl = section.querySelector('#speech-learning-account-badge');
    const lastSyncEl = section.querySelector('#speech-learning-last-sync');
    const pendingEl = section.querySelector('#speech-learning-pending-count');
    const syncNowBtn = section.querySelector('#speech-learning-sync-now-btn');
    const loginBtn = section.querySelector('#speech-learning-login-btn');
    const deleteServerBtn = section.querySelector('#speech-learning-delete-server-btn');
    const deleteServerConfirmBox = section.querySelector('#speech-learning-delete-server-confirm');
    const deleteServerConfirmText = section.querySelector('#speech-learning-delete-server-confirm-text');
    const deleteServerYesBtn = section.querySelector('#speech-learning-delete-server-yes');
    const deleteServerNoBtn = section.querySelector('#speech-learning-delete-server-no');

    const authBox = section.querySelector('#speech-sync-auth-box');
    const authForm = section.querySelector('#speech-sync-auth-form');
    const authUserInput = section.querySelector('#speech-sync-auth-username');
    const authPassInput = section.querySelector('#speech-sync-auth-password');
    const authSubmitBtn = section.querySelector('#speech-sync-auth-submit');
    const authCancelBtn = section.querySelector('#speech-sync-auth-cancel');

    const countEl = section.querySelector('#speech-learning-count');
    const toggleListBtn = section.querySelector('#speech-learning-toggle-list-btn');
    const exportBtn = section.querySelector('#speech-learning-export-btn');
    const importBtn = section.querySelector('#speech-learning-import-btn');
    const importFileInput = section.querySelector('#speech-learning-import-file');
    const resetBtn = section.querySelector('#speech-learning-reset-btn');
    const resetConfirmBox = section.querySelector('#speech-learning-reset-confirm');
    const resetConfirmText = section.querySelector('#speech-learning-reset-confirm-text');
    const resetYesBtn = section.querySelector('#speech-learning-reset-yes');
    const resetNoBtn = section.querySelector('#speech-learning-reset-no');
    const statusEl = section.querySelector('#speech-learning-status');
    const pairsListEl = section.querySelector('#speech-learning-pairs-list');

    let listOpen = false;
    let syncingNow = false;
    let authFormOpen = false;
    let serverDeleteConfirmOpen = false;
    let resetConfirmOpen = false;

    function setStatus(message, tone = 'info') {
        if (!statusEl) return;
        const clean = String(message || '').trim();
        statusEl.textContent = clean;
        statusEl.dataset.tone = tone;
        statusEl.hidden = !clean;
    }

    function formatCountText(n) {
        if (n === 0) return t('settings.speech_learning.count_zero');
        if (n === 1) return t('settings.speech_learning.count_one');
        return t('settings.speech_learning.count_summary', { n });
    }

    function renderPairsList(pairs) {
        if (!pairsListEl) return;
        pairsListEl.style.display = listOpen ? 'flex' : 'none';
        if (!listOpen) return;

        pairsListEl.textContent = '';
        if (!pairs.length) {
            const empty = document.createElement('div');
            empty.style.cssText = 'font-size:0.84em;color:var(--muted,#94a3b8);padding:4px 0;';
            empty.textContent = t('settings.speech_learning.empty_list');
            pairsListEl.appendChild(empty);
            return;
        }

        // Lista frå getLocalLearnedPairs() er allereie sortert alfabetisk
        for (const pair of pairs) {
            const row = document.createElement('div');
            row.className = 'speech-learning-pair-row';
            row.style.cssText = [
                'display:flex',
                'align-items:center',
                'justify-content:space-between',
                'gap:8px',
                'padding:6px 10px',
                'border-radius:8px',
                'border:1px solid var(--felt-border, rgba(148,163,184,0.22))',
                'background:var(--felt-surface, rgba(15,23,42,0.35))',
            ].join(';');

            const text = document.createElement('span');
            text.style.cssText = 'font-size:0.85em;color:var(--felt-ink, var(--text, #e5e7eb));word-break:break-word;';
            const displaySpecies = pair.speciesDisplayName || pair.speciesName;
            const countSuffix = (Number(pair.count) || 1) > 1 ? ` (${pair.count}×)` : '';
            text.textContent = `«${pair.rawNormalized}» → ${displaySpecies}${countSuffix}`;

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'whisper-btn-danger';
            delBtn.style.cssText = 'min-height:44px;min-width:56px;padding:6px 10px;font-size:0.8em;flex-shrink:0;';
            delBtn.textContent = t('settings.speech_learning.delete_pair_btn');
            delBtn.setAttribute('aria-label', t('settings.speech_learning.delete_pair_aria', { raw: pair.rawNormalized }));
            delBtn.addEventListener('click', () => {
                deleteLocalLearnedPair(pair);
                render();
            });

            row.appendChild(text);
            row.appendChild(delBtn);
            pairsListEl.appendChild(row);
        }
    }

    function renderSyncPanel() {
        const enabled = isSpeechSyncEnabled();
        const meta = getSpeechSyncMeta();
        const queue = getSpeechSyncQueue();
        const auth = getSpeechSyncAuthStatus();

        if (syncToggle) {
            syncToggle.checked = enabled;
        }
        if (syncControlsEl) {
            syncControlsEl.hidden = !enabled && !auth.hasSyncSession;
        }
        if (accountBadgeEl) {
            const alias = auth.session?.kontoAlias || auth.username || '';
            if (alias) {
                accountBadgeEl.textContent = t('settings.speech_learning.auth_account_badge', { alias });
                accountBadgeEl.hidden = false;
            } else {
                accountBadgeEl.textContent = '';
                accountBadgeEl.hidden = true;
            }
        }
        if (lastSyncEl) {
            const formatted = formatSyncTimestamp(meta.lastSyncAt);
            lastSyncEl.textContent = formatted
                ? t('settings.speech_learning.last_sync', { time: formatted })
                : t('settings.speech_learning.last_sync_never');
        }
        if (pendingEl) {
            if (enabled && queue.length > 0) {
                pendingEl.textContent = t('settings.speech_learning.pending_changes', { n: queue.length });
                pendingEl.hidden = false;
            } else {
                pendingEl.textContent = '';
                pendingEl.hidden = true;
            }
        }
        const setBtnText = (btn, label) => {
            if (!btn) return;
            const span = btn.querySelector('.ui-btn-label');
            if (span) span.textContent = label;
            else btn.textContent = label;
        };

        const needsSyncAuth = !auth.hasSyncSession || meta.needsAuth;
        if (syncNowBtn) {
            syncNowBtn.disabled = syncingNow || !enabled;
            setBtnText(syncNowBtn, syncingNow
                ? t('settings.speech_learning.syncing_btn')
                : t('settings.speech_learning.sync_now_btn'));
            syncNowBtn.className = `${needsSyncAuth ? 'whisper-btn-secondary' : 'whisper-btn-primary'} ui-inline-ico`;
        }
        if (loginBtn) {
            loginBtn.disabled = syncingNow;
            if (auth.hasAoLogin && needsSyncAuth) {
                setBtnText(loginBtn, t('settings.speech_learning.login_confirm_btn'));
            } else {
                setBtnText(loginBtn, t('settings.speech_learning.login_btn'));
            }
            loginBtn.className = `${needsSyncAuth ? 'whisper-btn-primary' : 'whisper-btn-secondary'} ui-inline-ico`;
            loginBtn.setAttribute('aria-expanded', String(authFormOpen));
        }
        if (deleteServerBtn) {
            deleteServerBtn.disabled = syncingNow;
            setBtnText(deleteServerBtn, t('settings.speech_learning.delete_server_btn'));
        }

        const showAuthNotice = enabled && needsSyncAuth;
        if (authBox) {
            authBox.hidden = !showAuthNotice && !authFormOpen;
        }
        if (authForm) {
            authForm.hidden = !authFormOpen;
        }
        if (authSubmitBtn) {
            setBtnText(authSubmitBtn, enabled
                ? t('settings.speech_learning.auth_submit_btn')
                : t('settings.speech_learning.login_btn'));
        }
        if (authUserInput) {
            const userLabel = t('settings.speech_learning.auth_username_placeholder');
            authUserInput.placeholder = userLabel;
            authUserInput.setAttribute('aria-label', userLabel);
            if (!authUserInput.value && auth.username) {
                authUserInput.value = auth.username;
            }
        }
        if (authPassInput) {
            const passLabel = t('settings.speech_learning.auth_password_placeholder');
            authPassInput.placeholder = passLabel;
            authPassInput.setAttribute('aria-label', passLabel);
        }
        if (deleteServerConfirmBox) {
            deleteServerConfirmBox.hidden = !serverDeleteConfirmOpen;
        }
        if (deleteServerConfirmText) {
            deleteServerConfirmText.textContent = t('settings.speech_learning.delete_server_confirm');
        }
    }

    function render() {
        const setBtnText = (btn, label) => {
            if (!btn) return;
            const span = btn.querySelector('.ui-btn-label');
            if (span) span.textContent = label;
            else btn.textContent = label;
        };
        const pairs = getLocalLearnedPairs();
        if (countEl) {
            countEl.textContent = formatCountText(pairs.length);
        }
        if (toggleListBtn) {
            setBtnText(toggleListBtn, listOpen
                ? t('settings.speech_learning.hide_list_btn')
                : t('settings.speech_learning.toggle_list_btn'));
            toggleListBtn.disabled = pairs.length === 0 && !listOpen;
        }
        if (exportBtn) {
            exportBtn.disabled = pairs.length === 0;
            setBtnText(exportBtn, t('settings.speech_learning.export_btn'));
        }
        if (importBtn) {
            setBtnText(importBtn, t('settings.speech_learning.import_btn'));
        }
        if (resetBtn) {
            resetBtn.disabled = pairs.length === 0;
            setBtnText(resetBtn, t('settings.speech_learning.reset_all_btn'));
        }
        if (resetConfirmBox) {
            resetConfirmBox.hidden = !resetConfirmOpen || pairs.length === 0;
        }
        if (resetConfirmText) {
            resetConfirmText.textContent = t('settings.speech_learning.confirm_reset', { n: pairs.length });
        }
        renderSyncPanel();
        renderPairsList(pairs);
    }

    async function handleSyncNow({ force = true } = {}) {
        if (syncingNow) return;
        syncingNow = true;
        render();
        try {
            const res = await syncSpeechPairsNow({ force });
            if (res.ok) {
                authFormOpen = false;
                const count = res.activeCount ?? getLocalLearnedPairs().length;
                if (res.notModified) {
                    setStatus(t('settings.speech_learning.sync_up_to_date', { n: count }), 'ok');
                } else {
                    setStatus(t('settings.speech_learning.sync_done', { n: count }), 'ok');
                }
            } else if (res.needsAuth || res.errorCode === 'login_required') {
                setStatus(authBox ? '' : t('settings.speech_learning.auth_needed_hint'), 'error');
            } else if (res.errorCode === 'offline') {
                setStatus(t('settings.speech_learning.sync_offline'), 'info');
            } else if (res.errorCode === 'rate_limited') {
                setStatus(t('settings.speech_learning.sync_rate_limited', { seconds: res.retryAfter || 60 }), 'error');
            } else if (res.errorCode === 'quota_exceeded') {
                setStatus(t('settings.speech_learning.sync_quota_exceeded'), 'error');
            } else {
                setStatus(t('settings.speech_learning.sync_error'), 'error');
            }
        } finally {
            syncingNow = false;
            render();
        }
    }

    if (syncToggle) {
        syncToggle.addEventListener('change', () => {
            const enabled = Boolean(syncToggle.checked);
            setSpeechSyncEnabled(enabled);
            serverDeleteConfirmOpen = false;
            if (!enabled) {
                authFormOpen = false;
                setStatus('');
                render();
            } else {
                render();
                void handleSyncNow({ force: true });
            }
        });
    }

    if (syncNowBtn) {
        syncNowBtn.addEventListener('click', () => {
            void handleSyncNow({ force: true });
        });
    }

    if (loginBtn) {
        loginBtn.addEventListener('click', () => {
            authFormOpen = !authFormOpen;
            serverDeleteConfirmOpen = false;
            render();
            if (authFormOpen) {
                if (authUserInput && !authUserInput.value) {
                    authUserInput.focus();
                } else if (authPassInput) {
                    authPassInput.focus();
                }
            }
        });
    }

    if (authCancelBtn) {
        authCancelBtn.addEventListener('click', () => {
            authFormOpen = false;
            if (authPassInput) authPassInput.value = '';
            render();
        });
    }

    if (authForm) {
        authForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const username = authUserInput?.value?.trim() || '';
            const password = authPassInput?.value || '';
            if (!username || !password) {
                setStatus(t('settings.speech_learning.auth_failed'), 'error');
                return;
            }
            syncingNow = true;
            render();
            try {
                const res = await confirmAoAccountForSpeechSync(username, password);
                if (authPassInput) authPassInput.value = '';
                if (!res.ok) {
                    setStatus(res.error || t('settings.speech_learning.auth_failed'), 'error');
                    syncingNow = false;
                    render();
                    return;
                }
                authFormOpen = false;
                syncingNow = false;
                if (isSpeechSyncEnabled()) {
                    await handleSyncNow({ force: true });
                } else {
                    const alias = res.sesjon?.kontoAlias || username;
                    setStatus(t('settings.speech_learning.login_done', { alias }), 'ok');
                    render();
                }
            } catch {
                if (authPassInput) authPassInput.value = '';
                syncingNow = false;
                setStatus(t('settings.speech_learning.auth_failed'), 'error');
                render();
            }
        });
    }

    if (deleteServerBtn) {
        deleteServerBtn.addEventListener('click', () => {
            serverDeleteConfirmOpen = !serverDeleteConfirmOpen;
            if (serverDeleteConfirmOpen) authFormOpen = false;
            render();
        });
    }

    if (deleteServerNoBtn) {
        deleteServerNoBtn.addEventListener('click', () => {
            serverDeleteConfirmOpen = false;
            render();
        });
    }

    if (deleteServerYesBtn) {
        deleteServerYesBtn.addEventListener('click', async () => {
            serverDeleteConfirmOpen = false;
            syncingNow = true;
            render();
            try {
                const res = await deleteAllSyncedSpeechPairsFromServer();
                if (res.ok) {
                    setStatus(t('settings.speech_learning.delete_server_done', { n: res.deletedCount ?? 0 }), 'ok');
                } else if (res.needsAuth || res.errorCode === 'login_required') {
                    authFormOpen = true;
                    setStatus(t('settings.speech_learning.auth_needed_hint'), 'error');
                } else if (res.errorCode === 'rate_limited') {
                    setStatus(t('settings.speech_learning.sync_rate_limited', { seconds: 60 }), 'error');
                } else {
                    setStatus(t('settings.speech_learning.delete_server_error'), 'error');
                }
            } finally {
                syncingNow = false;
                render();
            }
        });
    }

    if (toggleListBtn) {
        toggleListBtn.addEventListener('click', () => {
            listOpen = !listOpen;
            render();
        });
    }

    if (exportBtn) {
        exportBtn.addEventListener('click', () => {
            const pairs = getLocalLearnedPairs();
            if (!pairs.length) return;
            const jsonText = exportSpeechPairsJson();
            const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const dateTag = new Date().toISOString().slice(0, 10);
            const a = document.createElement('a');
            a.href = url;
            a.download = `kryss-tale-tekstpar-${dateTag}.json`;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setStatus(t('settings.speech_learning.export_done', { n: pairs.length }), 'ok');
        });
    }

    if (importBtn && importFileInput) {
        importBtn.addEventListener('click', () => {
            importFileInput.value = '';
            importFileInput.click();
        });
        importFileInput.addEventListener('change', async () => {
            const file = importFileInput.files?.[0];
            importFileInput.value = '';
            if (!file) return;
            try {
                const text = typeof file.text === 'function'
                    ? await file.text()
                    : await new Promise((resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(String(reader.result || ''));
                        reader.onerror = () => reject(reader.error || new Error('read_error'));
                        reader.readAsText(file, 'utf-8');
                    });
                const res = importSpeechPairsFromText(text);
                if (res.ok) {
                    setStatus(
                        t('settings.speech_learning.import_done', {
                            imported: res.imported,
                            updated: res.updated,
                            skipped: res.skipped,
                        }),
                        'ok'
                    );
                } else {
                    const key = `settings.speech_learning.import_error_${res.errorCode || 'invalid_json'}`;
                    setStatus(t(key), 'error');
                }
            } catch {
                setStatus(t('settings.speech_learning.import_error_invalid_json'), 'error');
            }
            render();
        });
    }

    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            const pairs = getLocalLearnedPairs();
            if (!pairs.length) return;
            if (resetConfirmBox) {
                resetConfirmOpen = !resetConfirmOpen;
                render();
                return;
            }
            clearAllLocalLearnedPairs();
            listOpen = false;
            setStatus(t('settings.speech_learning.reset_done'), 'ok');
            render();
        });
    }

    if (resetNoBtn) {
        resetNoBtn.addEventListener('click', () => {
            resetConfirmOpen = false;
            render();
        });
    }

    if (resetYesBtn) {
        resetYesBtn.addEventListener('click', () => {
            clearAllLocalLearnedPairs();
            resetConfirmOpen = false;
            listOpen = false;
            setStatus(t('settings.speech_learning.reset_done'), 'ok');
            render();
        });
    }

    if (typeof window !== 'undefined') {
        window.addEventListener('speech-learning:changed', render);
        window.addEventListener('i18n:language-changed', render);
    }

    render();
    return { render };
}
