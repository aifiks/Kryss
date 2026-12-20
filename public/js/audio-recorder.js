/**
 * audio-recorder.js — Lydopptak og resampling til 16 kHz mono Float32Array for NB-Whisper.
 *
 * Handterer mikrofontilgang via getUserMedia med deaktivert WebRTC-prosessering
 * (echoCancellation/noiseSuppression/autoGainControl = false) slik at Android held
 * seg i vanleg opptaksmodus i staden for Bluetooth handsfree/SCO-samtalemodus.
 * Prioriterer innebygd mikrofon med `ideal` deviceId, overvakar lydnivået (RMS)
 * i sanntid, prøver automatisk neste lydinngang éin gong ved daud lydstraum,
 * og ryddar opp mediespor og AudioContext etter kvart opptak.
 */

export const WHISPER_SAMPLE_RATE = 16000;
export const DEFAULT_MIN_DURATION_SEC = 0.25;
export const DEFAULT_MAX_DURATION_SEC = 12;
export const DEFAULT_SILENCE_RMS_THRESHOLD = 0.0015;
export const DEAD_STREAM_CHECK_MS = 500;
export const DEAD_STREAM_EPSILON = 1e-6;

export const MIC_PREF_KEY = 'kryss_mic_preference_v1';
export const MIC_MODE_AUTO_INTERNAL = 'auto_internal';
export const MIC_MODE_DEFAULT = 'default';
export const MIC_MODE_DEVICE = 'device';

export const RAW_AUDIO_CONSTRAINTS = Object.freeze({
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
});

const STRICT_BT_HANDSFREE_RE = /\bbluetooth\b|hands[\s-]?free|handsfree|\bhfp\b|\bsco\b|\bcommunications\b|airpods|galaxy\s*buds|\bbuds\b|earbuds|earphones|carplay|android\s*auto|\bmy\s*car\b|\bcar\s*(?:audio|kit|bt|handsfree|multimedia|system)\b|\buconnect\b|\bmercedes\b|\bvolvo\b|\btoyota\b|\btesla\b|\bvolkswagen\b|\bvw\b|\bskoda\b|\baudi\b|\bbmw\b|\bford\s*sync\b|\bhyundai\b|\bkia\b|\bnissan\b|\bpolestar\b/i;
const GENERIC_HEADSET_RE = /\bheadset\b/i;
const EXTERNAL_NON_BT_RE = /\busb\b|\bexternal\b|\bekstern\b|\bwired\b|\bkablet\b|\bkabel\b|\bheadset\b|\bheadphone/i;
const STRONG_INTERNAL_MIC_RE = /speakerphone|built[\s-]?in|innebygd|\binternal\b|\bintern\b|iphone|ipad|høyttalertelefon|høgtalartelefon|telefonmikrofon|phone\s*mic|handset|camcorder|bottom\s*mic|front\s*mic|back\s*mic/i;
const PREFERRED_INTERNAL_MIC_RE = /speakerphone|built[\s-]?in|innebygd|\binternal\b|\bintern\b|iphone|ipad|høyttalertelefon|høgtalartelefon/i;
const EARPIECE_MIC_RE = /\bearpiece\b|\børestykke\b|\bøyretelefon\b/i;
const WIRED_HEADSET_RE = /\bwired\b|\bkablet\b|\bkabel\b/i;

/**
 * Sjekkar om eit lydinngangsnamn bør unngåast når innebygd mikrofon er tilgjengeleg
 * (Bluetooth, handsfree/HFP/SCO, communications eller trådlaust headset).
 *
 * @param {string} label
 * @returns {boolean}
 */
export function isBluetoothOrHandsfreeLabel(label) {
    const clean = String(label || '').trim();
    if (!clean) return false;
    if (STRICT_BT_HANDSFREE_RE.test(clean)) return true;
    if (GENERIC_HEADSET_RE.test(clean) && !WIRED_HEADSET_RE.test(clean)) {
        return true;
    }
    return false;
}

/**
 * Sjekkar om eit lydinngangsnamn tydeleg er telefonen/nettbrettet sin innebygde mikrofon.
 *
 * @param {string} label
 * @returns {boolean}
 */
export function isInternalMicrophoneLabel(label) {
    const clean = String(label || '').trim();
    if (!clean) return false;
    if (isBluetoothOrHandsfreeLabel(clean) || EXTERNAL_NON_BT_RE.test(clean)) {
        return false;
    }
    return STRONG_INTERNAL_MIC_RE.test(clean) || EARPIECE_MIC_RE.test(clean);
}

/**
 * Byggjer getUserMedia audio-constraints med deaktivert WebRTC-prosessering
 * og valfri `deviceId` (med `ideal` som standard, slik at opptaket ikkje krasjar
 * dersom eininga blir fråkopla).
 *
 * @param {string|null} [deviceId=null]
 * @param {{ exact?: boolean, disableProcessing?: boolean }} [options]
 * @returns {{ audio: boolean | MediaTrackConstraints }}
 */
export function buildAudioConstraints(deviceId = null, options = {}) {
    const exact = Boolean(options.exact);
    const disableProcessing = options.disableProcessing !== false;
    const cleanId = typeof deviceId === 'string' ? deviceId.trim() : '';

    if (!disableProcessing) {
        if (cleanId) {
            return {
                audio: {
                    deviceId: exact ? { exact: cleanId } : { ideal: cleanId },
                },
            };
        }
        return { audio: true };
    }

    const audio = { ...RAW_AUDIO_CONSTRAINTS };
    if (cleanId) {
        audio.deviceId = exact ? { exact: cleanId } : { ideal: cleanId };
    }
    return { audio };
}

