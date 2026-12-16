/**
 * audio-recorder.js — Lydopptak og resampling til 16 kHz mono Float32Array for NB-Whisper.
 *
 * Håndterer mikrofontilgang via getUserMedia, opptak med trygg opprydding av
 * mediespor, dekoding via AudioContext og resampling til 16000 Hz mono PCM.
 * Validerer varighet og lydnivå slik at stillhet eller altfor korte opptak
 * gir tydelige, strukturerte feilkoder til UI.
 */

export const WHISPER_SAMPLE_RATE = 16000;
export const DEFAULT_MIN_DURATION_SEC = 0.25;
export const DEFAULT_MAX_DURATION_SEC = 12;
export const DEFAULT_SILENCE_RMS_THRESHOLD = 0.0015;

const BLUETOOTH_OR_HANDSFREE_RE = /\bbluetooth\b|hands[\s-]?free|handsfree|\bhfp\b|\bsco\b|airpods|galaxy\s*buds|\bbuds\b|earbuds|earphones|carplay|android\s*auto|\bmy\s*car\b|\bcar\s*(?:audio|kit|bt|handsfree|multimedia|system)\b|\buconnect\b|\bmercedes\b|\bvolvo\b|\btoyota\b|\btesla\b|\bvolkswagen\b|\bvw\b|\bskoda\b|\baudi\b|\bbmw\b|\bford\s*sync\b|\bhyundai\b|\bkia\b|\bnissan\b|\bpolestar\b/i;
const EXTERNAL_NON_BT_RE = /\busb\b|\bexternal\b|\bekstern\b|\bwired\b|\bkablet\b|\bkabel\b|\bheadset\b|\bheadphone/i;
const STRONG_INTERNAL_MIC_RE = /speakerphone|built[\s-]?in|innebygd|\binternal\b|\bintern\b|iphone|ipad|høyttalertelefon|høgtalartelefon|telefonmikrofon|phone\s*mic|handset|camcorder|bottom\s*mic|front\s*mic|back\s*mic/i;
const PREFERRED_INTERNAL_MIC_RE = /speakerphone|built[\s-]?in|innebygd|\binternal\b|\bintern\b|iphone|ipad|høyttalertelefon|høgtalartelefon/i;
const EARPIECE_MIC_RE = /\bearpiece\b|\børestykke\b|\bøyretelefon\b/i;
const WIRED_HEADSET_RE = /\bwired\b|\bkablet\b|\bkabel\b/i;

/**
 * Sjekkar om eit lydinngangsnamn ser ut som Bluetooth/handsfree i bil eller trådlaust headset.
 *
 * @param {string} label
 * @returns {boolean}
 */
export function isBluetoothOrHandsfreeLabel(label) {
    const clean = String(label || '').trim();
    if (!clean) return false;
    return BLUETOOTH_OR_HANDSFREE_RE.test(clean);
}

/**
 * Vel deviceId for telefonen/nettbrettet sin interne mikrofon når nettlesaren
 * listar opp separate lydinngangar (t.d. «Speakerphone» / «iPhone Microphone»
 * saman med bilens Bluetooth/handsfree).
 *
 * @param {Array<{ kind?: string, deviceId?: string, label?: string }>} devices
 * @returns {string|null}
 */
export function pickInternalMicrophoneDeviceId(devices) {
    if (!Array.isArray(devices) || devices.length === 0) return null;

    const audioInputs = devices.filter(
        (d) => d && d.kind === 'audioinput' && typeof d.deviceId === 'string' && d.deviceId.trim() !== ''
    );
    if (audioInputs.length === 0) return null;

    const labeledInputs = audioInputs.filter((d) => String(d.label || '').trim() !== '');
    if (labeledInputs.length === 0) return null;

    const hasBluetooth = labeledInputs.some((d) => isBluetoothOrHandsfreeLabel(d.label));
    const hasWiredHeadset = labeledInputs.some(
        (d) => WIRED_HEADSET_RE.test(String(d.label || '')) && !isBluetoothOrHandsfreeLabel(d.label)
    );
    // Ikkje overstyr kabla headset når Bluetooth/handsfree ikkje er tilkopla
    if (hasWiredHeadset && !hasBluetooth) return null;

    let bestId = null;
    let bestScore = 0;

    for (const dev of labeledInputs) {
        const id = dev.deviceId.trim();
        if (id === 'default' || id === 'communications') continue;
        const label = String(dev.label || '').trim();

        if (isBluetoothOrHandsfreeLabel(label)) continue;

        let score = 0;
        if (STRONG_INTERNAL_MIC_RE.test(label) && !EXTERNAL_NON_BT_RE.test(label)) {
            score = PREFERRED_INTERNAL_MIC_RE.test(label) ? 110 : 100;
        } else if (EARPIECE_MIC_RE.test(label) && !EXTERNAL_NON_BT_RE.test(label)) {
            score = 60;
        } else if (hasBluetooth && !EXTERNAL_NON_BT_RE.test(label)) {
            // Når Bluetooth/handsfree er aktiv, føretrekk annan namngitt ikkje-Bluetooth-mikrofon
            score = 30;
        }

        if (score > bestScore) {
            bestScore = score;
            bestId = id;
        }
    }

    return bestId;
}

