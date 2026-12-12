import { test, expect } from '../fixtures';

// Smoke E2E: Verifiser at Kryss laster og hovedelementene i tommelmodus vises

test('@smoke side laster', async ({ page }) => {
  const base = process.env.BASE_URL || 'http://localhost:3000';
  await page.goto(base);

  // Verifiser at siden har lastet med tittel
  await expect(page).toHaveTitle(/Kryss/);

  // Verifiser at viktige elementer i tommelmodus er synlige
  await expect(page.locator('#felt-location-map-card')).toBeVisible();
  await expect(page.locator('#search')).toBeVisible();
  await expect(page.locator('#felt-bottom-nav')).toBeVisible();
});

// Artssøk-tester (med systemtastatur aktivert via innstilling for direkte input)
test.describe('Artssøk', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('ao_thumb_kb_v2', 'off');
      localStorage.setItem('selectedLocation', 'Teststed');
      localStorage.setItem('selectedLocationId', '1');
    });
  });

  test('viser søkefelt og kan skrive i det', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const searchInput = page.locator('#search');
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toBeEmpty();

    // Skriv søketerm
    await searchInput.fill('meis');
    await expect(searchInput).toHaveValue('meis');
  });

  test('henter og viser søkeresultater for "meis"', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const searchInput = page.locator('#search');
    await searchInput.fill('meis');

    // Vent på at resultatlisten dukker opp (div.result-item)
    const resultsList = page.locator('#results');
    await expect(resultsList).toBeVisible({ timeout: 5000 });

    const resultItems = resultsList.locator('.result-item');
    await expect(resultItems.first()).toBeVisible({ timeout: 5000 });

    const count = await resultItems.count();
    expect(count).toBeGreaterThan(0);
  });

  test('viser tom-melding for søk uten treff', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const searchInput = page.locator('#search');
    await searchInput.fill('xyznonexistent123');
    await page.waitForTimeout(500);

    const resultsList = page.locator('#results');
    const isEmpty = await resultsList.locator('.result-item').count() === 0;
    expect(isEmpty).toBe(true);
  });

  test('kan velge art fra resultatlisten', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const searchInput = page.locator('#search');
    await searchInput.fill('meis');

    const resultsList = page.locator('#results');
    await expect(resultsList.locator('.result-item').first()).toBeVisible({ timeout: 5000 });
    await resultsList.locator('.result-item').first().click();

    const searchField = page.locator('#search');
    await expect(searchField).toHaveClass(/species-selected/);
    const chosenText = await searchField.inputValue();
    expect(chosenText.length).toBeGreaterThan(0);
  });

  test('kan navigere med piltaster og velge med Enter', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const searchInput = page.locator('#search');
    await searchInput.fill('meis');

    const resultsList = page.locator('#results');
    await expect(resultsList.locator('.result-item').first()).toBeVisible({ timeout: 5000 });

    await searchInput.press('ArrowDown');
    await searchInput.press('Enter');

    await expect(searchInput).toHaveClass(/species-selected/);
    const chosenText = await searchInput.inputValue();
    expect(chosenText.length).toBeGreaterThan(0);
  });

  test('viser treff allerede fra 1 tegn i artssøket', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const searchInput = page.locator('#search');
    await searchInput.fill('a');
    await expect(page.locator('#results .result-item').first()).toBeVisible({ timeout: 5000 });
  });
});

// UI-tester
test.describe('Brukergrensesnitt', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('ao_thumb_kb_v2', 'off');
      localStorage.setItem('selectedLocation', 'Teststed');
      localStorage.setItem('selectedLocationId', '1');
    });
  });

  test('holder søkestatus skjult til den trengs', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const status = page.locator('#search-status');
    await expect(status).toBeHidden();
  });

  test('antall-felt er disabled før art er valgt', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    await expect(page.locator('#count')).toBeDisabled();
  });

  test('antall- og aktivitetsknapper aktiveres etter valg av art', async ({ page }) => {
    const base = process.env.BASE_URL || 'http://localhost:3000';
    await page.goto(base);

    const searchInput = page.locator('#search');
    await searchInput.fill('meis');

    const resultsList = page.locator('#results');
    await expect(resultsList.locator('.result-item').first()).toBeVisible({ timeout: 5000 });
    await resultsList.locator('.result-item').first().click();

    await expect(page.locator('#count')).toBeEnabled();
    await expect(page.locator('.activity-pill').first()).toBeEnabled();
  });
});
