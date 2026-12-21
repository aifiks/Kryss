import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';

/**
 * Endring av lokalitet i «Rediger observasjon» (✏️) og «Rediger gruppe» via /map.html:
 * Når ein bruker hentar inn ei arbeidsliste (arbeidsliste_innhentet_v1) frå ei
 * anna eining, opnast den innhenta kopien asynkront via Web Locks i
 * initArbeidslisteOverforing(). Ved retur frå /map.html må lista vera innlasta
 * FØR editModalPendingMap_v1 / pendingGroupEdit_v1 og selectedLocation blir
 * handsama — elles fell appen tilbake til hovudskjermen med tommeltastaturet ope.
 */

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const LOKAL_KEY = 'fugleobservasjoner_v1';
const INNHENTET_KEY = 'arbeidsliste_innhentet_v1';

function lagObs(extra: Record<string, unknown> = {}) {
  return {
    species: {
      id: 5968,
      taxonId: 5968,
      taxonName: 'Blåmeis',
      nameNob: 'Blåmeis',
      nameNno: 'Blåmeis',
      scientificName: 'Cyanistes caeruleus',
      speciesGroupId: '8',
      taxonGroupId: 8,
    },
    count: 2,
    placeName: 'Gamalt sted',
    placeId: 101,
    position: { lat: 60.0, lon: 5.0 },
    activity: 'Stasjonær',
    visitId: 'visit:101:abc',
    visitLocked: false,
    timestamp: '2026-08-26T09:00:00',
    age: '',
    gender: '',
    coObservers: [],
    ...extra,
  };
}

