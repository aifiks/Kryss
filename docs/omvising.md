# Omvising (guided tour)

Interaktiv omvising med spotlight på hovudsida. Ren JS/CSS utan eksterne
avhengigheiter, så ho fungerer offline.

- **Kode:** `public/js/onboarding-tour.js`, stilar `.kt-*` i
  `public/css/7-page-specific.css`, tekstar `tour.*` i `public/js/i18n/nn.js` og `nb.js`.
- **Steg:** 7 stk, definerte i `TOUR_STEPS`. Kvart steg har `groups` (lister med
  CSS-selektorar; alle synlege treff i ei gruppe blir éi utskjering) og eventuelt
  `fallback`. Utskjeringar som overlappar blir slåtte saman. Manglar alle
  elementa, blir steget vist som sentrert boks utan spotlight.
- **Første besøk:** opnar automatisk når sida er ledig (ingen oppstartssplash,
  nyheitssplash eller opent ark), og set `localStorage`-nøkkelen
  `kryss_onboarding_done = '1'` straks ho opnar. Å lukke (Ferdig, Hopp over eller
  Escape) set han òg.
- **Start på nytt:** Meny → «Start omvising». Menyvalet sender hendinga
  `kryss:start-tour`; `felt-layout.js` importerer ikkje tour-modulen. Dei same
  funksjonane finst på `arter.html`, men der opnar ho aldri automatisk.
- **Synleg på mobil:** elementet blir scrolla inn i synsfeltet (òg scrollbare
  foreldre), og boksen blir sett over eller under, der det er plass. Er det ikkje
  plass til begge, scrollar me nærmaste scrollbare forelder, og som siste utveg
  krympar me tekstområdet (knappane blir ståande). Posisjonen blir rekna ut på nytt
  ved resize, rotasjon og layoutskift.
- **Tilgjenge:** `role="dialog"`, `aria-modal`, fokusfelle i boksen, piltastar
  (← →), Escape, 44 px store knappar og `prefers-reduced-motion`.
- **Teste:** `npm test` (`tests/unit/onboarding-tour.test.js`). Playwright-fixturen
  (`tests/e2e_playwright/fixtures.ts`) set nøkkelen slik at omvisinga ikkje
  blokkerer andre testar.
- **Endre steg:** legg til/endre ei oppføring i `TOUR_STEPS` og tekstane
  `tour.step.<id>.title/body` i begge ordbøkene. Teljaren (`n/total`) følgjer
  lengda på lista.