/**
 * Strukturert feilklasse for lydopptak og mikrofonhåndtering.
 */
export class AudioRecorderError extends Error {
    /**
     * @param {string} code
     * @param {string} message
     * @param {unknown} [cause]
     */
    constructor(code, message, cause) {
        super(message);
        this.name = 'AudioRecorderError';
        this.code = code;
        if (cause !== undefined) {
            this.cause = cause;
        }
    }
}

/**
 * Kartlegger nettleserfeil fra getUserMedia til konsistente feilkoder.
 *
 * @param {unknown} err
 * @returns {AudioRecorderError}
 */
export function classifyMicrophoneError(err) {
    if (err instanceof AudioRecorderError) return err;

    const name = String(err?.name || '');
    const msg = String(err?.message || err || '');

    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        return new AudioRecorderError('permission_denied', 'Mikrofontilgang ble avslått.', err);
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return new AudioRecorderError('no_microphone', 'Fant ingen mikrofon på enheten.', err);
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
        return new AudioRecorderError('busy', 'Mikrofonen er opptatt av en annen app.', err);
    }
    return new AudioRecorderError('unknown', msg || 'Kunne ikke starte lydopptak.', err);
}

/**
 * Beregner RMS-energi (root mean square) for en lydbuffer.
 *
 * @param {Float32Array} samples
 * @returns {number}
 */
export function computeRms(samples) {
    if (!samples || samples.length === 0) return 0;
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        sumSq += s * s;
    }
    return Math.sqrt(sumSq / samples.length);
}

/**
 * Finner høyeste absolutte amplitude (peak) i lydbufferen.
 *
 * @param {Float32Array} samples
 * @returns {number}
 */
export function computePeak(samples) {
    if (!samples || samples.length === 0) return 0;
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
        const a = Math.abs(samples[i]);
        if (a > peak) peak = a;
    }
    return peak;
}

/**
 * Mikser én eller flere lydkanaler til én mono Float32Array.
 *
 * @param {Float32Array[]} channels
 * @returns {Float32Array}
 */
export function mixToMono(channels) {
    if (!Array.isArray(channels) || channels.length === 0) {
        return new Float32Array(0);
    }
    if (channels.length === 1) {
        return new Float32Array(channels[0]);
    }
    const length = channels[0].length;
    const mono = new Float32Array(length);
    const inv = 1 / channels.length;
    for (let ch = 0; ch < channels.length; ch++) {
        const data = channels[ch];
        const len = Math.min(length, data.length);
        for (let i = 0; i < len; i++) {
            mono[i] += data[i] * inv;
        }
    }
    return mono;
}

/**
 * Lineær resampling av mono Float32Array fra sourceRate til targetRate (16 kHz).
 * Brukes som deterministisk fallback når OfflineAudioContext ikke er tilgjengelig.
 *
 * @param {Float32Array} samples
 * @param {number} sourceRate
 * @param {number} [targetRate=WHISPER_SAMPLE_RATE]
 * @returns {Float32Array}
 */
export function linearResample(samples, sourceRate, targetRate = WHISPER_SAMPLE_RATE) {
    if (!samples || samples.length === 0) return new Float32Array(0);
    if (!sourceRate || sourceRate <= 0 || sourceRate === targetRate) {
        return new Float32Array(samples);
    }

    const ratio = sourceRate / targetRate;
    const newLength = Math.max(1, Math.round(samples.length / ratio));
    const output = new Float32Array(newLength);
    const lastIdx = samples.length - 1;

    for (let i = 0; i < newLength; i++) {
        const srcPos = i * ratio;
        const idx0 = Math.floor(srcPos);
        const idx1 = Math.min(lastIdx, idx0 + 1);
        const frac = srcPos - idx0;
        output[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
    }
    return output;
}

/**
 * Kutter bort ren stillhet i starten og slutten av opptaket med en myk margin,
 * slik at Whisper får et stramt lydklipp uten å klippe konsonanter.
 *
 * @param {Float32Array} samples
 * @param {number} [sampleRate=WHISPER_SAMPLE_RATE]
 * @param {number} [threshold=0.008]
 * @param {number} [padSeconds=0.12]
 * @returns {Float32Array}
 */
export function trimSilence(
    samples,
    sampleRate = WHISPER_SAMPLE_RATE,
    threshold = 0.008,
    padSeconds = 0.25
) {
    if (!samples || samples.length === 0) return new Float32Array(0);

    let first = -1;
    let last = -1;
    for (let i = 0; i < samples.length; i++) {
        if (Math.abs(samples[i]) >= threshold) {
            if (first === -1) first = i;
            last = i;
        }
    }
    if (first === -1 || last === -1) {
        return samples;
    }

    const padSamples = Math.round(sampleRate * padSeconds);
    const start = Math.max(0, first - padSamples);
    const end = Math.min(samples.length, last + padSamples + 1);
    return samples.slice(start, end);
}

/**
 * Normaliserer lydstyrken forsiktig slik at svak tale og hvisking løftes uten å
 * blåse opp romstøy til høy sus som utløser Whisper-hallusinasjoner («Takk»/«OK»).
 *
 * @param {Float32Array} samples
 * @param {number} [targetPeak=0.65]
 * @param {number} [maxGain=12]
 * @returns {Float32Array}
 */
export function normalizeAudioVolume(samples, targetPeak = 0.65, maxGain = 12) {
    if (!samples || samples.length === 0) return new Float32Array(0);
    const peak = computePeak(samples);
    if (peak <= 1e-6) {
        return new Float32Array(samples);
    }

    const gain = Math.min(maxGain, targetPeak / peak);
    // Ikke juster dersom lydnivået allerede ligger i et godt arbeidsområde
    if (gain >= 0.9 && gain <= 1.15 && peak <= 0.98) {
        return new Float32Array(samples);
    }

    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
        const scaled = samples[i] * gain;
        out[i] = scaled > 1 ? 1 : (scaled < -1 ? -1 : scaled);
    }
    return out;
}

