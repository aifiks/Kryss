# Instruksjonar for AI-agentar – Kryss (`kryss.ifix.no`)

Denne fila er inngangen for AI-kodeverktøy som les `AGENTS.md` frå rota —
Antigravity, Gemini CLI, Codex, Cursor, Jules, Copilot-agentar, Aider og andre.
Claude Code les `CLAUDE.md` direkte.

## Les desse to først

1. **`CLAUDE.md`** — autoritativ skildring av arkitekturen i **Kryss** (forka frå
   `enkel-ao`): ruting i `server.py`, kvar backend-modul i `src/`, kvar
   frontend-modul i `public/js/`, offline-first/SW-caching, lokal
   taleattkjenning (`nb-whisper-base-ONNX`), miljøvariablar og
   versjoneringsrutinen. Les ho før du endrar kode, uansett kor liten endringa
   ser ut.
2. **`CONTRIBUTING.md`** — lokalt oppsett, dei tre testsuitane, konvensjonar og
   arbeidsflyt.

Det som står der, gjeld òg for deg. Denne fila gjentek berre det som
erfaringsmessig går gale når ein agent jobbar i repoet.

I tillegg ligg det ferdige arbeidsskildringar i `.agents/skills/` —
produkteigarvurdering, løysingsarkitekt, utvikling, teststrategi,
feature-livssyklus, ny artsgruppe og app-reklameplansje — samt i
`.agent/skills/` (`versjonering-og-endringslogg` og `kart-synkronisering`,
som krev at fullskjermkartet og minikartet alltid bruker same datakjelde og blir
oppdaterte samstundes). Les verktøyet ditt skills derfrå, bruker det dei
automatisk. Gjer det ikkje det, er dei verde å lesa som rein dokumentasjon av
korleis arbeidet er meint å gå.

**Denne fila skal ikkje bli nok ein kopi av `CLAUDE.md`.** Skal noko
arkitekturstoff endrast, endrast det i `CLAUDE.md`, og her står berre ein
peikar.

## Harde reglar

- **Nynorsk (med a-infinitiv) og pronomenet «me»** i kodekommentarar,
  commit-meldingar, dokumentasjon, `CHANGELOG.md`, `public/changelog.html` og
  nynorsk UI-tekst (`nn.js`). (Unntak: kanoniske arts- og feltverdiar som må
  sendast som bokmål mot Artsobservasjoner.no).
- **Ingen `Co-Authored-By`** i commit-meldingar.
- **Hald diffen så liten som oppgåva tillèt.** Éi oppgåve løyser éin ting. Ikkje
  rør filer oppgåva ikkje handlar om.
- **Offline-first og tommelergonomi:** Kryss blir brukt einhands med tommel på
  mobil i felt (ofte utan mobildekning). Nye funksjonar må ikkje bryta
  offline-flyt, lokal kartcache, lokal taleattkjenning eller
  tommelplassering.
- **Lokal / staging-test før deploy til NAS:** Appen køyrer i Docker på
  Synology DS923+ NAS bak Cloudflare (`kryss.ifix.no`). Deploy til produksjon på
  NAS-en krev eksplisitt godkjenning frå eigaren.
- **Automatisk versjonering og endringslogg ved kvar kodeendring.** Følg
  Semantic Versioning (`MAJOR.MINOR.PATCH`, start på `0.1.0`) — sjå `GEMINI.md`
  og `.agent/rules/versjonering-og-endringslogg.md`. Å auka `MAJOR` (`0`) skal
  ALDRI skje automatisk. Ved kvar endring: vurder `MINOR` (ny artsgruppe eller
  større feltverktøy) vs. `PATCH` (feilretting, farge-/UI-justering eller
  artslisteoppdatering), oppdater `package.json`, `public/js/version.js` og
  synkroniserte HTML/SW-referansar (`CACHE_NAME` i `public/sw.js`), og legg
  inn ny oppføring på nynorsk (a-infinitiv) øvst i `CHANGELOG.md` og
  `public/changelog.html`.

