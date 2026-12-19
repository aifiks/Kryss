"""Einheitstestar for tools/bump_version.py."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tools.bump_version import apply_bump, check_sync, compute_next_version, main


def _lag_minirepo(root: Path, version: str = "0.24.1", cache_num: int = 459) -> None:
    (root / "package.json").write_text(
        json.dumps({"name": "kryss", "version": version}, indent=2) + "\n",
        encoding="utf-8",
    )
    js_dir = root / "public" / "js"
    data_dir = root / "public" / "data"
    js_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)

    (js_dir / "version.js").write_text(
        f"export const VERSION = '{version}';\nexport const APP_VERSION = VERSION;\n",
        encoding="utf-8",
    )
    (js_dir / "offline-db.js").write_text(
        f"export const SERVICE_WORKER_URL = '/sw.js?v={version}';\n",
        encoding="utf-8",
    )
    (js_dir / "i18n.js").write_text(
        f"import nb from './i18n/nb.js?v={version}';\nimport nn from './i18n/nn.js?v={version}';\n",
        encoding="utf-8",
    )
    (root / "public" / "style.css").write_text(
        f"@import url('css/1-tokens.css?v={version}');\n@import url('css/8-felt-layout.css?v={version}');\n",
        encoding="utf-8",
    )
    (root / "public" / "index.html").write_text(
        f'<link rel="stylesheet" href="style.css?v={version}" />\n'
        f'<script src="/js/theme.js?v={version}"></script>\n'
        f'<script type="module" src="/js/main.js?v={version}"></script>\n'
        f'<script type="module" src="/js/force-update.js?v={version}"></script>\n'
        f"<script>const VERSION = '{version}';</script>\n"
        f"<script>const VERSION = '{version}';</script>\n",
        encoding="utf-8",
    )
    (root / "public" / "arter.html").write_text(
        f'<link rel="stylesheet" href="style.css?v={version}" />\n'
        f'<script src="/js/theme.js?v={version}"></script>\n'
        f'Versjon <span id="version">{version}</span>\n'
        f'<script type="module" src="/js/arter.js?v={version}"></script>\n'
        f'<script type="module" src="/js/force-update.js?v={version}"></script>\n',
        encoding="utf-8",
    )
    (root / "public" / "map.html").write_text(
        f'<script type="module" src="/js/map.js?v={version}"></script>\n',
        encoding="utf-8",
    )
    (root / "public" / "sw.js").write_text(
        f"const CACHE_NAME = 'kryss-v{cache_num}';\n",
        encoding="utf-8",
    )
    (data_dir / "stor.json").write_text(
        f'{{"ikke_ror": "?v={version}"}}\n',
        encoding="utf-8",
    )
    unit_dir = root / "tests" / "unit"
    unit_dir.mkdir(parents=True, exist_ok=True)
    (unit_dir / "eksempel.test.js").write_text(
        f"vi.mock('../../public/js/api.js?v={version}', () => ({{}}));\n",
        encoding="utf-8",
    )
    (unit_dir / "versioning.test.js").write_text(
        f"expect(doc).not.toContain('?v={version}');\n",
        encoding="utf-8",
    )
    (root / "CHANGELOG.md").write_text(
        f"# Endringslogg – Kryss\n\n## [{version}] - 2026-12-18\n### Retta\n- Førre retting.\n",
        encoding="utf-8",
    )
    (root / "public" / "changelog.html").write_text(
        "<body>\n"
        '        <div class="version">\n'
        '          <div class="version-header">\n'
        f'            <span class="version-number">{version}</span>\n'
        '            <span class="version-date">2026-12-18</span>\n'
        "          </div>\n"
        "        </div>\n"
        "</body>\n",
        encoding="utf-8",
    )


def test_compute_next_version_sperrar_major() -> None:
    assert compute_next_version("0.24.1", "patch") == "0.24.2"
    assert compute_next_version("0.24.1", "minor") == "0.25.0"
    assert compute_next_version("0.24.1", "0.30.0") == "0.30.0"

    with pytest.raises(ValueError):
        compute_next_version("0.24.1", "major")
    with pytest.raises(ValueError):
        compute_next_version("0.24.1", "1.0.0")


def test_apply_bump_oppdaterer_alle_filer_sw_og_endringslogg(tmp_path: Path) -> None:
    _lag_minirepo(tmp_path)

    res = apply_bump(
        tmp_path,
        "patch",
        date_str="2026-12-19",
        fixed=["**Tastatur:** Fiksa `<input>` & fokus."],
    )

    assert res["old_version"] == "0.24.1"
    assert res["new_version"] == "0.24.2"
    assert res["sw_cache_change"] == "kryss-v459 → kryss-v460"
    assert check_sync(tmp_path) == []

    # Ikkje rør public/data/ eller versioning.test.js, men oppdater tests/unit/*.test.js
    assert (tmp_path / "public" / "data" / "stor.json").read_text(encoding="utf-8") == '{"ikke_ror": "?v=0.24.1"}\n'
    assert "api.js?v=0.24.2" in (tmp_path / "tests" / "unit" / "eksempel.test.js").read_text(encoding="utf-8")
    assert "0.24.1" in (tmp_path / "tests" / "unit" / "versioning.test.js").read_text(encoding="utf-8")
    assert "kryss-v460" in (tmp_path / "public" / "sw.js").read_text(encoding="utf-8")

    md = (tmp_path / "CHANGELOG.md").read_text(encoding="utf-8")
    assert md.startswith("# Endringslogg – Kryss\n\n## [0.24.2] - 2026-12-19\n### Retta\n- **Tastatur:** Fiksa `<input>` & fokus.")

    html_log = (tmp_path / "public" / "changelog.html").read_text(encoding="utf-8")
    assert "<li><strong>Tastatur:</strong> Fiksa <code>&lt;input&gt;</code> &amp; fokus.</li>" in html_log


def test_dry_run_og_no_sw(tmp_path: Path) -> None:
    _lag_minirepo(tmp_path)

    res = apply_bump(tmp_path, "minor", bump_sw=False, dry_run=True)
    assert res["new_version"] == "0.25.0"
    assert res["sw_cache_change"] is None
    # Ingen filer skal vera skrivne ved dry-run
    assert json.loads((tmp_path / "package.json").read_text(encoding="utf-8"))["version"] == "0.24.1"
    assert "kryss-v459" in (tmp_path / "public" / "sw.js").read_text(encoding="utf-8")


def test_check_finn_avvik_og_samt_atvarsel(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    _lag_minirepo(tmp_path)
    assert main(["--root", str(tmp_path), "--check"]) == 0

    (tmp_path / "public" / "js" / "version.js").write_text(
        "export const VERSION = '0.24.0';\n",
        encoding="utf-8",
    )
    assert main(["--root", str(tmp_path), "--check"]) == 1
    assert "version.js" in capsys.readouterr().err

    _lag_minirepo(tmp_path)
    (tmp_path / "public" / "style.css").write_text(
        "@import url('css/1-tokens.css?v=v1.59.4');\n@import url('css/8-felt-layout.css?v=0.24.1');\n",
        encoding="utf-8",
    )
    problems = check_sync(tmp_path)
    assert any("style.css" in p and "v1.59.4" in p for p in problems)

    _lag_minirepo(tmp_path)
    (tmp_path / "tests" / "unit" / "eksempel.test.js").write_text(
        "vi.mock('../../public/js/api.js?v=0.24.0', () => ({}));\n",
        encoding="utf-8",
    )
    problems = check_sync(tmp_path)
    assert any("eksempel.test.js" in p and "0.24.0" in p for p in problems)

    _lag_minirepo(tmp_path)
    res = apply_bump(tmp_path, "patch", added=["Lagt til kart samt liste."])
    assert any("samt" in w for w in res["warnings"])
