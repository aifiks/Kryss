import { test, expect } from '../fixtures';

const BASE_URL = 'http://localhost:3000';
const ACTIVE_PILL_SELECTOR = '#felt-activity-grid .felt-act-btn:not(.is-register-direct)';

test.describe('Konfigurerbare Aktivitetspills', () => {
  test.beforeEach(async ({ page }) => {
    // Tøm localStorage før kvar test
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.clear();
    });
  });

  test('ny bruker får 6 default pills', async ({ page }) => {
    await page.goto(BASE_URL);

    // Vent på at synlege aktivitetspills rendrast i tommelmodus
    await page.waitForSelector(ACTIVE_PILL_SELECTOR, { timeout: 3000 });

    const pills = await page.$$eval(ACTIVE_PILL_SELECTOR, els =>
      els.map(el => (el.textContent || '').trim())
    );

    expect(pills.length).toBe(6);
    expect(pills[0]).toBe('Stasjonær');
    expect(pills[1]).toBe('Rastande');
    expect(pills[2]).toBe('Overflygande');
    expect(pills[3]).toBe('Næringssøkjande');
    expect(pills[4]).toBe('Trekkjande');
    expect(pills[5]).toBe('Song/spel');
  });

  test('migrerer fra gammelt activityPillCount=2', async ({ page }) => {
    await page.goto(BASE_URL);

    // Sett gammelt format i localStorage
    await page.evaluate(() => {
      localStorage.setItem('activityPillCount', '2');
    });

    // Reload for å trigga migrasjon
    await page.reload();
    await page.waitForSelector(ACTIVE_PILL_SELECTOR, { timeout: 3000 });

    const pills = await page.$$eval(ACTIVE_PILL_SELECTOR, els =>
      els.map(el => (el.textContent || '').trim())
    );

    expect(pills.length).toBe(2);
    expect(pills[0]).toBe('Stasjonær');
    expect(pills[1]).toBe('Rastande');
  });

  test('settings-siden lenker til aktivitetsknappar.html som viser pill-konfigurasjon', async ({ page }) => {
    await page.goto(`${BASE_URL}/settings.html`);
    const link = page.locator('a[href="/aktivitetsknappar.html"]');
    await expect(link).toBeVisible();
    await link.click();

    await page.waitForSelector('#activity-pills-config', { timeout: 5000 });

    const addBtn = await page.$('#add-activity-pill');
    expect(addBtn).not.toBeNull();

    const rows = await page.$$('.pill-config-row');
    expect(rows.length).toBe(6);
  });

  test('kan legge til ny pill i aktivitetsknappar.html', async ({ page }) => {
    await page.goto(`${BASE_URL}/aktivitetsknappar.html`);
    await page.waitForSelector('#activity-pills-config', { timeout: 5000 });

    await page.click('#add-activity-pill');

    const rows = await page.$$('.pill-config-row');
    expect(rows.length).toBe(7);

    const saved = await page.evaluate(() => {
      const raw = localStorage.getItem('activityPills_v1');
      return raw ? JSON.parse(raw) : null;
    });

    expect(saved).not.toBeNull();
    expect(saved.pills.length).toBe(7);
  });

  test('kan fjerne pill i aktivitetsknappar.html', async ({ page }) => {
    await page.goto(`${BASE_URL}/aktivitetsknappar.html`);
    await page.waitForSelector('#activity-pills-config', { timeout: 5000 });

    const deleteButtons = await page.$$('.pill-config-row button');
    if (deleteButtons.length > 0) {
      await deleteButtons[0].click();
    }

    const rows = await page.$$('.pill-config-row');
    expect(rows.length).toBe(5);

    const saved = await page.evaluate(() => {
      const raw = localStorage.getItem('activityPills_v1');
      return raw ? JSON.parse(raw) : null;
    });

    expect(saved.pills.length).toBe(5);
  });

  test('maks 20 pills - knapp disables', async ({ page }) => {
    await page.goto(`${BASE_URL}/aktivitetsknappar.html`);
    await page.waitForSelector('#activity-pills-config', { timeout: 5000 });

    // Legg til 14 pills (me har 6 default, så totalt blir 20)
    for (let i = 0; i < 14; i++) {
      await page.click('#add-activity-pill');
    }

    const addBtn = await page.$('#add-activity-pill');
    const isDisabled = await addBtn?.isDisabled();
    expect(isDisabled).toBe(true);

    const btnText = await addBtn?.textContent();
    expect(btnText).toMatch(/Maks 20 aktivitet(ar|er)/);
  });

  test('endringer i aktivitetsknappar.html reflekteres på index.html', async ({ page }) => {
    await page.goto(`${BASE_URL}/aktivitetsknappar.html`);
    await page.waitForSelector('#activity-pills-config', { timeout: 5000 });

    // Endre første dropdown til «Song/spel, ikkje hekking» (value 26)
    const firstSelect = await page.$('.pill-config-row select');
    if (firstSelect) {
      await firstSelect.selectOption({ value: '26' });
    }

    await page.waitForTimeout(200);

    await page.goto(BASE_URL);
    await page.waitForSelector(ACTIVE_PILL_SELECTOR, { timeout: 3000 });

    const pills = await page.$$eval(ACTIVE_PILL_SELECTOR, els =>
      els.map(el => (el.textContent || '').trim())
    );
    expect(pills).toContain('Song/spel, ikkje hekking');
    expect(pills).not.toContain('Stasjonær');
  });

  test('0 pills - ingen pills vises', async ({ page }) => {
    await page.goto(`${BASE_URL}/aktivitetsknappar.html`);
    await page.waitForSelector('#activity-pills-config', { timeout: 5000 });

    const deleteButtons = await page.$$('.pill-config-row button');
    for (const btn of deleteButtons) {
      await btn.click();
      await page.waitForTimeout(100);
    }

    await page.goto(BASE_URL);
    await page.waitForSelector('#felt-activity-grid', { timeout: 3000 });

    const pillCount = await page.$$eval(ACTIVE_PILL_SELECTOR, els => els.length);
    expect(pillCount).toBe(0);
  });
});
