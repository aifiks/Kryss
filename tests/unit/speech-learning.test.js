import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  normalizeSpeechPairText,
  validateAndNormalizeSpeechPair,
  mergeSpeechPairRecords,
  recordLearnedSpeciesPair,
  getLocalLearnedPairs,
  getAllLocalSpeechRecords,
  deleteLocalLearnedPair,
  clearAllLocalLearnedPairs,
  applyLearnedAliasMatches,
  isSpeechSyncEnabled,
  setSpeechSyncEnabled,
  getSpeechSyncMeta,
  getSpeechSyncQueue,
  pushPendingSpeechChanges,
  syncSpeechPairsNow,
  deleteAllSyncedSpeechPairsFromServer,
  exportSpeechPairsJson,
  importSpeechPairsFromText,
  syncCommunityAliasesIfNeeded,
  getCachedCommunityAliases,
  configureSpeechLearning,
  initSpeechLearningSync,
  ensureSpeechSyncSession,
  COMMUNITY_SYNC_INTERVAL_MS,
  SPEECH_LEARNING_COMMUNITY_CACHE_KEY,
} from '../../public/js/speech-learning.js';
import { initSpeechLearningSettingsUI } from '../../public/js/whisper-settings-ui.js';
import { setLanguage } from '../../public/js/i18n.js';

const HAVORN = {
  taxonId: 1001,
  taxonName: 'Havørn',
  nameNob: 'Havørn',
  nameNno: 'Havørn',
  scientificName: 'Haliaeetus albicilla',
  speciesGroupId: '8',
};

const KONGEORN = {
  taxonId: 1002,
  taxonName: 'Kongeørn',
  nameNob: 'Kongeørn',
  nameNno: 'Kongeørn',
  scientificName: 'Aquila chrysaetos',
  speciesGroupId: '8',
};

const KRAKE = {
  taxonId: 1003,
  taxonName: 'Kråke',
  nameNob: 'Kråke',
  nameNno: 'Kråke',
  scientificName: 'Corvus cornix',
  speciesGroupId: '8',
};

const ELG = {
  taxonId: 2001,
  taxonName: 'Elg',
  nameNob: 'Elg',
  nameNno: 'Elg',
  scientificName: 'Alces alces',
  speciesGroupId: '11',
};

const TEST_SESSION = {
  token: 'gyldig-bearer-token',
  eier: 'ao:1',
  kontoAlias: 'Ola',
  utloper: Date.now() + 60_000,
};

