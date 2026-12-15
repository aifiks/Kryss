---
name: app-reklame-plansje
description: Lag Facebook/Instagram-reklameplansjar, karusellar og annonsetekstar for Kryss (kryss.ifix.no) og andre eigne appar. Bruk når brukaren ber om reklamebilete, annonsebilete, Facebook-annonse, plansje, karusell-annonse, marknadsføringsbilete, eigenreklame eller reklamecopy for Kryss. Byggjer på etablert mønster med ekte skjermbilete komponert inn i SVG/PNG-plansjar, korte nynorske bodskap (a-infinitiv) og personleg/lavmælt tone.
---

# App-reklameplansje – Kryss (`kryss.ifix.no`)

Lag reklamebilete og annonsetekst for **Kryss** (og andre sjølvhosta appar som *Olme Fuglar* og *Dekkontroll*) i ein gjenkjenneleg, rein og feltvennleg stil.

## Språk og stil
- All annonsetekst, plansjetekst, dokumentasjon og kommunikasjon skal førast på **nynorsk med a-infinitiv** og pronomenet **«me»** (eller «eg» når det er ein personleg innleggstekst frå Espen).

## Grunnprinsipp

Bruk alltid ekte skjermbilete frå den faktiske appen. Ikkje finn opp UI-mockups eller teikn falske skjermar. Ta skjermbilete av køyrande app i mobil viewport (`kryss.ifix.no`) eller bruk skjermbilete frå Espen sin eigen telefon. Sjekk visuelt at kart, ikon, lokalitetsfargar og anna asynkront innhald faktisk er lasta.

Hald tonen personleg, konkret og lavmælt. Dette skal høyrast ut som ein fuglekikkar og utviklar som viser fram noko praktisk han har laga til feltbruk, ikkje ei marknadsavdeling. Unngå å snakka ned Artsobservasjoner.no; presenter **Kryss** som eit raskt, offline-first feltverktøy oppå AO.

## Kryss: hovudvinkel og nøkkelfunksjonar

**Kryss** (vidareutvikla frå *enkel-ao*) skal seljast med eit tydeleg hovudbodskap først:

**Raskare veg inn i Artsobservasjoner — sjølv utan dekning**

**Kryss erstattar ikkje AO. Det er ein lynrask feltapp laga for einhands tommelbruk, offline-registrering og rett lokalitet.**

Denne grunntanken skal vera toppbodskap på hovudplansjar. Nye funksjonar byggjer under dette.

### Kjerneargument for Kryss i felt:
- **Einhands tommelbruk:** Innebygd tommeltastatur (for både høgre og venstre hand) og direkte registrering ved trykk på aktivitetskode — ingen systemtastatur som hoppar opp.
- **100 % offline-first:** Registrer observasjonar, last ned kartområde på førehand og bruk lokal taleattkjenning utan mobildekning i fjellet eller ved sjøen.
- **Taleattkjenning i felt:** Les inn art og antal med stemma (køyrer lokalt på mobilen utan sky og utan dekning).
- **Fleire artsgrupper:** Logg både fugl og andre artsgrupper i same enkle flyt, og eksporter eller send rett til Artsobservasjoner.no når du er tilbake i dekning.
- **Rett lokalitet utan gjetting:** GPS og tydeleg fargekoda kart viser skilnaden på felleslokalitetar, private lokalitetar og eigen GPS-posisjon.
- **Bilete og deling undervegs:** Legg ved bilete på observasjonen og del ei foreløpig turførebels-lenkje med fuglevener før alt er publisert i AO.

Gode, korte reklamepoeng:
- «Einhands tommelbruk i felt» + «Innebygd tastatur og registrering med eitt trykk.»
- «Fungerer heilt utan dekning» + «Offline kart, lokal lagring og taleattkjenning rett på mobilen.»
- «Snakk inn observasjonane» + «Rask stemmeregistrering når hendene er kalde eller på kikkerten.»
- «Rett lokalitet med eitt blikk» + «Fargekoda kart skil felleslokalitet, privat lokalitet og GPS.»
- «Del funn med vener undervegs» + «Send ei statuslenkje frå turen før alt er publisert i AO.»

## Etablerte filer og referansar

Tidlegare reklameutkast og assets (frå `enkel-ao`-grunnlaget) ligg i:
- `docs/facebook-reklame-assets/`
- `docs/facebook-reklame-assets/screens/`

Legg nye reklamefiler for Kryss i `docs/facebook-reklame-assets/` (t.d. `kryss-plansje-2026.svg` / `.png`). Bruk `screens/` for rå skjermbilete. Reklamefiler skal ikkje liggja i `public/` eller bli deploya til produksjon.

## Arbeidsflyt

