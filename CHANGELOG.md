# Endringslogg – Kryss

## [0.52.2] - 2027-01-02
### Endra
- **Raskare sending av lengre lister til AO:** Artsoppslag, oppretting og verifisering av utkast, publiseringskontroll og opprydding ved avbryting går no parallelt med opptil 6 samtidige tilkoplingar mot AO3, slik at større lister blir sende 5–6 gonger raskare.

## [0.52.1] - 2027-01-02
### Endra
- **Tidtakar og framdrift på Send til AO-knappen:** Ved trykk på «Publiser på AO» startar sendinga med ein gong, og sjølve knappen viser framdrift (t.d. «Sender til AO: 4/11»), oppteljande tidtakar og Avbryt-knapp — utan eigen framdriftsboks under.
- **Full breidd på lokalitetsboksen i minikartet:** Lokalitetsboksen øvst i minikartet kan no bruka heile skjermbreidda ved lange lokalitetsnamn.

## [0.52.0] - 2027-01-02
### Lagt til
- **Tidtakar før sending til AO:** Etter trykk på «Publiser på AO» blir knappen til ein tidtakar med framdriftslinje og Avbryt-knapp, slik at du enkelt kan stoppa sendinga før funna blir publiserte.

## [0.51.1] - 2027-01-01
### Endra
- **Lokalitetar ved fleirval i søk:** Både ålmenne (grøne) og eigne private (gule) lokalitetar blir no alltid viste i minikartet, fullskjermkartet, lokalitetslista, søk og «Næraste» når fugl er blant dei avhuka artsgruppene — òg rett etter eit funn i ei anna artsgruppe.

## [0.51.0] - 2027-01-01
### Lagt til
- **Satellittbilete i kartet:** Nytt kartlag «Satellitt» (Esri World Imagery) i både fullskjermkartet og minikartet. Krev nett og byter automatisk til Kartverket Topo i offline-modus.
- **Vel næraste lokalitet med eitt trykk:** Ny sikte-knapp ved lokalitetsnamnet vel næraste lokalitet automatisk (næraste private lokalitet for andre artsgrupper enn fugl) og viser namn og avstand tydeleg ei kort stund.
- **Spør før sending til AO:** Nytt val under Innstillingar som viser kor mange artar og observasjonar du er i ferd med å senda, med krav om å trykkja Stadfest så du unngår å senda ved eit uhell.
### Endra
- **Hjelp ved avvist AO-innlogging:** Når Artsobservasjoner avviser innlogginga, får du no tydeleg hjelp rett under feilmeldinga med snarvegar til «Gløymt passord?» og «Opprett gratis konto».
- **Hjelpesider oppdaterte:** Hjelpesidene (bokmål, nynorsk og engelsk), Om-sida og vilkårssida er oppdaterte med dei nye funksjonane og Esri-kreditering.
### Retta
- **Underartar og AO-artsliste:** Underartar vert no sende med namnet Artsobservasjoner godtek, namnlause underartar (som intermedius av sildemåke) vert ikkje sende som hovudarten, og fuglelista følgjer AO med fleire nye underartar.
- **Tydeleg melding ved delvis publisering:** Når AO ikkje publiserer alt, ser du no tydeleg kva funn det gjeld og kvifor, medan funna som vart publiserte får ✓ i lista så du ikkje sender dei på nytt.
- **Andrehandsopplysningar via AO3:** Andrehandsopplysningar kan no sendast direkte via AO3 utan deg som observatør, og medobservatørar kan endrast i etterkant utan at du vert lagd til.

## [0.50.6] - 2027-01-01
### Endra
- **Send inn-menyen:** Fjerna 4-talet frå overskrifta «Send inn», samla manuell import (AO og AO3) i ein eigen uttrekkbar seksjon og flytta «Publiser på AO» (og avkryssinga for automatisk tøming) nedst i kortet på mobil, slik at sendeknappen alltid er synleg og lett å nå med tommelen når du har rulla heilt ned.

## [0.50.5] - 2027-01-01
### Endra
- **Angra-varsel øvst på skjermen:** Flytta varsel- og Angra-boksen etter artsregistrering til øvst på skjermen slik at han ikkje legg seg over arbeidsområdet.

## [0.50.4] - 2027-01-01
### Endra
- **Varsel og knappar i minikartet:** Plasserte sjeldenheitsvarsel og nyttårskryss-varsel flytande nedst i minikartet så du slepp å rulla i registreringsskjemaet. Flytta kontrollknappane i minikartet opp, med kartlagknappen øvst inn mot senter ved sida av fullskjermknappen når det er trongt om plassen (spegla i venstrehandsmodus).

## [0.50.3] - 2026-12-31
### Retta
- **Kartsynkronisering:** Fullskjermkartet opnar no alltid på same stad og zoom som minikartet, og minikartet sentrerer på same stad og zoom når du går tilbake frå fullskjermkartet.

## [0.50.2] - 2026-12-30
### Retta
- **Avkryssingsboks for medobservatør ved redigering:** Fjerna høgt fokus-rektangel rundt avkryssingsboksen ved å hindra at tekstfelt-reglane (min-height: 44px) i Endre-modalen treffer avkryssingsboksar.

## [0.50.1] - 2026-12-30
### Retta
- **Medobservatør ved redigering av funn:** Retta manglande mellomrom og dropdown-stil mellom etternamn og stadnamn i AO-søket, gjorde val av søketreff påliteleg ved trykk på mobil (og med «Legg til»/Enter når det berre finst eitt treff), og sende med AO3-brukar-ID ved lagring slik at valde medobservatørar blir stadfesta utan feil.

## [0.50.0] - 2026-12-30
### Lagt til
- **Automatisk oppdatering i felt:** Appen sjekkar no etter ny versjon når du opnar han eller kjem tilbake frå bakgrunnen, og lastar automatisk på nytt éin gong når ny versjon er klar — eller viser eit tommelvennleg oppdateringsbanner om du er midt i skriving.
- **Fersk lasting via varsellenke:** Lenker med `?_fresh=` (til dømes frå pushvarsel) hentar fersk forside og oppdaterer mellomlageret i online- og hybrid-modus, medan streng offline-modus framleis held seg lokal.
### Endra
- **Navigasjonstimeout i hybrid-modus:** Auka nettverksvindauget for forsida og HTML-sider frå 1,5 til 3,5 sekund i hybrid-modus så nye versjonar slår raskare gjennom på vanleg mobilnett.

## [0.49.0] - 2026-12-30
### Lagt til
- **Nyttårskryss-modus:** Eige nyttårstema med fyrstegongs-popup etter omvisinga (som set mørkt tema som standard), regionval og innstillingar for Nyttårskryss.
- **Live stilling og konkurranseside:** Nyttårs-header med oppdatert stilling som opnar `nx.ifix.no` direkte frå appen med same regionval, medan registrerings- og nettverksmodus ligg i botnmenyen.
- **Feiring og varsel:** Feiring av nye funn med bombe, rakett og konfetti, toppbanner med artsnamn på valt språk for nye funn i regionen din og valfrie pushvarsel.

## [0.48.0] - 2026-12-29
### Lagt til
- **Talesøk i fleire artsgrupper:** Stemmesøk (både offline NB-Whisper og nettlesartale) søkjer no på tvers av alle avhuka artsgrupper ved fleirval (til dømes pattedyr, karplantar og fuglar), viser artsgruppeikon i trefflista og byter automatisk til rett artsgruppe ved val.

## [0.47.0] - 2026-12-28
### Lagt til
- **Engelsk hjelpeside:** Lagt til fullstendig engelsk versjon av hjelpesida (`/help.html`) når engelsk språk er valt.
### Endra
- **Justert skriftstorleik:** Gjord teksten på «Detaljar»-knappen mindre dominerande (frå 20 px til 16 px, og 14 px når «Ukjent antal» visest) og auka skriftstorleiken ørlite på botnrada (frå 10,5 px til 11,5 px).
- **iPhone-installasjon i hjelp:** Vist den blå **«Legg til»**-knappen frå Safari i installasjonsrettleiinga på bokmål og nynorsk (**«Add»** på engelsk, med berre engelske termar).
- **Hjelp – Installer app først:** Flytta «Installer app» til punkt 1 i hjelpesida, la til steget «Vis mer» for nyare versjonar av Safari på iPhone/iPad og retta til «Legg til på Hjem-skjerm» på nynorsk.

## [0.46.6] - 2026-12-28
### Retta
- **Dra-og-slepp ved stor skrift:** Retta feil der feltet til venstre for minus-knappen på nedre linje i tolinjers observasjonsrader ikkje starta dra-og-slepp.

## [0.46.5] - 2026-12-28
### Retta
- **Dra-og-slepp mellom lokalitetar:** Det går no an å ta tak i heile området til venstre for minus-knappen (òg i lufta over, under og til venstre for artsnamnet), og primærcella fyller heile radhøgda i botnarket.

## [0.46.4] - 2026-12-26
### Endra
- **Eige funn-knapp i fellestur-banneret:** Gjorde knappen mindre (12 px) og plasserte han inline til høgre for teksten «delte loggen» slik at banneret tek mindre høgd.

## [0.46.3] - 2026-12-26
### Retta
- **Minimer-knapp i fellestur-banneret:** Flytta «+ Eige funn til Lista di» til eiga rad og opna for linjebryting i knapperekka slik at «Minimer»/«Minimise» alltid er heilt synleg på mobil i alle språk.

## [0.46.2] - 2026-12-26
### Retta
- **Kartsøk i mørk modus:** Søkefeltet og forslagslista på kartet brukar no temafargar i staden for hardkoda kvit bakgrunn, slik at treffa er tydelege å lesa i mørk modus.

## [0.46.1] - 2026-12-26
### Retta
- **Dra funn i botnarket:** Låste observasjonslista frå å bli dregen ned og lukka medan du dreg ein observasjon til ein annan lokalitet, og forbetra automatisk rulling nedover og oppover inne i lista.

## [0.46.0] - 2026-12-26
### Lagt til
- **Sjå kva andre har sett same stad:** Offentlege funn frå dei siste ti dagane i «Tidlegare sendt» har no lenkje til Dagens funn for same lokalitet (skjult for eigne private stader).
- **Dra funn til rett lokalitet:** Hald inne på arten i observasjonslista og dra observasjonen til rett lokalitet i lista, eller slepp på feltet for vald lokalitet. Klokkeslettet blir teke vare på, og flyttinga kan angrast.
- **Engelsk språkval:** Vel English under ⚙️ Innstillingar for engelsk grensesnitt og engelske fuglenamn (IOC) til vising og søk, medan kanoniske bokmålsnamn framleis blir sende til Artsobservasjoner.
- **Søk på kartet:** Trykk 🔍 på kartsida og søk etter ein lokalitet for å panorera kartet rett dit. Kartet opnar òg på vald lokalitet når posisjonen er kjend.

## [0.45.1] - 2026-12-26
### Lagt til
- **Dokumentasjon av tryggingskopi i hjelpesida:** Skildra tryggingskopi av appinnstillingar (kva som er teke med og ikkje teke med, og korleis ein lastar ned og gjenopprettar) på både nynorsk og bokmål i hjelpesida.
### Retta
- **Tilbake til lista frå «Vis alle på kart»:** Når du opnar fullskjermkartet via «Vis alle på kart» frå observasjonslista og deretter minimerer kartet, kjem du no rett attende til observasjonslista i staden for rapporteringsskjermen.

## [0.45.0] - 2026-12-26
### Lagt til
- **Tryggingskopi av appinnstillingar:** Lagt til eksport og gjenoppretting av personlege appinnstillingar (utsjånad, tema og fargar, språk, tekststorleik, tommelgrep og tommeltastatur, artsgrupper, snøggknappar med rad-deling og forkortingar, felt- og kartinnstillingar, tale-tekstpar og medobservatørar) under «Offline-data og sikkerheitskopi» i Innstillingar.

## [0.44.5] - 2026-12-26
### Endra
- **Botnlinje på Fellestur-sida:** Endra knappen «Registrer» til «Til registrering».

## [0.44.4] - 2026-12-26
### Endra
- **Fellestur-overskrift:** Endra «Loggen» til «Logg» i detaljloggen på Fellestur-sida.

## [0.44.3] - 2026-12-26
### Endra
- **Knappeplassering i Lista di:** Under aktiv fellestur ligg no «+ Eige funn til Lista di» og «Vis alle på kart» på same linje øvst under fanene i både Lista di og Fellestur, med forklaringsteksten rett under.

## [0.44.2] - 2026-12-26
### Retta
- **Vis alle på kart under fellestur:** Retta «Vis alle på kart»-knappane i både Fellestur-fana og Lista di slik at dei alltid samlar og lagrar funnpunkt frå alle lokale lokalitetskjelder før kartet opnar, og returnerer til rett fane når du går attende.

## [0.44.1] - 2026-12-26
### Lagt til
- **Vis Lista di på kart under fellestur:** La til «Vis alle på kart»-knappen i «Lista di»-fana under Liste/Send sjølv når ein fellestur er aktiv.
### Endra
- **Tilbake frå Fellestur utan aktiv tur:** Botnlinja viser no ein tydeleg «← Attende»-knapp (spegla med H/V) når du ikkje er inne i ein tur.
### Retta
- **Fellestur-detaljlogg på mobil:** Retta overstyring frå global tabell-CSS slik at «− 1 +», rediger og slett alltid ligg reint på rad innanfor kortet utan overlapp eller avklipping.
- **Varsel-toast på undersider:** Sentrerte og skalerte lange toast-meldingar (t.d. når ein ikkje er innlogga på AO) så dei ikkje blir klipte øvst på skjermen.