async function settOppTilstand(
  page: Page,
  {
    innhentet = false,
    observations = [lagObs()],
    currentPlace = { placeName: 'Aktiv plass', placeId: 202 },
  }: { innhentet?: boolean; observations?: object[]; currentPlace?: { placeName: string; placeId: number } } = {},
) {
  await page.goto(BASE);
  await page.evaluate(
    ({ lokalKey, innhentetKey, useInnhentet, obsList, place }) => {
      localStorage.clear();
      localStorage.setItem('ao_lang_v1', 'nn');
      localStorage.setItem('ao_thumb_kb_v2', 'on');
      localStorage.setItem('kryss_onboarding_done', '1');
      localStorage.setItem('current_place_v1', JSON.stringify({ ...place, timestamp: Date.now() }));
      if (useInnhentet) {
        localStorage.setItem(
          innhentetKey,
          JSON.stringify({
            eier: 'ao:1',
            kopiId: 'k'.repeat(32),
            lagretTs: Math.floor(Date.now() / 1000),
            observations: obsList,
          }),
        );
      } else {
        localStorage.setItem(lokalKey, JSON.stringify({ version: 1, observations: obsList }));
      }
    },
    {
      lokalKey: LOKAL_KEY,
      innhentetKey: INNHENTET_KEY,
      useInnhentet: innhentet,
      obsList: observations,
      place: currentPlace,
    },
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
}

test.describe('Rediger funn i lista: endring av lokalitet via kartet', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (navigator.serviceWorker) {
        navigator.serviceWorker.register = async () => {
          throw new Error('Service worker avskrudd i test');
        };
      }
    });
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/ao-sites' || path === '/api/ao-private-sites') {
        return route.fulfill({ json: { sites: [] } });
      }
      return route.fulfill({ json: {} });
    });
  });

  test('vanleg arbeidsliste: opnar redigeringsmodalen med vald kartlokalitet', async ({ page }) => {
    await settOppTilstand(page, { innhentet: false });

    await page.locator('[data-felt-nav="list"]').click();
    await expect(page.locator('.edit-obs-btn').first()).toBeVisible();
    await page.locator('.edit-obs-btn').first().click();
    await expect(page.locator('#observation-edit-modal')).toBeVisible();

    await page.locator('#em-place-map-btn').click();
    await page.waitForURL(/\/map\.html/);
    await page.waitForFunction(() => typeof (window as any).selectLocation === 'function');
    await page.evaluate(() => (window as any).selectLocation('Nytt kartsted', 555));
    await page.waitForURL((url) => !url.pathname.includes('map.html'));

    await expect(page.locator('#observation-edit-modal')).toBeVisible();
    await expect(page.locator('#em-place')).toHaveValue('Nytt kartsted');
    await expect(page.locator('#felt-thumb-kb')).toBeHidden();
    await expect(page.locator('#place')).toHaveValue('Aktiv plass');

    await page.locator('#em-form button[type="submit"]').click();
    await expect(page.locator('#observation-edit-modal')).toBeHidden();
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}').observations, LOKAL_KEY);
    expect(saved[0]).toMatchObject({ placeName: 'Nytt kartsted', placeId: 555 });
  });

  test('innhenta arbeidsliste: opnar redigeringsmodalen med vald kartlokalitet i staden for tommeltastaturet', async ({ page }) => {
    await settOppTilstand(page, { innhentet: true });

    await page.locator('[data-felt-nav="list"]').click();
    await expect(page.locator('.edit-obs-btn').first()).toBeVisible({ timeout: 5000 });
    await page.locator('.edit-obs-btn').first().click();
    await expect(page.locator('#observation-edit-modal')).toBeVisible();

    await page.locator('#em-place-map-btn').click();
    await page.waitForURL(/\/map\.html/);
    await page.waitForFunction(() => typeof (window as any).selectLocation === 'function');
    await page.evaluate(() => (window as any).selectLocation('Nytt kartsted', 555));
    await page.waitForURL((url) => !url.pathname.includes('map.html'));

    await expect(page.locator('#observation-edit-modal')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#em-place')).toHaveValue('Nytt kartsted');
    await expect(page.locator('#felt-thumb-kb')).toBeHidden();
    await expect(page.locator('#place')).toHaveValue('Aktiv plass');

    await page.locator('#em-form button[type="submit"]').click();
    await expect(page.locator('#observation-edit-modal')).toBeHidden();
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}').observations, INNHENTET_KEY);
    expect(saved[0]).toMatchObject({ placeName: 'Nytt kartsted', placeId: 555 });
  });

  test('innhenta arbeidsliste: grupperedigering via kartet opnar gruppemodalen', async ({ page }) => {
    await settOppTilstand(page, { innhentet: true });

    await page.locator('[data-felt-nav="list"]').click();
    await expect(page.locator('.obs-group-edit-btn').first()).toBeVisible({ timeout: 5000 });
    await page.locator('.obs-group-edit-btn').first().click();
    await expect(page.locator('#group-edit-modal')).toBeVisible();

    await page.locator('#group-edit-map-btn').click();
    await page.waitForURL(/\/map\.html/);
    await page.waitForFunction(() => typeof (window as any).selectLocation === 'function');
    await page.evaluate(() => (window as any).selectLocation('Gruppekartsted', 777));
    await page.waitForURL((url) => !url.pathname.includes('map.html'));

    await expect(page.locator('#group-edit-modal')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#group-edit-place')).toHaveValue('Gruppekartsted');
    await expect(page.locator('#felt-thumb-kb')).toBeHidden();
    await expect(page.locator('#place')).toHaveValue('Aktiv plass');

    await page.locator('#group-edit-save').click();
    await expect(page.locator('#group-edit-modal')).toBeHidden();
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}').observations, INNHENTET_KEY);
    expect(saved[0]).toMatchObject({ placeName: 'Gruppekartsted', placeId: 777 });
  });

  test('innhenta arbeidsliste på arter.html: opnar redigeringsmodalen med vald kartlokalitet', async ({ page }) => {
    await page.goto(`${BASE}/arter.html?group=11`);
    await page.evaluate(
      ({ innhentetKey, obs }) => {
        localStorage.clear();
        localStorage.setItem('ao_lang_v1', 'nn');
        localStorage.setItem('ao_thumb_kb_v2', 'on');
        localStorage.setItem('kryss_onboarding_done', '1');
        localStorage.setItem(
          innhentetKey,
          JSON.stringify({
            eier: 'ao:1',
            kopiId: 'k'.repeat(32),
            lagretTs: Math.floor(Date.now() / 1000),
            observations: [obs],
          }),
        );
      },
      { innhentetKey: INNHENTET_KEY, obs: lagObs({ speciesGroupId: '11' }) },
    );
    await page.reload({ waitUntil: 'domcontentloaded' });

    await page.locator('[data-felt-nav="list"]').click();
    await expect(page.locator('.edit-obs-btn').first()).toBeVisible({ timeout: 5000 });
    await page.locator('.edit-obs-btn').first().click();
    await expect(page.locator('#observation-edit-modal')).toBeVisible();

    await page.locator('#em-place-map-btn').click();
    await page.waitForURL(/\/map\.html/);
    await page.waitForFunction(() => typeof (window as any).selectLocation === 'function');
    await page.evaluate(() => (window as any).selectLocation('Nytt artersted', 888, true));
    await page.waitForURL((url) => url.pathname.includes('arter.html'));

    await expect(page.locator('#observation-edit-modal')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#em-place')).toHaveValue('Nytt artersted');
    await expect(page.locator('#felt-thumb-kb')).toBeHidden();
  });
});
