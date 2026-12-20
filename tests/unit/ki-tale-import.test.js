import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  KI_SPECIES_GROUPS,
  KI_ERROR_CODES,
  hasKiImportDeepLink,
  parseKiImportUrl,
  collectLocalLocations,
  validateLocationForGroup,
  validateKiImportDraft,
  validateReturnUrl,
  buildAssistantReturnPayload,
  buildAssistantReturnUrl,
  formatVoiceFollowupText,
  buildAssistantInstructions,
  buildKiImportDeepLink,
} from '../../public/js/ki-tale-import.js';
import { initKiTaleImport } from '../../public/js/ki-tale-ui.js';

const DATA_DIR = path.resolve(process.cwd(), 'public/data');

function loadRealGroupLists(groupId) {
  const gid = String(groupId);
  if (gid === '8') {
    const acts = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'activities.json'), 'utf8'));
    return { activities: acts };
  }
  const file = path.join(DATA_DIR, 'artsgrupper', `gruppe_${gid}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const SAMPLE_SPECIES_BY_GROUP = {
  '8': [
    { taxonId: 3566, taxonName: 'Blåmeis', nynorsk: 'Blåmeis', scientificName: 'Cyanistes caeruleus' },
    { taxonId: 3567, taxonName: 'Kjøttmeis', nynorsk: 'Kjøtmeis', scientificName: 'Parus major' },
    { taxonId: 4001, taxonName: 'Fiskemåke', nynorsk: 'Fiskemåse', scientificName: 'Larus canus' },
    { taxonId: 4002, taxonName: 'Gråmåke', nynorsk: 'Gråmåse', scientificName: 'Larus argentatus' },
  ],
  '11': [
    { taxonId: 1001, taxonName: 'Elg', nynorsk: 'Elg', scientificName: 'Alces alces' },
    { taxonId: 1002, taxonName: 'Rådyr', nynorsk: 'Rådyr', scientificName: 'Capreolus capreolus' },
  ],
  '1': [
    { taxonId: 2001, taxonName: 'Hvitveis', nynorsk: 'Kvitveis', scientificName: 'Anemone nemorosa' },
  ],
  '4': [
    { taxonId: 3001, taxonName: 'Kantarell', nynorsk: 'Kantarell', scientificName: 'Cantharellus cibarius' },
  ],
  '7': [
    { taxonId: 5001, taxonName: 'Sitronsommerfugl', nynorsk: 'Sitronsommarfugl', scientificName: 'Gonepteryx rhamni' },
  ],
};

const SAMPLE_LOCATIONS = collectLocalLocations({
  liveSites: [
    { id: 101, name: 'Østensjøvannet', lat: 59.89, lon: 10.83, isPrivate: false, isSuper: true },
    { id: 102, name: 'Maridalsvannet', lat: 59.98, lon: 10.78, isPrivate: false },
  ],
  privateSites: [
    { id: 201, name: 'Hagen hjemme', lat: 59.91, lon: 10.75, isMine: true, isPrivate: true },
    { id: 202, name: 'Hytta ved fjorden', lat: 60.12, lon: 5.32, isMine: true, isPrivate: true },
  ],
  offlineSites: [
    { id: 301, name: 'Fornebu fugletårn', lat: 59.89, lon: 10.62, isPrivate: false },
    { id: 302, name: 'Fornebu bukta', lat: 59.89, lon: 10.63, isPrivate: false },
    { id: 303, name: 'Andres private plass', lat: 59.90, lon: 10.70, isPrivate: true, isMine: false },
  ],
});

describe('ki-tale-import: URL-parsing og djup lenkje', () => {
  it('parsar hash-lenkje /#import?... med alle felt', () => {
    const url = 'https://kryss.ifix.no/#import?art=Bl%C3%A5meis&lokalitet=%C3%98stensj%C3%B8vannet&artsgruppe=8&aktivitet=Syngende&alder=Adult&kjonn=Hann&antall=2&ca=1&kommentar=I+bj%C3%B8rka&assistent=gemini&returnUrl=shortcuts%3A%2F%2Frun-shortcut%3Fname%3DKryss&requestId=req-42';
    expect(hasKiImportDeepLink(url)).toBe(true);
    const parsed = parseKiImportUrl(url);
    expect(parsed).toMatchObject({
      source: 'hash',
      species: 'Blåmeis',
      location: 'Østensjøvannet',
      group: '8',
      activity: 'Syngende',
      stage: 'Adult',
      gender: 'Hann',
      count: '2',
      estimated: true,
      comment: 'I bjørka',
      assistant: 'gemini',
      returnUrl: 'shortcuts://run-shortcut?name=Kryss',
      autoReturn: true,
      requestId: 'req-42',
    });
  });

  it('parsar query-lenkje /?import=1&... og engelske alias', () => {
    const url = 'https://kryss.ifix.no/?import=1&species=Elg&place=Hagen+hjemme&group=Pattedyr&count=1&method=Viltkamera';
    expect(hasKiImportDeepLink(url)).toBe(true);
    const parsed = parseKiImportUrl(url);
    expect(parsed).toMatchObject({
      source: 'query',
      species: 'Elg',
      location: 'Hagen hjemme',
      group: 'Pattedyr',
      count: '1',
      discoveryMethod: 'Viltkamera',
    });
  });

  it('ignorerer vanlege Kryss-URL-ar utan import-parametrar', () => {
    expect(hasKiImportDeepLink('https://kryss.ifix.no/')).toBe(false);
    expect(hasKiImportDeepLink('https://kryss.ifix.no/arter.html?gruppe=11')).toBe(false);
    expect(parseKiImportUrl('https://kryss.ifix.no/')).toBeNull();
  });
});

describe('ki-tale-import: lokalitetsreglar per artsgruppe (alle 10 grupper)', () => {
  it('tillèt både offentlege, offline-bufra OG eigne private lokalitetar for fuglar (8)', () => {
    const pub = validateLocationForGroup({
      locationQuery: 'Østensjøvannet',
      groupId: '8',
      localLocations: SAMPLE_LOCATIONS,
    });
    expect(pub.ok).toBe(true);
    expect(pub.location.id).toBe('101');

    const offlineHit = validateLocationForGroup({
      locationQuery: 'Fornebu fugletårn',
      groupId: '8',
      localLocations: SAMPLE_LOCATIONS,
    });
    expect(offlineHit.ok).toBe(true);
    expect(offlineHit.location.id).toBe('301');
    expect(offlineHit.location.source).toBe('offline');

    const ownPrivate = validateLocationForGroup({
      locationQuery: 'Hagen hjemme',
      groupId: '8',
      localLocations: SAMPLE_LOCATIONS,
    });
    expect(ownPrivate.ok).toBe(true);
    expect(ownPrivate.location.isMine).toBe(true);

    // Andre sine private lokalitetar vert avviste når showPrivateSitesOnMap ikkje er på
    const othersPrivate = validateLocationForGroup({
      locationQuery: 'Andres private plass',
      groupId: '8',
      localLocations: SAMPLE_LOCATIONS,
      allowOthersPrivate: false,
    });
    expect(othersPrivate.ok).toBe(false);
  });

  it('krev eigen privat lokalitet for alle dei 9 ikkje-fugl-artsgruppene', () => {
    const nonBirdGroups = KI_SPECIES_GROUPS.filter((g) => g.id !== '8');
    expect(nonBirdGroups).toHaveLength(9);

    for (const grp of nonBirdGroups) {
      const publicAttempt = validateLocationForGroup({
        locationQuery: 'Østensjøvannet',
        groupId: grp.id,
        localLocations: SAMPLE_LOCATIONS,
      });
      expect(publicAttempt.ok).toBe(false);
      expect(publicAttempt.errorCode).toBe(KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE);
      expect(publicAttempt.candidates.length).toBeGreaterThan(0);
      expect(publicAttempt.candidates.every((c) => c.isMine)).toBe(true);

      const ownPrivateAttempt = validateLocationForGroup({
        locationQuery: 'Hagen hjemme',
        groupId: grp.id,
        localLocations: SAMPLE_LOCATIONS,
      });
      expect(ownPrivateAttempt.ok).toBe(true);
      expect(ownPrivateAttempt.location.id).toBe('201');
    }
  });

  it('flaggar tvetydige lokalitetar med kandidatliste', () => {
    const ambig = validateLocationForGroup({
      locationQuery: 'Fornebu',
      groupId: '8',
      localLocations: SAMPLE_LOCATIONS,
    });
    expect(ambig.ok).toBe(false);
    expect(ambig.errorCode).toBe(KI_ERROR_CODES.LOCATION_AMBIGUOUS);
    expect(ambig.candidates.map((c) => c.name)).toEqual(
      expect.arrayContaining(['Fornebu fugletårn', 'Fornebu bukta']),
    );
  });

  it('bevarer isMine når same lokalitet finst både i privat cache og offline/live cache', () => {
    const merged = collectLocalLocations({
      liveSites: [{ id: 201, name: 'Hagen hjemme', lat: 59.91, lon: 10.75, isPrivate: true }],
      privateSites: [{ id: 201, name: 'Hagen hjemme', lat: 59.91, lon: 10.75, isMine: true, isPrivate: true }],
      offlineSites: [{ id: 201, name: 'Hagen hjemme', lat: 59.91, lon: 10.75, isPrivate: true }],
    });
    expect(merged).toHaveLength(1);
    expect(merged[0].isMine).toBe(true);
  });
});

describe('ki-tale-import: full validering med ekte AO-artsgruppelister', () => {
  const baseCtx = {
    localLocations: SAMPLE_LOCATIONS,
    loadGroupSpecies: (gid) => SAMPLE_SPECIES_BY_GROUP[String(gid)] || [],
    loadGroupLists: (gid) => loadRealGroupLists(gid),
    now: new Date('2026-06-15T12:00:00'),
  };

  it('validerer fugl på eigen privat lokalitet med nynorsk artsnamn og stemmesynonym', async () => {
    const draft = parseKiImportUrl('/#import?art=Fiskem%C3%A5se&lokalitet=Hagen+hjemme&artsgruppe=Fuglar&aktivitet=Syngjande&alder=Vaksen&kjonn=Hann&antall=2&kommentar=Over+taket');
    const res = await validateKiImportDraft(draft, baseCtx);
    expect(res.ok).toBe(true);
    expect(res.group.id).toBe('8');
    expect(res.resolved.species.taxonName).toBe('Fiskemåke');
    expect(res.resolved.location.isMine).toBe(true);
    expect(res.resolved.activity.value).toBe('19');
    expect(res.resolved.stage.label).toBe('Adult');
    expect(res.resolved.gender.label).toBe('Hann');
    expect(res.resolved.count).toBe(2);
  });

  it('handhevar AO-regelen om partal for «I par»', async () => {
    const oddDraft = parseKiImportUrl('/#import?art=Bl%C3%A5meis&lokalitet=%C3%98stensj%C3%B8vannet&kjonn=I+par&antall=3');
    const oddRes = await validateKiImportDraft(oddDraft, baseCtx);
    expect(oddRes.ok).toBe(false);
    expect(oddRes.codes).toContain(KI_ERROR_CODES.INVALID_PAIR_COUNT);

    const evenDraft = parseKiImportUrl('/#import?art=Bl%C3%A5meis&lokalitet=%C3%98stensj%C3%B8vannet&kjonn=I+par&antall=4');
    const evenRes = await validateKiImportDraft(evenDraft, baseCtx);
    expect(evenRes.ok).toBe(true);
    expect(evenRes.resolved.gender.label).toBe('I par');
    expect(evenRes.resolved.count).toBe(4);
  });

  it('validerer pattedyr (11) med eining, funnmåte, stadium og eigen privat lokalitet', async () => {
    const draft = parseKiImportUrl('/#import?art=Elg&lokalitet=Hagen+hjemme&artsgruppe=11&aktivitet=N%C3%A6ringss%C3%B8kjande&alder=%C3%85rsunge&kjonn=Ho&antall=1&enhet=Individ&metode=Viltkamera');
    const res = await validateKiImportDraft(draft, baseCtx);
    expect(res.ok).toBe(true);
    expect(res.group.id).toBe('11');
    expect(res.resolved.activity.label).toBe('Næringssøkende');
    expect(res.resolved.stage.label).toBe('Årsunge');
    expect(res.resolved.gender.label).toBe('Hunn');
    expect(res.resolved.unit.label).toBe('Individer');
    expect(res.resolved.discoveryMethod.label).toBe('Viltkamera');
  });

  it('tilpassar felta for karplantar (1) og sopp (4) – avviser felt AO ikkje støttar', async () => {
    // Karplantar støttar livsstadium og eining, men IKKJE aktivitet
    const validPlant = parseKiImportUrl('/#import?art=Kvitveis&lokalitet=Hagen+hjemme&artsgruppe=Karplantar&stadium=Blomstring&enhet=Plantar&antall=12');
    const resPlant = await validateKiImportDraft(validPlant, baseCtx);
    expect(resPlant.ok).toBe(true);
    expect(resPlant.group.id).toBe('1');
    expect(resPlant.resolved.stage.label).toBe('Blomstring');
    expect(resPlant.resolved.unit.label).toBe('Planter');

    const badPlant = parseKiImportUrl('/#import?art=Hvitveis&lokalitet=Hagen+hjemme&artsgruppe=1&aktivitet=Syngende');
    const resBadPlant = await validateKiImportDraft(badPlant, baseCtx);
    expect(resBadPlant.ok).toBe(false);
    expect(resBadPlant.codes).toContain(KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);

    // Sopp (4) støttar korkje aktivitet eller kjønn
    const badFungi = parseKiImportUrl('/#import?art=Kantarell&lokalitet=Hagen+hjemme&artsgruppe=4&kjonn=Hann');
    const resBadFungi = await validateKiImportDraft(badFungi, baseCtx);
    expect(resBadFungi.ok).toBe(false);
    expect(resBadFungi.codes).toContain(KI_ERROR_CODES.FIELD_NOT_SUPPORTED_FOR_GROUP);
  });

  it('utleier artsgruppe automatisk når artsgruppe manglar i lenkja', async () => {
    const draft = parseKiImportUrl('/#import?art=Sitronsommarfugl&lokalitet=Hagen+hjemme&antall=1');
    const res = await validateKiImportDraft(draft, baseCtx);
    expect(res.ok).toBe(true);
    expect(res.group.id).toBe('7');
    expect(res.resolved.species.taxonName).toBe('Sitronsommerfugl');
  });

  it('avviser framtidige datoar og tidspunkt', async () => {
    const draft = parseKiImportUrl('/#import?art=Bl%C3%A5meis&lokalitet=%C3%98stensj%C3%B8vannet&dato=2026-06-20&fra=14:00');
    const res = await validateKiImportDraft(draft, baseCtx);
    expect(res.ok).toBe(false);
    expect(res.codes).toContain(KI_ERROR_CODES.INVALID_DATETIME);
  });
});

describe('ki-tale-import: trygg retur-URL og strukturert retur-payload', () => {
  it('blokkerer farlege URL-skjema og usikker http', () => {
    expect(validateReturnUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateReturnUrl('data:text/html,<script>alert(1)</script>').valid).toBe(false);
    expect(validateReturnUrl('vbscript:msgbox(1)').valid).toBe(false);
    expect(validateReturnUrl('file:///etc/passwd').valid).toBe(false);
    expect(validateReturnUrl('http://evil.example/cb').valid).toBe(false);
    expect(validateReturnUrl('intent://x#Intent;S.browser_fallback_url=javascript:alert(1);end').valid).toBe(false);
  });

  it('tillèt trygge https- og assistentprotokollar for iOS og Android', () => {
    expect(validateReturnUrl('https://assistant.example.com/callback').valid).toBe(true);
    expect(validateReturnUrl('shortcuts://run-shortcut?name=Kryss%20KI').valid).toBe(true);
    expect(validateReturnUrl('ms-copilot://chat').valid).toBe(true);
    expect(validateReturnUrl('gemini://open').valid).toBe(true);
    expect(validateReturnUrl('intent://callback#Intent;scheme=kryss-callback;end').valid).toBe(true);
  });

  it('byggjer strukturert retur-URL for både iOS Snarvegar og HTTPS-callback', async () => {
    const draft = parseKiImportUrl('/#import?art=Elg&lokalitet=%C3%98stensj%C3%B8vannet&artsgruppe=11&requestId=r99');
    const validation = await validateKiImportDraft(draft, {
      localLocations: SAMPLE_LOCATIONS,
      loadGroupSpecies: (gid) => SAMPLE_SPECIES_BY_GROUP[String(gid)] || [],
      loadGroupLists: (gid) => loadRealGroupLists(gid),
    });
    const payload = buildAssistantReturnPayload(validation, { lang: 'nn', origin: 'https://kryss.ifix.no' });
    expect(payload.code).toBe(KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE);
    expect(payload.requestId).toBe('r99');
    expect(payload.followupQuestion).toContain('private lokalitetar');
    expect(payload.candidates.locations.map((l) => l.name)).toContain('Hagen hjemme');

    const shortcutHref = buildAssistantReturnUrl('shortcuts://run-shortcut?name=Kryss%20KI', payload);
    const shortcutUrl = new URL(shortcutHref);
    expect(shortcutUrl.searchParams.get('input')).toBe('text');
    expect(JSON.parse(shortcutUrl.searchParams.get('text')).code).toBe(KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE);

    const httpsHref = buildAssistantReturnUrl('https://assistant.example.com/reply', payload);
    const httpsUrl = new URL(httpsHref);
    expect(httpsUrl.searchParams.get('kryss_code')).toBe(KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE);
    expect(httpsUrl.searchParams.get('requestId')).toBe('r99');

    const fallbackText = formatVoiceFollowupText(payload, 'nn');
    expect(fallbackText).toContain(KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE);
    expect(fallbackText).toContain('Hagen hjemme');
  });

  it('genererer komplette instruksjonar med alle 10 artsgrupper og døme-lenkje', () => {
    const prompt = buildAssistantInstructions('https://kryss.ifix.no', { assistant: 'gemini', lang: 'nn' });
    expect(prompt).toContain('https://kryss.ifix.no/#import?');
    expect(prompt).toContain('8=Fuglar');
    expect(prompt).toContain('11=Pattedyr');
    expect(prompt).toContain('1=Karplantar');
    expect(prompt).toContain('kryss_code');

    const built = buildKiImportDeepLink('https://kryss.ifix.no', { species: 'Blåmeis', location: 'Hagen hjemme', group: '8' });
    expect(hasKiImportDeepLink(built)).toBe(true);
  });
});

describe('ki-tale-ui: stadfestingsflyt, XSS-vern og interaktiv feilretting', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    // Mock fetch for offline species og gruppe-lister i jsdom
    globalThis.fetch = vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('norske_arter.json')) {
        return { ok: true, json: async () => SAMPLE_SPECIES_BY_GROUP['8'] };
      }
      if (u.includes('activities.json')) {
        return { ok: true, json: async () => loadRealGroupLists('8').activities };
      }
      const grpMatch = u.match(/gruppe_(\d+)\.json/);
      if (grpMatch) {
        return { ok: true, json: async () => loadRealGroupLists(grpMatch[1]) };
      }
      const spMatch = u.match(/arter_(\d+)\.json/);
      if (spMatch) {
        return { ok: true, json: async () => SAMPLE_SPECIES_BY_GROUP[spMatch[1]] || [] };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
  });

  it('ber alltid om stadfesting før registrering og hindrar XSS i kommentar', async () => {
    const commitSpy = vi.fn();
    const velgArtSpy = vi.fn();
    const velgLokSpy = vi.fn();
    const dom = {
      countInput: document.createElement('input'),
      commentInput: document.createElement('input'),
    };
    const ctrl = initKiTaleImport({
      state: { currentAoSites: SAMPLE_LOCATIONS },
      dom,
      getSpeciesGroup: () => '8',
      velgArt: velgArtSpy,
      velgLokalitet: velgLokSpy,
      hentLokaliteter: async () => SAMPLE_LOCATIONS,
      registrerObservasjon: commitSpy,
    });

    await ctrl.handleUrl('/#import?art=Bl%C3%A5meis&lokalitet=Hagen+hjemme&artsgruppe=8&antall=2&kommentar=%3Cimg+src%3Dx+onerror%3Dalert(1)%3E');

    const modal = document.getElementById('ki-import-modal');
    expect(modal).not.toBeNull();
    expect(modal.dataset.status).toBe('ok');
    // Skal IKKJE ha sendt til lista før brukaren stadfestar
    expect(commitSpy).not.toHaveBeenCalled();
    // XSS-payload må vera rein tekst, aldri eit <img>-element
    expect(modal.querySelector('img')).toBeNull();
    expect(modal.textContent).toContain('<img src=x onerror=alert(1)>');

    // Brukaren trykkjer «Stadfest og legg i lista»
    modal.querySelector('#ki-confirm-add-btn').click();
    await new Promise((r) => setTimeout(r, 20));
    expect(velgLokSpy).toHaveBeenCalledTimes(1);
    expect(velgArtSpy).toHaveBeenCalledTimes(1);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    ctrl.destroy();
  });

  it('blokkerer utrygg retur-URL og lèt brukaren retta privat lokalitet med eitt trykk', async () => {
    const navSpy = vi.fn();
    const ctrl = initKiTaleImport({
      state: { currentAoSites: SAMPLE_LOCATIONS },
      dom: {},
      getSpeciesGroup: () => '8',
      hentLokaliteter: async () => SAMPLE_LOCATIONS,
      returnUrlNavigator: navSpy,
    });

    await ctrl.handleUrl('/#import?art=Elg&lokalitet=%C3%98stensj%C3%B8vannet&artsgruppe=11&returnUrl=javascript%3Aalert(1)');

    let modal = document.getElementById('ki-import-modal');
    expect(modal).not.toBeNull();
    expect(modal.dataset.code).toBe(KI_ERROR_CODES.LOCATION_REQUIRES_PRIVATE_SITE);
    expect(modal.querySelector('#ki-return-assistant-btn')).toBeNull();
    expect(navSpy).not.toHaveBeenCalled();

    // Trykk på første eigen privat lokalitet-kandidat i modalen -> re-validerer til OK!
    const candBtn = modal.querySelector('.ki-candidate-btn');
    expect(candBtn).not.toBeNull();
    candBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    modal = document.getElementById('ki-import-modal');
    expect(modal.dataset.status).toBe('ok');
    expect(modal.querySelector('#ki-confirm-add-btn')).not.toBeNull();
    ctrl.destroy();
  });
});