## [0.44.0] - 2026-12-26
### Endra
- **Fellestur-sida og einhands-ergonomi:** Rydda opp i Fellestur som rein administrasjonsside med kompakt toppstatus (utan «Attende»-knappar), turkort med kode og deling, eige kort for medobservatørar, visuelt skilt avsluttingskort og samanslått detaljlogg på botnen med felles observasjonsrad (− 1 +, redigering og trygg sletting) og fast trygg botnnavigasjon.
- **Høgre/venstre tommel (H/V):** Spegla både Fellestur-sida og Fellestur-fana under Liste/Send automatisk etter eksisterande H/V-innstilling, og synkroniserte valet på tvers av sider.
### Retta
- **Aktivitetsnamn i Fellestur:** Brukar no same omsetjingslogikk på Fellestur-sida og i Fellestur-fana slik at aktivitetar som «Lokkelyd, andre lydar» alltid blir viste på valt språk.

## [0.43.4] - 2026-12-25
### Retta
- **Offline-kart og kreditering (OSM vs. Kartverket):** Fjerna kryssleverandør-fallback i kartfliscachen slik at OpenStreetMap berre viser cacha OpenStreetMap-fliser og aldri fell tilbake til Kartverket-fliser med feil kreditering. Kartverket Topo og Kartverket Gråtone fell framleis tilbake på kvarandre.

## [0.43.3] - 2026-12-25
### Retta
- **AO-lokalitetssøk utanfor dekningsområdet:** Klampa kartutsnitt til Artsobservasjoner.no sine gyldige koordinatgrenser (-13..35° aust, 53..85° nord) og handterte HTTP 400 frå ByBoundingBox reint, slik at panorering utanfor Noreg ikkje lenger utløyser 400-feil.

## [0.43.2] - 2026-12-25
### Retta
- **Offline-kart og synkronisering:** Synkronisering respekterer no flisgrenser, lagringskvote og avbryting, stoppar umiddelbart ved 429/403/503/504-feil og kvoteoverskriding, og fornyar ikkje 180-dagars TTL utan at kartflisene faktisk blir oppdaterte utan feil.
- **Flistak-visning og kartkreditering:** Vist dimensjonar, areal, flistal, MB-anslag og tydeleg varsel når 800-flistaket eller 250 km²-grensa slår inn under områdeval, og sikra at minikartet og hovudkartet alltid oppdaterer kartkrediteringa rett ved modusbyte.
- **Passiv kartcache, avbrot og felt-tryggleik:** Stramma opp passiv panorerings-cache i Service Worker (unngår duplikat mot feltområde, trygg FIFO-trimming med lås), hindra lagring av avbrotne område, verna overlappande kartfliser ved sletting i offline-modus og sikra skarp framdriftslinje over område-vindauget.

## [0.43.1] - 2026-12-25
### Retta
- **Hjelpesida:** Snarvegar til hjelpeemne legg ikkje lenger nye steg i nettlesarhistorikken, slik at eitt trykk på «Attende» går rett attende til rapporteringsskjermen.

## [0.43.0] - 2026-12-25
### Lagt til
- **Mellombels felt-cache med 180-dagars nedteljing og oppfrisking:** Lagra offline-kartområde viser kor mange dagar som er att før utløp, har eigen oppfriskingsknapp når du er på nett og eit diskret varsel i topplinja når eitt eller fleire kartområde har utløpte kartfliser.
- **Avbryt-knapp og harde flisgrenser:** Nedlasting av offline-kart kan avbrytast undervegs, har eit hardt tak på 800 fliser per område (og maks 10 område / 4 000 fliser totalt) og sjekkar ledig lagringskvote før nedlastinga startar.
- **Kartlisensar og kreditering:** Eiga seksjon for Kartverket (CC BY 4.0 og Geovekst/felt-cache) og OpenStreetMap (ODbL) i både Vilkår og Om-sida, lenkje til kartverket.no på stadnamnkreditering og OpenStreetMap-kreditering i opprett-lokasjon-modalen.
### Endra
- **Skånsam kartnedlasting og separat passiv cache:** Senka samtidige fliskall til maks 4 med 150 ms pause mellom puljene, handtering av HTTP 429/403/503 med Retry-After og circuit-breaker, eigen passiv panorerings-cache (maks 400 fliser LRU) skild frå nedlasta feltområde, og overlappssikker sletting av kartfliser (utløpte kartfliser blir berre rydda når du er på nett, aldri offline i felt).
### Retta
- **Feilmeldingar, dobbelskriving og kartkreditering:** Fjerna misvisande OpenStreetMap IP-ban-tekst frå nedlastingsfeil, fjerna dobbel cache-skriving mellom kartnedlastaren og Service Worker, og sikra at offline-fallback ikkje blandar Kartverket og OpenStreetMap med feil kreditering.

## [0.42.4] - 2026-12-24
### Retta
- **Fullskjermkart (områdeval):** Plasserte «Last ned område»-knappen nedst til venstre på linje med «Skjul namn» (speglvendt til høgre i venstremodus), ovanfor målestokken.

## [0.42.3] - 2026-12-24
### Retta
- **Fullskjermkart (områdeval):** Flytta den grøne «Last ned område»-knappen midtstilt ovanfor dei nedste kartknappane, medan verktøystabel og målestokk blir ståande i botnen.

## [0.42.2] - 2026-12-24
### Retta
- **Fullskjermkart (områdeval):** Lyfta knappar og målestokk opp over «Last ned område»-knappen så dei ikkje overlappar.

## [0.42.1] - 2026-12-23
### Retta
- **Fellestur og eiga liste:** Fjerna dupliserte kodeblokker i observasjonslista, redigeringsmodalen og omsetjingane som gav syntaksfeil ved lasting.

## [0.42.0] - 2026-12-23
### Lagt til
- **Fellestur utan deg som observatør:** Når du hentar inn eller kopierer ei fellestur-liste til eiga liste, kjem alle funna med — også dei du fjerna haka frå. Desse blir viste med strek over artsnamnet i eiga liste, kan slåast av eller på i redigeringsmodalen, og blir sende til AO3 med berre medobservatørane som observatørar.

## [0.41.0] - 2026-12-23
### Lagt til
- **AO2/AO3-status på profilsida og i UI:** Profilsida viser no tydeleg om du er innlogga på AO3, AO2 eller begge, og om ei teneste er nede. Funksjonar som krev AO2 eller AO3 (t.d. sletta tom lokalitet og AO2-merkte felt) viser no tydeleg merke, nedetidsmelding dersom AO2 er nede, og direkte lenkje til profilsida for å kopla til den manglande innlogginga.

## [0.40.0] - 2026-12-23
### Lagt til
- **Fellestur-liste med faner:** Flytta fellesturlista inn i Liste/Send med fanene «Lista di» og «Fellestur». Under fellestur opnar Fellestur-fana som standard kvar gong.
- **Hake per observasjon:** Kvar deltakar kan fjerna haka ved funn dei ikkje var med på eller fekk med seg, utan at det påverkar andre deltakarar.
- **Eitt eige funn til Lista di:** Knapp under fellestur for å registrera eitt funn åleine til Lista di (med Avbryt). Neste funn går automatisk tilbake til fellesturen.
- **Artstal på Fellestur-knappen:** Viser eit talmerke på Fellestur-knappen i botnmenyen med tal på unike artar på turen.
### Endra
- **Fellestur-indikator på botnmenyen:** Fjerna det blå FT-merket på hovudsida. No lyser og pulserer Fellestur-knappen nede på botnmenyen medan ein fellestur er aktiv (raudt om turen er avslutta, og utan rørsle når redusert rørsle er slått på). Oppdaterer òg open Fellestur-liste automatisk ved synking og lèt deg trykkja på den minimerte stripa for å opna banneret att.
- **Hjelpeside for fellestur:** Oppdaterte hjelpeteksten på bokmål og nynorsk med pulserande Fellestur-knapp, artstal, fanene Lista di og Fellestur, hake per funn og eige funn til Lista di.
### Retta
- **Eige funn i fellestur-banner:** Retta ein feil der knappen for eige funn i banneret prøvde å lukka lista utan tilgang til felt-arket.
- **Tidlege 413/429-svar i server.py:** Unngår brote TCP-samband (TCP RST) slik at klienten alltid får lese feilmeldinga ved for stor førespurnad eller rate-limit.

## [0.39.11] - 2026-12-23
### Endra
- **Fellestur-dialog:** Endra teksten frå «arbeidslista» til «Lista di» i dialogen etter at loggen er henta inn.

## [0.39.10] - 2026-12-23
### Endra
- **Fellestur:** Flytta loggen til rett under overskrifta «Fellestur».

## [0.39.9] - 2026-12-23
### Retta
- **Tastatur (Android):** Trykk på tilbakeknappen lukkar no det opne tastaturet i staden for å spørja om avslutting.

## [0.39.8] - 2026-12-23
### Endra
- **Overfør arbeidslista:** Endra «Avbryt» til «Lat att» og flytta knappen ned til høgre i dialogen (ned til venstre i venstremodus).
- **Aktiv fellestur ved listeoverføring:** Meldinga «Kopier fyrst fellesturen til privat liste frå Fellestur-sida.» kjem no opp i ein eigen dialog i staden for som anonym statustekst.

## [0.39.7] - 2026-12-23
### Retta
- **Tekstjustering for listeoverføring:** Endra «slett den lokale lista» til «tøm den lokale lista» i varselet når den lokale lista ikkje er tom.

## [0.39.6] - 2026-12-23
### Retta
- **Varsel når lokal liste ikkje er tom:** Viser no meldinga i eit eige modaldialogvindauge øvst når du prøver å henta inn serverkopien med funn i den lokale lista, med tydelegare tekst og rett nemning («Tryggingskopi» / «Sikkerhetskopi»).

## [0.39.5] - 2026-12-23
### Retta
- **Stadfestingsdialog og sletting av serverkopi:** Stadfestingsdialogar opnar no som ekte modaldialog øvst (framfor «Overfør arbeidslista» og redigering/sletting av sendte funn), og statusmeldinga for sletting og erstatting av serverkopien ventar til du faktisk har stadfesta — slik at serverkopien blir sletta når du trykkjer Slett.

## [0.39.4] - 2026-12-23
### Endra
- **Pulserande FT-merke:** Minimert fellestur-knapp (FT) pulserer no rolege og tydelege ringar så du lett ser at du registrerer på ein aktiv fellestur (respekterer redusert rørsle på telefonen).

## [0.39.3] - 2026-12-23
### Endra
- **Minimer-knapp på fellestur-banneret:** Erstatta minus-teiknet med opp-pil og teksten «Minimer», skild ut til høgre for «Forlat» med større tommelflate på mobil.

## [0.39.2] - 2026-12-23
### Retta
- **AO-konto i Overfør arbeidslista:** Viser no e-postadresse eller alias i staden for `AO #<tal>` ved AO3-innlogging, både frå AO3-krav og frå lagra innloggingsnamn.

## [0.39.1] - 2026-12-23
### Retta
- **Kart i oversikts- og offline-modus:** Fiksa oppstartsfeil på nedlastingsknappen når fullskjermkartet blir opna i oversikts- eller offline-modus.

## [0.39.0] - 2026-12-23
### Lagt til
- **AO3 fyrst for automatisk overføring, talelæring og medobservatør-backup:** Overføring av arbeidsliste, synkronisering av talelæring og reservekopi av medobservatørar stadfestar no kontoen automatisk mot AO3 fyrst (med AO2 som reserve dersom AO3 er nede), og opprettar overføringssesjonen med ein gong etter innlogging på Profil-sida.
### Retta
- **Avbryt ved passordstadfesting:** Å trykkja Avbryt på passordspørsmålet i Overfør arbeidslista viser ikkje lenger feilaktig at du må logga inn frå Profil-sida fyrst.

## [0.38.0] - 2026-12-22
### Lagt til
- **Eigne stadfestingsdialogar:** Erstatta nettlesaren sine native confirm()-vindauge med ein felles app-dialog i Kryss-designet med Avbryt til venstre og tydeleg handlingsknapp til høgre, i tillegg til trevalsdialog når du trykkjer Forlat på rapporteringssida.
- **Minimerbart fellestur-banner:** Meldinga øvst under fellestur kan no minimerast til ei tynn fargestripe med ein kompakt FT-knapp øvst til venstre på kartet, med talmerke for tal observasjonar, raud farge når turen er avslutta og automatisk opning ved nytt avslutta-varsel.
### Endra
- **Forlat fellestur på rapporteringssida:** Vala «Kopier og forlat», «Forlat utan kopi» og «Avbryt» ligg no samla i eitt ryddig vindauge med store tommelknappar.

## [0.37.0] - 2026-12-22
### Lagt til
- **Avsluttingsstadfesting på Android:** Når du trykkjer tilbakeknappen på telefonen på rapporteringsbiletet, kjem det opp eit pop-up-vindu som spør om du ønskjer å avslutta appen, med påminning om at observasjonane uansett ligg trygt lagra på telefonen til neste gong.

## [0.36.0] - 2026-12-22
### Lagt til
- **Hjelpesida:** Lagt til leseframdrift, seksjonsindikator med hopp til innhaldslista og knappane «Topp» og «Botn» nedst.
- **Listeoverføring:** Automatisk innlogging med eksisterande AO2-sesjon når du opnar «Overfør arbeidslista», slik at du slepp ekstra passordstadfesting.
### Endra
- **Overfør arbeidslista-dialog:** Fjerna «Logg inn»-knappen og topplenka «Lat att», og plassert «Avbryt» nede til høgre ved sida av «Stadfest AO-konto».
- **Tilbakemelding og Om:** Endra tilbake-lenkja på tilbakemeldingssida til «Attende til rapportering» og fjerna «Opna Kryss»-knappane på Om-sida.
### Retta
- **Attende-navigasjon:** Attende-knappen på undersider (t.d. snøggknappar, Varsel og Tilbakemelding) går no tilbake til førre skjermbilete i staden for alltid til rapportering.

## [0.35.4] - 2026-12-22
### Endra
- **Innstillingar:** Rydda opp i innstillingssida med fem tydelege grupper, snarvegsrad øvst, klikkbare lenkjerader og samanleggbare underseksjonar for offline taleattkjenning og sjølvlærande talegjenkjenning.

