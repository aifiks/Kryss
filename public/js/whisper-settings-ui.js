/**
 * whisper-settings-ui.js — Innstillings-UI for «Offline taleattkjenning» (NB-Whisper).
 *
 * Styrer nedlasting av ONNX-modellen via Web Worker med sanntids fremdriftslinje
 * (prosent og MB lastet ned), tydelig statusindikator («Ikkje lasta ned»,
 * «Lastar ned...», «Klar til bruk offline») og sletting av lagrede modellfiler.
 */

import { t } from './i18n.js?v=v1.75.5';
import {
    getWhisperModelStatus,
    downloadWhisperModel,
    deleteWhisperModel,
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
    const backendSelect = section.querySelector('#whisper-backend-select');
    const progressWrap = section.querySelector('#whisper-progress-wrap');
    const progressBar = section.querySelector('#whisper-progress-bar');
    const progressText = section.querySelector('#whisper-progress-text');
    const downloadBtn = section.querySelector('#whisper-download-btn');
    const deleteBtn = section.querySelector('#whisper-delete-btn');
    const errorBox = section.querySelector('#whisper-error-box');

    let currentState = {
        status: 'not_downloaded', // 'not_downloaded' | 'downloading' | 'ready'
        percent: 0,
        loadedBytes: 0,
        totalBytes: 0,
        cachedBytes: 0,
        device: null,
        dtype: null,
        numThreads: 1,
        errorMessage: '',
    };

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
            if (status === 'ready' && diag && typeof diag.durationMs === 'number') {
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
            if (status === 'ready' && rec) {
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
            const info = await getWhisperModelStatus();
            currentState.status = info.status === 'ready' || info.ready ? 'ready' : 'not_downloaded';
            currentState.cachedBytes = info.cachedBytes || 0;
            currentState.device = info.device || null;
            currentState.dtype = info.dtype || null;
            currentState.numThreads = info.numThreads || 1;
        } catch {
            currentState.status = 'not_downloaded';
            currentState.cachedBytes = 0;
        }
        render();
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
            if (currentState.status === 'downloading') return;

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                currentState.errorMessage = t('settings.whisper.error_offline');
                render();
                return;
            }

            currentState = {
                ...currentState,
                status: 'downloading',
                percent: 0,
                loadedBytes: 0,
                totalBytes: 0,
                errorMessage: '',
            };
            render();

            try {
                const res = await downloadWhisperModel({
                    onProgress: (progress) => {
                        currentState.percent = progress.percent || 0;
                        currentState.loadedBytes = progress.loadedBytes || 0;
                        currentState.totalBytes = progress.totalBytes || 0;
                        render();
                    },
                });

                const info = await getWhisperModelStatus();
                currentState = {
                    status: 'ready',
                    percent: 100,
                    loadedBytes: info.cachedBytes || currentState.loadedBytes,
                    totalBytes: info.cachedBytes || currentState.totalBytes,
                    cachedBytes: info.cachedBytes || currentState.loadedBytes,
                    device: res?.device || info.device || null,
                    errorMessage: '',
                };

                // Aktiver tale-knappen automatisk når modellen er lastet ned
                try {
                    localStorage.setItem(TALE_KEY, '1');
                    const taleToggle = document.getElementById('tale-kommandoer');
                    if (taleToggle && 'checked' in taleToggle) {
                        taleToggle.checked = true;
                    }
                } catch {
                    // Ignorer lagringsfeil
                }

                render();
            } catch (err) {
                currentState.status = 'not_downloaded';
                currentState.errorMessage = t('settings.whisper.error_download', {
                    msg: err?.message || t('common.unknown_error'),
                });
                render();
            }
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
                    percent: 0,
                    loadedBytes: 0,
                    totalBytes: 0,
                    cachedBytes: 0,
                    device: null,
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
