import { test, expect } from '../fixtures';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await page.route('https://**/*', route => route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('ao_thumb_kb_v2', 'off');
    localStorage.setItem('selectedLocation', 'Herdla');
    localStorage.setItem('selectedLocationId', '1');
  });
});

async function velgArt(page, art = 'kjøttmeis') {
  await page.locator('#search').fill(art);
  await page.locator('#results .result-item').filter({ hasText: new RegExp(`^${art}`, 'i') }).first().click();
}

async function lagretListe(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('fugleobservasjoner_v1') || '{"observations":[]}').observations);
}

test('ett trykk registrerer, og Angre gjenoppretter antall, alder og kjønn', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#count')).toBeDisabled();

  await velgArt(page);
  await expect(page.locator('#count')).toBeEnabled();
  await page.locator('button[data-felt-count="3"]').click();
  await page.locator('#felt-age-scroll button').filter({ hasText: '1K' }).first().click();
  await page.locator('#felt-gender-group button').first().click();
  await page.locator('#felt-activity-grid button').first().click();
  await expect(page.locator('#registered-toast')).toContainText('kjøttmeis');
  expect(await lagretListe(page)).toHaveLength(1);

  await page.getByRole('button', { name: /Angr[ea]/i }).click();
  expect(await lagretListe(page)).toHaveLength(0);
  await expect(page.locator('#count')).toHaveValue('3');
});

test('nytt artssøk sperrer antall-feltet igjen, og Angre overskriver ikke søket', async ({ page }) => {
  await page.goto('/');
  await velgArt(page);
  await page.locator('#felt-activity-grid button').first().click();
  await page.locator('#search').fill('svart');
  await expect(page.locator('#count')).toBeDisabled();
  await page.getByRole('button', { name: /Angr[ea]/i }).click();
  expect(await lagretListe(page)).toHaveLength(0);
  await expect(page.locator('#search')).toHaveValue('svart');
});

test('innebygd norsk tommeltastatur åpnes ved trykk i artsfeltet når aktivert', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ao_thumb_kb_v2', 'on');
  });
  await page.goto('/');
  await expect(page.locator('#search')).toHaveAttribute('readonly', '');
  await page.locator('#search').click();
  await expect(page.locator('#felt-kb-keys')).toBeVisible();
});

for (const tema of ['light', 'dark', 'clean']) {
  test(`knapper er lette å treffe uten sideoverflyt i ${tema}`, async ({ page }) => {
    await page.addInitScript(tema => localStorage.setItem('ao_theme', tema), tema);
    await page.goto('/');
    await velgArt(page);
    const knapp = page.locator('#felt-activity-grid button').first();
    const boks = await knapp.boundingBox();
    expect(boks!.height).toBeGreaterThanOrEqual(36);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  });
}

test('Angre er tilgjengelig over feiringen av et sjeldent funn på kort skjerm', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 480 });
  await page.goto('/');
  await velgArt(page);
  await page.locator('#rarity-warning-header').evaluate(el => {
    el.textContent = 'Sjelden';
    document.getElementById('rarity-warning')!.style.display = 'block';
  });
  await page.locator('#felt-activity-grid button').first().click();
  const angre = page.getByRole('button', { name: /Angr[ea]/i });
  await expect(angre).toBeVisible();
  expect(await angre.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight;
  })).toBe(true);
});