/**
 * Normaliserer lagra eller innsendt mikrofonval.
 *
 * @param {unknown} raw
 * @returns {{ mode: 'auto_internal' | 'default' | 'device', deviceId: string, label: string }}
 */
function normalizeMicrophonePreference(raw) {
    if (!raw) {
        return { mode: MIC_MODE_AUTO_INTERNAL, deviceId: '', label: '' };
    }
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed || trimmed === MIC_MODE_AUTO_INTERNAL) {
            return { mode: MIC_MODE_AUTO_INTERNAL, deviceId: '', label: '' };
        }
        if (trimmed === MIC_MODE_DEFAULT) {
            return { mode: MIC_MODE_DEFAULT, deviceId: '', label: '' };
        }
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object') {
                return normalizeMicrophonePreference(parsed);
            }
        } catch {
            // Ikkje JSON — behandla som direkte deviceId
        }
        return { mode: MIC_MODE_DEVICE, deviceId: trimmed, label: '' };
    }
    if (typeof raw === 'object') {
        const mode = raw.mode === MIC_MODE_DEFAULT
            ? MIC_MODE_DEFAULT
            : (raw.mode === MIC_MODE_DEVICE ? MIC_MODE_DEVICE : MIC_MODE_AUTO_INTERNAL);
        const deviceId = typeof raw.deviceId === 'string' ? raw.deviceId.trim() : '';
        const label = typeof raw.label === 'string' ? raw.label.trim() : '';
        if (mode === MIC_MODE_DEVICE && !deviceId) {
            return { mode: MIC_MODE_AUTO_INTERNAL, deviceId: '', label: '' };
        }
        return { mode, deviceId: mode === MIC_MODE_DEVICE ? deviceId : '', label: mode === MIC_MODE_DEVICE ? label : '' };
    }
    return { mode: MIC_MODE_AUTO_INTERNAL, deviceId: '', label: '' };
}

/**
 * Les brukaren sitt lagra mikrofonval frå localStorage.
 * Standard er «Auto innebygd» (unngår Bluetooth handsfree i bil).
 *
 * @returns {{ mode: 'auto_internal' | 'default' | 'device', deviceId: string, label: string }}
 */
export function getMicrophonePreference() {
    try {
        if (typeof globalThis.localStorage === 'undefined') {
            return { mode: MIC_MODE_AUTO_INTERNAL, deviceId: '', label: '' };
        }
        const raw = globalThis.localStorage.getItem(MIC_PREF_KEY);
        return normalizeMicrophonePreference(raw);
    } catch {
        return { mode: MIC_MODE_AUTO_INTERNAL, deviceId: '', label: '' };
    }
}

/**
 * Lagrar brukaren sitt mikrofonval i localStorage.
 *
 * @param {string | { mode?: string, deviceId?: string, label?: string }} pref
 * @returns {{ mode: 'auto_internal' | 'default' | 'device', deviceId: string, label: string }}
 */
export function setMicrophonePreference(pref) {
    const normalized = normalizeMicrophonePreference(pref);
    try {
        if (typeof globalThis.localStorage !== 'undefined') {
            globalThis.localStorage.setItem(MIC_PREF_KEY, JSON.stringify(normalized));
        }
    } catch {
        // Ignorer lagringsfeil
    }
    return normalized;
}

/**
 * Scorer ein lydinngang for «Auto innebygd»-prioritering.
 *
 * @param {{ deviceId?: string, label?: string }} dev
 * @param {boolean} hasAvoided
 * @returns {number}
 */
function scoreAudioInputForInternal(dev, hasAvoided) {
    const id = String(dev?.deviceId || '').trim();
    if (!id || id === 'default' || id === 'communications') return -1;
    const label = String(dev?.label || '').trim();
    if (!label) return -1;
    if (isBluetoothOrHandsfreeLabel(label)) return -1;

    if (STRONG_INTERNAL_MIC_RE.test(label) && !EXTERNAL_NON_BT_RE.test(label)) {
        return PREFERRED_INTERNAL_MIC_RE.test(label) ? 110 : 100;
    }
    if (EARPIECE_MIC_RE.test(label) && !EXTERNAL_NON_BT_RE.test(label)) {
        return 60;
    }
    if (hasAvoided && !EXTERNAL_NON_BT_RE.test(label)) {
        // Når Bluetooth/handsfree/communications finst, føretrekk annan namngitt lokal mikrofon
        return 30;
    }
    return 0;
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

    const hasAvoided = labeledInputs.some(
        (d) => d.deviceId === 'communications' || isBluetoothOrHandsfreeLabel(d.label)
    );
    const hasWiredHeadset = labeledInputs.some(
        (d) => WIRED_HEADSET_RE.test(String(d.label || '')) && !isBluetoothOrHandsfreeLabel(d.label)
    );
    // Ikkje overstyr kabla headset når Bluetooth/handsfree ikkje er tilkopla
    if (hasWiredHeadset && !hasAvoided) return null;

    let bestId = null;
    let bestScore = 0;

    for (const dev of labeledInputs) {
        const score = scoreAudioInputForInternal(dev, hasAvoided);
        if (score > bestScore) {
            bestScore = score;
            bestId = dev.deviceId.trim();
        }
    }

    return bestId;
}

/**
 * Returnerer rangerte reserve-lydinngangar som ikkje er prøvde enno (for automatisk
 * byte éin gong dersom den fyrste lydstraumen er heilt daud).
 *
 * @param {Array<{ kind?: string, deviceId?: string, label?: string }>} devices
 * @param {Set<string>|string[]} [excludeIds]
 * @returns {Array<{ deviceId: string, label: string }>}
 */