## Dette skal aldri følgja med i ein commit

Verktøyet ditt lagar arbeidsfiler. Dei høyrer heime hjå deg, ikkje i appen:

- `.pytest_cache/`, `__pycache__/`, `.coverage`, `node_modules/`
- `.aistudio/`, `.cursor/`, `.gemini/`, `.codex/`, `.antigravity/` — planar,
  mellomnotat og «brain»-artefaktar frå eit AI-verktøy
- `tests/e2e_playwright/test-results/`, `playwright-report/`

Alt dette står i `.gitignore`. Bruker du `git add -A`, får du likevel med deg
ting som allereie er spora, eller som ein global gitignore skjuler for deg —
**sjå gjennom `git status` og `git diff --cached` før du commitar.**

## Ikkje rør desse

- **`.claude/`** — dei tre spora filene (`agents/test.md`,
  `skills/agent-software-developer/`, `skills/agent-solution-architect/`)
  er ein del av repoet og skildrar konvensjonane til appen. Resten av
  `.claude/` er lokal og ignorert. Har verktøyet ditt rydda bort dei spora
  filene lokalt, skal den slettinga **ikkje** commitast. Fekk du dei likevel
  med:

  ```bash
  git checkout main -- .claude/          # hent dei tilbake
  git update-index --skip-worktree .claude/agents/test.md \
      .claude/skills/agent-software-developer/SKILL.md \
      .claude/skills/agent-solution-architect/SKILL.md
  ```

  Den siste kommandoen gjer at git sluttar å sjå lokale endringar i filene, så
  dei ikkje snik seg inn i ein seinare commit. (`.gitignore` hjelper ikkje her —
  den gjeld berre filer som ikkje allereie er spora.)

- **Filrettar på skript.** `*.sh` i rota skal vera køyrbare (`100755`).
  Nokre verktøy og filoverføringar nullstiller dette til `100644`, og då feilar
  oppdateringsskripta på NAS-en med «permission denied». Sjekk med
  `git diff --summary` at det ikkje står `mode change` i diffen din.

## Eksterne API-ar — ver forsiktig

Appen snakkar med Artsobservasjoner.no, Artsdatabanken og OpenStreetMap
Nominatim. Dette er gratistenester me er gjester hjå.

- **Aldri lasttesting** mot dei ekte tenestene. Bruk lokal mock eller testdata.
- **Ikkje legg inn kall som skalerer med antal brukarar.** Eit kall per
  brukarøkt mot eit eksternt API er ikkje ein liten detalj — det er trafikken
  vår gonga med brukarmassen. Data som er like for alle brukarar skal hentast
  éin gong av ein cron-jobb eller eit verktøy i `tools/` (t.d.
  `tools/sync_species_group_lists.py` eller `tools/import_ao_locations.py`),
  ikkje av kvar klient.
- **Eksterne feil skal gi degradert svar** — status 200 med tom liste eller
  lokal kø, aldri ein 500. AO og Nominatim feilar jamleg, og appen skal
  overleva det utan dekning.
- **Ikkje skriv til filer i `public/data/` under køyring.** Dei er ein del av
  Docker-imaget og forsvinn ved neste rebuild.

## Før du avsluttar / opnar PR

I nye sky-VM-ar utan `.venv`, installér Python-avhengigheitene først:

```bash
python3 -m pip install -q -r requirements.txt -r requirements-dev.txt
python3 -m pytest --maxfail=3   # backend
npm test                        # vitest — MÅ køyrast frå repo-rota
```

`npm test` tyder vitest frå rota og Playwright inne i
`tests/e2e_playwright/`. Sjekk tilstanden på Playwright-suiten før endringa di
òg, slik at du skil eventuelle eksisterande avvik frå nye regresjonar.

Skildra tydeleg: **kva** er endra, **kvifor**, **korleis det er testa**, og
stadfest at versjonsnummer og `CHANGELOG.md` / `public/changelog.html` er
oppdaterte.