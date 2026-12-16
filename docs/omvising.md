# Interaktiv omvising («prøv sjølv», 20 steg)

Omvisinga er skriven i rein JavaScript (`public/js/onboarding-tour.js`), med stilark i `public/css/7-page-specific.css` (`.kt-*`) og tekstar i `public/js/i18n/nn.js` og `public/js/i18n/nb.js` (`tour.*`). Ho fungerer 100 % offline utan eksterne bibliotek.

## Oppstart og gjenbruk

- **Første besøk:** Når brukaren opnar hovudsida (`index.html`) for første gong og `localStorage.getItem('kryss_onboarding_done') !== '1'`, ventar `initOnboardingTour()` til splash/ark er lukka og tommelskalet er teikna, og startar så omvisinga automatisk.
- **Start på nytt frå Meny:** Under *Meny → Start omvising* sender `felt-layout.js` hendinga `kryss:start-tour`. Då startar omvisinga på nytt, sjølv om `kryss_onboarding_done` allereie er `'1'`.
- **E2E-testar:** `tests/e2e_playwright/fixtures.ts` set `kryss_onboarding_done = '1'` i `addInitScript` slik at omvisinga ikkje dekker over sider i vanlege Playwright-testar.

## Tvingande steg og blocker-ramme

Omvisinga skil mellom **forklaringssteg** (`force: false`) og **tvingande interaktive steg** (`force: true`):

- Når `force: false`, legg `.kt-blockers` éi fullskjerms gjennomsiktig flate over resten av sida så brukaren ikkje kjem borti knappar bak spotlighten.
- Når `force: true`, legg `.kt-blockers` **fire flater** rundt det opplyste holet (`top`, `bottom`, `left`, `right`). Sidan `.kt-root` har `pointer-events: none`, slepp peikar-, dra-, rulle- og tastaturhendingar rett gjennom til det opplyste målelementet. Trykk utanfor holet gir ein gul ring-puls (`.kt-ring.is-nudge`).
- «Neste»-knappen og `ArrowRight` er sperra på tvingande steg til brukaren faktisk utfører handlinga.
- **Alltid trygg utveg:** «Hopp over» og `Escape` verkar på alle steg så ingen blir sitjande fast.

## Isolering av demo-data og tryggleiksnett

Omvisinga let brukaren prøva ekte registrering, datofelt, sletting og tømming utan å øydeleggja eigne funn eller senda noko til Artsobservasjoner:

1. **Snapshot og gjenoppretting (`tourAdapter` i `main.js`):** Ved `startTour()` tek `adapter.backupUserState()` kopi av `fugleobservasjoner_v1`, `current_place_v1`, `current_private_place_v1`, `ao_last_known_position_v1`, `activityPills_v1`, `ao_felt_act_row1_v1_8`, skjemafelta i `appState` og felta i *Fleire detaljar*. Ved fullføring, *Hopp over*, `Escape` eller `pagehide` køyrer `adapter.restoreUserState()`, som legg tilbake alt av ekte data og ryddar bort demo-modalar.
2. **Ingen ekte AO-kall:** Når `document.body.dataset.kryssTour === '1'`, blokkerer både `export-operations.js` og ein capture-lyttar i `onboarding-tour.js` alle send-, eksport-, dele- og innloggingslenkjer med varselet `tour.demo_send_blocked`.

## Dei 20 stega

