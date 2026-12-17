import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  WHISPER_SAMPLE_RATE,
  AudioRecorderError,
  classifyMicrophoneError,
  computeRms,
  computePeak,
  mixToMono,
  linearResample,
  trimSilence,
  normalizeAudioVolume,
  validateRecordedAudio,
  resampleAudioBufferTo16kHz,
  createAudioRecorder,
  isBluetoothOrHandsfreeLabel,
  pickInternalMicrophoneDeviceId,
} from '../../public/js/audio-recorder.js';

function makeSineWave(sampleRate, durationSec, amplitude = 0.25, freq = 440) {
  const len = Math.round(sampleRate * durationSec);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return out;
}

describe('audio-recorder DSP-hjelpere', () => {
  it('mikser stereo til mono riktig', () => {
    const left = new Float32Array([1, 0, -1]);
    const right = new Float32Array([0, 1, 1]);
    const mono = mixToMono([left, right]);
    expect(Array.from(mono)).toEqual([0.5, 0.5, 0]);
  });

  it('resampler 48 kHz til 16 kHz med riktig lengde', () => {
    const input = makeSineWave(48000, 1.0);
    const resampled = linearResample(input, 48000, WHISPER_SAMPLE_RATE);
    expect(resampled).toBeInstanceOf(Float32Array);
    expect(resampled.length).toBe(16000);
    expect(computeRms(resampled)).toBeGreaterThan(0.1);
  });

  it('validerer for korte opptak og ren stillhet med strukturerte feilkoder', () => {
    expect(() => validateRecordedAudio(new Float32Array(100))).toThrow(AudioRecorderError);
    try {
      validateRecordedAudio(new Float32Array(100));
    } catch (err) {
      expect(err.code).toBe('too_short');
    }

    const silence = new Float32Array(16000);
    try {
      validateRecordedAudio(silence);
      expect.fail('Burde kaste silence-feil');
    } catch (err) {
      expect(err).toBeInstanceOf(AudioRecorderError);
      expect(err.code).toBe('silence');
    }

    const speech = makeSineWave(16000, 0.8, 0.2);
    const metrics = validateRecordedAudio(speech);
    expect(metrics.durationSec).toBeCloseTo(0.8, 2);
    expect(metrics.rms).toBeGreaterThan(0.1);
  });

  it('trimmer ren stillhet i starten og slutten uten å klippe lydsignalet', () => {
    const samples = new Float32Array(16000 * 2);
    for (let i = 12000; i < 18000; i++) {
      samples[i] = 0.3;
    }
    const trimmed = trimSilence(samples, 16000, 0.01, 0.05);
    expect(trimmed.length).toBeLessThan(samples.length);
    expect(trimmed.length).toBeGreaterThan(6000);
  });

  it('normaliserer svak tale og hvisking opp mot mål-peak uten å klippe', () => {
    // Svak hvisking med peak ~0.04
    const whisper = makeSineWave(16000, 0.8, 0.04);
    const metrics = validateRecordedAudio(whisper);
    expect(metrics.rms).toBeGreaterThan(0.0025);

    const boosted = normalizeAudioVolume(whisper, 0.85, 15);
    expect(computePeak(boosted)).toBeCloseTo(0.6, 2); // 0.04 * 15 (maxGain)
    expect(computePeak(boosted)).toBeLessThanOrEqual(1);

    // Normal tale med peak ~0.25 løftes til ~0.85
    const normal = makeSineWave(16000, 0.5, 0.25);
    const boostedNormal = normalizeAudioVolume(normal, 0.85, 15);
    expect(computePeak(boostedNormal)).toBeCloseTo(0.85, 2);

    // Ren stillhet forblir 0
    const silent = new Float32Array(1600);
    const silentOut = normalizeAudioVolume(silent);
    expect(computePeak(silentOut)).toBe(0);
  });

  it('klassifiserer mikrofonfeil riktig', () => {
    expect(classifyMicrophoneError({ name: 'NotAllowedError' }).code).toBe('permission_denied');
    expect(classifyMicrophoneError({ name: 'NotFoundError' }).code).toBe('no_microphone');
    expect(classifyMicrophoneError({ name: 'NotReadableError' }).code).toBe('busy');
  });
});