export function rankFallbackAudioInputs(devices, excludeIds = new Set()) {
    if (!Array.isArray(devices) || devices.length === 0) return [];
    const excluded = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);

    const audioInputs = devices.filter(
        (d) => d && d.kind === 'audioinput' && typeof d.deviceId === 'string' && d.deviceId.trim() !== ''
    );
    if (audioInputs.length === 0) return [];

    const hasAvoided = audioInputs.some(
        (d) => d.deviceId === 'communications' || isBluetoothOrHandsfreeLabel(d.label)
    );
    const seen = new Set();
    const candidates = [];

    for (const dev of audioInputs) {
        const id = dev.deviceId.trim();
        if (seen.has(id) || excluded.has(id)) continue;
        if (id === 'default' || id === 'communications') continue;
        seen.add(id);

        const label = String(dev.label || '').trim();
        let rank = scoreAudioInputForInternal(dev, hasAvoided);
        if (rank <= 0) {
            if (!label) {
                rank = 10;
            } else if (isBluetoothOrHandsfreeLabel(label)) {
                rank = 1;
            } else {
                rank = 20;
            }
        }
        candidates.push({ deviceId: id, label, rank });
    }

    candidates.sort((a, b) => b.rank - a.rank);
    return candidates.map(({ deviceId, label }) => ({ deviceId, label }));
}

/**
 * Lister konkrete `audioinput`-einingar for innstillingssida.
 *
 * @returns {Promise<{ devices: Array<{ deviceId: string, label: string, isInternal: boolean, isBluetoothOrHandsfree: boolean }>, hasLabels: boolean, supported: boolean }>}
 */
export async function listAudioInputDevices() {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices || typeof mediaDevices.enumerateDevices !== 'function') {
        return { devices: [], hasLabels: false, supported: false };
    }
    const raw = await enumerateAudioDevicesSafe(mediaDevices);
    const audioInputs = raw.filter(
        (d) => d && d.kind === 'audioinput' && typeof d.deviceId === 'string' && d.deviceId.trim() !== ''
    );

    const concrete = audioInputs.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications');
    const seen = new Set();
    const devices = [];
    for (const dev of concrete) {
        const id = dev.deviceId.trim();
        if (seen.has(id)) continue;
        seen.add(id);
        const label = String(dev.label || '').trim();
        if (!label) continue;
        devices.push({
            deviceId: id,
            label,
            isInternal: isInternalMicrophoneLabel(label),
            isBluetoothOrHandsfree: isBluetoothOrHandsfreeLabel(label),
        });
    }

    devices.sort((a, b) => {
        if (a.isInternal !== b.isInternal) return a.isInternal ? -1 : 1;
        if (a.isBluetoothOrHandsfree !== b.isBluetoothOrHandsfree) {
            return a.isBluetoothOrHandsfree ? 1 : -1;
        }
        return a.label.localeCompare(b.label, 'no');
    });

    return {
        devices,
        hasLabels: devices.length > 0,
        supported: true,
    };
}

/**
 * Ber kort om mikrofonløyve (utan WebRTC-prosessering), slepp sporet straks att
 * og returnerer oppdatert liste over tilgjengelege mikrofonar med namn.
 *
 * @returns {Promise<{ devices: Array<{ deviceId: string, label: string, isInternal: boolean, isBluetoothOrHandsfree: boolean }>, hasLabels: boolean, supported: boolean }>}
 */
export async function requestMicrophonePermissionForList() {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
        return { devices: [], hasLabels: false, supported: false };
    }
    const stream = await requestUserMediaSafe(mediaDevices, null, { exact: false });
    stopStreamTracks(stream);
    return listAudioInputDevices();
}

/**
 * Strukturert feilklasse for lydopptak og mikrofonhandtering.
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
 * Kartlegg nettlesarfeil frå getUserMedia til konsistente feilkoder.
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
 * Reknar ut RMS-energi (root mean square) for ein lydbuffer.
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
 * Konverterer RMS (0..1) til eit normalisert visuelt lydnivå (0..1) i dB-skala.
 * Rein 0 / daud straum gir alltid eksakt 0.
 *
 * @param {number} rms
 * @returns {number}
 */
export function computeNormalizedLevel(rms) {
    if (!Number.isFinite(rms) || rms <= DEAD_STREAM_EPSILON) return 0;
    const db = 20 * Math.log10(rms);
    const normalized = (db + 55) / 43;
    if (normalized <= 0) return 0;
    if (normalized >= 1) return 1;
    return normalized;
}