1. **Innlogging (`login`, forklaring):** Lyser opp `#ao-status-dot`. Forklarer kva AO-innlogging gir, og at appen òg verkar utan innlogging.
2. **Artsgruppemeny og sortering (`species-group`, tving):** Tvingar trykk på ugleknappen (`#species-group-trigger`) og deretter dra-og-slepp-sortering i menyen (`speciesgroup:reordered`).
3. **Vel Fuglar (`pick-birds`, tving):** Tvingar val av `🦉 Fuglar` (`speciesgroup:tour-selected`) utan å lasta sida på nytt.
4. **Hent posisjon med GPS (`gps`, tving):** Tvingar trykk på `#felt-mini-map-recenter` (`felt:gps-located`). Minikartet panorerer med zoom ≥ 16 (utan klynging) og startar automatisk lokalitetslasting med snurresirkel (`#felt-mini-map-spinner`). Ved GPS-feil eller tidsavbrot (4,5 s) dukkar knappen *Bruk demo-posisjon* opp så brukaren aldri stoppar opp.
5. **Vel lokalitet (`select-site`, tving):** Ventar på eventuell lokalitetslasting frå minikartet (med demo-lokalitetar som reserve ved 0 treff) og ventar på `lokalitet:valgt`.
6. **Søk opp og vel art (`select-species`, tving):** Lyser opp artssøkefeltet (`#art-antall-row`), trefflista (`#results`) og tommeltastaturet (`#felt-thumb-kb`), og tvingar brukaren til å skriva inn eit artsnamn og velja eit treff (`species:selected`).
7. **Aktivitetssnøggknappar (`activities`, tving):** Syner 6 standard aktivitetar over to rader og krev tre sjekkpunkt: dra sidelengs i same rad, dra mellom radene (`felt:activity-reordered`) og rulla horisontalt (`felt:activity-scrolled`). Nemner kortnamn/forkortingar i Innstillingar.
8. **Opna «Fleire detaljar» (`open-extra`, tving):** Tvingar trykk på `#felt-btn-extra` til `#extra-fields-modal` opnar.
9. **Skjul funn til dato (`hide-until`, tving):** Validerer `#extra-hide-until` mot dagens dato + 2 dagar (eksakt mål-dato visast i teksten, med rettleiing ved feil dato).
10. **Scroll ned og lukk (`scroll-close-extra`, tving):** Tvingar rulling til botn av `#extra-fields-scroll-body` og deretter trykk på `#extra-fields-close-btn`.
11. **Registrer eit funn (`register-obs`, tving):** Held fram med arten brukaren valde i steg 6 (med Kjøttmeis som reserve viss artsfeltet er tomt), ryddar bort eventuell dra-tilstand på aktivitetsknappane, og ventar på `observation:committed` eller auke i talet på observasjonar etter trykk på ein aktivitetsknapp.
12. **Opna «Liste / Send» (`open-list`, tving):** Tvingar trykk på `[data-felt-nav="list"]`.
13. **Demo-liste på 20 artar (`demo-list`, forklaring):** Fyller arket med ei isolert demo-liste på 20 fugleartar og forklarer send-vala.
14. **Slett éin observasjon (`delete-one`, tving):** Lyser opp berre den første `.delete-obs-btn` og ventar til lista går frå 20 til 19.
15. **Scroll ned til «④ Send inn» (`scroll-send`, tving → forklaring):** Tvingar rulling ned til `.section-handlinger`, lyser opp send-knappane, forklarer dei og aktiverer «Neste».
16. **Slett heile demo-lista (`clear-list`, tving):** Lyser opp `#clear-btn` og flytter automatisk spotlighten til stadfestingsknappen i `#clear-observations-confirm-modal` til lista er tom (`0` funn).
17. **Mikrofon og tale (`voice`, forklaring):** Lukkar arket og peikar med doble SVG-piler på både `.tale-knapp[data-tale-felt="art"]` og `[data-felt-nav="snakk"]`.
18. **Opna «Meny» (`open-menu`, tving):** Tvingar trykk på `[data-felt-nav="menu"]`.
19. **Innstillingar (`settings-info`, forklaring):** Lyser opp Innstillingar-knappen i menyen og forklarer innhaldet.
20. **Avslutning (`finish`, tving):** Viser avslutningsteksten, markerer `kryss_onboarding_done = '1'`, ryddar opp demo-data ved trykk på `Innstillingar` og opnar `/settings.html`.

## Verifisering

- Einingstestar: `npx vitest run tests/unit/onboarding-tour.test.js`
- Heile JS-testsuiten: `npm test`
