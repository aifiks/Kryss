# GitHub Copilot

Instruksjonene for dette repoet ligger i **[`AGENTS.md`](../AGENTS.md)**.
Les den først, og deretter `CLAUDE.md` for arkitekturen og `CONTRIBUTING.md`
for oppsett og testing.

Kort oppsummert: norsk bokmål i kode/kommentarer (nynorsk med a-infinitiv i `CHANGELOG.md` og `public/changelog.html`), minst mulig diff, ingen
`Co-Authored-By`, automatisk Semantic Versioning (`0.1.0`+) og oppdatering av `CHANGELOG.md` ved kodeendringer (aldri bump `MAJOR` automatisk), ingen deploy uten godkjenning, og ingen
verktøyartefakter (`.pytest_cache/`, `.aistudio/`, `.cursor/`) i commits.