/**
 * Legger til ren stillhet (nuller) før og etter korte taleklipp slik at Whispers
 * mel-spektrogram får en ren start og slutt uten å klippe første/siste konsonant.
 *
 * @param {Float32Array} samples
 * @param {number} [sampleRate=WHISPER_SAMPLE_RATE]
 * @param {number} [padSeconds=0.25]
 * @returns {Float32Array}
 */
export function padAudioWithSilence(samples, sampleRate = WHISPER_SAMPLE_RATE, padSeconds = 0.25) {
    if (!samples || samples.length === 0) return new Float32Array(0);
    const padSamples = Math.max(0, Math.round(sampleRate * padSeconds));
    if (padSamples === 0) return new Float32Array(samples);
    const out = new Float32Array(samples.length + padSamples * 2);
    out.set(samples, padSamples);
    return out;
}

/**
 * Validerer at lydklippet er langt nok og inneholder tale (ikke bare stillhet).
 *
 * @param {Float32Array} samples
 * @param {{ sampleRate?: number, minDurationSec?: number, silenceRmsThreshold?: number }} [options]
 * @returns {{ durationSec: number, rms: number, peak: number }}
 */
export function validateRecordedAudio(samples, options = {}) {
    const sampleRate = options.sampleRate || WHISPER_SAMPLE_RATE;
    const minDurationSec = options.minDurationSec ?? DEFAULT_MIN_DURATION_SEC;
    const silenceRmsThreshold = options.silenceRmsThreshold ?? DEFAULT_SILENCE_RMS_THRESHOLD;

    if (!samples || samples.length === 0) {
        throw new AudioRecorderError('too_short', 'Opptaket var tomt.');
    }

    const durationSec = samples.length / sampleRate;
    if (durationSec < minDurationSec) {
        throw new AudioRecorderError('too_short', 'Opptaket var for kort. Hold litt lenger og prøv igjen.');
    }

    const rms = computeRms(samples);
    const peak = computePeak(samples);
    if (rms < silenceRmsThreshold && peak < silenceRmsThreshold * 4) {
        throw new AudioRecorderError('silence', 'Hørte ingen tale. Snakk litt nærmere mikrofonen.');
    }

    return { durationSec, rms, peak };
}

/**
 * Konverterer en dekodet Web Audio AudioBuffer til 16 kHz mono Float32Array.
 * Bruker OfflineAudioContext (med anti-aliasing-filter) når tilgjengelig,
 * med fall-back til lineær resampling.
 *
 * @param {AudioBuffer} audioBuffer
 * @returns {Promise<Float32Array>}
 */
export async function resampleAudioBufferTo16kHz(audioBuffer) {
    const channelCount = audioBuffer.numberOfChannels || 1;
    const sourceRate = audioBuffer.sampleRate || WHISPER_SAMPLE_RATE;
    const duration = audioBuffer.duration || (audioBuffer.length / sourceRate);

    if (sourceRate === WHISPER_SAMPLE_RATE && channelCount === 1) {
        return new Float32Array(audioBuffer.getChannelData(0));
    }

    const channels = [];
    for (let ch = 0; ch < channelCount; ch++) {
        channels.push(audioBuffer.getChannelData(ch));
    }
    const mono = mixToMono(channels);

    const OfflineCtx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (OfflineCtx && typeof OfflineCtx === 'function') {
        try {
            const targetLength = Math.max(1, Math.ceil(duration * WHISPER_SAMPLE_RATE));
            const offlineCtx = new OfflineCtx(1, targetLength, WHISPER_SAMPLE_RATE);
            const source = offlineCtx.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(offlineCtx.destination);
            source.start(0);
            const rendered = await offlineCtx.startRendering();
            const renderedSamples = new Float32Array(rendered.getChannelData(0));
            // iPadOS/iOS WebKit kan returnere ren stillhet (alle nuller) frå 16 kHz OfflineAudioContext
            // utan å kasta feil sjølv om inngangsbufferen har tale. Fall då attende til lineær resampling.
            if (computePeak(renderedSamples) > 1e-6 || computePeak(mono) <= 1e-6) {
                return renderedSamples;
            }
        } catch {
            // Fall tilbake til ren JS-resampling under.
        }
    }

    return linearResample(mono, sourceRate, WHISPER_SAMPLE_RATE);
}