/**
 * Finn høgaste absolutte amplitude (peak) i lydbufferen.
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
 * Miksar éin eller fleire lydkanalar til éin mono Float32Array.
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
 * Lineær resampling av mono Float32Array frå sourceRate til targetRate (16 kHz).
 * Blir nytta direkte i JavaScript etter opptak med eininga si standard samplingsfrekvens.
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
 * Kuttar bort rein stillheit i starten og slutten av opptaket med ei mjuk margin,
 * slik at Whisper får eit stramt lydklipp utan å klippa konsonantar.
 *
 * @param {Float32Array} samples
 * @param {number} [sampleRate=WHISPER_SAMPLE_RATE]
 * @param {number} [threshold=0.008]
 * @param {number} [padSeconds=0.25]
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
 * Normaliserer lydstyrken varsamt slik at svak tale og kviskring blir løfta utan å
 * blåsa opp romstøy til høg sus som utløyser Whisper-hallusinasjonar («Takk»/«OK»).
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
 * Validerer at lydklippet er langt nok og inneheld tale (ikkje berre stillheit).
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
 * Konverterer ein dekoda Web Audio AudioBuffer til 16 kHz mono Float32Array.
 * Bruker OfflineAudioContext (med anti-aliasing-filter) når tilgjengeleg,
 * med fallback til lineær resampling i JavaScript.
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
            // iPadOS/iOS WebKit kan returnera rein stillheit (alle nullar) frå 16 kHz OfflineAudioContext
            // utan å kasta feil sjølv om inngangsbufferen har tale. Fall då attende til lineær resampling.
            if (computePeak(renderedSamples) > 1e-6 || computePeak(mono) <= 1e-6) {
                return renderedSamples;
            }
        } catch {
            // Fall attende til rein JS-resampling under.
        }
    }

    return linearResample(mono, sourceRate, WHISPER_SAMPLE_RATE);
}

/**
 * Dekoder ein opptaks-Blob (WebM/Ogg/MP4) via AudioContext (med eininga si standard
 * samplingsfrekvens) og resampler til 16 kHz mono i JavaScript.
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
 * Vel beste støtta MIME-type for MediaRecorder.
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
 * Sjekkar om nettlesaren støttar lokalt lydopptak via mikrofon + Web Audio.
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

function hasLiveAudioTrack(candidateStream) {
    if (!candidateStream) return false;
    if (typeof candidateStream.getAudioTracks === 'function') {
        const tracks = candidateStream.getAudioTracks();
        if (!Array.isArray(tracks) || tracks.length === 0) return false;
        return tracks.some((track) => {
            if (!track) return false;
            if (track.readyState !== undefined) return track.readyState === 'live';
            return true;
        });
    }
    if (typeof candidateStream.getTracks === 'function') {
        const tracks = candidateStream.getTracks();
        if (!Array.isArray(tracks) || tracks.length === 0) return false;
        return tracks.some((track) => track && track.readyState !== 'ended');
    }
    return false;
}

function stopStreamTracks(candidateStream) {
    if (!candidateStream || typeof candidateStream.getTracks !== 'function') return;
    try {
        candidateStream.getTracks().forEach((t) => t.stop());
    } catch {
        // Ignorer
    }
}

function getStreamTrackInfo(candidateStream) {
    const track = candidateStream?.getAudioTracks?.()?.[0]
        || candidateStream?.getTracks?.()?.[0]
        || null;
    const deviceId = String(track?.getSettings?.()?.deviceId || '').trim();
    const label = String(track?.label || '').trim();
    return { track, deviceId, label };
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

function isRetryableConstraintError(err) {
    const name = String(err?.name || '');
    return name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError' || name === 'TypeError';
}

async function requestUserMediaSafe(mediaDevices, deviceId = null, { exact = false } = {}) {
    try {
        return await mediaDevices.getUserMedia(
            buildAudioConstraints(deviceId, { exact, disableProcessing: true })
        );
    } catch (err) {
        if (!isRetryableConstraintError(err)) {
            throw classifyMicrophoneError(err);
        }
        // Dersom ein nettlesar avviser WebRTC-constraint-flagga eller exact deviceId,
        // prøv mjukt fallback utan å krasja.
        if (exact && deviceId) {
            try {
                return await mediaDevices.getUserMedia(
                    buildAudioConstraints(deviceId, { exact: false, disableProcessing: true })
                );
            } catch (err2) {
                if (!isRetryableConstraintError(err2)) {
                    throw classifyMicrophoneError(err2);
                }
            }
        }
        try {
            return await mediaDevices.getUserMedia(
                buildAudioConstraints(deviceId, { exact: false, disableProcessing: false })
            );
        } catch (err3) {
            throw classifyMicrophoneError(err3);
        }
    }
}

function resolveDesiredDeviceId(devices, preference, preferInternalMic) {
    const pref = normalizeMicrophonePreference(preference);
    if (pref.mode === MIC_MODE_DEFAULT) {
        return null;
    }
    if (pref.mode === MIC_MODE_DEVICE && pref.deviceId) {
        return pref.deviceId;
    }
    if (!preferInternalMic) {
        return null;
    }
    return pickInternalMicrophoneDeviceId(devices);
}

async function openMicrophoneStream({ preferInternalMic = true, microphonePreference = null } = {}) {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
        throw new AudioRecorderError('unsupported', 'Mikrofonopptak støttes ikke i denne nettleseren.');
    }

    const pref = normalizeMicrophonePreference(microphonePreference || getMicrophonePreference());
    const useAutoInternal = pref.mode === MIC_MODE_AUTO_INTERNAL && preferInternalMic;
    const explicitDeviceId = pref.mode === MIC_MODE_DEVICE ? pref.deviceId : null;

    // 1. Dersom nettlesaren allereie har mikrofonløyve, gir enumerateDevices() oss
    // namngitte einingar med éin gong, slik at me kan opna innebygd mikrofon på FØRSTE kall
    // utan å røre Bluetooth/handsfree i det heile teke.
    let devices = await enumerateAudioDevicesSafe(mediaDevices);
    const hasPreLabels = devices.some(
        (d) => d?.kind === 'audioinput' && String(d.label || '').trim() !== ''
    );
    let initialTargetId = explicitDeviceId;
    if (!initialTargetId && hasPreLabels && useAutoInternal) {
        initialTargetId = pickInternalMicrophoneDeviceId(devices);
    }

    let activeStream = await requestUserMediaSafe(mediaDevices, initialTargetId, { exact: false });

    if (!hasLiveAudioTrack(activeStream)) {
        stopStreamTracks(activeStream);
        throw new AudioRecorderError('no_microphone', 'Fant ingen aktiv mikrofon på enheten.');
    }

    // 2. Etter at mikrofonløyve er gjeve, sjekk tilgjengelege audioinput-einingar på nytt
    // dersom me ikkje hadde namn på førehand (eller dersom det aktive sporet likevel vart Bluetooth).
    let { deviceId: activeDeviceId, label: activeLabel } = getStreamTrackInfo(activeStream);
    let switchedToPreferred = Boolean(initialTargetId);

    if (typeof mediaDevices.enumerateDevices === 'function' && (!hasPreLabels || isBluetoothOrHandsfreeLabel(activeLabel))) {
        const postDevices = await enumerateAudioDevicesSafe(mediaDevices);
        if (postDevices.length > 0) {
            devices = postDevices;
        }
        const desiredId = resolveDesiredDeviceId(devices, pref, preferInternalMic);
        if (desiredId && desiredId !== activeDeviceId) {
            try {
                const preferredStream = await requestUserMediaSafe(mediaDevices, desiredId, { exact: false });
                if (hasLiveAudioTrack(preferredStream)) {
                    stopStreamTracks(activeStream);
                    activeStream = preferredStream;
                    ({ deviceId: activeDeviceId, label: activeLabel } = getStreamTrackInfo(activeStream));
                    switchedToPreferred = true;
                } else {
                    stopStreamTracks(preferredStream);
                }
            } catch {
                // Behald opphavleg straum dersom byte feilar
            }
        }
    }

    const hasBtInDevices = devices.some(
        (d) => d?.kind === 'audioinput' && isBluetoothOrHandsfreeLabel(d.label)
    );
    const usedBluetoothMic = isBluetoothOrHandsfreeLabel(activeLabel)
        || (!switchedToPreferred && hasBtInDevices && !isInternalMicrophoneLabel(activeLabel));

    return {
        stream: activeStream,
        usedBluetoothMic,
        deviceId: activeDeviceId,
        deviceLabel: activeLabel,
        devices,
    };
}

/**
 * Opprettar ein gjenbrukbar push-to-talk / trykk-for-å-snakka lydopptakar
 * som returnerer 16 kHz mono Float32Array klar for NB-Whisper.
 *
 * @param {{
 *   minDurationSec?: number,
 *   maxDurationSec?: number,
 *   silenceRmsThreshold?: number,
 *   deadStreamCheckMs?: number,
 *   preferInternalMic?: boolean,
 *   getMicrophonePreference?: () => ({ mode: string, deviceId?: string, label?: string }),
 *   onLevel?: (info: { rms: number, peak: number, level: number, deviceLabel: string }) => void,
 *   onDeviceFallback?: (info: { fromLabel: string, toLabel: string, deviceId: string }) => void,
 *   onDeadStream?: (err: AudioRecorderError) => void,
 *   onAutoStop?: (resultPromise: Promise<{ audio: Float32Array, sampleRate: number, durationSec: number, rms: number }>) => void,
 * }} [options]
 */