describe('speech-learning.js — Sjølvlærande tekstpar, synkronisering, eksport og import', () => {
  beforeEach(() => {
    localStorage.clear();
    configureSpeechLearning({ communityAliasesUrl: null, syncApiBase: '/api/tale-tekstpar' });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Lokal lagring, normalisering og validering', () => {
    it('normaliserer råtekst, lagrar med count og updatedAt, og aukar count ved gjentaking', () => {
      const res1 = recordLearnedSpeciesPair({
        rawText: '  Harde ørn!! ',
        species: HAVORN,
        taxonGroup: '8',
      });
      expect(res1.saved).toBe(true);
      expect(res1.pair.rawNormalized).toBe('harde ørn');
      expect(res1.pair.speciesName).toBe('Havørn');
      expect(res1.pair.taxonId).toBe('1001');
      expect(res1.pair.taxonGroup).toBe('8');
      expect(res1.pair.count).toBe(1);
      expect(res1.pair.updatedAt).toBeTruthy();

      const res2 = recordLearnedSpeciesPair({
        rawText: 'harde ørn.',
        species: HAVORN,
        taxonGroup: '8',
      });
      expect(res2.saved).toBe(true);
      expect(res2.pair.count).toBe(2);
      expect(getLocalLearnedPairs()).toHaveLength(1);
    });

    it('avviser tom tekst, for kort tekst, HTML-teikn, for lange felt og identisk par', () => {
      expect(recordLearnedSpeciesPair({ rawText: '', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: '  ab ', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: 'Havørn.', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: 'Haliaeetus albicilla', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: '<script>alert(1)</script>', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: 'a'.repeat(105), species: HAVORN }).saved).toBe(false);
      expect(getLocalLearnedPairs()).toHaveLength(0);

      expect(validateAndNormalizeSpeechPair({ rawNormalized: '<b>test</b>', speciesName: 'Havørn' }).ok).toBe(false);
      expect(validateAndNormalizeSpeechPair({ rawNormalized: 'havørn', speciesName: 'Havørn' }).ok).toBe(false);
    });

    it('lagar tombstone ved sletting av enkeltpar og sorterer aktiv liste alfabetisk', () => {
      recordLearnedSpeciesPair({ rawText: 'kroke', species: KRAKE, taxonGroup: '8' });
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      expect(getLocalLearnedPairs().map((p) => p.rawNormalized)).toEqual(['harde ørn', 'kroke']);

      const deleted = deleteLocalLearnedPair({ rawNormalized: 'harde ørn', taxonId: 1001, taxonGroup: '8' });
      expect(deleted).toBe(true);
      expect(getLocalLearnedPairs().map((p) => p.rawNormalized)).toEqual(['kroke']);

      const all = getAllLocalSpeechRecords();
      const tomb = all.find((p) => p.rawNormalized === 'harde ørn');
      expect(tomb?.deletedAt).toBeTruthy();

      clearAllLocalLearnedPairs();
      expect(getLocalLearnedPairs()).toHaveLength(0);
    });

    it('fjerner teiknsetting og normaliserer mellomrom og små bokstavar', () => {
      expect(normalizeSpeechPairText('  «Harde-ørn!!»  ')).toBe('harde ørn');
    });
  });

  describe('Konflikthandtering og tombstones (mergeSpeechPairRecords)', () => {
    it('lèt siste endring vinna og hindrar at sletta par dukkar opp att', () => {
      const t1 = '2026-06-01T10:00:00.000Z';
      const t2 = '2026-06-01T10:05:00.000Z';
      const t3 = '2026-06-01T10:10:00.000Z';

      const local = [
        { rawNormalized: 'harde ørn', speciesName: 'Havørn', taxonGroup: '8', updatedAt: t1, deletedAt: null },
        { rawNormalized: 'kroke', speciesName: 'Kråke', taxonGroup: '8', updatedAt: t2, deletedAt: null },
      ];
      const remote = [
        { rawNormalized: 'harde ørn', speciesName: 'Havørn', taxonGroup: '8', updatedAt: t2, deletedAt: t2 },
        { rawNormalized: 'kroke', speciesName: 'Kornkråke', taxonGroup: '8', updatedAt: t3, deletedAt: null },
      ];

      const merged = mergeSpeechPairRecords(local, remote, { nowMs: Date.parse('2026-06-02T00:00:00Z') });
      const byRaw = Object.fromEntries(merged.map((p) => [p.rawNormalized, p]));
      expect(byRaw['harde ørn'].deletedAt).toBe(t2);
      expect(byRaw['kroke'].speciesName).toBe('Kornkråke');
    });

    it('lèt tombstone vinna ved eksakt likt tidsstempel', () => {
      const t = '2026-06-01T10:00:00.000Z';
      const merged = mergeSpeechPairRecords(
        [{ rawNormalized: 'harde ørn', speciesName: 'Havørn', taxonGroup: '8', updatedAt: t, deletedAt: null }],
        [{ rawNormalized: 'harde ørn', speciesName: 'Havørn', taxonGroup: '8', updatedAt: t, deletedAt: t }],
        { nowMs: Date.parse('2026-06-02T00:00:00Z') },
      );
      expect(merged[0].deletedAt).toBe(t);
    });
  });

  describe('Prioritert matching (lokal -> felles -> base)', () => {
    it('prioriterer lokale lærte par over felles ordliste og fuzzy-matching', () => {
      localStorage.setItem(
        SPEECH_LEARNING_COMMUNITY_CACHE_KEY,
        JSON.stringify({
          fetchedAt: Date.now(),
          aliases: [
            { rawNormalized: 'harde ørn', speciesName: 'Kongeørn', taxonId: 1002, taxonGroup: '8' },
          ],
        })
      );
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });

      const baseMatch = {
        transcript: 'harde ørn',
        normalizedTranscript: 'harde ørn',
        topMatch: { item: KRAKE, label: 'Kråke', score: 0.5, confidence: 50, textScore: 0.5 },
        candidates: [{ item: KRAKE, label: 'Kråke', score: 0.5, confidence: 50, textScore: 0.5 }],
        autoSelect: false,
        requiresConfirmation: false,
        confidence: 50,
      };

      const merged = applyLearnedAliasMatches('harde ørn', baseMatch, [HAVORN, KONGEORN, KRAKE], { taxonGroup: '8' });
      expect(merged.candidates[0].item.taxonId).toBe(1001);
      expect(merged.candidates[0].aliasSource).toBe('local');
      expect(merged.candidates[1].item.taxonId).toBe(1002);
      expect(merged.candidates[1].aliasSource).toBe('community');
      expect(merged.topMatch.item.taxonId).toBe(1001);
    });

    it('brukar felles ordliste når lokalt lært par manglar', () => {
      localStorage.setItem(
        SPEECH_LEARNING_COMMUNITY_CACHE_KEY,
        JSON.stringify({
          fetchedAt: Date.now(),
          aliases: [
            { rawNormalized: 'bjønn', speciesName: 'Elg', taxonId: 2001, taxonGroup: '11' },
          ],
        })
      );

      const merged = applyLearnedAliasMatches('bjønn', null, [ELG], { taxonGroup: '11' });
      expect(merged.topMatch.item.taxonId).toBe(2001);
      expect(merged.topMatch.aliasSource).toBe('community');
    });

    it('skjuler aldri eksakt treff når eit lokalt lært par bruker namnet til ein annan art', () => {
      recordLearnedSpeciesPair({
        rawText: 'kongeørn',
        species: HAVORN,
        taxonGroup: '8',
        speciesList: [HAVORN, KONGEORN],
      });

      const baseMatch = {
        transcript: 'kongeørn',
        normalizedTranscript: 'kongeørn',
        topMatch: { item: KONGEORN, label: 'Kongeørn', score: 1.0, confidence: 100, textScore: 1.0, matchedVariant: 'Kongeørn' },
        candidates: [{ item: KONGEORN, label: 'Kongeørn', score: 1.0, confidence: 100, textScore: 1.0, matchedVariant: 'Kongeørn' }],
        autoSelect: true,
        requiresConfirmation: false,
        confidence: 100,
      };

      const merged = applyLearnedAliasMatches('kongeørn', baseMatch, [HAVORN, KONGEORN], { taxonGroup: '8' });
      expect(merged.topMatch.item.taxonId).toBe(1002);
      expect(merged.candidates[1].item.taxonId).toBe(1001);
      expect(merged.autoSelect).toBe(false);
    });
  });

  describe('Opt-in synkronisering mellom einingar', () => {
    it('er slått av som standard og legg berre endringar i synk-kø når aktivert', () => {
      expect(isSpeechSyncEnabled()).toBe(false);
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      expect(getSpeechSyncQueue()).toHaveLength(0);

      vi.stubGlobal('navigator', { onLine: false });
      setSpeechSyncEnabled(true);
      expect(isSpeechSyncEnabled()).toBe(true);

      const res = recordLearnedSpeciesPair({ rawText: 'kroke', species: KRAKE, taxonGroup: '8' });
      expect(res.queuedForSync).toBe(true);
      expect(getSpeechSyncQueue()).toHaveLength(1);
      expect(getSpeechSyncQueue()[0].rawNormalized).toBe('kroke');
    });

    it('pushar ventande kø og hentar oppdateringar med ETag og 304 Not Modified', async () => {
      setSpeechSyncEnabled(true);
      vi.stubGlobal('navigator', { onLine: false });
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8', nowMs: 1_700_000_000_000 });
      expect(getSpeechSyncQueue()).toHaveLength(1);

      vi.stubGlobal('navigator', { onLine: true });
      const headersMap = new Map([['ETag', '"etag-1"']]);
      const pushFetch = vi.fn(async (url, opts) => {
        expect(url).toBe('/api/tale-tekstpar/sync');
        expect(opts.headers.Authorization).toBe('Bearer gyldig-bearer-token');
        return {
          ok: true,
          status: 200,
          headers: { get: (k) => headersMap.get(k) || null },
          json: async () => ({
            ok: true,
            etag: '"etag-1"',
            serverTime: '2026-06-01T12:00:00.000Z',
            pairs: [
              { rawNormalized: 'harde ørn', speciesName: 'Havørn', taxonGroup: '8', updatedAt: '2026-06-01T12:00:00.000Z', deletedAt: null },
              { rawNormalized: 'bjønn', speciesName: 'Elg', taxonGroup: '11', updatedAt: '2026-06-01T12:00:00.000Z', deletedAt: null },
            ],
          }),
        };
      });

      const pushRes = await pushPendingSpeechChanges({ fetchImpl: pushFetch, session: TEST_SESSION, nowMs: 1_700_000_001_000 });
      expect(pushRes.ok).toBe(true);
      expect(getSpeechSyncQueue()).toHaveLength(0);
      expect(getLocalLearnedPairs().map((p) => p.rawNormalized)).toEqual(['bjønn', 'harde ørn']);
      expect(getSpeechSyncMeta().etag).toBe('"etag-1"');

      // Neste synk med tom kø skal senda GET med If-None-Match + ?since=... og handtera 304
      const pull304Fetch = vi.fn(async (url, opts) => {
        expect(url).toContain('/api/tale-tekstpar?since=');
        expect(opts.headers['If-None-Match']).toBe('"etag-1"');
        return {
          ok: false,
          status: 304,
          headers: { get: (k) => (k === 'ETag' ? '"etag-1"' : null) },
        };
      });

      const pullRes = await syncSpeechPairsNow({ force: true, fetchImpl: pull304Fetch, session: TEST_SESSION, nowMs: 1_700_000_002_000 });
      expect(pullRes.ok).toBe(true);
      expect(pullRes.notModified).toBe(true);
    });

    it('handterer 429 rate-limit utan å tøma køa, og kan sletta alt frå serveren', async () => {
      setSpeechSyncEnabled(true);
      vi.stubGlobal('navigator', { onLine: false });
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      vi.stubGlobal('navigator', { onLine: true });

      const rateFetch = vi.fn(async () => ({
        ok: false,
        status: 429,
        headers: { get: (k) => (k === 'Retry-After' ? '120' : null) },
        json: async () => ({ errorCode: 'rate_limited', error: 'For mange førespurnader' }),
      }));

      const res429 = await pushPendingSpeechChanges({ fetchImpl: rateFetch, session: TEST_SESSION });
      expect(res429.ok).toBe(false);
      expect(res429.errorCode).toBe('rate_limited');
      expect(res429.retryAfter).toBe(120);
      expect(getSpeechSyncQueue()).toHaveLength(1);

      const delFetch = vi.fn(async (url) => {
        expect(url).toBe('/api/tale-tekstpar/slett-alle');
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, deletedCount: 3 }),
        };
      });

      const delRes = await deleteAllSyncedSpeechPairsFromServer({ fetchImpl: delFetch, session: TEST_SESSION });
      expect(delRes.ok).toBe(true);
      expect(delRes.deletedCount).toBe(3);
      expect(getSpeechSyncMeta().lastSyncAt).toBeNull();
    });

    it('ryddar gamle nøklar frå anonym deling ved initSpeechLearningSync()', () => {
      localStorage.setItem('kryss_share_speech_corrections_v1', '1');
      localStorage.setItem('kryss_speech_outbox_v1', '[{"raw":"test"}]');
      initSpeechLearningSync();
      expect(localStorage.getItem('kryss_share_speech_corrections_v1')).toBeNull();
      expect(localStorage.getItem('kryss_speech_outbox_v1')).toBeNull();
    });

    it('avstemmer automatisk når server eller eining manglar par, og nullstiller peikar ved reaktivering', async () => {
      setSpeechSyncEnabled(true);
      vi.stubGlobal('navigator', { onLine: true });

      // 1) Første synk på eining A (1 lokalt par) -> set lastSyncAt + lastServerTime
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8', nowMs: 1_700_000_000_000 });
      const firstFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: { get: () => '"etag-a"' },
        json: async () => ({
          ok: true,
          etag: '"etag-a"',
          activeCount: 1,
          serverTime: '2026-06-01T12:00:00.000Z',
          pairs: [
            { rawNormalized: 'harde ørn', speciesName: 'Havørn', taxonGroup: '8', updatedAt: '2026-06-01T10:00:00.000Z', deletedAt: null },
          ],
        }),
      }));
      const r1 = await syncSpeechPairsNow({ force: true, fetchImpl: firstFetch, session: TEST_SESSION, nowMs: 1_700_000_001_000 });
      expect(r1.ok).toBe(true);
      expect(getLocalLearnedPairs()).toHaveLength(1);

      // 2) Dersom delta (?since=) returnerer tomt men serverActiveCount (2) > lokalt (1),
      // skal klienten henta full liste automatisk slik at manglande par kjem ned
      const calls = [];
      const healDownFetch = vi.fn(async (url) => {
        calls.push(url);
        if (url.includes('?since=')) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => '"etag-delta"' },
            json: async () => ({
              ok: true,
              etag: '"etag-delta"',
              activeCount: 2,
              serverTime: '2026-06-01T12:05:00.000Z',
              pairs: [],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => '"etag-full"' },
          json: async () => ({
            ok: true,
            etag: '"etag-full"',
            activeCount: 2,
            serverTime: '2026-06-01T12:05:00.000Z',
            pairs: [
              { rawNormalized: 'harde ørn', speciesName: 'Havørn', taxonGroup: '8', updatedAt: '2026-06-01T10:00:00.000Z', deletedAt: null },
              { rawNormalized: 'kroke', speciesName: 'Kråke', taxonGroup: '8', updatedAt: '2026-05-01T08:00:00.000Z', deletedAt: null },
            ],
          }),
        };
      });

      const r2 = await syncSpeechPairsNow({ force: true, fetchImpl: healDownFetch, session: TEST_SESSION, nowMs: 1_700_000_002_000 });
      expect(r2.ok).toBe(true);
      expect(calls).toHaveLength(2);
      expect(calls[1]).toBe('/api/tale-tekstpar');
      expect(getLocalLearnedPairs().map((p) => p.rawNormalized)).toEqual(['harde ørn', 'kroke']);

      // 3) Slå synk av, lær eit nytt par lokalt, og slå synk på att ->
      // setSpeechSyncEnabled(true) nullstiller lastSyncAt så paret blir sendt opp ved neste synk
      setSpeechSyncEnabled(false);
      recordLearnedSpeciesPair({ rawText: 'gull ørn', species: KONGEORN, taxonGroup: '8', nowMs: 1_700_000_003_000 });
      expect(getSpeechSyncQueue()).toHaveLength(0);
      setSpeechSyncEnabled(true);
      expect(getSpeechSyncMeta().lastSyncAt).toBeNull();

      let pushedRawKeys = [];
      const pushAgainFetch = vi.fn(async (url, opts) => {
        expect(url).toBe('/api/tale-tekstpar/sync');
        const body = JSON.parse(opts.body);
        pushedRawKeys = body.changes.map((c) => c.rawNormalized);
        return {
          ok: true,
          status: 200,
          headers: { get: () => '"etag-3"' },
          json: async () => ({
            ok: true,
            etag: '"etag-3"',
            activeCount: 3,
            serverTime: '2026-06-01T12:10:00.000Z',
            pairs: body.changes,
          }),
        };
      });
      const r3 = await syncSpeechPairsNow({ force: true, fetchImpl: pushAgainFetch, session: TEST_SESSION, nowMs: 1_700_000_004_000 });
      expect(r3.ok).toBe(true);
      expect(pushedRawKeys).toContain('gull ørn');
    });

    it('hentar fellesliste maks éin gong per døgn og hoppar stille over om URL manglar', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        json: async () => [{ raw: 'harde ørn', species: 'Havørn', taxonId: 1001, taxonGroup: '8' }],
      }));

      const noUrl = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock });
      expect(noUrl.updated).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();

      configureSpeechLearning({ communityAliasesUrl: 'https://example.test/community-aliases.json' });
      const t0 = 1_700_000_000_000;
      const first = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock, nowMs: t0 });
      expect(first.updated).toBe(true);
      expect(getCachedCommunityAliases()).toHaveLength(1);

      const second = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock, nowMs: t0 + 1000 });
      expect(second.updated).toBe(false);

      const third = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock, nowMs: t0 + COMMUNITY_SYNC_INTERVAL_MS + 1 });
      expect(third.updated).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('Manuell nedlasting (eksport) og import (JSON)', () => {
    it('eksporterer sortert JSON og importerer gyldige par medan ugyldige/HTML blir hoppa over', () => {
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      const exported = exportSpeechPairsJson();
      const parsed = JSON.parse(exported);
      expect(parsed.type).toBe('kryss_speech_pairs');
      expect(parsed.pairs).toHaveLength(1);
      expect(parsed.pairs[0].rawNormalized).toBe('harde ørn');

      clearAllLocalLearnedPairs();
      const imp = importSpeechPairsFromText(JSON.stringify({
        pairs: [
          { rawNormalized: '  Kroke  ', speciesName: 'Kråke', taxonId: 1003, taxonGroup: '8' },
          { rawNormalized: 'Harde ørn', speciesName: 'Havørn', taxonId: 1001, taxonGroup: '8' },
          { rawNormalized: '<img src=x onerror=alert(1)>', speciesName: 'Havørn', taxonGroup: '8' },
          { rawNormalized: 'havørn', speciesName: 'Havørn', taxonGroup: '8' },
        ],
      }));
      expect(imp.ok).toBe(true);
      expect(imp.imported).toBe(2);
      expect(imp.skipped).toBe(2);
      expect(getLocalLearnedPairs().map((p) => p.rawNormalized)).toEqual(['harde ørn', 'kroke']);

      expect(importSpeechPairsFromText('{ugyldig').errorCode).toBe('invalid_json');
      expect(importSpeechPairsFromText(' ').errorCode).toBe('empty_file');
      expect(importSpeechPairsFromText('x'.repeat(300_000)).errorCode).toBe('file_too_large');
    });
  });

  describe('Innstillingar UI (nynorsk, rein tekstrendering, utan anonym deling)', () => {
    it('viser synk-brytar (av som standard), eksport/import, enkeltpar som rein tekst og inline-stadfesting', async () => {
      setLanguage('nn');
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      recordLearnedSpeciesPair({ rawText: 'kroke', species: KRAKE, taxonGroup: '8' });

      document.body.innerHTML = `
        <section id="speech-learning-settings">
          <input type="checkbox" id="sync-speech-pairs" />
          <div id="speech-learning-sync-controls" hidden>
            <span id="speech-learning-account-badge" hidden></span>
            <span id="speech-learning-last-sync"></span>
            <span id="speech-learning-pending-count" hidden></span>
            <button type="button" id="speech-learning-sync-now-btn"></button>
            <button type="button" id="speech-learning-login-btn"></button>
            <button type="button" id="speech-learning-delete-server-btn"></button>
            <div id="speech-sync-auth-box" hidden>
              <form id="speech-sync-auth-form" hidden>
                <input type="text" id="speech-sync-auth-username" />
                <input type="password" id="speech-sync-auth-password" />
                <button type="submit" id="speech-sync-auth-submit"></button>
                <button type="button" id="speech-sync-auth-cancel"></button>
              </form>
            </div>
            <div id="speech-learning-delete-server-confirm" hidden>
              <p id="speech-learning-delete-server-confirm-text"></p>
              <button type="button" id="speech-learning-delete-server-yes"></button>
              <button type="button" id="speech-learning-delete-server-no"></button>
            </div>
          </div>
          <span id="speech-learning-count"></span>
          <button type="button" id="speech-learning-toggle-list-btn"></button>
          <button type="button" id="speech-learning-export-btn"></button>
          <button type="button" id="speech-learning-import-btn"></button>
          <input type="file" id="speech-learning-import-file" hidden />
          <button type="button" id="speech-learning-reset-btn"></button>
          <div id="speech-learning-reset-confirm" hidden>
            <p id="speech-learning-reset-confirm-text"></p>
            <button type="button" id="speech-learning-reset-yes"></button>
            <button type="button" id="speech-learning-reset-no"></button>
          </div>
          <p id="speech-learning-status" hidden></p>
          <div id="speech-learning-pairs-list" style="display:none;"></div>
        </section>
      `;

      vi.stubGlobal('navigator', { onLine: false });
      initSpeechLearningSettingsUI(document);

      expect(document.getElementById('share-speech-corrections')).toBeNull();
      const toggle = document.getElementById('sync-speech-pairs');
      const syncPanel = document.getElementById('speech-learning-sync-controls');
      const loginBtn = document.getElementById('speech-learning-login-btn');
      const authForm = document.getElementById('speech-sync-auth-form');
      const countEl = document.getElementById('speech-learning-count');
      const listBtn = document.getElementById('speech-learning-toggle-list-btn');
      const resetBtn = document.getElementById('speech-learning-reset-btn');
      const resetYesBtn = document.getElementById('speech-learning-reset-yes');
      const listEl = document.getElementById('speech-learning-pairs-list');

      expect(toggle.checked).toBe(false);
      expect(syncPanel.hidden).toBe(true);
      expect(countEl.textContent).toBe('2 lærte taleord lokalt');

      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 0));
      expect(isSpeechSyncEnabled()).toBe(true);
      expect(syncPanel.hidden).toBe(false);
      expect(loginBtn.disabled).toBe(false);
      expect(loginBtn.textContent).toContain('Logg inn');
      expect(authForm.hidden).toBe(true);

      loginBtn.click();
      expect(authForm.hidden).toBe(false);
      expect(loginBtn.getAttribute('aria-expanded')).toBe('true');

      listBtn.click();
      expect(listEl.style.display).toBe('flex');
      const rows = listEl.querySelectorAll('.speech-learning-pair-row');
      expect(rows).toHaveLength(2);
      // Alfabetisk sortert: harde ørn før kroke
      expect(rows[0].textContent).toContain('harde ørn');
      expect(rows[1].textContent).toContain('kroke');

      // Slett eitt par
      rows[0].querySelector('button').click();
      expect(getLocalLearnedPairs()).toHaveLength(1);
      expect(countEl.textContent).toBe('1 lært taleord lokalt');

      // Nullstill alle med inline-stadfesting
      resetBtn.click();
      expect(document.getElementById('speech-learning-reset-confirm').hidden).toBe(false);
      resetYesBtn.click();
      expect(getLocalLearnedPairs()).toHaveLength(0);
      expect(countEl.textContent).toBe('0 lærte taleord lokalt');
    });
  });

  describe('ensureSpeechSyncSession med AO3-cookies', () => {
    it('opprettar synk-sesjon frå AO3-cookies utan AO2-tokens og lagrar roterte cookies', async () => {
      localStorage.setItem('ao_username', 'kari@example.org');
      localStorage.setItem('ao_tokens', JSON.stringify({
        ao3Cookies: { '.AspNetCore.Cookies': 'gammal' },
        ao3UserId: 42,
      }));
      const fetchMock = vi.fn(async (_url, opts) => {
        const sendt = JSON.parse(opts.body);
        expect(sendt).toEqual({ ao3Cookies: { '.AspNetCore.Cookies': 'gammal' } });
        return {
          ok: true,
          json: async () => ({
            sesjon: { token: 'ny-bearer', eier: 'ao:42', alias: 'kari@example.org', utloperTs: Math.floor(Date.now() / 1000) + 3600 },
            refreshedAo3Cookies: { '.AspNetCore.Cookies': 'rotert' },
          }),
        };
      });

      const sesjon = await ensureSpeechSyncSession({ fetchImpl: fetchMock });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sesjon?.token).toBe('ny-bearer');
      expect(JSON.parse(localStorage.getItem('ao_tokens')).ao3Cookies).toEqual({
        '.AspNetCore.Cookies': 'rotert',
      });
    });
  });
});