/**
 * Dekoder en opptaks-Blob (WebM/Ogg/MP4) via AudioContext og resampler til 16 kHz mono.
 *
 * @param {Blob} blob
 * @param {{ audioContext?: AudioContext|null }} [options]
 * @returns {Promise<Float32Array>}
 */
export async function decodeBlobTo16kHzMono(blob, options = {}) {
    const providedCtx = options.audioContext || null;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!providedCtx && !AudioCtx) {
        throw new AudioRecorderError('unsupported', 'Nettleseren støtter ikke AudioContext.');
    }

    const closeProvidedOnExit = async () => {
        if (!providedCtx || typeof providedCtx.close !== 'function') return;
        try {
            await providedCtx.close();
        } catch {
            // Ignorer lukkefeil
        }
    };

    let arrayBuffer;
    try {
        arrayBuffer = await blob.arrayBuffer();
    } catch (err) {
        await closeProvidedOnExit();
        throw new AudioRecorderError('decode_failed', 'Kunne ikke lese lyddata fra opptaket.', err);
    }

    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
        await closeProvidedOnExit();
        throw new AudioRecorderError('too_short', 'Opptaket inneholdt ingen lyddata.');
    }

    let audioCtx = providedCtx && providedCtx.state !== 'closed' ? providedCtx : new AudioCtx();
    if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        try {
            await Promise.race([
                audioCtx.resume(),
                new Promise((resolve) => setTimeout(resolve, 250)),
            ]);
        } catch {
            // Ignorer resume-feil
        }
        if (audioCtx.state === 'suspended') {
            await closeProvidedOnExit();
            audioCtx = new AudioCtx();
        }
    }
    try {
        const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
        return await resampleAudioBufferTo16kHz(decoded);
    } catch (err) {
        throw new AudioRecorderError('decode_failed', 'Kunne ikke dekode lydopptaket.', err);
    } finally {
        try {
            await audioCtx.close?.();
        } catch {
            // Ignorer lukkefeil
        }
    }
}

/**
 * Velger beste støttede MIME-type for MediaRecorder.
 *
 * @returns {string}
 */
function pickSupportedMimeType() {
    if (typeof globalThis.MediaRecorder !== 'function' || typeof globalThis.MediaRecorder.isTypeSupported !== 'function') {
        return '';
    }
    const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
    ];
    for (const mime of candidates) {
        if (globalThis.MediaRecorder.isTypeSupported(mime)) {
            return mime;
        }
    }
    return '';
}

function concatFloat32Chunks(chunks) {
    if (!Array.isArray(chunks) || chunks.length === 0) {
        return new Float32Array(0);
    }
    let total = 0;
    for (let i = 0; i < chunks.length; i++) {
        total += chunks[i]?.length || 0;
    }
    if (total === 0) return new Float32Array(0);
    const out = new Float32Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (!chunk || chunk.length === 0) continue;
        out.set(chunk, offset);
        offset += chunk.length;
    }
    return out;
}

/**
 * Sjekker om nettleseren støtter lokalt lydopptak via mikrofon + Web Audio.
 *
 * @returns {boolean}
 */
export function isAudioRecordingSupported() {
    const hasGetUserMedia = Boolean(
        globalThis.navigator?.mediaDevices &&
        typeof globalThis.navigator.mediaDevices.getUserMedia === 'function'
    );
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    const hasAudioCtx = Boolean(AudioCtx);
    const hasMediaRecorder = typeof globalThis.MediaRecorder === 'function';
    const hasWebAudioCapture = Boolean(
        AudioCtx?.prototype &&
        typeof AudioCtx.prototype.createMediaStreamSource === 'function' &&
        typeof AudioCtx.prototype.createScriptProcessor === 'function'
    );
    return hasGetUserMedia && hasAudioCtx && (hasMediaRecorder || hasWebAudioCapture);
}

/**
 * Oppretter en gjenbrukbar push-to-talk / trykk-for-å-snakke lydopptaker
 * som returnerer 16 kHz mono Float32Array klar for NB-Whisper.
 *
 * @param {{
 *   minDurationSec?: number,
 *   maxDurationSec?: number,
 *   silenceRmsThreshold?: number,
 *   onAutoStop?: (resultPromise: Promise<{ audio: Float32Array, sampleRate: number, durationSec: number, rms: number }>) => void,
 * }} [options]
 */
