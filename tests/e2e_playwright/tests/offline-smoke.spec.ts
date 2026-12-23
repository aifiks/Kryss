import { test, expect } from '../fixtures';

/**
 * Røyktest for ekte offline-navigasjon i Chromium mot server.py (med gzip og Vary: Accept-Encoding).
 * Sikrar at hovudsider og fullskjermkart (inkl. query-parametrar) aldri feilar med ERR_FAILED
 * når brukaren mistar dekninga i offline- eller hybrid-modus.
 */
test.use({ serviceWorkers: 'allow' });

const OFFLINE_ROUTES = [
  '/',
  '/map.html',
  '/map.html?mode=funn',
  '/map.html?mode=private&returnTo=%2Fartsobservasjoner.html',
  '/arter.html',
  '/settings.html',
  '/sendt.html',
];

for (const mode of ['offline', 'hybrid'] as const) {
  test(`@smoke opnar hovudsider og fullskjermkart offline i ${mode}-modus`, async ({ page, context }) => {
    test.setTimeout(60_000);

    // 1. Installer service worker og mellomlagre appskallet med nett tilgjengeleg
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    await page.evaluate(async (selectedMode) => {
      const offline = await import('/js/offline-db.js');
      offline.setNetworkMode(selectedMode);
      await offline.syncNetworkModeToServiceWorker(selectedMode);
      localStorage.setItem(
        'mapData',
        JSON.stringify({
          userPosition: { lat: 59.9139, lon: 10.7522, isFallback: true },
          sites: [],
          sizeMeters: 1000,
        }),
      );
    }, mode);

    // 2. Kople frå nettet og verifiser alle viktige sider i ei fersk fane
    await context.setOffline(true);
    const offlinePage = await context.newPage();
    const pageErrors: string[] = [];
    const failedLocalResources: string[] = [];
    const origin = new URL(page.url()).origin;

    offlinePage.on('pageerror', (err) => pageErrors.push(err.message));
    offlinePage.on('requestfailed', (req) => {
      const url = req.url();
      if (!url.startsWith(origin) || url.includes('/api/')) return;
      // I hybrid-modus gjer /data/* eit stille bakgrunnskall (SWR) etter at cacha svar er levert.
      if (mode === 'hybrid' && url.includes('/data/')) return;
      const failure = req.failure()?.errorText || 'unknown';
      failedLocalResources.push(`${url} (${failure})`);
    });

    try {
      for (const route of OFFLINE_ROUTES) {
        const resp = await offlinePage.goto(route, { waitUntil: 'domcontentloaded' });
        expect(resp, `Manglar respons for ${route} i ${mode}-modus`).not.toBeNull();
        expect(resp!.status(), `Uventa HTTP-status for ${route} i ${mode}-modus`).toBe(200);
        if (route.startsWith('/map.html')) {
          await expect(offlinePage.locator('#map')).toBeVisible();
        }
      }

      expect(pageErrors, `pageerror i ${mode}-modus`).toEqual([]);
      expect(failedLocalResources, `Feila lokale ressursar i ${mode}-modus`).toEqual([]);
    } finally {
      await offlinePage.close();
      await context.setOffline(false);
    }
  });
}