## [0.35.3] - 2026-12-23
### Endra
- **Tidlegare sende – botntekstlenkje:** Endra lenkja til «Mine sider hjå Artsobservasjoner» til `https://mobil.artsobservasjoner.no/my-page`.

## [0.35.2] - 2026-12-22
### Retta
- **Fullskjermkart – hjelpetekst for private lokalitetar:** Oppdaterte hjelpedialogen til å visa til den blå +-knappen like over kartlagsknappen i staden for «+ øvst til høgre».

## [0.35.1] - 2026-12-22
### Retta
- **Fullskjermkart offline (ERR_FAILED):** Service workeren brukar no ignoreVary: true og rein url.pathname i cache-oppslag (hindrar bom når serveren sender Vary: Accept-Encoding) og fjernar redirected-flagget frå omdirigerte navigasjonssvar (utan content-encoding/content-length) så /map.html opnar stabilt utan nett.

## [0.35.0] - 2026-12-22
### Lagt til
- **Bakgrunnssjekk og push av lokalitetar:** Serveren sjekkar AO i bakgrunnen med 15 minutt avkjøling per kartrute (kan slås av med LOKALITET_BAKGRUNNSSJEKK=0) og pushar nye eller endra offentlege lokalitetar til både fullskjermkartet og minikartet via SSE (/api/ao-sites-stream).
### Endra
- **Raskare lasting av lokalitetar:** Parallelle AO-kall i live-modus, gjenbruk av SQLite-tilkopling for rådata (og WAL-oppsett kun ved oppstart), og minne-cache for offline-lokalitetar i nettlesaren med automatisk tømming ved skriving og sletting.

## [0.34.5] - 2026-12-22
### Endra
- **Oppstartslogo:** Auka maksstorleiken på logoen på oppstartsskjermen frå 220 px til 340 px på både fugle- og artsgruppesida.