1. Avklar kor reklamen skal postast (t.d. lokal BirdLife-gruppe, fuglefora eller eigen profil) og om det skal vera éi plansje eller ein karusell. Dersom posten skal i AO-relaterte fora, bruk ekstra audmjuk tone.
2. Skaff ekte mobilskjermbilete av funksjonane som støttar bodskapen best:
   - hovudskjermen i feltmodus med tommeltastatur, aktivitetsknappar og fargekoda kart
   - observasjonsliste med fleire artar/artsgrupper frå same tur
   - taleattkjenning eller offline-kart i bruk
   - delingsflyt eller bilete på observasjon
3. Bygg SVG-plansje/karusell med rein, moderne feltstil.
4. Rendre til PNG med `rsvg-convert -o utfil.png infil.svg`.
5. Skriv annonsetekst på nynorsk (a-infinitiv) i ei `-tekst.md`-fil ved sida av PNG/SVG.
6. Vis PNG-en til brukaren for visuell godkjenning før oppgåva blir avslutta.

## Visuell stil

Format: `1080x1350` for Facebook/Instagram-portrett, eller fleire `1080x1350`-bilete for karusell.

Kryss-palett (varm, moderne natur- og feltprofil):
- Bakgrunn: Djup skoggrøn til mørk skifer (`#143326 -> #1b4332 -> #1e293b`) eller lys varm stein (`#f6f7f5 -> #eaece8`)
- Aksent/CTA: Varm rav/gull (`#facc15` på mørk bakgrunn) eller djup skoggrøn (`#1b5e20` på lys bakgrunn)
- Panel: Mjuk varm kvit (`#ffffff` / `#f8faf8`) utan harde 1px svarte rammer

Bruk éi tydeleg hovudoverskrift, korte poeng og ekte appskjerm. Ikkje spre same bodskap over mange boksar; kvar tekstflate skal seia noko nytt.

Skjermbilete-rammer:
- Bruk synleg, slank og avrunda aksentramme (ca. 4–5 px, `rx="24"`).
- Ikkje lag fysisk telefonbezel med notch/knappar.
- Match sideforholdet til ramma med det faktiske pikselforholdet til skjermbiletet.
- Bruk `preserveAspectRatio="xMidYMin meet"` på `<image>`.
- Botnjuster fleire skjermbilete mot kvarandre.
- Beskjer små screenshots dersom dei viser scrollbar eller nettlesarkantar ved å justera `<image>` inni `clipPath`.

For karusell:
- Bilete 1: Hovudløftet — «Raskare veg inn i Artsobservasjoner — òg utan dekning», med stor hovudskjerm.
- Bilete 2: Tommelergonomi og taleattkjenning i felt.
- Bilete 3: Offline kart, lokalitetsfargar og deling av turførebels status før innsending til AO.

## Tekststil

Skriv tydeleg nynorsk med a-infinitiv. Hald plansjetekst ekstremt kort (maks 5–8 ord per punkt). Skriv sjølve forklaringa i innleggsteksten, ikkje på biletet.

Eksempel på kort Facebook-post (3–5 linjer i eg-stemme):

```text
Eg har laga ein eigen feltapp for Artsobservasjoner – Kryss (kryss.ifix.no):
Bygd for einhands tommelbruk ute i felt, med innebygd tastatur, offline kart og lokal taleattkjenning som verkar sjølv utan mobildekning.

Veldig kjekt på lengre turar der du vil logga fortløpande med éi hand – og senda alt samla til AO etterpå.
```

Ta med tillitsspråk når AO-innlogging blir nemnd:
- Innlogging er valfri.
- Appen fungerer heilt utan innlogging (med CSV-eksport til AO).
- Innloggingsdata blir ikkje lagra på serveren.

PWA-fotlinje kan brukast når det passar:

> Kryss er ein PWA-nettapp (kryss.ifix.no). Du treng ikkje appbutikk — legg han berre til på heimeskjermen på mobilen, så fungerer han som ein vanleg app, også utan nett.

## Kjelde og kontekst

Dersom ei plansje viser lokalitets- eller artsdata henta frå Artsobservasjoner.no, legg inn diskret kjeldeangiving, til dømes «Byggjer på data frå Artsobservasjoner.no», sentrert over CTA-knappen.

Dersom annonsa samanliknar med AO, gjer det med respektfull framing:
«Artsobservasjoner.no er gull verdt, men mobilflyten ute i felt kan vera tung. Kryss gjer sjølve feltregistreringa raskare når du står ute med kikkerten.»

## Sjekkliste

- Skjermbilete er ekte frå `kryss.ifix.no` og visuelt kontrollerte.
- Tekst på plansje og i innlegg er på nynorsk med a-infinitiv.
- Sideforhold og rammer gir ingen synleg zoom eller kutt.
- Fleire skjermbilete er botnjusterte.
- PNG er rendra og vist til brukaren for godkjenning.
- Annonsetekst ligg i eiga `-tekst.md`-fil ved sida av plansja.
- Tone er tilpassa staden posten skal delast.