export function createAudioRecorder(options = {}) {
    const minDurationSec = options.minDurationSec ?? DEFAULT_MIN_DURATION_SEC;
    const maxDurationSec = options.maxDurationSec ?? DEFAULT_MAX_DURATION_SEC;
    const silenceRmsThreshold = options.silenceRmsThreshold ?? DEFAULT_SILENCE_RMS_THRESHOLD;
    const deadStreamCheckMs = options.deadStreamCheckMs ?? DEAD_STREAM_CHECK_MS;
    const preferInternalMic = options.preferInternalMic !== false;
    const readMicPref = typeof options.getMicrophonePreference === 'function'
        ? options.getMicrophonePreference
        : getMicrophonePreference;
    const onLevel = typeof options.onLevel === 'function' ? options.onLevel : null;
    const onDeviceFallback = typeof options.onDeviceFallback === 'function' ? options.onDeviceFallback : null;
    const onDeadStream = typeof options.onDeadStream === 'function' ? options.onDeadStream : null;
    const onAutoStop = typeof options.onAutoStop === 'function' ? options.onAutoStop : null;

    let stream = null;
    let mediaRecorder = null;
    let selectedMimeType = '';
    let chunks = [];
    let liveAudioCtx = null;
    let pcmSource = null;
    let pcmProcessor = null;
    let pcmSilenceGain = null;
    let analyserNode = null;
    let analyserTimer = null;
    let pcmChunks = [];
    let pcmSampleRate = 0;
    let hasLivePcm = false;
    let hasLiveMonitor = false;
    let recording = false;
    let autoStopTimer = null;
    let deadStreamTimer = null;
    let startedAt = 0;
    let usedBluetoothMic = false;
    let activeDeviceId = '';
    let activeDeviceLabel = '';
    let triedDeviceIds = new Set();
    let fallbackAttempted = false;
    let fallbackUsed = false;
    let windowFrames = 0;
    let windowMaxRms = 0;
    let windowMaxPeak = 0;
    let activeStartToken = 0;

    function emitLevel(rms, peak) {
        if (!onLevel) return;
        try {
            onLevel({
                rms,
                peak,
                level: computeNormalizedLevel(rms),
                deviceLabel: activeDeviceLabel,
            });
        } catch {
            // Ignorer UI-callback-feil
        }
    }

    function clearAutoStopTimer() {
        if (autoStopTimer !== null) {
            clearTimeout(autoStopTimer);
            autoStopTimer = null;
        }
    }

    function clearDeadStreamTimer() {
        if (deadStreamTimer !== null) {
            clearTimeout(deadStreamTimer);
            deadStreamTimer = null;
        }
    }

    function clearAnalyserTimer() {
        if (analyserTimer !== null) {
            clearInterval(analyserTimer);
            analyserTimer = null;
        }
    }

    function cleanupLivePcm() {
        clearAnalyserTimer();
        if (pcmProcessor) {
            try {
                pcmProcessor.onaudioprocess = null;
                pcmProcessor.disconnect();
            } catch {
                // Ignorer
            }
            pcmProcessor = null;
        }
        if (analyserNode) {
            try {
                analyserNode.disconnect();
            } catch {
                // Ignorer
            }
            analyserNode = null;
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
        hasLiveMonitor = false;
    }

    async function closeAudioCtx(ctx) {
        if (!ctx || typeof ctx.close !== 'function') return;
        try {
            await ctx.close();
        } catch {
            // Ignorer lukkefeil
        }
    }

    function stopAndClearStream(targetStream = stream) {
        clearAutoStopTimer();
        clearDeadStreamTimer();
        stopStreamTracks(targetStream);
        if (targetStream === stream) {
            stream = null;
        }
    }

    function detachMediaRecorderQuietly(rec) {
        if (!rec) return;
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.onerror = null;
        try {
            if (rec.state !== 'inactive') {
                rec.stop();
            }
        } catch {
            // Ignorer
        }
    }

    function attachLiveAudioGraph(targetStream) {
        cleanupLivePcm();
        if (!liveAudioCtx || typeof liveAudioCtx.createMediaStreamSource !== 'function') {
            return;
        }

        const hasScriptProc = typeof liveAudioCtx.createScriptProcessor === 'function';
        const hasAnalyser = typeof liveAudioCtx.createAnalyser === 'function';
        if (!hasScriptProc && !hasAnalyser) {
            return;
        }

        try {
            pcmSampleRate = Number(liveAudioCtx.sampleRate) || 48000;
            pcmSource = liveAudioCtx.createMediaStreamSource(targetStream);

            if (hasScriptProc) {
                pcmProcessor = liveAudioCtx.createScriptProcessor(2048, 1, 1);
                pcmSilenceGain = typeof liveAudioCtx.createGain === 'function' ? liveAudioCtx.createGain() : null;
                if (pcmSilenceGain) {
                    pcmSilenceGain.gain.value = 0;
                }
                pcmProcessor.onaudioprocess = (event) => {
                    if (!recording) return;
                    const input = event?.inputBuffer?.getChannelData?.(0);
                    if (input && input.length > 0) {
                        const copy = new Float32Array(input);
                        pcmChunks.push(copy);
                        const rms = computeRms(copy);
                        const peak = computePeak(copy);
                        windowFrames += 1;
                        if (rms > windowMaxRms) windowMaxRms = rms;
                        if (peak > windowMaxPeak) windowMaxPeak = peak;
                        emitLevel(rms, peak);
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
                hasLiveMonitor = true;
            } else if (hasAnalyser) {
                analyserNode = liveAudioCtx.createAnalyser();
                analyserNode.fftSize = 1024;
                pcmSource.connect(analyserNode);
                const buf = new Float32Array(analyserNode.fftSize);
                analyserTimer = setInterval(() => {
                    if (!recording || !analyserNode) return;
                    if (typeof analyserNode.getFloatTimeDomainData === 'function') {
                        analyserNode.getFloatTimeDomainData(buf);
                        const rms = computeRms(buf);
                        const peak = computePeak(buf);
                        windowFrames += 1;
                        if (rms > windowMaxRms) windowMaxRms = rms;
                        if (peak > windowMaxPeak) windowMaxPeak = peak;
                        emitLevel(rms, peak);
                    }
                }, 50);
                hasLiveMonitor = true;
            }
        } catch {
            cleanupLivePcm();
        }
    }

    function createAndStartMediaRecorder(targetStream) {
        if (typeof globalThis.MediaRecorder !== 'function') {
            return null;
        }
        try {
            selectedMimeType = pickSupportedMimeType();
            const recorderOptions = selectedMimeType ? { mimeType: selectedMimeType } : undefined;
            const rec = new globalThis.MediaRecorder(targetStream, recorderOptions);
            rec.ondataavailable = (event) => {
                if (event?.data && event.data.size > 0) {
                    chunks.push(event.data);
                }
            };
            try {
                rec.start(250);
            } catch {
                rec.start();
            }
            return rec;
        } catch {
            return null;
        }
    }

    function scheduleDeadStreamCheck(token) {
        clearDeadStreamTimer();
        if (deadStreamCheckMs <= 0 || !hasLiveMonitor) return;

        deadStreamTimer = setTimeout(() => {
            deadStreamTimer = null;
            void verifyLiveStreamOrFallback(token);
        }, deadStreamCheckMs);
    }

    async function verifyLiveStreamOrFallback(token) {
        if (!recording || token !== activeStartToken) return;

        const isDead = windowFrames === 0
            || (windowMaxRms <= DEAD_STREAM_EPSILON && windowMaxPeak <= DEAD_STREAM_EPSILON);
        if (!isDead) {
            return;
        }

        const mediaDevices = globalThis.navigator?.mediaDevices;
        if (!fallbackAttempted && mediaDevices && typeof mediaDevices.enumerateDevices === 'function') {
            fallbackAttempted = true;
            const devices = await enumerateAudioDevicesSafe(mediaDevices);
            if (!recording || token !== activeStartToken) return;

            const candidates = rankFallbackAudioInputs(devices, triedDeviceIds);
            const nextCandidate = candidates[0] || null;
            if (nextCandidate) {
                triedDeviceIds.add(nextCandidate.deviceId);
                let nextStream = null;
                try {
                    nextStream = await requestUserMediaSafe(mediaDevices, nextCandidate.deviceId, { exact: false });
                    const nextInfo = getStreamTrackInfo(nextStream);
                    // Dersom nettlesaren ignorerte ideal og gav oss den same daude eininga,
                    // prøv exact på denne reserve-eininga (fanga trygt ved feil).
                    if (nextInfo.deviceId && nextInfo.deviceId === activeDeviceId) {
                        stopStreamTracks(nextStream);
                        nextStream = await requestUserMediaSafe(mediaDevices, nextCandidate.deviceId, { exact: true });
                    }
                } catch {
                    if (nextStream) stopStreamTracks(nextStream);
                    nextStream = null;
                }

                if (!recording || token !== activeStartToken) {
                    if (nextStream) stopStreamTracks(nextStream);
                    return;
                }

                if (nextStream && hasLiveAudioTrack(nextStream)) {
                    const prevLabel = activeDeviceLabel;
                    const prevStream = stream;
                    const prevRecorder = mediaRecorder;

                    detachMediaRecorderQuietly(prevRecorder);
                    mediaRecorder = null;
                    cleanupLivePcm();
                    stopStreamTracks(prevStream);

                    stream = nextStream;
                    const nextInfo = getStreamTrackInfo(nextStream);
                    activeDeviceId = nextInfo.deviceId || nextCandidate.deviceId;
                    activeDeviceLabel = nextInfo.label || nextCandidate.label;
                    if (activeDeviceId) triedDeviceIds.add(activeDeviceId);
                    usedBluetoothMic = isBluetoothOrHandsfreeLabel(activeDeviceLabel);
                    fallbackUsed = true;

                    chunks = [];
                    pcmChunks = [];
                    windowFrames = 0;
                    windowMaxRms = 0;
                    windowMaxPeak = 0;

                    attachLiveAudioGraph(stream);
                    mediaRecorder = createAndStartMediaRecorder(stream);
                    emitLevel(0, 0);

                    if (onDeviceFallback) {
                        try {
                            onDeviceFallback({
                                fromLabel: prevLabel,
                                toLabel: activeDeviceLabel,
                                deviceId: activeDeviceId,
                            });
                        } catch {
                            // Ignorer callback-feil
                        }
                    }

                    // Kontroller at reserve-eininga faktisk leverer lyd òg
                    scheduleDeadStreamCheck(token);
                    return;
                }
            }
        }

        // Ingen lyd frå straumen (heller ikkje etter éitt byte av lydinngang) -> avbryt reint
        const diagPayload = {
            rawDurationMs: Math.round(Date.now() - startedAt),
            trimmedDurationMs: 0,
            peak: windowMaxPeak,
            rms: windowMaxRms,
            blobSize: 0,
            pcmSamples: pcmChunks.length,
            source: 'dead_stream',
            ctxState: liveAudioCtx?.state || 'none',
            mimeType: selectedMimeType,
            deviceLabel: activeDeviceLabel,
            fallbackAttempted,
            fallbackUsed,
            deadStream: true,
        };

        const deadErr = new AudioRecorderError(
            'dead_stream',
            'Mikrofonen leverte ingen lyddata (daud lydstraum). Prøv å velja innebygd mikrofon i Innstillingar.'
        );
        deadErr.diag = diagPayload;

        cancel();
        if (onDeadStream) {
            try {
                onDeadStream(deadErr);
            } catch {
                // Ignorer callback-feil
            }
        }
    }

    async function start() {
        if (!isAudioRecordingSupported()) {
            throw new AudioRecorderError('unsupported', 'Nettleseren støtter ikke lokalt lydopptak.');
        }
        if (recording) {
            throw new AudioRecorderError('already_recording', 'Opptak pågår allerede.');
        }

        const startToken = ++activeStartToken;
        chunks = [];
        pcmChunks = [];
        pcmSampleRate = 0;
        hasLivePcm = false;
        hasLiveMonitor = false;
        selectedMimeType = '';
        usedBluetoothMic = false;
        activeDeviceId = '';
        activeDeviceLabel = '';
        triedDeviceIds = new Set();
        fallbackAttempted = false;
        fallbackUsed = false;
        windowFrames = 0;
        windowMaxRms = 0;
        windowMaxPeak = 0;

        // Opprett ny AudioContext med eininga si standard samplingsfrekvens (ikkje lås til 16000 Hz)
        // og kall resume() synkront i brukarhandlinga før første await (kritisk for iOS/iPadOS Safari).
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
            const acquired = await openMicrophoneStream({
                preferInternalMic,
                microphonePreference: readMicPref(),
            });
            if (startToken !== activeStartToken) {
                stopStreamTracks(acquired.stream);
                const ctxToClose = liveAudioCtx;
                liveAudioCtx = null;
                await closeAudioCtx(ctxToClose);
                throw new AudioRecorderError('cancelled', 'Opptaket ble avbrutt under oppstart.');
            }
            stream = acquired.stream;
            usedBluetoothMic = Boolean(acquired.usedBluetoothMic);
            activeDeviceId = acquired.deviceId || '';
            activeDeviceLabel = acquired.deviceLabel || '';
            if (activeDeviceId) {
                triedDeviceIds.add(activeDeviceId);
            }
        } catch (err) {
            const ctxToClose = liveAudioCtx;
            liveAudioCtx = null;
            await closeAudioCtx(ctxToClose);
            throw err;
        }

        if (liveAudioCtx && typeof liveAudioCtx.resume === 'function' && liveAudioCtx.state === 'suspended') {
            try {
                await Promise.race([
                    Promise.resolve(liveAudioCtx.resume()).catch(() => {}),
                    new Promise((resolve) => setTimeout(resolve, 250)),
                ]);
            } catch {
                // Ignorer resume-feil
            }
        }

        attachLiveAudioGraph(stream);

        if (typeof globalThis.MediaRecorder === 'function') {
            try {
                selectedMimeType = pickSupportedMimeType();
                const recorderOptions = selectedMimeType ? { mimeType: selectedMimeType } : undefined;
                mediaRecorder = new globalThis.MediaRecorder(stream, recorderOptions);
                mediaRecorder.ondataavailable = (event) => {
                    if (event?.data && event.data.size > 0) {
                        chunks.push(event.data);
                    }
                };
            } catch (err) {
                mediaRecorder = null;
                if (!hasLivePcm) {
                    const ctxToClose = liveAudioCtx;
                    liveAudioCtx = null;
                    cleanupLivePcm();
                    stopAndClearStream();
                    await closeAudioCtx(ctxToClose);
                    throw new AudioRecorderError('unsupported', 'Kunne ikke starte MediaRecorder.', err);
                }
            }
        } else if (!hasLivePcm) {
            const ctxToClose = liveAudioCtx;
            liveAudioCtx = null;
            stopAndClearStream();
            await closeAudioCtx(ctxToClose);
            throw new AudioRecorderError('unsupported', 'Nettleseren støtter ikke MediaRecorder.');
        }

        recording = true;
        startedAt = Date.now();
        emitLevel(0, 0);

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
                        stopAndClearStream();
                        await closeAudioCtx(ctxToClose);
                        throw new AudioRecorderError('unsupported', 'Kunne ikke starte MediaRecorder.', err);
                    }
                }
            }
        }

        scheduleDeadStreamCheck(startToken);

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
        clearDeadStreamTimer();
        recording = false;
        emitLevel(0, 0);

        const recorder = mediaRecorder;
        const captureStream = stream;
        const fallbackMime = selectedMimeType || 'audio/mp4';
        const mimeType = recorder?.mimeType || fallbackMime;
        const elapsedSec = (Date.now() - startedAt) / 1000;
        const capturedPcmChunks = pcmChunks;
        const capturedSampleRate = pcmSampleRate;
        const livePcmWasActive = hasLivePcm;
        const wasBluetoothMic = usedBluetoothMic;
        const deviceLabelAtStop = activeDeviceLabel;
        const fallbackUsedAtStop = fallbackUsed;
        usedBluetoothMic = false;
        const ctxToReuse = liveAudioCtx;
        liveAudioCtx = null;

        let blob = null;
        if (recorder) {
            try {
                blob = await new Promise((resolve, reject) => {
                    let settled = false;
                    let stopFired = false;
                    let sawStopData = false;
                    let dataFlushTimer = null;

                    const finish = () => {
                        if (settled) return;
                        settled = true;
                        if (dataFlushTimer !== null) {
                            clearTimeout(dataFlushTimer);
                            dataFlushTimer = null;
                        }
                        resolve(new Blob(chunks, { type: mimeType }));
                    };

                    const baseOnDataAvailable = recorder.ondataavailable;
                    recorder.ondataavailable = (event) => {
                        if (typeof baseOnDataAvailable === 'function') {
                            baseOnDataAvailable(event);
                        } else if (event?.data && event.data.size > 0) {
                            chunks.push(event.data);
                        }
                        sawStopData = true;
                        if (stopFired) {
                            finish();
                        }
                    };

                    recorder.onstop = () => {
                        stopFired = true;
                        if (sawStopData) {
                            finish();
                            return;
                        }
                        // Safari/WebKit kan i sjeldne tilfelle fyra onstop før siste ondataavailable;
                        // vent kort på siste lydbit før dekoding startar.
                        dataFlushTimer = setTimeout(finish, 60);
                    };

                    recorder.onerror = (event) => {
                        if (settled) return;
                        settled = true;
                        if (dataFlushTimer !== null) {
                            clearTimeout(dataFlushTimer);
                            dataFlushTimer = null;
                        }
                        reject(new AudioRecorderError('unknown', event?.error?.message || 'Opptaksfeil.', event?.error));
                    };

                    try {
                        if (recorder.state !== 'inactive') {
                            recorder.stop();
                        } else {
                            finish();
                        }
                    } catch (err) {
                        if (!settled) {
                            settled = true;
                            if (dataFlushTimer !== null) {
                                clearTimeout(dataFlushTimer);
                                dataFlushTimer = null;
                            }
                            reject(new AudioRecorderError('unknown', 'Kunne ikke avslutte opptaket.', err));
                        }
                    }
                });
            } catch (err) {
                if (!livePcmWasActive) {
                    mediaRecorder = null;
                    chunks = [];
                    pcmChunks = [];
                    cleanupLivePcm();
                    stopAndClearStream(captureStream);
                    stream = null;
                    await closeAudioCtx(ctxToReuse);
                    throw err;
                }
            }
        }

        mediaRecorder = null;
        chunks = [];
        pcmChunks = [];
        cleanupLivePcm();
        stopAndClearStream(captureStream);
        stream = null;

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
                            deviceLabel: deviceLabelAtStop,
                            fallbackUsed: fallbackUsedAtStop,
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
                    deviceLabel: deviceLabelAtStop,
                    fallbackUsed: fallbackUsedAtStop,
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
                deviceLabel: deviceLabelAtStop,
                fallbackUsed: fallbackUsedAtStop,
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

        return {
            audio: normalizedAudio,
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
                deviceLabel: deviceLabelAtStop,
                fallbackUsed: fallbackUsedAtStop,
            },
        };
    }

    function cancel() {
        activeStartToken += 1;
        clearAutoStopTimer();
        clearDeadStreamTimer();
        recording = false;
        usedBluetoothMic = false;
        emitLevel(0, 0);
        if (mediaRecorder) {
            detachMediaRecorderQuietly(mediaRecorder);
            mediaRecorder = null;
        }
        chunks = [];
        pcmChunks = [];
        cleanupLivePcm();
        const ctxToClose = liveAudioCtx;
        liveAudioCtx = null;
        void closeAudioCtx(ctxToClose);
        stopAndClearStream();
        stream = null;
    }

    function destroy() {
        cancel();
    }

    return {
        isSupported: isAudioRecordingSupported,
        isRecording: () => recording,
        getActiveDeviceLabel: () => activeDeviceLabel,
        start,
        stop,
        cancel,
        destroy,
    };
}