describe('createAudioRecorder livssyklus', () => {
  let trackStopSpy;
  let audioCtxCloseSpy;

  beforeEach(() => {
    trackStopSpy = vi.fn();
    audioCtxCloseSpy = vi.fn().mockResolvedValue(undefined);

    const mockStream = {
      getTracks: () => [{ stop: trackStopSpy }],
    };

    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(mockStream),
      },
    });

    const speech48k = makeSineWave(48000, 0.6, 0.25);

    vi.stubGlobal('AudioContext', class MockAudioContext {
      async decodeAudioData() {
        return {
          numberOfChannels: 1,
          sampleRate: 48000,
          duration: 0.6,
          length: speech48k.length,
          getChannelData: () => speech48k,
        };
      }
      close() {
        return audioCtxCloseSpy();
      }
    });

    vi.stubGlobal('OfflineAudioContext', undefined);

    vi.stubGlobal('MediaRecorder', class MockMediaRecorder {
      static isTypeSupported() { return true; }
      constructor() {
        this.state = 'inactive';
        this.mimeType = 'audio/webm';
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }) });
        this.onstop?.();
      }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('tar opp lyd, resampler til 16 kHz mono Float32Array og slipper mikrofonsporet', async () => {
    const rec = createAudioRecorder();
    expect(rec.isSupported()).toBe(true);

    await rec.start();
    expect(rec.isRecording()).toBe(true);
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: true });

    const result = await rec.stop();
    expect(rec.isRecording()).toBe(false);
    expect(result.sampleRate).toBe(16000);
    expect(result.audio).toBeInstanceOf(Float32Array);
    expect(result.audio.length).toBeGreaterThan(4000);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
    expect(audioCtxCloseSpy).toHaveBeenCalledTimes(1);
  });

  it('rydder opp mikrofonspor ved cancel()', async () => {
    const rec = createAudioRecorder();
    await rec.start();
    rec.cancel();
    expect(rec.isRecording()).toBe(false);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
  });

  it('fell attende til lineær resampling når OfflineAudioContext returnerer berre nullar på iPadOS', async () => {
    const speech48k = makeSineWave(48000, 0.5, 0.2);
    vi.stubGlobal('OfflineAudioContext', class SilentWebKitOfflineAudioContext {
      constructor(ch, len, sr) {
        this.len = len;
      }
      createBufferSource() {
        return { buffer: null, connect: vi.fn(), start: vi.fn() };
      }
      async startRendering() {
        const zeros = new Float32Array(this.len);
        return { getChannelData: () => zeros };
      }
    });

    const audioBuffer = {
      numberOfChannels: 1,
      sampleRate: 48000,
      duration: 0.5,
      length: speech48k.length,
      getChannelData: () => speech48k,
    };

    const out = await resampleAudioBufferTo16kHz(audioBuffer);
    expect(out.length).toBe(8000);
    expect(computePeak(out)).toBeGreaterThan(0.15);
    expect(computeRms(out)).toBeGreaterThan(0.1);
  });

  it('brukar direkte WebAudio PCM og vekker AudioContext synkront før getUserMedia når MediaRecorder gir taus audio/mp4', async () => {
    const speech48k = makeSineWave(48000, 0.5, 0.08);
    const callOrder = [];
    const resumeSpy = vi.fn(async () => { callOrder.push('resume'); });

    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          callOrder.push('getUserMedia');
          return {
            getTracks: () => [{ stop: trackStopSpy, readyState: 'live' }],
            getAudioTracks: () => [{ stop: trackStopSpy, readyState: 'live' }],
          };
        }),
      },
    });

    let processorRef = null;
    vi.stubGlobal('AudioContext', class IpadAudioContext {
      constructor() {
        this.sampleRate = 48000;
        this.state = 'suspended';
        this.destination = {};
      }
      resume() {
        this.state = 'running';
        return resumeSpy();
      }
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() };
      }
      createScriptProcessor() {
        processorRef = {
          onaudioprocess: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        return processorRef;
      }
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      }
      async decodeAudioData() {
        // Simulerer taus/korrupt AAC-blob frå MediaRecorder på iPadOS
        return {
          numberOfChannels: 1,
          sampleRate: 48000,
          duration: 0.5,
          length: 24000,
          getChannelData: () => new Float32Array(24000),
        };
      }
      close() {
        return audioCtxCloseSpy();
      }
    });

    vi.stubGlobal('MediaRecorder', class IpadMediaRecorder {
      static isTypeSupported(mime) { return mime === 'audio/mp4'; }
      constructor() {
        this.state = 'inactive';
        this.mimeType = 'audio/mp4';
      }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob([], { type: 'audio/mp4' }) });
        this.onstop?.();
      }
    });

    const rec = createAudioRecorder();
    await rec.start();
    expect(callOrder[0]).toBe('resume');
    expect(callOrder[1]).toBe('getUserMedia');

    // Simuler lydrammer frå mikrofonen inn til ScriptProcessor
    processorRef.onaudioprocess({
      inputBuffer: { getChannelData: () => speech48k },
    });

    const result = await rec.stop();
    expect(result.sampleRate).toBe(16000);
    expect(computeRms(result.audio)).toBeGreaterThan(0.05);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
    expect(audioCtxCloseSpy).toHaveBeenCalledTimes(1);
  });

  it('vel intern mikrofon (Speakerphone / iPhone Microphone) framfor Bluetooth/handsfree', () => {
    expect(isBluetoothOrHandsfreeLabel('Bluetooth headset')).toBe(true);
    expect(isBluetoothOrHandsfreeLabel('VOLVO Hands-Free')).toBe(true);
    expect(isBluetoothOrHandsfreeLabel('Speakerphone')).toBe(false);

    // Android Chrome i bil
    expect(
      pickInternalMicrophoneDeviceId([
        { kind: 'audioinput', deviceId: 'default', label: 'Default' },
        { kind: 'audioinput', deviceId: 'bt-1', label: 'Bluetooth headset' },
        { kind: 'audioinput', deviceId: 'spk-1', label: 'Speakerphone' },
      ])
    ).toBe('spk-1');

    // iPhone Safari i bil med ukjent bilnamn
    expect(
      pickInternalMicrophoneDeviceId([
        { kind: 'audioinput', deviceId: 'car-1', label: 'MEDIA-NAV' },
        { kind: 'audioinput', deviceId: 'iphone-1', label: 'iPhone Microphone' },
      ])
    ).toBe('iphone-1');

    // Kabla headset utan Bluetooth skal ikkje overstyrast
    expect(
      pickInternalMicrophoneDeviceId([
        { kind: 'audioinput', deviceId: 'default', label: 'Default' },
        { kind: 'audioinput', deviceId: 'wired-1', label: 'Wired headset' },
        { kind: 'audioinput', deviceId: 'spk-1', label: 'Speakerphone' },
      ])
    ).toBeNull();

    // Desktop med berre USB-mikrofon held standard
    expect(
      pickInternalMicrophoneDeviceId([
        { kind: 'audioinput', deviceId: 'default', label: 'Default - Yeti USB' },
        { kind: 'audioinput', deviceId: 'usb-1', label: 'Yeti USB Microphone' },
      ])
    ).toBeNull();
  });

  it('opnar intern mikrofon med exact deviceId når Bluetooth handsfree er tilkopla', async () => {
    const btStopSpy = vi.fn();
    const btStream = {
      getTracks: () => [{ stop: btStopSpy, readyState: 'live', label: 'Bluetooth headset', getSettings: () => ({ deviceId: 'bt-1' }) }],
      getAudioTracks: () => [{ stop: btStopSpy, readyState: 'live', label: 'Bluetooth headset', getSettings: () => ({ deviceId: 'bt-1' }) }],
    };
    const internalStream = {
      getTracks: () => [{ stop: trackStopSpy, readyState: 'live', label: 'Speakerphone', getSettings: () => ({ deviceId: 'spk-1' }) }],
      getAudioTracks: () => [{ stop: trackStopSpy, readyState: 'live', label: 'Speakerphone', getSettings: () => ({ deviceId: 'spk-1' }) }],
    };
    const getUserMedia = vi.fn()
      .mockResolvedValueOnce(btStream)
      .mockResolvedValueOnce(internalStream);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'default', label: 'Default' },
          { kind: 'audioinput', deviceId: 'bt-1', label: 'Bluetooth headset' },
          { kind: 'audioinput', deviceId: 'spk-1', label: 'Speakerphone' },
        ]),
        getUserMedia,
      },
    });

    const rec = createAudioRecorder();
    await rec.start();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0][0]).toEqual({ audio: true });
    expect(getUserMedia.mock.calls[1][0]).toEqual({
      audio: {
        deviceId: { exact: 'spk-1' },
      },
    });
    expect(btStopSpy).toHaveBeenCalledTimes(1);

    const result = await rec.stop();
    expect(result.sampleRate).toBe(16000);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
  });

  it('behald { audio: true }-straumen dersom byte til exact deviceId feilar', async () => {
    const firstStopSpy = vi.fn();
    const firstStream = {
      getTracks: () => [{ stop: firstStopSpy, readyState: 'live', label: 'Default', getSettings: () => ({ deviceId: 'default' }) }],
      getAudioTracks: () => [{ stop: firstStopSpy, readyState: 'live', label: 'Default', getSettings: () => ({ deviceId: 'default' }) }],
    };

    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'audioinput', deviceId: 'bt-1', label: 'Bluetooth headset' },
      { kind: 'audioinput', deviceId: 'spk-1', label: 'Speakerphone' },
    ]);
    const getUserMedia = vi.fn()
      .mockResolvedValueOnce(firstStream)
      .mockRejectedValueOnce(new Error('OverconstrainedError'));

    vi.stubGlobal('navigator', {
      mediaDevices: { enumerateDevices, getUserMedia },
    });

    const rec = createAudioRecorder();
    await rec.start();
    expect(firstStopSpy).not.toHaveBeenCalled();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0][0]).toEqual({ audio: true });
    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: {
        deviceId: { exact: 'spk-1' },
      },
    });

    await rec.stop();
    expect(firstStopSpy).toHaveBeenCalledTimes(1);
  });

  it('kastar bluetooth_silence når opptak fell attende til Bluetooth/handsfree og gir berre stillheit', async () => {
    const silent48k = new Float32Array(24000);
    const btStream = {
      getTracks: () => [{ stop: trackStopSpy, readyState: 'live', label: 'Bluetooth headset' }],
      getAudioTracks: () => [{ stop: trackStopSpy, readyState: 'live', label: 'Bluetooth headset' }],
    };

    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'default', label: 'Default' },
          { kind: 'audioinput', deviceId: 'bt-1', label: 'Bluetooth headset' },
        ]),
        getUserMedia: vi.fn().mockResolvedValue(btStream),
      },
    });

    vi.stubGlobal('AudioContext', class SilentBtAudioContext {
      async decodeAudioData() {
        return {
          numberOfChannels: 1,
          sampleRate: 48000,
          duration: 0.5,
          length: silent48k.length,
          getChannelData: () => silent48k,
        };
      }
      close() {
        return audioCtxCloseSpy();
      }
    });

    const rec = createAudioRecorder();
    await rec.start();
    try {
      await rec.stop();
      expect.fail('Burde kasta bluetooth_silence');
    } catch (err) {
      expect(err).toBeInstanceOf(AudioRecorderError);
      expect(err.code).toBe('bluetooth_silence');
    }
  });

  it('legg ikkje til kunstig null-padding før eller etter trimma tale', async () => {
    const rec = createAudioRecorder();
    await rec.start();
    const res = await rec.stop();
    expect(res.audio.length).toBeGreaterThan(4000);
    expect(Math.abs(res.audio[1])).toBeGreaterThan(0.01);
    expect(Math.abs(res.audio[res.audio.length - 2])).toBeGreaterThan(0.01);
  });

  it('opnar { audio: true } på nytt ved kvart opptak, stoppar alle spor etter stopp og utelat varm/kald frå diag', async () => {
    const stopSpies = [];
    const getUserMedia = vi.fn(async () => {
      const stopSpy = vi.fn();
      stopSpies.push(stopSpy);
      const track = {
        stop: () => {
          track.readyState = 'ended';
          stopSpy();
        },
        readyState: 'live',
      };
      return {
        getTracks: () => [track],
        getAudioTracks: () => [track],
      };
    });

    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia },
    });

    const rec = createAudioRecorder();

    await rec.start();
    const res1 = await rec.stop();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true });
    expect(stopSpies[0]).toHaveBeenCalledTimes(1);
    expect('micWarm' in res1.diag).toBe(false);
    expect('micState' in res1.diag).toBe(false);
    expect(res1.diag.rawDurationMs).toBeGreaterThan(0);
    expect(res1.diag.trimmedDurationMs).toBeGreaterThan(0);
    expect(res1.diag.peak).toBeGreaterThan(0);
    expect(res1.diag.rms).toBeGreaterThan(0);
    expect(res1.diag.blobSize).toBe(4);

    await rec.start();
    const res2 = await rec.stop();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true });
    expect(stopSpies[1]).toHaveBeenCalledTimes(1);
    expect('micWarm' in res2.diag).toBe(false);
    expect('micState' in res2.diag).toBe(false);

    rec.destroy();
  });

  it('ventar på siste ondataavailable før dekoding sjølv om onstop fyrer fyrst (iPadOS Safari)', async () => {
    vi.stubGlobal('MediaRecorder', class SafariOrderMediaRecorder {
      static isTypeSupported(mime) { return mime === 'audio/mp4'; }
      constructor() {
        this.state = 'inactive';
        this.mimeType = 'audio/mp4';
      }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.onstop?.();
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'audio/mp4' }) });
        }, 15);
      }
    });

    const rec = createAudioRecorder();
    await rec.start();
    const res = await rec.stop();
    expect(res.diag.blobSize).toBe(4);
    expect(res.audio.length).toBeGreaterThan(4000);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
  });
});
