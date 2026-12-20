import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { CURRENT_NEWS_SPLASH, STORAGE_KEY as NEWS_STORAGE_KEY } from '../../public/js/news-splash.js';

/**
 * Delt test-fixture for hele E2E-suiten. Alle spec-filer bør importere
 * `test`/`expect` herfra i stedet for direkte fra '@playwright/test'.
 *
 * Auto-fixture: markerer nyhetsplashen («Nytt i Kryss») og omvisinga
 * (`kryss_onboarding_done`, se public/js/onboarding-tour.js) som sett før hver
 * test. Den er et fullskjerms overlay som blokkerer klikk på resten av siden i
 * en frisk browser-kontekst. Henter id-en direkte fra kildefila i stedet for å
 * duplisere den her, slik at fixturen automatisk følger med når en ny nyhet
 * publiseres.
 */
export async function merkIntroLest(mal: BrowserContext | Page) {
  await mal.addInitScript(
    ({ newsKey, newsId }) => {
      try {
        if (newsId) window.localStorage.setItem(newsKey, newsId);
        // Omvisinga (spotlight) legger seg over hele siden for nye brukere.
        window.localStorage.setItem('kryss_onboarding_done', '1');
      } catch {
        // localStorage kan være utilgjengelig i noen testkontekster.
      }
    },
    {
      newsKey: NEWS_STORAGE_KEY,
      newsId: CURRENT_NEWS_SPLASH.id,
    },
  );
}

export const test = base.extend({
  page: async ({ page }, use) => {
    await merkIntroLest(page);
    await use(page);
  },
});

export { expect };
