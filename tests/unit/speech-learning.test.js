import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  normalizeSpeechPairText,
  recordLearnedSpeciesPair,
  getLocalLearnedPairs,
  deleteLocalLearnedPair,
  clearAllLocalLearnedPairs,
  applyLearnedAliasMatches,
  isShareCorrectionsEnabled,
  setShareCorrectionsEnabled,
  getShareOutbox,
  flushShareOutboxIfOnline,
  syncCommunityAliasesIfNeeded,
  getCachedCommunityAliases,
  configureSpeechLearning,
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

describe('speech-learning.js — Sjølvlærande tekstpar for talegjenkjenning', () => {
  beforeEach(() => {
    localStorage.clear();
    configureSpeechLearning({ communityAliasesUrl: null, submitAliasUrl: null });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('Lokal lagring og filtrering', () => {
    it('normaliserer råtekst og lagrar med count og updatedAt, og aukar count ved gjentaking', () => {
      const res1 = recordLearnedSpeciesPair({
        rawText: '  Harde ørn!! ',
        species: HAVORN,
        taxonGroup: '8',
      });
      expect(res1.saved).toBe(true);
      expect(res1.pair.rawNormalized).toBe('harde ørn');
      expect(res1.pair.speciesName).toBe('Havørn');
      expect(res1.pair.taxonId).toBe(1001);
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

    it('ignorerer tom råtekst, råtekst under 3 teikn og råtekst identisk med offisielt artsnamn', () => {
      expect(recordLearnedSpeciesPair({ rawText: '', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: '  ab ', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: 'Havørn.', species: HAVORN }).saved).toBe(false);
      expect(recordLearnedSpeciesPair({ rawText: 'Haliaeetus albicilla', species: HAVORN }).saved).toBe(false);
      expect(getLocalLearnedPairs()).toHaveLength(0);
    });

    it('sender ikkje til felles kø dersom rawNormalized er offisielt artsnamn for ein annan art', () => {
      setShareCorrectionsEnabled(true);
      const res = recordLearnedSpeciesPair({
        rawText: 'Kongeørn',
        species: HAVORN,
        taxonGroup: '8',
        speciesList: [HAVORN, KONGEORN, KRAKE],
      });
      expect(res.saved).toBe(true);
      expect(res.queuedForShare).toBe(false);
      expect(getShareOutbox()).toHaveLength(0);
    });

    it('støttar sletting av enkeltpar og nullstilling av alle par', () => {
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      recordLearnedSpeciesPair({ rawText: 'kroke', species: KRAKE, taxonGroup: '8' });
      expect(getLocalLearnedPairs()).toHaveLength(2);

      const deleted = deleteLocalLearnedPair({ rawNormalized: 'harde ørn', taxonId: 1001, taxonGroup: '8' });
      expect(deleted).toBe(true);
      expect(getLocalLearnedPairs()).toHaveLength(1);
      expect(getLocalLearnedPairs()[0].rawNormalized).toBe('kroke');

      clearAllLocalLearnedPairs();
      expect(getLocalLearnedPairs()).toHaveLength(0);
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
      expect(merged.candidates[2].item.taxonId).toBe(1003);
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
      expect(merged.topMatch).not.toBeNull();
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
      expect(merged.topMatch.item.taxonId).toBe(1002); // Eksakt treff held seg øvst
      expect(merged.candidates[1].item.taxonId).toBe(1001); // Lokalt par som ekstra forslag
      expect(merged.candidates[1].isLearnedAlias).toBe(true);
      expect(merged.autoSelect).toBe(false);
    });
  });

  describe('Anonym deling (utboks-kø) og felles ordliste', () => {
    it('har deling avslått som standard og legg berre i kø når deling er slått på', () => {
      expect(isShareCorrectionsEnabled()).toBe(false);

      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      expect(getShareOutbox()).toHaveLength(0);

      setShareCorrectionsEnabled(true);
      expect(isShareCorrectionsEnabled()).toBe(true);

      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8', model: 'nb-whisper-base-q8' });
      const outbox = getShareOutbox();
      expect(outbox).toHaveLength(1);
      expect(outbox[0]).toEqual({
        raw: 'harde ørn',
        species: 'Havørn',
        taxonId: 1001,
        taxonGroup: '8',
        model: 'nb-whisper-base-q8',
      });
    });

    it('sender utboks-køa i éin samla POST og tømer ho berre ved HTTP 2xx', async () => {
      setShareCorrectionsEnabled(true);
      vi.stubGlobal('navigator', { onLine: false });

      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      recordLearnedSpeciesPair({ rawText: 'kroke', species: KRAKE, taxonGroup: '8' });
      expect(getShareOutbox()).toHaveLength(2);

      configureSpeechLearning({ submitAliasUrl: 'https://example.test/submit-alias' });
      vi.stubGlobal('navigator', { onLine: true });

      // Feilande 500 -> køa skal ikkje tømast, og det skal ikkje kasta feil
      const failFetch = vi.fn(async () => ({ ok: false, status: 500 }));
      const resFail = await flushShareOutboxIfOnline(failFetch);
      expect(resFail.sent).toBe(false);
      expect(getShareOutbox()).toHaveLength(2);

      // Vellykka 200 -> køa blir tømt
      const okFetch = vi.fn(async () => ({ ok: true, status: 200 }));
      const resOk = await flushShareOutboxIfOnline(okFetch);
      expect(resOk.sent).toBe(true);
      expect(resOk.count).toBe(2);
      expect(okFetch).toHaveBeenCalledTimes(1);
      expect(getShareOutbox()).toHaveLength(0);
    });

    it('hentar fellesliste maks éin gong per døgn og hoppar stille over om URL manglar', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        json: async () => [{ raw: 'harde ørn', species: 'Havørn', taxonId: 1001, taxonGroup: '8' }],
      }));

      // Manglar URL -> hopp stille over
      const noUrl = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock });
      expect(noUrl.updated).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();

      configureSpeechLearning({ communityAliasesUrl: 'https://example.test/community-aliases.json' });
      const t0 = 1_700_000_000_000;
      const first = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock, nowMs: t0 });
      expect(first.updated).toBe(true);
      expect(getCachedCommunityAliases()).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Innanfor 24 timar -> ikkje hent på nytt
      const second = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock, nowMs: t0 + 1000 });
      expect(second.updated).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Etter 24 timar -> hent på nytt
      const third = await syncCommunityAliasesIfNeeded({ fetchImpl: fetchMock, nowMs: t0 + COMMUNITY_SYNC_INTERVAL_MS + 1 });
      expect(third.updated).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('Innstillingar UI (nynorsk)', () => {
    it('viser brytar (av som standard), tal på lærte par, og lèt brukaren sletta enkeltpar og nullstilla', () => {
      setLanguage('nn');
      recordLearnedSpeciesPair({ rawText: 'harde ørn', species: HAVORN, taxonGroup: '8' });
      recordLearnedSpeciesPair({ rawText: 'kroke', species: KRAKE, taxonGroup: '8' });

      document.body.innerHTML = `
        <section id="speech-learning-settings">
          <input type="checkbox" id="share-speech-corrections" />
          <span id="speech-learning-count"></span>
          <button type="button" id="speech-learning-toggle-list-btn"></button>
          <button type="button" id="speech-learning-reset-btn"></button>
          <div id="speech-learning-pairs-list" style="display:none;"></div>
        </section>
      `;

      vi.stubGlobal('confirm', () => true);
      initSpeechLearningSettingsUI(document);

      const toggle = document.getElementById('share-speech-corrections');
      const countEl = document.getElementById('speech-learning-count');
      const listBtn = document.getElementById('speech-learning-toggle-list-btn');
      const resetBtn = document.getElementById('speech-learning-reset-btn');
      const listEl = document.getElementById('speech-learning-pairs-list');

      expect(toggle.checked).toBe(false);
      expect(countEl.textContent).toBe('2 lærte taleord lokalt');

      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));
      expect(isShareCorrectionsEnabled()).toBe(true);

      listBtn.click();
      expect(listEl.style.display).toBe('flex');
      const rows = listEl.querySelectorAll('.speech-learning-pair-row');
      expect(rows).toHaveLength(2);

      // Slett eitt par
      rows[0].querySelector('button').click();
      expect(getLocalLearnedPairs()).toHaveLength(1);
      expect(countEl.textContent).toBe('1 lært taleord lokalt');

      // Nullstill alle
      resetBtn.click();
      expect(getLocalLearnedPairs()).toHaveLength(0);
      expect(countEl.textContent).toBe('0 lærte taleord lokalt');
    });
  });

  describe('Normalisering', () => {
    it('fjerner teiknsetting og normaliserer mellomrom og små bokstavar', () => {
      expect(normalizeSpeechPairText('  «Harde-ørn!!»  ')).toBe('harde ørn');
    });
  });
});
