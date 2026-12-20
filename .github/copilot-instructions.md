# GitHub Copilot

Instruksjonane for dette repoet ligg i **[`AGENTS.md`](../AGENTS.md)**.
Les den først, og deretter `CLAUDE.md` for arkitekturen og `CONTRIBUTING.md`
for oppsett og testing.

Kort oppsummert: **nynorsk (med a-infinitiv) og pronomenet «me»** i kodekommentarar,
commit-meldingar, dokumentasjon, `CHANGELOG.md`, `public/changelog.html` og
nynorsk UI-tekst (kanoniske arts- og feltverdiar mot AO blir verande bokmål),
minst mogleg diff, inga `Co-Authored-By`, automatisk Semantic Versioning (`0.1.0`+)
og oppdatering av `CHANGELOG.md` ved kodeendringar (aldri auk `MAJOR` automatisk),
ingen deploy utan godkjenning, og ingen verktøyartefaktar (`.pytest_cache/`,
`.aistudio/`, `.cursor/`) i commits.