## [0.34.4] - 2026-12-22
### Endra
- **Responsivitet og lasting:** Slått på HTTP/1.1 Keep-Alive, trygg gzip-komprimering, server-side samanslåing av style.css og permanent cache på versjonerte JS/CSS-filer i serveren.
- **Raskare i felt:** Service workeren leverer /data/* direkte frå cache med bakgrunnsoppdatering og fell tilbake til cache etter 1,5 s i hybrid-modus.
- **Raskare artssøk:** Mellomlagrar ferdigbygde artskandidatar og reduserer ventetida ved lokalt fuglesøk frå 300 ms til 30 ms.

## [0.34.3] - 2026-12-22
### Endra
- **Liste / Send:** Tilpassa gruppehovud, observasjonsrader, antalsknappar, rediger- og sletteknappar og Send inn-knappane til det varme stein- og oransje designspråket på rapporteringssida, utan blå gradientar, venstrestriper og kapslar.
- **Tidlegare sende:** Løfta heile sida inn i same designspråk som rapporteringssida med tydelegare filterkort, reinare lokalitetskort og oppdaterte modalar.
### Retta
- **Rediger-knapp på Tidlegare sende:** Kvart funn har no ei fullbreid handlingsrad under artsnamnet med ein stor, tydeleg «Endre»-knapp (blyant-ikon og tekst, minst 44 px høg) som speglast i venstrehandsmodus.

## [0.34.2] - 2026-12-22
### Endra
- **Cloudflare Pages-proxy:** Standardverdien for API_ORIGIN er endra frå api.kryss.ifix.no til kryss-api.ifix.no.
- **Brukarvilkår:** Oppdatert omtalen av Cloudflare til å nemna Cloudflare Pages og API-kall gjennom Cloudflare (bokmål og nynorsk).

## [0.34.1] - 2026-12-22
### Lagt til
- **Cloudflare Pages-proxy:** Lagt til Pages Functions for å vidaresenda /api/*, /d/*, /s/* og /health til api.kryss.ifix.no (kan overstyrast med API_ORIGIN), og public/_headers for å hindra utdatert mellomlagring av service workeren.

## [0.34.0] - 2026-12-21
### Lagt til
- **Tekststorleik:** Ny innstilling med − og + knappar (−2 til +6, standard 0) på Innstillingar. Justerer skrifta på tekstsider (hjelp, fellestur, artsobservasjoner, innstillingar, varsel, AO-konto, mine delingar og tidlegare sende), i Liste/Send, og på målestokk, lokalitetsvisar og søkefelt i rapporteringsbiletet.
### Retta
- **Varsel på nynorsk:** Varselsida viser no «Varsel» i staden for «Varsler» når nynorsk er valt.

## [0.33.3] - 2026-12-21
### Endra
- **Innhaldsliste i Hjelp:** Bytta ut snarveg-knappane øvst på hjelpesida med ei tydeleg, nummerert innhaldsliste (1–14) i same rekkjefølgje som hjelpeteksten, med understreka lenkjer og ned-pil for å visa at kvart punkt hoppar til seksjonen.

## [0.33.2] - 2026-12-21
### Endra
- **Kartzoom og klynging:** Set standard GPS-zoom til nivå 15 (200 m på målestokken) og auka terskelen for å slå saman lokalitetar til ei klynge i både minikartet og fullskjermkartet.

## [0.33.1] - 2026-12-21
### Retta
- **Lokalitet ved redigering av funn:** Retta feil der val av ny lokalitet via kartet hoppa tilbake til artssøket og tommeltastaturet når observasjonslista var henta inn frå ei anna eining.

## [0.33.0] - 2026-12-21
### Lagt til
- **Endra funn (klokkeslett):** Lagt til moglegheit for å endra frå- og til-klokkeslett direkte i «Endra funn» på «Tidlegare sende».

## [0.32.0] - 2026-12-21
### Lagt til
- **Gallerihakeboks under Tidlegare sende:** Lagt til hakeboksen «Vis galleri» for å visa eller skjula biletgalleriet etter behov.
### Endra
- **Biletgalleri i heile søkjeområdet:** Bilete lasta opp til Artsobservasjoner blir no alltid viste for heile datoområdet i søket («Siste X dagar»), på same måte som ved reine datosøk.

## [0.31.0] - 2026-12-21
### Lagt til
- **Biletzoom under Tidlegare sende:** Lagt til knipezoom og panorering med fingrane på telefon og nettbrett, dobbelttrykk for rask innzooming, og zoomknappar/mushjul i dagsbiletgalleriet.

## [0.30.0] - 2026-12-21
### Lagt til
- **Endra funn (dato og lokalitet):** Lagt til moglegheit for å endra dato og lokalitet direkte i «Endra funn» på «Tidlegare sende».
### Retta
- **Endra funn (Attende-knapp):** Skjult den flytande «← Attende»-knappen medan «Endra funn»-vindauget er ope.

## [0.29.3] - 2026-12-21
### Endra
- **Vilkår og personvern:** Oppdatert teksten i vilkår- og personvernsida (bokmål og nynorsk) så ho stemmer med faktisk lagring, meldingsvakt, lokal taleattkjenning, tale-tekstpar, fellestur, arbeidsliste-overføring og tredjepartstenester.
### Retta
- **Profiltekst:** Retta utdatert tekst om passordlagring på profilsida så ho speglar at passordet ikkje blir lagra.

## [0.29.2] - 2026-12-21
### Retta
- **Synkronisering mellom fleire einingar:** Retta feil der eldre tale-tekstpar lasta opp frå ei anna eining (t.d. iPad) ikkje kom ned til den første eininga ved neste synkronisering. Serveren sporar no eige synk-tidsstempel per mottak, og klienten avstemmer automatisk ved avvik.

## [0.29.1] - 2026-12-21
### Lagt til
- **Påloggingsknapp i synk-boksen:** Lagt til ein tydeleg «🔑 Logg inn» / «🔑 Stadfest AO-konto»-knapp direkte i synkroniseringspanelet under Sjølvlærande talegjenkjenning som opnar innloggingsskjemaet på staden.

## [0.29.0] - 2026-12-21
### Lagt til
- **Synkronisering av tale-tekstpar mellom einingar:** Valfri (av som standard) synkronisering av eigne Whisper-tekstpar knytt til AO-innlogginga di i Kryss, med umiddelbar push og lokal offline-kø, automatisk henting ved oppstart (ETag/304), «Synkroniser no»-knapp, sletting frå serveren og konflikthandtering med tombstones.
- **Nedlasting og import av tale-tekstpar:** Nye knappar under Sjølvlærande talegjenkjenning for å lasta ned eiga liste som JSON-fil og importera ei liste frå eininga.
### Endra
- **Fjerna anonym deling av talerettingar:** Valet for å dela anonyme talerettingar er fjerna, og hjelpesida er oppdatert for både bokmål og nynorsk.

## [0.28.4] - 2026-12-20
### Endra
- **Overfør arbeidslista:** Endra «Innstillingar»-knappen til «Logg inn» (direkte til AO-innloggingssida), gav stadfestingsknappen namnet «Stadfest AO-konto» / «Bekreft AO-konto» og oppdaterte hjelpesida.
### Retta
- **Overfør arbeidslista:** Retta feltvalidering slik at alle gjeldande observasjonsfelt (m.a. artsgruppe, AO3-felt, prosjekt, nye lokalitetar og posisjonsstempel) let seg overføra, og omsette feilmeldingar frå tenaren til aktivt appspråk.

## [0.28.3] - 2026-12-20
### Endra
- **Favicon:** Erstatta den gamle blå fuglesilhuetten i `favicon.svg` med ei vektorisert vipe som samsvarar med app-ikonet til Kryss.

## [0.28.2] - 2026-12-20
### Lagt til
- **Mikrofonveljar og sanntids lydnivå:** La til val av mikrofon (Auto innebygd, Standard eller spesifikk eining) i Innstillingar og ein sanntids lydnivåindikator under taleopptak som viser reelt lydsignal frå mikrofonen.
### Retta
- **Stabilt lydopptak med Bluetooth i bil:** Deaktiverte WebRTC-prosessering ved mikrofonopptak, prioriterte innebygd telefonmikrofon framfor Bluetooth handsfree/SCO, brukte standard samplingsfrekvens med nedsampling til 16 kHz i JavaScript og la inn automatisk byte éin gong til reservemikrofon dersom lydstraumen er daud.

## [0.28.1] - 2026-12-20
### Retta
- **Søkefelt ved fleirval av artsgrupper:** Viser «Skriv inn namn på art» i søkjefeltet når meir enn éi artsgruppe er vald, i staden for gruppespesifikk hjelpetekst som t.d. pattedyr eller amfibium og reptil.

## [0.28.0] - 2026-12-20
### Lagt til
- **Art før lokalitet og dynamisk karttilpassing:** Let brukaren skriva inn og velja art og feltdetaljar før lokalitet er vald, tilpassar lokalitetstypane på kartet automatisk til vald artsgruppe og tek vare på valt art dersom ein opnar kartet.
### Endra
- **Vel lokalitet fyrst:** Flytta varselet frå klikk i artssøkefeltet til lagring av observasjon utan vald lokalitet.

## [0.27.18] - 2026-12-20
### Retta
- **Grøne lokalitetar ved fråval i toppmenyen:** Når ein har valt fleire artsgrupper i toppmenyen og vel bort alle utanom fugl, byter appen no automatisk tilbake til fugl slik at grøne lokalitetar blir viste med ein gong i minikart, nedtrekksliste, autofullføring og fullskjermkart.

## [0.27.17] - 2026-12-20
### Retta
- **Markert søkjetekst:** Gammal tekst i artssøkjefeltet blir no tydeleg markert når du trykkjer i feltet for å skriva ny art, slik at det er klart at den fyrste bokstaven erstattar teksten.

## [0.27.16] - 2026-12-20
### Lagt til
- **Varselvindauge med OK-knapp for lokalitet:** Trykk på låst artssøkefelt utan vald lokalitet opnar no eit varselvindauge som bed deg velja lokalitet fyrst (lukkast med OK).
### Endra
- **Avval av grøn lokalitet:** Ved byte til ei anna artsgruppe enn fugl blir meldinga om at ein offentleg lokalitet vart valt bort no vist i eit eige varselvindauge som må lukkast med OK.

## [0.27.15] - 2026-12-20
### Endra
- **Hjelpesida:** Lagt til Snakk-fana i botnmenyen under Ikon og retta omtale av tommeltastatur, antalsveljar, biletegalleri og lagring i MB på både bokmål og nynorsk.
### Retta
- **Bokmål i Innstillingar:** Omsett innstillingstekstane for sjølvlærande talegjenkjenning til bokmål og rydda bort ubrukt kode etter at estimert antal alltid er på.

## [0.27.14] - 2026-12-20
### Endra
- **Hjelpesida og innstillingar:** Presisert tekst og skjermomtale på hjelpesida (fjerna utgått Registrer-ikon og tastatursnarvegar for PC, prikk i staden for nål, krav om privat lokalitet for andre artsgrupper enn fugl, oppdatert omtale av bilete, CSV-import og snøggknappar) og fjerna brytaren for estimert antal i Innstillingar slik at «ca.» alltid er tilgjengeleg.

## [0.27.13] - 2026-12-20
### Endra
- **Hjelpesida:** Oppdatert både bokmål og nynorsk slik at alle seksjonar og knappnamn stemmer med appen i dag – mellom anna trygg lagring i eitt steg og gruppehandlingar i Tidlegare sende, rett rekkjefølgje på visingsknappen i fullskjermkartet, ny seksjon for Artsobservasjoner-sida, komplett liste over innstillingar (utan utgått temaveljar), oppdatert tekst om passord og offline underartar.

## [0.27.12] - 2026-12-20
### Endra
- **Attende-knapp i fullskjermkart:** Erstatta tekstknappen nedst med ein minimeringsknapp (piler innover mot senter) mellom kartlagsveljaren og posisjonsknappen. Knappane under er flytte eitt hakk ned, så offline-område-knappen no ligg nedst til høgre (venstre i venstrehandsmodus).

## [0.27.11] - 2026-12-20
### Lagt til
- **Storleik i MB for offline-data:** Under «Lagring / Offline-data» i innstillingar blir det no vist tydeleg kor mange MB offline-data tar totalt, med oppdeling for kartfliser og lokalitetar.

## [0.27.10] - 2026-12-19
### Retta
- **Retning på stipla polygonlinje:** Alle valde polygonlokalitetar på minikartet får no normalisert punktrekkjefølgje slik at den stipla linja alltid går medurs (likt som radiussirklar), uavhengig av korleis polygonet er lagra.

## [0.27.9] - 2026-12-19
### Lagt til
- **Fade og rulleindikator i kokpit:** Når skjemaet blir skubba ned (til dømes av sjeldenheitsvarsel), viser nedste og øvste kant ein tydeleg fade og ein smal rulleindikator på høgre sida.

## [0.27.8] - 2026-12-19
### Retta
- **Automatisk artsgruppebyte ved fleirvalsøk:** Når fleirval av artsgrupper er på og du vel ein art frå ei anna gruppe enn den gjeldande i toppmenyen (t.d. paddetorsk eller spiss fleinsopp), blir aktiv artsgruppe, aktivitetskategoriar, skjemafelt, snøggknappar og artsgruppeikon i toppmenyen no oppdaterte automatisk til rett artsgruppe.

## [0.27.7] - 2026-12-19
### Lagt til
- **Stipla høgkontrast-linje rundt valt lokalitet:** Lagt til ei kvit, stipla linje (`8 8`) som rører seg medurs (`2,2 s`) langs yttergrensa til både valde polygon og radiuslokalitetar oppå ei heil, mørk grunnlinje (i tillegg til pulseringa, og respekterer innstilling for redusert rørsle).
### Endra
- **Valt lokalitet øvst i minikartet:** Teiknar no vald lokalitet (polygon, radius og punkt) i eit eige lag øvst over alle andre lokalitetar (under eigen GPS-prikk), så overlappande linjer ikkje dempar kontrasten.

## [0.27.6] - 2026-12-19
### Lagt til
- **Trykkbare varselikon på Tidlegare sende:** Blå `i` og gul trekant i observasjonslista kan no trykkjast på på mobil for å fella ut varselteksten i same stil som under registrering av funnet.

## [0.27.5] - 2026-12-19
### Endra
- **Biletgalleri på Tidlegare sende:** Bileta skyvst no jamnt sidelengs når du blar med sveip, pilknappar eller piltastar, og følgjer fingeren når du sveiper.

## [0.27.4] - 2026-12-19
### Retta
- **Dagsbilete på Tidlegare sende:** Byggjer no bilete-URL-ane frå AO3 sitt faktiske `fileId`-felt (`/medialibrary/{fileId}?preset=small` og `?preset=large`), slik at miniatyrstripa og gallerivisninga fungerer att med ekte bilete.

## [0.27.3] - 2026-12-19
### Endra
- **Versjonering:** Fjerna hardkoda `?v=` frå interne JS-, CSS-, HTML- og testfiler, og flytta dynamisk cache-busting til `server.py` (importmap, HTML og `style.css`) slik at versjonsbump berre oppdaterer dei kanoniske filene.

## [0.27.2] - 2026-12-19
### Retta
- **Periodeveljar på Tidlegare sende:** Lèt «Siste X dagar» følgja innhaldsbreidda med mindre luft i staden for å ta halve rada, slik at datoboksen får betre plass.

## [0.27.1] - 2026-12-19
### Endra
- **Datoveljar på Tidlegare sende:** «Siste X dagar» og datoveljaren står no alltid på same rad (òg etter at ein dato er vald), med ei lita overskrift («Vel dato») over datoveljaren.
### Retta
- **Dagsbilete på Tidlegare sende:** Hentar no dei faktiske biletefelta frå AO3 (`thumbnailFileUri` og `fileUri`) og `MediaLibrary`-filene på AO2 i staden for HTML-sida `/Media/Image/{id}`, slik at både miniatyrar og gallerivisning viser ekte bilete.

## [0.27.0] - 2026-12-19
### Lagt til
- **Blå i og gul trekant på Tidlegare sende:** Aktuelle funn i «Tidlegare sende» viser no blå `i` (sparsam art) og gul trekant (sjeldan art / regelvarsel) basert på AO-varsel, lokal cache, Hordaland-reglar og nasjonal artsliste.
- **Datoveljar og dagsbiletgalleri på Tidlegare sende:** Vel ein bestemt dato i kalenderen for å sjå funna frå den dagen, med miniatyrar av bileta du har publisert den dagen øvst og gallerivisning for å bla gjennom alle bileta.

## [0.26.0] - 2026-12-19
### Lagt til
- **Snøggknappar for livsstadium (karplantar):** Lagt til to konfigurerbare rader med snøggknappar for livsstadium på karplantar, eiga innstillingsvisning og «+»-lenkje i rada.
- **Meny for alle livsstadium:** Lagt til knappen «Fleire livsstadium» til venstre for «Eining» på karplantar for å velja mellom alle stadia.
### Endra
- **To-rads innstilling med auto-lagring:** Delt innstillingssida for snøggknappar i to vertikale seksjonar (Rad 1 og Rad 2) med flytteknapp mellom radene, rekkjefølgjesortering og auto-lagring utan manuell lagre-knapp.
- **Hjelpeside:** Oppdatert omtalen av snøggknappar og livsstadium på både bokmål og nynorsk.

## [0.25.3] - 2026-12-18
### Retta
- **Aktivitets-snøggknappar:** Sikra at «Ikkje oppgjeve» aldri blir lagt til automatisk som snøggknapp (krev ekte ubrukt aktivitet med verdi).

## [0.25.2] - 2026-12-18
### Endra
- **Fleire aktivitetar som i AO3:** Sorterte aktivitetslista i same rekkjefølgje som i Artsobservasjoner og la til gruppeoverskriftene (Sikker reproduksjon, Sannsynleg reproduksjon, Mogleg reproduksjon, Stasjonær, Trekkjande/migrerande, Spor og Daud).
- **Ingen duplikate snøggknappar:** Hindra at same aktivitet kan veljast eller leggjast til fleire gonger i innstillingane for snøggknappar, og når du legg til ein ny knapp blir den høgaste ubrukte aktiviteten i lista vald automatisk.

## [0.25.1] - 2026-12-18
### Endra
- **Aktivitetssnøggknappar:** Flytta +-knappen inn heilt til høgre i kvar aktivitetsrad, slik at han rullar med når knappane fyller opp rada.
- **Innstillingar for aktivitetsknappar:** Flytta «+ Legg til aktivitet» og handlingsknappane over lista så knappen held plassen sin når du legg til mange nye aktivitetar.
- **Radfordeling ved nye aktivitetar:** Nye aktivitetar som blir lagde til i innstillingane blir no fordelte annakvar i rad 1 og rad 2 på rapporteringssida.

## [0.25.0] - 2026-12-18
### Lagt til
- **Eiga side for aktivitets-snøggknappar:** Skilde ut innstillingane for aktivitets-snøggknappar til ei eiga side (aktivitetsknappar.html), med lenkje frå innstillingane og +-knapp heilt til høgre for snøggknappane i rapporteringsvindauget.
### Endra
- **Inntil 20 snøggknappar:** Tillèt no inntil 20 aktivitets-snøggknappar totalt, avgrensa til maks 10 per rad.
### Retta
- **Full breidd på Medobs og Fleire aktivitetar:** Tvinger breidda slik at heile teksten alltid får plass inne i knappane utan avkutting.

## [0.24.1] - 2026-12-18
### Retta
- **Tastatur ved talesøk:** Talesøk framkallar no ikkje lenger tastaturet automatisk før du eksplisitt trykkjer i søkjefeltet. Trykk på krysset (×) for å avvisa forslag held tastaturet lukka.

## [0.24.0] - 2026-12-18
### Lagt til
- **Samtidig AO2- og AO3-innlogging:** Når du loggar inn med e-postadresse og passord på profilsida, loggar appen deg no inn på både AO3 og AO2 samstundes dersom begge tenestene er oppe. Om AO2 er nede, held AO3-innlogginga fram som før.

## [0.23.0] - 2026-12-18
### Lagt til
- **Sprett-opp-vindauge med funn:** Når du vel ein privat lokalitet på «Artsobservasjoner»-sida, opnar appen no eit sprett-opp-vindauge med det same og hentar automatisk antal funn og funnlista for lokaliteten.
### Endra
- **Alltid synleg sletteknapp for tom lokalitet:** Når ein lokalitet har 0 funn, visast «Slett tom lokalitet» alltid tydeleg — viss AO2- eller AO3-innlogging manglar, er knappen deaktivert med forklaring og lenkje til profilsida.
### Retta
- **Vald lokalitet ved retur frå fullskjermkartet:** Når du trykkjer på ein privat lokalitet i fullskjermkartet med berre private lokalitetar, blir lokaliteten no automatisk vald og opna når du kjem tilbake til «Artsobservasjoner»-sida.

## [0.22.0] - 2026-12-18
### Lagt til
- **Sletting av tomme private lokalitetar:** Når du sjekkar funn på ein privat lokalitet på «Artsobservasjoner»-sida og lokaliteten har **0 funn**, får du no knappen **«Slett tom lokalitet»** med tydeleg to-stegs stadfesting før sletting via AO2. Backenden dobbeltsjekkar både at lokaliteten er din og at han framleis er tom før han blir sletta.
### Endra
- **Oppdatert notat om lokalitetsstyring:** Teksten i detaljpanelet forklarer no at tomme private lokalitetar kan slettast direkte frå Kryss når du er innlogga på både AO2 og AO3, medan redigering framleis må gjerast på Artsobservasjoner.no.

## [0.21.1] - 2026-12-18
### Endra
- **Tok bort sortering på antal observasjonar:** Private lokalitetar blir igjen sorterte alfabetisk etter namn, sidan AO3 ikkje leverer funntal per lokalitet i liste-API-et.
### Retta
- **Rett språk på artsnamn:** Funnlista for kvar lokalitet viser no artsnamna på aktivt appspråk (nynorsk eller bokmål) via den lokale artslista.

## [0.21.0] - 2026-12-18
### Lagt til
- **Sortering av private lokalitetar:** Du kan no velja mellom **Namn** og **Antal observasjonar** på «Artsobservasjoner»-sida. Trykk på **Antal observasjonar** éin gong til for å snu rekkjefølgja mellom flest (↓) og færrest/tomme (↑). Sjekka funntal blir lagra lokalt per konto og visast direkte i lista.

## [0.20.0] - 2026-12-18
### Lagt til
- **Vis funn per lokalitet:** I detaljpanelet for private lokalitetar på «Artsobservasjoner»-sida kan du no trykkja «Vis funn på lokaliteten» for å sjå om lokaliteten er tom eller bla gjennom alle registrerte funn via AO3 (med «Last fleire» og direkte lenkje til kvart funn).
### Endra
- **Tydelegare informasjon om sletting:** Notatet i detaljpanelet viser no tydeleg at AO3 ikkje støttar redigering eller sletting av private lokalitetar enno, slik at tomme lokalitetar må slettast på Artsobservasjoner.no (AO2).

## [0.19.1] - 2026-12-18
### Retta
- **AO3-lenkje for private lokalitetar:** Lenkja til «Opna på Artsobservasjoner» frå detaljpanelet peikar no til `mobil.artsobservasjoner.no/my-sites` for AO3-lokalitetar.

## [0.19.0] - 2026-12-18
### Lagt til
- **Søk og kartvisning for private lokalitetar:** På «Artsobservasjoner»-sida kan du no søkja i dei private lokalitetane dine etter namn eller kommune, og veksla mellom liste og interaktivt kart med polygon og nøyaktigheitssirkel.
- **Detaljpanel og fullskjermkart:** Vel ein lokalitet i lista eller på kartet for å sjå kommune, koordinatar og nøyaktigheit, og opna ho direkte i fullskjermkartet i Kryss eller hjå Artsobservasjoner.

## [0.18.1] - 2026-12-18
### Retta
- **Oppretta private lokalitetar kvar som helst i kartet:** Når du trykkjer `+` for å leggja inn ein ny privat lokalitet i fullskjermkartet, går trykk no rett gjennom eksisterande polygon-lokalitetar, radius-sirklar, punktmarkørar, klynger, hjelpelinjer og eigen posisjon. Det gjeld både private og ålmenne lokalitetar, så du kan plassera ny lokalitet kvar som helst utan å velja ein annan lokalitet i staden.

## [0.18.0] - 2026-12-18
### Endra
- **Oppdatert hjelpeside:** Heile hjelpesida er revidert og tilpassa at appen kan brukast til å rapportera alle artsgrupper som er rapporterbare på Artsobservasjoner.

## [0.17.7] - 2026-12-18
### Endra
- **Fjerna den gamle «Skjul lokalitetar»-knappen i fullskjermkartet:** Knappen som tidlegare dukka opp i offline-modus og ved offline-områdeval er no fjerna, sidan funksjonen allereie ligg i «Skjul namn»-knappen.
### Retta
- **Nynorsk melding ved blokkert kartnedlasting i offline-modus:** Meldinga «Kan ikkje lasta ned kart. Du er offline!» bruker no språkordboka og følgjer aktivt språk (nynorsk og bokmål).

## [0.17.6] - 2026-12-18
### Endra
- **Ny nedlastingsknapp for offline-område i fullskjermkartet:** Fjerna den grøne haka som hang ved utvalsboksen, og la inn ein tydeleg «Last ned område»-knapp midtstilt nedst i fullskjermkartet.

## [0.17.5] - 2026-12-18
### Endra
- **Gjennomsiktig fyll på radiuslokalitetar:** Radiuslokalitetar på både fullskjermkartet og minikartet har no heilt gjennomsiktig fyll (`fillOpacity: 0`) slik at bakgrunnskartet kjem tydeleg fram, medan sentersirkel, ytre stiplet linje og trykkflata inni sirkelen er uendra.
- **Plassering av «Lastar lokalitetar»-indikatoren:** Flytta «Lastar lokalitetar» til rett under lokalitetsboksen øvst i minikartet med fast overlegg og `pointer-events: none`, slik at indikatoren korkje forskyver innhaldet eller blokkerer trykk og panorering på kartet.
### Retta
- **Meir responsivt minitastatur på mobil:** Minitastaturet registrerer no bokstavar og slettetast direkte på `pointerdown` med fleirfingerstøtte, nærmaste-tast-treff i mellomromma mellom tastane og utan unødvendig nyoppteikning av minikartet ved kvart tastetrykk, slik at rask tommelskriving ikkje lenger mister trykk.

## [0.17.4] - 2026-12-18
### Retta
- **Skjerma artar gir ikkje lenger konfetti eller varseltrekant:** Meldingar om at «funn skjermes» frå Artsobservasjonar (t.d. hønsehauk på Bømlo) blir no viste som blå informasjonsboks under søkjefeltet i staden for å bli rekna som gul-trekant-art. Dermed utløyser dei ikkje lenger konfetti ved registrering eller gul varseltrekant (`⚠️`) i rapporteringslista, òg for tidlegare cacha eller registrerte funn.

## [0.17.3] - 2026-12-17
### Lagt til
- **Varsel for sparsame artar (`information`):** Viser no blått varsel under søkjefeltet for sparsame artar frå AO og Hordaland-reglane (utan konfettifeiring).
### Retta
- **Live-validering for underartar utan `taxonId`:** `checkRarity` slår no opp AO-`taxonId` frå Hordaland-reglane (t.d. sibirgransongar → `4461`) eller `parentId`, slik at online-søk mot `/api/ao-rarity` faktisk blir køyrt når du vel ein underart.
- **Underartar fell tilbake til morart i Hordaland:** Underartar utan eiga oppføring i `ao-hordaland-rules.json` (t.d. svartglente og raudtoppfuglekonge med `ua.`) arvar no varselet frå `parentId`.

## [0.17.2] - 2026-12-17
### Retta
- **Underartar utan `taxonId` i Hordaland-reglane:** `hordaland-rules.js` slår no opp på vitskapleg namn (`latinName`/`latin`) når `taxonId` manglar i den lokale artslista, slik at t.d. sibirgransongar (`Phylloscopus collybita tristis`) får gul trekant i Hordaland både i artssøket og offline-varselet.

## [0.17.1] - 2026-12-17
### Retta
- **Oppdaterte tekstar med ein gong etter versjonsbyte:** Serveren legg no automatisk inn eit oppdatert importkart på alle HTML-sider, og Service Workeren hentar alltid ferske språkordbøker når appen er på nett. Dermed slepp du engelske plasshaldarnøklar eller å starta appen på nytt for å få nye tekstar etter ei oppdatering.
- **Manglande tekstnøklar:** Lagt inn tekstar på nynorsk og bokmål for manglande posisjonsstøtte i nettlesaren, partalskrav ved «I par» i talekommando og ukjend feil i taleinnstillingane.

## [0.17.0] - 2026-12-17
### Lagt til
- **Offline-first sjeldenheitsreglar for Hordaland:** Integrerte `ao-hordaland-rules.json` i appen og Service Workeren (`STATIC_ASSETS`), med støtte for sesongperiodar over nyttår, kommunereglar (t.d. Bømlo og Os), LRSK/NSKF-komité og dokumentasjonskrav.
- **Lokal ikonstyring i artssøkeboksen:** Viser gul trekant eller blå `i` i søkelista ut frå lokale reglar for tidlegare Hordaland både online og offline, medan live-validering mot AO3 (`ValidateSighting`) er urørt online og ferske cacha AO3-svar har prioritet offline.

## [0.16.19] - 2026-12-17
### Lagt til
- **Søkjeboks på «Mine fugleartar» (totalt og i år):** Lagt til fortløpande søk på norsk og latinsk artsnamn utan omsyn til store/små bokstavar, med tømmeknapp og oppdatert treftal saman med sorteringa.

## [0.16.18] - 2026-12-17
### Retta
- **Rett tal på fugleartar totalt på «Artsobservasjoner»-sida:** Hentar no totaltalet frå `/statistics/TopList/SpeciesList` (same kjelde som artslista og AO2) i staden for `SpeciesPerSpeciesGroupCount`, slik at talet på kortet samsvarar med «Mine fugleartar» og AO2.

## [0.16.17] - 2026-12-17
### Endra
- **Oppdatert delingsbilete for sosiale medium:** Bytte ut `/og-kryss.jpg` (1200×630) med ny reklameplakat for lenkjedeling i Messenger, Facebook og andre tenester.

## [0.16.16] - 2026-12-17
### Lagt til
- **Konfetti på siste steg i omvisinga:** Når steg 16 («Ferdig!») dukkar opp i omvisinga, fell det konfetti over skjermen på same måte som ved feiring av ein sjeldsynt art.
### Endra
- **Steg 9 i omvisinga:** Lyste opp knappen «Lat att» i «Fleire detaljar»-vindauget med spotlight-ring medan resten av innhaldet framleis er udimma og kan rullast.

## [0.16.15] - 2026-12-17
### Lagt til
- **Direkte trykk på fuglar i steg 3:** Opna spotlight-holet slik at brukaren kan trykkja direkte på «Fuglar» i menyen for å gå vidare, i tillegg til å bruka «Neste»-knappen.
### Retta
- **Skrivefeil i steg 12 og 15 i omvisinga:** Retta «Blyanten» til liten forbokstav («blyanten») i steg 12, og retta «innstillinga» til «innstillingar» og «startar» til «starta» i steg 15.

## [0.16.14] - 2026-12-17
### Lagt til
- **Tvingande steg i omvisinga:** Tvinga trykk på ugleknappen i omvisinga for å opna artsgruppemenyen før neste steg kan visast, og tvinga registrering av art ved å trykkja på ein snøggknapp for aktivitet.
### Endra
- **Forenkla omvisinga frå 20 til 16 steg:** Fjerna stega for skjul-dato, demoliste på 20 artar, sletting av éin observasjon og tømming av lista.
- **Plassering og flyt:** Hjelpetekstboksen for artsgrupper ligg like under artsgruppeboksen med «Neste»-knappen aktiv med det same.
- **Opplyste element og rettleiing:** Lyst opp heile observasjonslista og send inn-boksen i eitt steg med forklaring av bosspann (sletta) og blyant (redigera), og lyst opp heile menyen med oppdatert rettleiingstekst.
- **Oppdaterte tekstar:** Oppdatert rettleiing for artssøk («Trykk i søkjefeltet og skriv inn…»), fjerning av ordet «korte» i forkortingar, utvida detaljtekst for funnet og tydeleg sluttbeskjed.

## [0.16.13] - 2026-12-17
### Endra
- **Tydeliggjort lokalitetsval i omvisinga (steg 5):** Teksten oppmodar no til å trykkja på ein lokalitet (grøn/gul sirkel eller polygon) i kartet i staden for «ei nål».

## [0.16.12] - 2026-12-17
### Endra
- **Midtjustert tommelgrepsknapp (H/V) i topplinja:** Flytta knappen for tommelgrep (H/V) til midten av topplinja når det er god plass, og la han automatisk til høgre for hybrid-knappen ved lite plass på smale mobilskjermar.

## [0.16.11] - 2026-12-17
### Endra
- **Oppdatert delingskort og metadata for Kryss:** Lenkjedeling i Messenger, Facebook og andre tenester bruker no oppdatert tittel, skildring, manifest og det nye delingsbiletet `/og-kryss.jpg` (1200×630) for `https://kryss.ifix.no/`.

## [0.16.10] - 2026-12-17
### Retta
- **Strengare stadfesting av lærte taleord:** Gjenkjenningslista i innstillingane lagrar no berre taleord når du aktivt stadfestar ein gjenkjend art ved å trykkja på arten i resultatlista frå talesøket. Ubekrefta søk, talekommandoar, Enter/«Skjul» og etterfølgjande manuelle søk blir aldri lagde inn.

## [0.16.9] - 2026-12-17
### Endra
- **Fjerna oppe/nede-sjekken mot AO3:** Appen blokkerer ikkje lenger publisering eller eksport til Artsobservasjoner 3 på grunn av ein feilande førehandssjekk.
### Retta
- **Fersk sjekk av usende funn når «Liste / Send» blir opna:** Kvar gong du opnar «Liste / Send», sjekkar appen no på nytt om det ligg upubliserte funn på Artsobservasjoner, utan at du må tvangslukka og starta appen på nytt.

## [0.16.8] - 2026-12-17
### Endra
- **Fersk mikrofontilgang med standard talemodus per opptak:** `getUserMedia({ audio: true })` blir no kalla direkte i brukaren sitt trykk for kvart taleopptak utan varm gjenbruksstraum eller overstyrte WebRTC-constraints, og alle mikrofonspor blir alltid stoppa etter opptak (betre lyd på iPadOS Safari og Android).
- **Fjerna kunstig null-padding og varm/kald-indikator:** NB-Whisper får no rein trimma tale utan 200 ms kunstig stillheit før og etter, og diagnose-linja under Innstillingar viser berre opptakstid, peak, rms og blob-storleik.
### Retta
- **Behalde 350 ms post-roll og trygg Safari-avslutning:** Ved stopp går UI straks til «Tolkar…» og ventar 350 ms før `mediaRecorder.stop()`, samstundes som avslutninga ventar reint på siste `ondataavailable` før dekoding startar.

## [0.16.7] - 2026-12-17
### Endra
- **WebGPU (fp32/q4) som tilrådd talemodell (~200 MB):** GPU · WebGPU (`fp32/q4`) er no tilrådd standard for offline NB-Whisper i innstillingane med estimert storleik ca. 200 MB.
- **CPU · WASM (q8) som alternativ:** CPU-modellen er tydeleg merkt som alternativ dersom du opplever problem med WebGPU (`fp32/q4`) i nettlesaren.
- **Rein WebGPU (fp32) fjerna:** Den tyngste rein `fp32`-varianten er fjerna frå innstillingane (tidlegare val blir automatisk ført over til `fp32/q4`).

## [0.16.6] - 2026-12-17
### Retta
- **Dra-og-slepp av artsgrupper på iPad:** Artsgruppemenyen handterer no touch-hendingar (`touchstart`, `touchmove` og `touchend`) direkte utan at iPadOS Safari avbryt dra-gesten med `pointercancel`, vertikal rulling eller innebygd lenkedrag.
- **Ingen merking av tekst eller GUI-element ved langtrykk:** Rapporteringsskjermen og «Liste / Send» hindrar no merking av tekst, lenkjeførehandsvising og nettlesarmeny ved langtrykk på knappar, tabellar og andre GUI-element, medan vanlege skrivefelt framleis kan redigerast.

## [0.16.5] - 2026-12-17
### Lagt til
- **Varm/kald-indikator i opptaksdiagnosen:** Debug-linja for siste opptak under Innstillingar viser no `mik: varm` eller `mik: kald` ved sidan av tid, peak, rms og blob-storleik.
### Endra
- **Varm mikrofonstraum i registreringsbiletet:** Når brukaren først har starta taleopptak (eller alt har gitt mikrofonløyve), blir `MediaStream` halden varm og gjenbrukt mellom klipp for å unngå kald oppstart, og blir straks frigjord ved `visibilitychange` (`hidden`), `pagehide` og navigasjon vekk (med trygg gjenoppvarming når brukaren vender tilbake).
- **350 ms post-roll og 200 ms padding til NB-Whisper:** Ved stopp går UI umiddelbart til «Tolkar…» medan opptaket ventar 350 ms før `stop()` (kan avbrytast reint ved nytt opptak), og stillheitsfilteret legg til 200 ms stillheit før og etter talen før sending til Whisper-workeren.
### Retta
- **Tryggare `getUserMedia`-oppsett:** Oppheld `echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: true` og `channelCount: 1` med fallback til `{ audio: true }` dersom nettlesaren avviser constraints, og handterer `track.onended` sømlaust.

## [0.16.4] - 2026-12-17
### Lagt til
- **Livssyklus- og køyretidslogging for NB-Whisper-workeren:** Under Innstillingar viser diagnosefeltet no `workerStatus` (`idle`, `loading`, `transcribing`, `error`), worker-ID, øktstatus, talet på WASM-trådar og køyretid for dei siste talesøka, slik at det er lett å sjå om forsøk nr. 2 startar eller heng seg i `transcribing`.
### Retta
- **Trygg gjenbruk av Web Worker og WASM-minne på iPadOS Safari:** NB-Whisper køyrer alltid i éi fast Web Worker med gjenbrukt ONNX-økt, oppgåvene i workeren blir serialiserte i kø så oppvarming og transkribering ikkje kolliderer, `numThreads` fell trygt tilbake til `1` (utan proxy-trådar) når `crossOriginIsolated` eller `SharedArrayBuffer` manglar, og midlertidige lydbufferar og tensorar blir frigjorde etter kvar inferens.

## [0.16.3] - 2026-12-16
### Endra
- **Spegvend ugle-emoji:** Ugle-emojien oppe til høgre er no spegvend når artsgruppe fugl er vald, slik at ugla ser inn mot senter av skjermen i staden for ut mot skjermkanten.

## [0.16.2] - 2026-12-16
### Retta
- **Omvising held «Fleire detaljar»-innhaldet fullt synleg på steg 10:** Tekstboksen ligg no øvst på skjermen i både rulle- og lukkefasen medan heile «Fleire detaljar»-vindauget blir vist udimma rett under, slik at privat kommentar, prosjekt og bilete er godt synlege.

## [0.16.1] - 2026-12-16
### Retta
- **Omvising held «Liste / Send» og «Meny» opne:** Retta feil der botn-arka mangla ID-ar og meny-klasse i ekte nettlesar, slik at omvisinga vekselvis lukka «Liste / Send» og «Meny» når brukaren gjekk vidare gjennom stega.
- **Rett opplyst område i «Fleire detaljar»:** Steg 10 lyser no berre opp rulleområdet i «Fleire detaljar» og «Lat att»-knappen (ikkje botnmenyen), og «Førre» tilbake til datosteget blir ståande i ro utan å hoppa fram att.
- **Leseleg tekstboks og rein demovisning under «Send inn»:** Steg 15 skjuler no ekte AO-varsel i demo-lista, fjernar feil «Prøv sjølv»-merke, held tekstboksen fullt leseleg og klipper utskjeringa mot rulleområdet i lista.

## [0.16.0] - 2026-12-16
### Lagt til
- **Sjølvlærande tekstpar for talegjenkjenning:** Appen lærer no dialekt- og uttalefeil lokalt når du vel eller rettar til ein art etter taleopptak, og prioriterer lokale lærte par og felles ordliste før vanleg artsmatching – heilt offline og utan KI-tokens.
- **Innstillingar for talelæring:** Eigen seksjon under taleinnstillingane for å sjå, sletta enkeltpar eller nullstilla alle lærte taleord lokalt, og ein valfri brytar (av som standard) for å dela anonyme talerettingar når du er på nett.

## [0.15.1] - 2026-12-16
### Lagt til
- **Nytt omvisingssteg for artssøk (no 20 steg):** Omvisinga tek deg no gjennom å skriva inn artsnamn og velja art frå trefflista rett etter val av lokalitet, og brukar denne arten vidare ved registreringa.
- **Snurresirkel på minikartet:** Viser ein tydeleg lasteindikator medan lokalitetar blir henta, og fjernar han straks lastinga er ferdig eller ved feil.
### Endra
- **Automatisk lokalitetslasting og høgare GPS-zoom:** Minikartet hentar no lokalitetar automatisk med det same det panorerer til ekte eller demo-GPS-posisjon, med zoom-nivå `16` eller høgare slik at einskildlokalitetar er direkte klikkbare utan klynger.
### Retta
- **Omvisinga går vidare etter registrering:** Retta feil der steget for å registrera funn via aktivitetsknapp blei ståande fast; appen sender no `observation:committed` og ryddar bort eventuell draging-tilstand før knappeklikk.

## [0.15.0] - 2026-12-16
### Lagt til
- **Interaktiv «prøv sjølv»-omvising i 19 steg:** Nye brukarar får no prøva innlogging, artsgruppesortering, GPS (med demo-reserve ved avvist posisjon), lokalitet, dra-og-slepp og siderulling på aktivitetsknappane, *Fleire detaljar* med dato 2 dagar fram i tid, registrering, ei isolert demo-liste på 20 artar med sletting og tømming, stemmeregistrering og snarveg til Innstillingar.
- **Trygg isolering av brukardata:** Omvisinga tek vare på eksisterande funn og innstillingar og gjenopprettar dei automatisk etter fullføring eller avbryting, utan ekte sending til Artsobservasjoner.
### Endra
- **6 standard aktivitetssnøggknappar:** Nye brukarar startar no med 6 aktivitetsknappar over to rader i staden for 4, slik at både radene og horisontal siderulling er synlege frå start.

## [0.14.3] - 2026-12-16
### Endra
- **Førehandsval for antal:** Snøggknappane for antal viser no `5`, `4`, `3`, `2` (med `2` nærast skjermkanten) i høgrehandsmodus, og speglvendt `2`, `3`, `4`, `5` i venstrehandsmodus slik at `2` alltid ligg nærast tommelen.

## [0.14.2] - 2026-12-16
### Lagt til
- **Scrolleindikator under kvar aktivitetsrad:** Kvar aktivitetsrad har no sin eigen tynne rulleindikator rett under rada (lik den under aldersknappane) som viser kor mykje av rada som er synleg og kor langt du har rulla.
### Retta
- **Dra-rulling med mus på PC:** Aktivitetssnøggknappane utløyser ikkje lenger dra-og-slepp med ein gong når du dreg med mus på PC, så no kan du dra direkte på knappane for å rulla rada sidelengs.

## [0.14.1] - 2026-12-16
### Endra
- **Uavhengig siderulling på aktivitetssnøggknappane:** Kvar rad i aktivitetsnettet kan no rullast sidelengs heilt uavhengig av den andre rada – både med finger på mobil, musehjul og draing på PC – med eigne fade-hint når det er fleire knappar til venstre eller høgre.
### Retta
- **Held rulleposisjon og hindrar feiltrykk ved rulling:** Rulleposisjonen per rad blir teken vare på når grensesnittet oppdaterer seg, og ein rask rullebevegelse utløyser ikkje lenger langtrykk-sortering eller utilsikta registrering.

## [0.14.0] - 2026-12-16
### Endra
- **Trefflista frå talesøk:** Artstreff frå talesøk blir no viste i den vanlege trefflista rett over skrivefeltet, med beste treffet nedst nærast skrivefeltet, automatisk fylt inn som vald art i skrivefeltet og treffprosenten vist til høgre for artsnamnet.
### Lagt til
- **Fem måtar å stadfesta art frå talesøk:** Du stadfestar valet og går tilbake til rapporteringsbiletet ved å trykkja på «Lat att», «Neste/Lat att», nedoverpila i enden av skrivefeltet, artsnamnet i lista eller den nye grøne haka til høgre for artsnamnet i skrivefeltet.

## [0.13.4] - 2026-12-16
### Endra
- **Snakk-knappen i botnmenyen:** Fungerer no på same måte som mikrofonknappane i skrivefelta – trykk raskt for å starta og igjen for å stoppa, eller hald inne for å snakka og slepp for å transkribera.
### Retta
- **Ingen tekstmerking på knappar:** Fjerna moglegheita til å merkja tekst og utløysa langtrykkmeny på knappar i grensesnittet.

## [0.13.3] - 2026-12-16
### Retta
- **Rein worker ved modellbyte og sletting:** Terminerer alltid Web Worker-en ved byte mellom modellar/motorar eller ved sletting av aktiv modell, så ein feila GPU/ONNX-sesjon aldri kan forgifta CPU-modellen etterpå.
- **Alltid oppdatert opptaksdiagnose:** Opptaksdiagnosen blir no oppdatert med `whisper_empty` ved tomt svar frå Whisper og blir vist i innstillingane sjølv om modellen ikkje er aktiv.
### Lagt til
- **Per-modell-handtering i innstillingane:** Viser alle tilgjengelege NB-Whisper-variantar (`CPU · WASM (q8)`, `GPU · WebGPU (fp32/q4)` og `GPU · WebGPU (fp32)`) med faktisk status og storleik frå Cache API, `Aktiv`-merke, byte med `Bruk`, individuell nedlasting med framdrift og sletting av éin og éin modell (felles metadata- og delte modellfiler blir tekne vare på så lenge ein annan modell framleis er lasta ned).

## [0.13.2] - 2026-12-15
### Retta
- **iPad / Safari PWA-opptak:** Vekkjer `AudioContext` trygt med `await resume()` etter mikrofontilgang, brukar `250 ms` timeslice på `MediaRecorder.start(250)` for `audio/mp4`, og sørgjer for at `decodeAudioData` aldri brukar ein suspendert `AudioContext`. Ekte dekodings- og worker-feil blir no viste tydeleg i staden for å bli skjulte.
### Lagt til
- **Opptaksdiagnose i innstillingane:** Viser varigheit før og etter stille-trimming (ms), toppnivå (`peak`), `RMS`, lydkjelde (`pcm`/`blob`) og eventuell feilmelding for siste opptak under «Offline taleattkjenning».

## [0.13.1] - 2026-12-15
### Retta
- **Fiksa talegjenkjenning på iPad (Safari) og Android (Samsung S25):** Fjerna `fp16` på WebGPU (som gav numerisk overflow/tom eller feil utdata) og sett **CPU (`WASM · q8` med multithreading)** tilbake som standard på alle einingar.
### Lagt til
- **Talemotor-veljar og diagnose i innstillingane:** Du kan no velja mellom **CPU (WASM – anbefalt)** og **GPU (WebGPU – eksperimentell)** (`fp32` på encoder, `q4` på decoder, med automatisk fallback til WASM `q8`). Innstillingane viser òg aktiv motor, `dtype`, antal trådar, siste målte inferenstid (ms) og siste råtranskripsjon frå Whisper.

## [0.13.0] - 2026-12-15
### Endra
- **Raskare lokal talegjenkjenning:** Aktivert WebGPU-akselerasjon (`fp16` på både encoder og decoder når GPU-en støttar `shader-f16`, med fallback til `q4` eller `wasm`/`q8`) for `nb-whisper-base-ONNX` utan å senka presisjonen.
- **WASM-multithreading som fallback:** Lagt til `Cross-Origin-Opener-Policy: same-origin` og `Cross-Origin-Embedder-Policy: credentialless` i serveren, så WASM-motoren kan bruka fleire CPU-trådar når WebGPU ikkje er tilgjengeleg.
- **Lett idle-warmup og tidsmåling:** Førehandsvarmar talemodellen med eit kort stille klipp når hovud-UI/kart er ferdig lasta (berre når modellen er lasta ned og aktivert), loggar tidsbruk per steg til konsollen, og viser aktiv backend i innstillingane.
- **Raskare arts- og lokalitetsmatching:** Gjenbruk av DP-buffer og talnøklar i `tale-matcher.js`, grovfiltrering og caching av normaliserte lokalitetar halverer matchingtida på store artslister som sommarfuglar og biller med identisk rangering.

## [0.12.1] - 2026-12-15
### Endra
- Rydda opp i repoet etter forken frå `enkel-ao`: fjerna gamle ugle-logoar, ubrukte nyheits- og reklamebilete, utdaterte deploy-oppsett og `enkel-ao`-dokumentasjon, og oppdatert alle domene- og apprereferansar til Kryss (`kryss.ifix.no`).

## [0.12.0] - 2026-12-15
### Lagt til
- Ny «Snakk»-knapp med mikrofon-ikon i botnmenyen. På hovudskjermen og andre visingar startar ho taleregistrering for art (og lukkar først andre visingar enn Lokalitet). På «Lokalitet»-skjermen startar ho talegjenkjenning for lokalitetsnamn utan å lukka visinga. Knappen viser tydeleg aktiv/pulserande tilstand under opptak, og eit nytt trykk stoppar opptaket.
### Endra
- Fjerna den ubrukte «Registrer»-knappen frå botnmenyen og ordna knappane i rekkjefølgja Fellestur, Liste / Send, Snakk og Meny.
- Flytta «Ferdig»-knappen i «Lokalitet»-visinga ned til høgre hjørne rett over botnmenyen, med fast synleg plassering over lista og ekstra botn-padding så den siste lokaliteten ikkje blir dekt til.

## [0.11.0] - 2026-12-15
### Lagt til
- Ny nedtrekksmeny «Maks lengd» (1–5) ved «Føreslå forkortingar» i innstillingane. Valet blir hugsa mellom økter og styrer kor mange teikn dei føreslåtte forkortingane får.
### Endra
- «Føreslå forkortingar» lagar no forkortingar med store bokstavar etter faste reglar: aktivitetar på eitt ord får berre 1 bokstav (t.d. Rastande → R), og aktivitetar på fleire ord får første bokstav frå kvart ord, opp til vald maks lengd. Spesialreglar gjeld for «Trekkjande mot <retning>» (t.d. TSA), «Lokkelyd, andre lydar» (L), «Song/spel i hekketid og passande hekkebiotop» (SIH), «Song/spel, ikkje hekking» (SSI) og «Revir, ikkje hekking» (RIH).
- Knappen byter no ut tidlegare automatiske forslag når du endrar maks lengd, men kortnamn du har skrive sjølv blir aldri overskrivne.
- Rydda opp i innstillingane: fjerna boksar inni boksar, slik at skjermbreidda blir betre utnytta på mobil. Seksjonane er no flate og skilde med overskrifter og tynne skiljelinjer.

## [0.10.2] - 2026-12-15
### Retta
- Forbetra vibrasjon på Android/Chrome PWA (t.d. Samsung Galaxy S25) ved aktivering av dra-og-slepp for artsgrupper og aktivitetssnøggknappar: tydelegare vibrasjonspuls (65 ms), prøv-igjen-mekanisme som ikkje blir avbroten av peikarrørsle før første fullførte trykk, og fjerning av nettlesaren sin eigen touch-dra på snøggknappane.

## [0.10.1] - 2026-12-15
### Endra
- Vald lokalitet blir no lagra felles på tvers av alle artsgrupper. Ein privat lokalitet blir alltid behalden ved byte mellom fugl og andre artsgrupper, og lokalitetsvalet blir berre nullstilt dersom gjeldande lokalitet er ålmenn (grøn) og du byter til ei artsgruppe som krev privat lokalitet.

## [0.10.0] - 2026-12-15
### Lagt til
- Dra-og-slepp for å endra rekkjefølgja på artsgruppene i artsgruppemenyen: hald inne ei artsgruppe (450 ms) for å aktivera ristande flyttemodus med mjuk gliding og lagring mellom økter, tilsvarande aktivitetssnøggknappane.
### Retta
- Betra vibrasjon idet flyttemodus blir aktivert for både artsgrupper og aktivitetssnøggknappar på mobil, og hindra at nettlesaren sin eigen touch-dra avbryt langt trykk på snøggknappane.

## [0.9.1] - 2026-12-15
### Endra
- Artsgruppe-ikonet oppe til høgre viser no berre emojiar utan tekst: éin emoji ved éi vald gruppe, begge emojiane ved to valde grupper (t.d. «🦉🐸»), og éin emoji pluss tal ved tre eller fleire grupper (t.d. «🦉+2», «🦉+3»).
### Retta
- Trykk utanfor artsgruppemenyen lukkar no menyen pålitelig overalt på sida, inkludert når ein trykkjer på kartet eller område på mobil som ikkje boblar vanlege klikk.

## [0.9.0] - 2026-12-15
### Lagt til
- Nytt val «Tilpass...» nedst i menyen for artsgrupper, som opnar visinga «Tilpass artsgrupper» med tilbake-knapp.
- Kan no velja kva artsgrupper som skal visast i artsgruppemenyen (minst éi gruppe må alltid vera synleg).
- Brytar for «Fleirval i søk» som legg til avkryssingsboksar i artsgruppemenyen, slik at du kan søkja på tvers av fleire artsgrupper samtidig utan at menyen lukkar seg mellom kvart val.
- Tydeleg indikator på artsgruppe-knappen (t.d. «Fuglar +2» eller «3 artsgrupper») når fleire artsgrupper er valde, og automatisk lagring av synlege grupper, fleirval og avhuka grupper mellom økter.

## [0.8.19] - 2026-12-15
### Endra
- Midtjusterte meldinga «Din posisjon er ikkje tilgjengeleg» under kartkrediteringa i fullskjermkartet.

## [0.8.18] - 2026-12-15
### Endra
- Flytta meldinga «Din posisjon er ikkje tilgjengeleg» i fullskjermkartet til like under kartkrediteringa (OpenStreetMap / Kartverket) oppe til venstre.

## [0.8.17] - 2026-12-15
### Lagt til
- Lagt til metrisk målestokk-visar midt nedst på minikartet (tilpassa både lyst og mørkt tema).

## [0.8.16] - 2026-12-15
### Retta
- Føretrekkjer no telefonen sin interne mikrofon framfor Bluetooth/handsfree ved lokalt talesøk når nettlesaren listar opp separate lydinngangar (t.d. i bil).
- Viser tydeleg melding med tips dersom bilens Bluetooth/handsfree likevel overstyrer lydopptaket og berre sender stillheit.

## [0.8.15] - 2026-12-15
### Retta
- Retta datofilteret i «Tidlegare sende» slik at valt tal dagar (standard 2 dagar) faktisk blir respektert mot Artsobservasjonar: AO3-søket brukar no `lastNumberOfDays` i staden for feltnamn tenaren ignorerte, og arva frå-/til-dato i AO2 blir nullstilt.
- Konverterer no AO3 sine UTC-tidspunkt for `startDate` til norsk dato (`Europe/Oslo`) slik at funn ikkje hamnar på dagen før i «Tidlegare sende».

## [0.8.14] - 2026-12-15
### Endra
- Endra namnet frå «storekart» til «fullskjermkart» i omvisinga, kode og dokumentasjon.
- Rydda bort canvas-omveien for kartfliser i Samsung Browser (nettsider kan ikkje overstyra Samsung Browser sin tvinga mørke modus utan at brukaren vel «Vis lyse nettsteder»), medan standard CSS-vern (`color-scheme: only light` og `forced-color-adjust: none`) blir behalde.

## [0.8.13] - 2026-12-15
### Retta
- Vernar no både minikartet og fullskjermkartet mot mørk modus i Samsung Browser ved å teikna kartfliser og lokalitetslag på ugjennomsiktig canvas (`preferCanvas`), slå av ekstra dimming og låsa alle kartlag med `color-scheme: only light` og `forced-color-adjust: none`.

## [0.8.12] - 2026-12-14
### Lagt til
- Sparsame og sjeldne artar blir no markerte med blå `i` eller gul trekant (som i Artsobservasjonar) lengst til høgre på same linje som artsnamnet når artslista dukkar opp under skriving.

## [0.8.11] - 2026-12-14
### Retta
- Fjerna generisk blåfarge frå `manifest.json` og `<meta name="theme-color">`, la til `viewport-fit=cover` og synkroniserte både `theme-color`, `color-scheme` og rotbakgrunn (`html`) mellom lyst (`#ffffff`) og mørkt (`#1a1a18`) tema slik at Android-knapperada og botnmenyen flyt saumlaust i hop.
- La til gjennomsiktig trykkmarkering (`-webkit-tap-highlight-color: transparent`), `accent-color: var(--felt-warm)` og fjerna uønskte fokusstriper på knappar og botnmenyflikar i feltlayout.

## [0.8.10] - 2026-12-14
### Endra
- Gjorde offline talesøk meir robust ved å avgrensa fonetisk/fuzzy artsmatching og NB-Whisper sin kontekst-prompt strengt til artsnamna i aktuell artsgruppe.
- Kopla dei lokale offline-artslistene for ikkje-fugl artsgrupper (t.d. amfibium og reptil, pattedyr, fisk og plantar) direkte til fuzzy-matching utan nettverkskall, og avgrensa fugledialektreglar til fuglemodus.

## [0.8.9] - 2026-12-14
### Retta
- Fiksa offline talesøk med NB-Whisper på iPad ved å fanga WebAudio PCM parallelt med mikrofonstraumen, vekkja lydkontekst synkront før mikrofontilgang og falla attende til lineær resampling når WebKit returnerer stille nullar.
- Retta trykk- og hald-tilstandsmaskina på mikrofonknappen slik at raske trykk eller skjelvingar medan iPad opnar mikrofonen ikkje avbryt opptaket med «Høyrde ingenting», og utvida offline-artsgruppe-reserven til å inkludera amfibium og reptil.

## [0.8.8] - 2026-12-14
### Endra
- Set «Avstand» som standardval for sortering av lokalitetsforslag i lokalitetsarket.
- Flytta «Stadnamn»-innskrivingsfeltet (med mikrofonknapp) rett under «Sortering» og over lokalitetslista slik at det aktive lokalitetsnamnet alltid er lett tilgjengeleg øvst.

## [0.8.7] - 2026-12-14
### Endra
- Når «Liste / Send» blir opna, startar visinga nedst og rullar jamt til topps slik at brukaren legg merke til at lista kan rullast (avbryt straks ved trykk/rulling og respekterer redusert rørsle).
- Speglvendte observasjonsradene i venstrehandsmodus slik at rekkjefølgja frå venstre mot høgre blir bosspann, blyant, `±`-knappar og artsnamn til sist.

## [0.8.6] - 2026-12-14
### Retta
- Fiksa tekstplasseringa på avkryssingsboksane i detalj- og redigeringsmodalen slik at «Andrehandsopplysning (ikkje observert av deg sjølv)» og AO2-merket ligg pent ved sida av boksen i staden for å bryta under han.
### Endra
- Fjerna den faste 420px-høgdegrensa i artsgruppemenyen og la til automatisk to-kolonne-vising ved låg skjerm/mange grupper slik at brukaren slepp å rulla i lista så langt det er mogleg.

## [0.8.5] - 2026-12-14
### Endra
- Bytta plass på «Fellestur» og «Liste / Send» i botnmenyen i høgrehandsmodus (og spegla tilsvarande i venstrehandsmodus) slik at «Liste / Send» ligg tettare på tommelen ved sida av «Meny».

## [0.8.4] - 2026-12-14
### Endra
- Tilpassa omvisingsteksten for «Alder og kjønn» slik at han gjeld på tvers av ulike artsgrupper (alder/stadium og kjønn etter vald artsgruppe).
- La til informasjon i omvisinga om at ein kan laga eigne forkortingar (kortnamn) på hurtigknappane for aktivitet i Innstillingar.

## [0.8.3] - 2026-12-14
### Endra
- Plasserte omvisingsboksen i steg 2 («Lokalitet og kart») rett over minikartet med piler mot både lokalitetsboksen øvst og navigasjonsknappane på sida (speglar automatisk i venstrehandsmodus).
- Endra ordlyden i omvisinga frå «Lokalitetspilla»/«Lokalitetspillen» til «Lokalitetsboksen» på både nynorsk og bokmål.

## [0.8.2] - 2026-12-14
### Endra
- Sikra at minikartet alltid ligg tydeleg synleg rett over innskrivingsfeltet for art, også på lågare skjermar, i etterregistrering og når systemtastaturet er ope.
- Gjorde kontrollknappane i minikartet (kartlag, fullskjerm, GPS-sentrering og zoom +/−) større med tydelegare ikon for enklare tommelbruk i felt.

## [0.8.1] - 2026-12-14
### Lagt til
- Offline artslister (`arter_<id>.json`) for alle dei åtte nye artsgruppene (Amfibium og reptil, Fisk, Virvellause dyr, Karplantar, Sopp, Mosar, Lav og Algar), med over 16 000 taksa frå Artsobservasjoner, funnfrekvens og offisielle nynorsknamn frå Artsdatabanken (Nortaxa/Artsnavnebasen).
- Støtte i `tools/sync_species_group_species.py` for rask bulk-oppslag mot Artsnavnebasen DwCA og kompakt JSON-format.

### Endra
- Mellomlagrar små offline-artslister (< 100 KB) direkte i Service Worker og varmar opp dei større listene i bakgrunnen utan å blokkera installasjon, slik at alle 10 artsgrupper fungerer med raskt lokalt artssøk i felt utan mobildekning.

## [0.8.0] - 2026-12-14
### Lagt til
- Støtte for alle manglande artsgrupper frå Artsobservasjoner: Amfibium og reptil, Fisk, Virvellause dyr, Karplantar, Sopp, Mosar, Lav og Algar (alle 10 AO-artsgrupper er no tilgjengelege i Kryss).
- Verdilister for aktivitetar, stadium/alder, kjønn, einingar og metodar for alle nye artsgrupper (mellomlagra i Service Worker for offline-bruk), med full bokmål- og nynorskomsetjing.
- Direkte «Registrer»-knapp i feltvisinga for artsgrupper utan aktivitetar (karplantar, sopp, mosar, lav og algar) og hurtigknappar for kjønna tvikjønna og arbeidar der dei finst.

### Endra
- Hurtigknapp-oppsettet i Innstillingar viser berre artsgrupper som har aktivitetar, med rader som bryt pent på mobilskjerm.
- Kartbanneret for private lokalitetar viser no rett ikon og namn for den aktive artsgruppa.
- Oppdatert synkroniseringsverktøyet (`tools/sync_species_group_lists.py`) til å bruka `mobil.artsobservasjoner.no` og støtta lokal JSON-innlesing.

## [0.7.3] - 2026-12-14
### Endra
- Oppdatert fuglelista til offisiell Norgesliste pr. 31.12.2025 (AviList v2025), med nye artar (`portugiserlire`, `møllparula`, `marskspurv`), nye underartar (`N. p. islandicus`, `P. o. murinus`), oppdaterte norske namn (`langnebbsvømmesnipe`, `spisstjertsnipe`, `piggstjertseiler`, `småhegre`, `ferskenamorpapitt`, `langstjertfink`) og fjerning av artar som ikkje står på Norgeslista 2025.
- Halde fuglesøket strengt til Norgeslista både i appen og på tenaren, utan eksternt oppslag som kan henta inn artar utanfor Norgeslista.

## [0.7.2] - 2026-12-14
### Retta
- Retta artssøket mot ekstern teneste slik at søk etter fugl (eller andre artsgrupper) ikkje lenger viser artar frå andre artsgrupper (t.d. plantar, insekt, fisk og pattedyr) eller ikkje-norske artar utanfor Norgeslista. Artsobservasjonar sitt eige gruppefiltrerte søk blir no brukt først, og Artskart2-reserven filtrerer strengt på rett artsgruppe, norsk førekomst (`ExistsInCountry`) og arts-/underartsnivå.
- Tømer gammal lokal artssøk-cache éin gong ved oppstart slik at tidlegare mellomlagra feiltreff forsvinn automatisk frå eininga.

## [0.7.1] - 2026-12-13
### Retta
- Lagra alle relevante AO-detaljar på Fellestur-serveren, mellom anna skjulingsdato, prosjekt, merknader og sjeldanheitsvarsel, slik at skjulte funn ikkje blir synlege att etter synkronisering.
- Sperra fotoval, utklippstavle, dra-og-slepp og fotoredigering medan Fellestur er aktiv, med gråa knappar og forklarande melding.

## [0.7.0] - 2026-12-13
### Lagt til
- Interaktiv omvising med spotlight-overlegg på hovudsida (7 steg: modus og toppmeny, lokalitet og kart, artssøk og stemme, antal og detaljar, alder og kjønn, aktivitet og medobservatørar, sending/fellestur/meny) med Førre-, Neste- og Hopp over-knapp og stegteljar (1/7). Ho er skriven i ren JS/CSS utan eksterne avhengigheiter og fungerer offline.
- Omvisinga opnar automatisk berre ved første besøk (`kryss_onboarding_done` i `localStorage`), og kan startast på nytt frå Meny → «Start omvising».
- Omvisinga held det opplyste elementet og tekstboksen synlege på mobilskjerm (scrollar automatisk og vel plassering over/under), og følgjer tastatur (piltastar, Escape) og `prefers-reduced-motion`.

### Endra
- Fjerna dødt CSS frå den gamle éin-stegs-coachmarken (`.coachmark-*`); stilane for omvisinga ligg no i `7-page-specific.css` (`.kt-*`).

## [0.6.4] - 2026-12-13
### Retta
- Nullstiller no aktivt valt privat lokalitet (`placeId > 0`) i minikartet, tømer lokalitetsfeltet i UI, fjernar markør/polygon og lagrar oppdatert tilstand straks dersom lokaliteten blir sletta på AO (utan å røra ålmenne lokalitetar eller usende lokalitetar med `placeId < 0`).

## [0.6.3] - 2026-12-13
### Retta
- Samordna synkronisering og opprydding av sletta private lokalitetar mellom fullskjermkartet (`map.js`) og minikartet (`felt-layout.js` / `location.js`): sletta lokalitetar (`id > 0`) blir no fjerna frå både `localStorage`, IndexedDB (`offline_locations`) og minne-cache, og minikartet tømer og teiknar opp laga på nytt straks (òg ved tilbake-navigering og fane-aktivering).

## [0.6.2] - 2026-12-13
### Retta
- Synkroniserer no `ao_private_sites` ved kvar sideøkt og fjernar sletta AO-lokalitetar (`id > 0`) straks frå cache, kartlag og lokalitetslister, medan usende lokalitetar (`id < 0` med `newSiteInfo`) blir tekne vare på.
- Gjort uthenting av private lokalitetar frå AO3 (`/core/Sites/ByUser`) robust mot manglande toppnivå-koordinatar ved å falla tilbake til `geometry` og hoppa over ufullstendige rader utan å feila heile svaret.
- Teiknar opp kart og lokalitetslister på nytt straks etter synkronisering eller når `createdSites` blir oppdatert etter sending.

## [0.6.1] - 2026-12-13
### Retta
- Retta lenka til tidlegare sende funn på AO3 frå `/sightings/<id>` til `/sighting/<id>` (eintal) slik at lenka opnar rett side på `mobil.artsobservasjoner.no`.

## [0.6.0] - 2026-12-13
### Endra
- Flytta oppretting av nye private lokalitetar over til **AO3-først**: lokaliteten blir lagra lokalt og sendt direkte med `siteId: 0` og `newSiteInfo` i første observasjon, og den nye `siteId`-en blir gjenbrukt på resten av observasjonane i same batch utan duplikat. `/api/ao-create-site` mot AO2 blir berre brukt som reserve når brukaren berre har AO2-økt.
- Lagt til oppslag mot AO3 `/core/Place/Name` for automatiske stadnamnforslag når ny lokalitet blir oppretta.
- Oppdatert lokalitetssøk (`autocomplete`) til å sjekka AO3-lokalitetar først før AO2.

## [0.5.0] - 2026-12-13
### Endra
- Snudd innlogging med e-post (`/api/ao-login`), sending/publisering (`/api/ao-import`, `/api/ao-import-stream`), meldingsvakt og arbeidsliste-overføring til **AO3-først** (med AO2 berre som reserve eller ved brukarnamn utan `@`).
- Flytta eigne lokalitetar i `/api/ao-sites` (inkludert GeoJSON-polygon i `hent_ao3_private_lokaliteter`), artssøk-fallback (Nortaxa/Artsdatabanken først) og `/api/ao-status` over til AO3-først.
- Lagt til støtte for å fanga og lagra roterte AO3-sesjonscookies (`refreshedAo3Cookies`).

## [0.4.9] - 2026-12-13
### Endra
- Gjort strekane på ikkje-valde polygon i minikartet tynnare, slik at det valde polygonet står tydelegare fram.
- Dobla pulseringsfarten på valde polygon i minikartet (`4,4 s` → `2,2 s`).

## [0.4.8] - 2026-12-13
### Endra
- Lagt til ein mjuk gradient frå toppen og halvvegs ned bak vipe-logoen på hjelpesida i mørk modus for å få betre fram fuglen.
- Fjerna «vinkelpila» (`↵`) på `Neste/Lat att`-knappen på skjermtastaturet.

## [0.4.7] - 2026-12-13
### Endra
- Flytta «Attende»-knappen i det store kartet til like under «Offline-område»-knappen slik at han ligg lett tilgjengeleg i tommelsona.

## [0.4.6] - 2026-12-13
### Retta
- Speglvendt zoom- og GPS-knappane i minikartet i venstrehandsmodus slik at dei speglar høgrehandsmodus heilt.
- Flytta `cookies`-parameteren frå enkeltførespurnader til `httpx.Client(cookies=...)` i AO-importen for å unngå `DeprecationWarning` i `httpx` 0.28.
### Endra
- Speglvendt botnrada i venstrehandsmodus slik at knappane ligg i motsett rekkjefølgje (Meny, Fellestur, Liste/Send, Registrer).

## [0.4.5] - 2026-12-13
### Retta
- Sørga for at artsnamn alltid vert viste på nynorsk i grensesnittet når appen er i nynorskmodus — også i sjeldenheitsfeiring, observasjonsliste, sortering, fellestur, AO-direktevisning og tidlegare lagra funn — medan kanoniske bokmålsnamn framleis blir brukte ved eksport til Artsobservasjoner.
- Fylt ut manglande nynorske artsnamn og retta bokmålsrester på `ub.`- og familiegrupper i den lokale artslista, pluss omsett heile «Mine fugleartar»-sida til nynorsk med nynorske fuglenamn.
- Retta alle nynorske førekomstar av «hos» til «hjå» i ordlista og hjelpesida.
### Endra
- Fjerna språkveljaren frå topplinja og toppmenyen og flytt han inn i «Innstillingar» (med tilpassa ikonoversikt på hjelpesida).

## [0.4.4] - 2026-12-13
### Endra
- Frilagt vipe-logoen på hjelpesida i mørk modus utan kvit bakgrunnsramme, med reinsa kantar mot mørk bakgrunn og ein mjuk glød bak logoen for naturleg overgang.

## [0.4.3] - 2026-12-13
### Lagt til
- Innloggingsstatus i topplinja på hovudsida: «Logg inn»-lenkje til AO-konto når du er avlogga, og ein liten grøn sirkel med dei to fyrste bokstavane i brukarnamnet når du er innlogga.
### Retta
- Lenkja frå innloggingsmeldinga i «Tidlegare sende» går no til innloggingssida (`AO-konto`) i staden for `Innstillingar`, saman med oppdaterte tilvisingar i feilmeldingar.
- Hjelpesida brukar no same ikonsett og GUI-knappar som sjølve appen (inkludert nøytrale tasteknappar, 9 px modus-/nettverkskapsel, `Detaljar`-ikon og `✏️` for besøkstid), og rett plassering på minikartet.
### Endra
- Vipe-logoen på hjelpesida er flytta litt mot venstre for betre visuell balanse.

## [0.4.2] - 2026-12-13
### Retta
- Fiksa kontrast på knappemarkørar (`ua.`, tal, kjønn og alder) i lyst tema, linjebrot i kom-i-gang-stega og farge på «Etterreg.» i hjelpesida.
- Oppretta samsvar mellom hjelpeteksten for ny lokalitet og den faktiske utforminga på minikartet og fullskjermkartet, og rydda opp i språkblanding og manglande punkt i nynorskutgåva.
### Endra
- Bytt toppbiletet på hjelpesida til den farga vipe-logoen, viste berre den einskaplege modus- og nettverkskapselen (`Felt ⇄ | Hybrid`), og oppdaterte skildringa av private lokalitetar.

## [0.4.1] - 2026-12-13
### Retta
- Fiksa `ResizeObserver`-løkke ved å utsetja layout-oppdateringar for aldersrullefelt, rullehint og nyheitsplakat til `requestAnimationFrame`.

## [0.4.0] - 2026-12-13
### Lagt til
- Støtte for nye Artsobservasjoner (AO3) som hovudkjelde for tidlegare sende funn (henting, redigering, sletting, fjerning av seg sjølv, biletopplasting og upublisert-varsel), innboks og varsel, artstal og artsliste, prosjektveljar, sjeldenheitsvarsel, observatørsøk og private lokalitetar — med AO2 som automatisk reserve.
### Endra
- Innlogging på profilsida tek vare på AO3-økt også når berre AO3 er tilgjengeleg, slik at AO-funksjonane i appen held fram med å verka utan AO2.

## [0.3.17] - 2026-12-12
### Retta
- Tilpassa `Content-Security-Policy` og `X-Frame-Options` i førehandsvisinga i AI Studio slik at appen kan visast i ramma der, medan produksjon framleis stengjer innramming heilt.

## [0.3.16] - 2026-12-12
### Retta
- Sikra delingsdialogen, fellesturloggen, områdevalet, AO-innboksen og «Tidlegare sendt»-lista mot injeksjon av HTML/skript og ugyldige eksternlenkjer.
- Stengt for at Service Worker og proxyar/nettlesarar mellomlagrar administrative sider og utløpsstyrte delingslenkjer.
- Lagt til strengare validering av `Host`-header, proxy-IP-ar, e-postvarsel (`Reply-To`), stisøk, koordinatgrenser og tilbakemeldingar/admin-malane på serveren.

## [0.3.15] - 2026-12-12
### Endra
- Fjerna klartekstlagring av AO-passord (`ao_password`) i `localStorage`, og slettar eventuelle gamle passord ved oppstart. Direkte sending brukar lagra sesjonstokens (`ao_tokens`).
- Kravd gyldig AO-sesjon som høyrer til brukarnamnet på `/api/medobs-load` og `/api/medobs-save`.
- Låst `chart.js` på admin-statistikksida til fast versjon med SRI `integrity`-hash.

## [0.3.14] - 2026-12-12
### Endra
- Stramma inn tryggingsheadere (`CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `HSTS`) og avgrensa CORS til eige opphav i staden for ope wildcard.
- Lagt til rate-limit på tunge skrive- og proxy-endepunkt og global socket-timeout, og gjort `device_id`-cookien `HttpOnly`.
- Køyrer Docker-containeren som uprivilegert brukar (`kryss`) i staden for `root`.
### Retta
- Skjult rå interne feilmeldingar bak trygge standardmeldingar mot klienten.

## [0.3.13] - 2026-12-12
### Retta
- Fiksa at hoppet tilbake frå GPS-posisjon til vald lokalitet no flyg like mjukt som hoppet bort til GPS, òg for polygonlokalitetar, utan brå omteikning eller avbrot frå sein GPS-oppdatering.

## [0.3.12] - 2026-12-12
### Endra
- Storekartet beheld no sentreringa og zoomnivået frå minikartet når du går inn i det, og panorerer ikkje lenger automatisk bort til GPS-posisjonen. Du kan framleis trykkja på GPS-knappen for å sentrera på eigen posisjon.

## [0.3.11] - 2026-12-12
### Retta
- Fiksa at eigne private lokalitetar no blir lasta og viste direkte i minikartet frå oppstart, utan at du treng å opna hovudkartet fyrst.

## [0.3.10] - 2026-12-12
### Endra
- Forsterka pulseringa litt på valde polygonlokalitetar i minikartet med tydelegare fyll, kant og diffus ytre glød.

## [0.3.9] - 2026-12-12
### Endra
- Sakka ned pulseringa på valde lokalitetar i minikartet for ei rolegare rørsle.

## [0.3.8] - 2026-12-12
### Endra
- Gjort pulseringsringen ut frå valde punkt mørkare (særleg for gule lokalitetar) med mjuk og diffus overgang mellom mørkt og lyst, og fjerna ytterkant/skugge i annan farge rundt sjølve prikken.

## [0.3.7] - 2026-12-12
### Endra
- Dempa pulseringa på valde lokalitetar i minikartet (særleg grøne, men òg gule) og gjort overgangen mellom mørkt og lyst mjukare og meir diffus.

## [0.3.6] - 2026-12-12
### Endra
- Oppdatert logoen øvst på hjelpesida med ny Kryss-logo.

## [0.3.5] - 2026-12-12
### Endra
- Forsterka pulseringa på valde punkt- og radiuslokalitetar i minikartet (særleg gule private lokalitetar) med tydelegare sonar-ringar, kontrastkant, pustande senterprikk og eigen ytre glød rundt radiussirkelen.

## [0.3.4] - 2026-12-12
### Endra
- Midtstilt lokalitetsnamnet øvst i minikartet inni eit avrunda rektangel med vanleg skrift utan omriss.

## [0.3.3] - 2026-12-12
### Lagt til
- Høve til å trykkja ein stad inni eit ord i artssøket for å plassera markøren og setja inn eller sletta bokstavar akkurat der.
- iOS-inspirert finplassering av markør med forstørringslupe over artssøket når du held og dreg over teksten (eller held inne mellomromstasten).

### Endra
- «Kopier for AO3» heiter no «Kopier & opne AO3-import» og opnar AO3 si importside automatisk etter kopiering.

## [0.3.2] - 2026-12-12
### Endra
- Endra knappen «Publiser til AO» til «Publiser på AO».

### Retta
- Samla dato og klokkeslett på éi kompakt rad i etterregistrering og fjerna stive minstehøgder på minikartet, slik at kartet held seg godt synleg også på mindre mobilskjermar (t.d. Galaxy S25).

## [0.3.1] - 2026-12-12
### Retta
- Oppdatert nedetidsbanneret og innloggings-/sendingsmeldingane slik at dei tydeleg viser at vanlege funn framleis kan sendast direkte via AO3 når gamle AO (AO2) er nede, og at det berre er spesifikke detaljar merkte «AO2» som må venta.

## [0.3.0] - 2026-12-12
### Lagt til
- Direkte innsending brukar no AO3 (`mobil.artsobservasjoner.no`) som standard når lokaliteten har valt ID og funna ikkje brukar AO2-spesifikke felt, med full støtte for bilete, medobservatørar, prosjekt, «skjul funn til dato» og nøyaktig `siteId` utan namneforveksling eller duplikat.
- Tydelege «AO2»-merke med trykkbar «?»-knapp ved felt og val som ikkje er støtta direkte i AO3 («Interessant kommentar», «Ikkje spontan», «Andrehandsopplysning», «Ukjent antal» og kombinasjonen av offentleg og privat merknad samtidig).
- Ny «Kopier for AO3»-knapp ved eksport og støtte for «Prosjekt»-kolonner i AO3-eksportmalen.

### Endra
- Funn som brukar felt merkte med «AO2» blir automatisk ruta via AO2 når AO2 er tilgjengeleg; om AO2 er nede, varslar appen tydeleg kva felt som ikkje blir overførte før eventuelt AO3-reserveforsøk.
- Standard kopiering og CSV-eksport held fram i AO2-format som før, medan AO3-formatet er tilgjengeleg ved behov.

## [0.2.0] - 2026-12-11
### Lagt til
- Første release av Kryss (`0.2.0`) med støtte for 2 artsgrupper (fugl og pattedyr).
- Tommelmodus med eige norsk tastatur, fullskjerm-minikart, offline-kart, lokal taleattkjenning, deling av lister og fellestur.