export function createAudioRecorder(options = {}) {
    const minDurationSec = options.minDurationSec ?? DEFAULT_MIN_DURATION_SEC;
    const maxDurationSec = options.maxDurationSec ?? DEFAULT_MAX_DURATION_SEC;
    const silenceRmsThreshold = options.silenceRmsThreshold ?? DEFAULT_SILENCE_RMS_THRESHOLD;
    const preferInternalMic = options.preferInternalMic !== false;
    const onAutoStop = typeof options.onAutoStop === 'function' ? options.onAutoStop : null;

    let stream = null;
    let mediaRecorder = null;
    let selectedMimeType = '';
    let chunks = [];
    let liveAudioCtx = null;
    let pcmSource = null;
    let pcmProcessor = null;
    let pcmSilenceGain = null;
    let pcmChunks = [];
    let pcmSampleRate = 0;
    let hasLivePcm = false;
    let recording = false;
    let autoStopTimer = null;
    let startedAt = 0;
    let usedBluetoothMic = false;

    function clearAutoStopTimer() {
        if (autoStopTimer !== null) {
            clearTimeout(autoStopTimer);
            autoStopTimer = null;
        }
    }

    function cleanupLivePcm() {
        if (pcmProcessor) {
            try {
                pcmProcessor.onaudioprocess = null;
                pcmProcessor.disconnect();
            } catch {
                // Ignorer
            }
            pcmProcessor = null;
        }
        if (pcmSource) {
            try {
                pcmSource.disconnect();
            } catch {
                // Ignorer
            }
            pcmSource = null;
        }
        if (pcmSilenceGain) {
            try {
                pcmSilenceGain.disconnect();
            } catch {
                // Ignorer
            }
            pcmSilenceGain = null;
        }
        hasLivePcm = false;
    }

    async function closeAudioCtx(ctx) {
        if (!ctx || typeof ctx.close !== 'function') return;
        try {
            await ctx.close();
        } catch {
            // Ignorer lukkefeil
        }
    }

    function releaseStream() {
        clearAutoStopTimer();
        if (stream) {
            try {
                stream.getTracks().forEach((track) => track.stop());
            } catch {
                // Ignorer feil ved rydding
            }
            stream = null;
        }
    }

    function hasLiveAudioTrack(candidateStream) {
        if (!candidateStream || typeof candidateStream.getAudioTracks !== 'function') {
            return true;
        }
        const tracks = candidateStream.getAudioTracks();
        if (!Array.isArray(tracks) || tracks.length === 0) return false;
        return tracks.some((track) => track?.readyState !== 'ended');
    }

    function stopStreamTracks(candidateStream) {
        if (!candidateStream || typeof candidateStream.getTracks !== 'function') return;
        try {
            candidateStream.getTracks().forEach((t) => t.stop());
        } catch {
            // Ignorer
        }
    }

    async function enumerateAudioDevicesSafe(mediaDevices) {
        if (!mediaDevices || typeof mediaDevices.enumerateDevices !== 'function') {
            return [];
        }
        try {
            const list = await mediaDevices.enumerateDevices();
            return Array.isArray(list) ? list : [];
        } catch {
            return [];
        }
    }

    async function openWithConstraints(mediaDevices, deviceId) {
        // Slå av aggressiv WebRTC noiseSuppression/echoCancellation: de behandler ofte
        // hvisking og ustemte konsonanter (kr-, gr-, sp-) som støy og kutter starten av ord.
        const baseAudio = {
            channelCount: 1,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: true,
        };
        const primaryAudio = deviceId
            ? { ...baseAudio, deviceId: { exact: deviceId } }
            : baseAudio;

        try {
            const primaryStream = await mediaDevices.getUserMedia({ audio: primaryAudio });
            if (hasLiveAudioTrack(primaryStream)) {
                return primaryStream;
            }
            stopStreamTracks(primaryStream);
            const fallbackAudio = deviceId ? { deviceId: { exact: deviceId } } : true;
            const fallbackStream = await mediaDevices.getUserMedia({ audio: fallbackAudio });
            if (hasLiveAudioTrack(fallbackStream)) {
                return fallbackStream;
            }
            stopStreamTracks(fallbackStream);
            return null;
        } catch (err) {
            if (
                err?.name === 'NotAllowedError' ||
                err?.name === 'PermissionDeniedError' ||
                err?.name === 'SecurityError'
            ) {
                throw classifyMicrophoneError(err);
            }
            if (deviceId) {
                if (err?.name === 'OverconstrainedError' || err?.name === 'TypeError') {
                    try {
                        const simpleDeviceStream = await mediaDevices.getUserMedia({
                            audio: { deviceId: { exact: deviceId } },
                        });
                        if (hasLiveAudioTrack(simpleDeviceStream)) {
                            return simpleDeviceStream;
                        }
                        stopStreamTracks(simpleDeviceStream);
                    } catch {
                        // Fall trygt attende til standardmikrofon under
                    }
                }
                return null;
            }
            if (err?.name === 'OverconstrainedError' || err?.name === 'TypeError') {
                try {
                    return await mediaDevices.getUserMedia({ audio: true });
                } catch (fallbackErr) {
                    throw classifyMicrophoneError(fallbackErr);
                }
            }
            throw classifyMicrophoneError(err);
        }
    }

    async function requestMicrophoneStream() {
        const mediaDevices = globalThis.navigator?.mediaDevices;
        if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
            throw new AudioRecorderError('unsupported', 'Mikrofonopptak støttes ikke i denne nettleseren.');
        }

        usedBluetoothMic = false;
        let devices = preferInternalMic ? await enumerateAudioDevicesSafe(mediaDevices) : [];
        let preferredInternalId = preferInternalMic ? pickInternalMicrophoneDeviceId(devices) : null;

        if (preferredInternalId) {
            const internalStream = await openWithConstraints(mediaDevices, preferredInternalId);
            if (internalStream) {
                const trackLabel = internalStream.getAudioTracks?.()?.[0]?.label || '';
                usedBluetoothMic = isBluetoothOrHandsfreeLabel(trackLabel);
                return internalStream;
            }
            preferredInternalId = null;
        }

        let activeStream = await openWithConstraints(mediaDevices, null);
        if (!activeStream) {
            activeStream = await mediaDevices.getUserMedia({ audio: true });
        }

        // Dersom einingsnamn var skjulte før fyrste mikrofonløyve, sjekk om ein eigen intern
        // mikrofon no er synleg og byt bort frå standard/Bluetooth-inngangen.
        if (preferInternalMic && devices.every((d) => !d?.label)) {
            devices = await enumerateAudioDevicesSafe(mediaDevices);
            const postPermInternalId = pickInternalMicrophoneDeviceId(devices);
            const currentTrack = activeStream.getAudioTracks?.()?.[0] || null;
            const currentDeviceId = currentTrack?.getSettings?.()?.deviceId || '';
            if (postPermInternalId && postPermInternalId !== currentDeviceId) {
                stopStreamTracks(activeStream);
                const switchedStream = await openWithConstraints(mediaDevices, postPermInternalId);
                if (switchedStream) {
                    activeStream = switchedStream;
                    preferredInternalId = postPermInternalId;
                } else {
                    activeStream = (await openWithConstraints(mediaDevices, null))
                        || (await mediaDevices.getUserMedia({ audio: true }));
                }
            }
        }

        const activeLabel = activeStream.getAudioTracks?.()?.[0]?.label || '';
        const hasBtInDevices = devices.some(
            (d) => d?.kind === 'audioinput' && isBluetoothOrHandsfreeLabel(d.label)
        );
        usedBluetoothMic = isBluetoothOrHandsfreeLabel(activeLabel)
            || (!preferredInternalId && hasBtInDevices);

        return activeStream;
    }

    async function start() {
        if (!isAudioRecordingSupported()) {
            throw new AudioRecorderError('unsupported', 'Nettleseren støtter ikke lokalt lydopptak.');
        }
        if (recording) {
            throw new AudioRecorderError('already_recording', 'Opptak pågår allerede.');
        }

        chunks = [];
        pcmChunks = [];
        pcmSampleRate = 0;
        hasLivePcm = false;
        selectedMimeType = '';

        // Opprett og vekk AudioContext synkront før await getUserMedia slik at iPadOS Safari
        // beholder brukaraktiveringa og ikkje held AudioContext i 'suspended'-tilstand.
        const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (AudioCtx) {
            try {
                liveAudioCtx = new AudioCtx();
                if (typeof liveAudioCtx.resume === 'function') {
                    Promise.resolve(liveAudioCtx.resume()).catch(() => {});
                }
            } catch {
                liveAudioCtx = null;
            }
        }

        try {
            stream = await requestMicrophoneStream();
        } catch (err) {
            const ctxToClose = liveAudioCtx;
            liveAudioCtx = null;
            await closeAudioCtx(ctxToClose);
            throw err;
        }

        if (
            liveAudioCtx &&
            typeof liveAudioCtx.createMediaStreamSource === 'function' &&
            typeof liveAudioCtx.createScriptProcessor === 'function'
        ) {
            try {
                if (typeof liveAudioCtx.resume === 'function' && liveAudioCtx.state === 'suspended') {
                    await Promise.race([
                        Promise.resolve(liveAudioCtx.resume()).catch(() => {}),
                        new Promise((resolve) => setTimeout(resolve, 250)),
                    ]);
                }
                pcmSampleRate = Number(liveAudioCtx.sampleRate) || 48000;
                pcmSource = liveAudioCtx.createMediaStreamSource(stream);
                pcmProcessor = liveAudioCtx.createScriptProcessor(2048, 1, 1);
                pcmSilenceGain = typeof liveAudioCtx.createGain === 'function' ? liveAudioCtx.createGain() : null;
                if (pcmSilenceGain) {
                    pcmSilenceGain.gain.value = 0;
                }
                pcmProcessor.onaudioprocess = (event) => {
                    if (!recording) return;
                    const input = event?.inputBuffer?.getChannelData?.(0);
                    if (input && input.length > 0) {
                        pcmChunks.push(new Float32Array(input));
                    }
                };
                pcmSource.connect(pcmProcessor);
                if (pcmSilenceGain) {
                    pcmProcessor.connect(pcmSilenceGain);
                    pcmSilenceGain.connect(liveAudioCtx.destination);
                } else {
                    pcmProcessor.connect(liveAudioCtx.destination);
                }
                hasLivePcm = true;
            } catch {
                cleanupLivePcm();
            }
        }

        if (typeof globalThis.MediaRecorder === 'function') {
            try {
                selectedMimeType = pickSupportedMimeType();
                const recorderOptions = selectedMimeType ? { mimeType: selectedMimeType } : undefined;
                mediaRecorder = new globalThis.MediaRecorder(stream, recorderOptions);
                mediaRecorder.ondataavailable = (event) => {
                    if (event.data && event.data.size > 0) {
                        chunks.push(event.data);
                    }
                };
            } catch (err) {
                mediaRecorder = null;
                if (!hasLivePcm) {
                    const ctxToClose = liveAudioCtx;
                    liveAudioCtx = null;
                    cleanupLivePcm();
                    releaseStream();
                    await closeAudioCtx(ctxToClose);
                    throw new AudioRecorderError('unsupported', 'Kunne ikke starte MediaRecorder.', err);
                }
            }
        } else if (!hasLivePcm) {
            const ctxToClose = liveAudioCtx;
            liveAudioCtx = null;
            releaseStream();
            await closeAudioCtx(ctxToClose);
            throw new AudioRecorderError('unsupported', 'Nettleseren støtter ikke MediaRecorder.');
        }

        recording = true;
        startedAt = Date.now();
        if (mediaRecorder) {
            try {
                mediaRecorder.start(250);
            } catch {
                try {
                    mediaRecorder.start();
                } catch (err) {
                    mediaRecorder = null;
                    if (!hasLivePcm) {
                        recording = false;
                        const ctxToClose = liveAudioCtx;
                        liveAudioCtx = null;
                        cleanupLivePcm();
                        releaseStream();
                        await closeAudioCtx(ctxToClose);
                        throw new AudioRecorderError('unsupported', 'Kunne ikke starte MediaRecorder.', err);
                    }
                }
            }
        }

        if (maxDurationSec > 0) {
            autoStopTimer = setTimeout(() => {
                if (!recording) return;
                const resultPromise = stop();
                if (onAutoStop) {
                    onAutoStop(resultPromise);
                } else {
                    resultPromise.catch(() => {});
                }
            }, maxDurationSec * 1000);
        }
    }

    function hasAudibleSpeech(samples) {
        if (!samples || samples.length === 0) return false;
        const durationSec = samples.length / WHISPER_SAMPLE_RATE;
        if (durationSec < minDurationSec) return false;
        const rms = computeRms(samples);
        const peak = computePeak(samples);
        return rms >= silenceRmsThreshold || peak >= silenceRmsThreshold * 4;
    }

    async function stop() {
        if (!recording || (!mediaRecorder && !hasLivePcm)) {
            throw new AudioRecorderError('not_recording', 'Ingen aktivt opptak å stoppe.');
        }

        clearAutoStopTimer();
        recording = false;

        const recorder = mediaRecorder;
        const fallbackMime = selectedMimeType || 'audio/mp4';
        const mimeType = recorder?.mimeType || fallbackMime;
        const elapsedSec = (Date.now() - startedAt) / 1000;
        const capturedPcmChunks = pcmChunks;
        const capturedSampleRate = pcmSampleRate;
        const livePcmWasActive = hasLivePcm;
        const wasBluetoothMic = usedBluetoothMic;
        usedBluetoothMic = false;
        const ctxToReuse = liveAudioCtx;
        liveAudioCtx = null;

        let blob = null;
        if (recorder) {
            try {
                blob = await new Promise((resolve, reject) => {
                    recorder.onstop = () => {
                        resolve(new Blob(chunks, { type: mimeType }));
                    };
                    recorder.onerror = (event) => {
                        reject(new AudioRecorderError('unknown', event?.error?.message || 'Opptaksfeil.', event?.error));
                    };
                    try {
                        if (recorder.state !== 'inactive') {
                            recorder.stop();
                        } else {
                            resolve(new Blob(chunks, { type: mimeType }));
                        }
                    } catch (err) {
                        reject(new AudioRecorderError('unknown', 'Kunne ikke avslutte opptaket.', err));
                    }
                });
            } catch (err) {
                if (!livePcmWasActive) {
                    mediaRecorder = null;
                    chunks = [];
                    pcmChunks = [];
                    cleanupLivePcm();
                    releaseStream();
                    await closeAudioCtx(ctxToReuse);
                    throw err;
                }
            }
        }

        mediaRecorder = null;
        chunks = [];
        pcmChunks = [];
        cleanupLivePcm();
        releaseStream();

        const ctxStateAtStop = ctxToReuse?.state || 'none';
        const rawPcm = livePcmWasActive ? concatFloat32Chunks(capturedPcmChunks) : new Float32Array(0);
        const pcmSamples = rawPcm.length > 0
            ? linearResample(rawPcm, capturedSampleRate || WHISPER_SAMPLE_RATE, WHISPER_SAMPLE_RATE)
            : new Float32Array(0);

        let rawSamples = null;
        let audioSource = 'none';
        if (hasAudibleSpeech(pcmSamples)) {
            await closeAudioCtx(ctxToReuse);
            rawSamples = pcmSamples;
            audioSource = 'pcm';
        } else if (blob && blob.size > 0) {
            try {
                const decodedSamples = await decodeBlobTo16kHzMono(blob, { audioContext: ctxToReuse });
                if (hasAudibleSpeech(decodedSamples) || decodedSamples.length >= pcmSamples.length) {
                    rawSamples = decodedSamples;
                    audioSource = 'blob';
                } else {
                    rawSamples = pcmSamples;
                    audioSource = 'pcm';
                }
            } catch (err) {
                if (pcmSamples.length > 0) {
                    rawSamples = pcmSamples;
                    audioSource = 'pcm';
                } else {
                    if (err && typeof err === 'object') {
                        err.diag = {
                            rawDurationMs: Math.round(elapsedSec * 1000),
                            trimmedDurationMs: 0,
                            peak: 0,
                            rms: 0,
                            blobSize: blob?.size || 0,
                            pcmSamples: pcmSamples.length,
                            source: 'blob_error',
                            ctxState: ctxStateAtStop,
                            mimeType,
                        };
                    }
                    throw err;
                }
            }
        } else {
            await closeAudioCtx(ctxToReuse);
            if (elapsedSec < minDurationSec && pcmSamples.length === 0) {
                const shortErr = new AudioRecorderError('too_short', 'Opptaket var for kort.');
                shortErr.diag = {
                    rawDurationMs: Math.round(elapsedSec * 1000),
                    trimmedDurationMs: 0,
                    peak: 0,
                    rms: 0,
                    blobSize: blob?.size || 0,
                    pcmSamples: 0,
                    source: 'empty',
                    ctxState: ctxStateAtStop,
                    mimeType,
                };
                throw shortErr;
            }
            rawSamples = pcmSamples;
            audioSource = pcmSamples.length > 0 ? 'pcm' : 'empty';
        }

        const rawDurationMs = Math.round(((rawSamples?.length || 0) / WHISPER_SAMPLE_RATE) * 1000);
        const preValidatePeak = computePeak(rawSamples);
        const preValidateRms = computeRms(rawSamples);

        let metrics;
        try {
            metrics = validateRecordedAudio(rawSamples, {
                sampleRate: WHISPER_SAMPLE_RATE,
                minDurationSec,
                silenceRmsThreshold,
            });
        } catch (err) {
            const diagPayload = {
                rawDurationMs,
                trimmedDurationMs: 0,
                peak: preValidatePeak,
                rms: preValidateRms,
                blobSize: blob?.size || 0,
                pcmSamples: pcmSamples.length,
                source: audioSource,
                ctxState: ctxStateAtStop,
                mimeType,
            };
            if (err instanceof AudioRecorderError && err.code === 'silence' && wasBluetoothMic) {
                const btErr = new AudioRecorderError(
                    'bluetooth_silence',
                    'Høyrde ingenting frå Bluetooth/handsfree.',
                    err
                );
                btErr.diag = diagPayload;
                throw btErr;
            }
            if (err && typeof err === 'object') {
                err.diag = diagPayload;
            }
            throw err;
        }
        const adaptiveTrimThreshold = Math.max(0.001, Math.min(0.006, metrics.peak * 0.08));
        const trimmed = trimSilence(rawSamples, WHISPER_SAMPLE_RATE, adaptiveTrimThreshold, 0.25);
        const speechSamples = trimmed.length >= Math.round(WHISPER_SAMPLE_RATE * minDurationSec)
            ? trimmed
            : rawSamples;
        const trimmedDurationMs = Math.round((speechSamples.length / WHISPER_SAMPLE_RATE) * 1000);
        const normalizedAudio = normalizeAudioVolume(speechSamples);
        const paddedAudio = padAudioWithSilence(normalizedAudio, WHISPER_SAMPLE_RATE, 0.25);

        return {
            audio: paddedAudio,
            sampleRate: WHISPER_SAMPLE_RATE,
            durationSec: metrics.durationSec,
            rms: metrics.rms,
            peak: metrics.peak,
            diag: {
                rawDurationMs,
                trimmedDurationMs,
                peak: metrics.peak,
                rms: metrics.rms,
                blobSize: blob?.size || 0,
                pcmSamples: pcmSamples.length,
                source: audioSource,
                ctxState: ctxStateAtStop,
                mimeType,
            },
        };
    }

    function cancel() {
        clearAutoStopTimer();
        recording = false;
        usedBluetoothMic = false;
        if (mediaRecorder) {
            mediaRecorder.ondataavailable = null;
            mediaRecorder.onstop = null;
            mediaRecorder.onerror = null;
            try {
                if (mediaRecorder.state !== 'inactive') {
                    mediaRecorder.stop();
                }
            } catch {
                // Ignorer
            }
            mediaRecorder = null;
        }
        chunks = [];
        pcmChunks = [];
        cleanupLivePcm();
        const ctxToClose = liveAudioCtx;
        liveAudioCtx = null;
        void closeAudioCtx(ctxToClose);
        releaseStream();
    }

    return {
        isSupported: isAudioRecordingSupported,
        isRecording: () => recording,
        start,
        stop,
        cancel,
    };
}
