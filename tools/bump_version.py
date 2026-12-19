#!/usr/bin/env python3
"""Automatisk versjonering og endringslogg-synkronisering for Kryss.

Oppdaterer Semantic Versioning (`MAJOR.MINOR.PATCH`) på tvers av `package.json`,
`public/js/version.js`, HTML/CSS/JS-referansar med `?v=X.Y.Z`, `CACHE_NAME` i
`public/sw.js`, og kan òg leggja inn ny oppføring øvst i `CHANGELOG.md` og
`public/changelog.html`.

Eksempel:
    python3 tools/bump_version.py patch --dry-run
    python3 tools/bump_version.py patch --fixed "Tastatur ved talesøk: ..."
    python3 tools/bump_version.py minor --added "Ny artsgruppe: ..."
    python3 tools/bump_version.py --check
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import re
import sys
from pathlib import Path
from typing import Iterable

SEMVER_RE = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
VERSION_JS_RE = re.compile(r"(export\s+const\s+VERSION\s*=\s*['\"])([^'\"]+)(['\"])")
SW_CACHE_RE = re.compile(r"(const\s+CACHE_NAME\s*=\s*['\"])([a-zA-Z0-9_-]+?-v)(\d+)(['\"])")
INLINE_VERSION_RE = re.compile(r"(const\s+VERSION\s*=\s*['\"])([^'\"]+)(['\"])")
SPAN_VERSION_RE = re.compile(r"(<span\s+id=[\"']version[\"']>)([^<]+)(</span>)")
CHANGELOG_MD_HEADER_RE = re.compile(r"^## \[([^\]]+)\]", re.MULTILINE)
CHANGELOG_HTML_VERSION_RE = re.compile(r'<span class="version-number">([^<]+)</span>')
CHANGELOG_HTML_FIRST_BLOCK_RE = re.compile(r'([ \t]*<div class="version">)')
SAMT_WARNING_RE = re.compile(r"(?<!jamt og )\bsamt\b", re.IGNORECASE)
PUBLIC_TEXT_EXTS = {".js", ".mjs", ".cjs", ".html", ".css", ".json", ".txt", ".svg", ".xml"}
LOCAL_QV_RE = re.compile(
    r"""((?:\.\.?/|/js/|/style\.css|(?<![/\w-])style\.css|(?<![/\w-])css/|/sw\.js)[^\s"'`<>()]*?\?v=)([^\s"'`<>);&,#]+)"""
)
TEST_PUBLIC_QV_RE = re.compile(
    r"""(\.\.?/(?:\.\./)*public/[^\s"'`<>()]*?\?v=)([^\s"'`<>);&,#]+)"""
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def parse_semver(version: str) -> tuple[int, int, int]:
    match = SEMVER_RE.fullmatch(version.strip())
    if not match:
        raise ValueError(f"Ugyldig versjonsnummer «{version}». Bruk formatet MAJOR.MINOR.PATCH.")
    return int(match.group(1)), int(match.group(2)), int(match.group(3))


def compute_next_version(current: str, target: str) -> str:
    major, minor, patch = parse_semver(current)
    if target == "patch":
        return f"{major}.{minor}.{patch + 1}"
    if target == "minor":
        return f"{major}.{minor + 1}.0"
    if target == "major":
        raise ValueError(
            "Å auka MAJOR er sperra i Kryss. Oppgi eksplisitt versjonsnummer berre når eigaren har godkjent det."
        )
    new_major, _, _ = parse_semver(target)
    if new_major != major:
        raise ValueError(
            f"Sperra endring av MAJOR ({major} → {new_major}). MAJOR skal ikkje aukast automatisk."
        )
    return target.strip()


def read_package_version(root: Path) -> str:
    pkg_path = root / "package.json"
    data = json.loads(pkg_path.read_text(encoding="utf-8"))
    version = str(data.get("version", "")).strip()
    parse_semver(version)
    return version


def iter_synced_public_files(root: Path) -> list[Path]:
    """Finn alle HTML-, CSS- og JS-filer under public/ (utanom public/data/)."""
    public_dir = root / "public"
    if not public_dir.exists():
        return []
    files: list[Path] = []
    for path in sorted(public_dir.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(public_dir)
        if rel.parts and rel.parts[0] == "data":
            continue
        if path.name == "changelog.html":
            continue
        if path.suffix in {".html", ".css", ".js"}:
            files.append(path)
    return files


def iter_synced_unit_test_files(root: Path) -> list[Path]:
    """Finn alle Vitest-filer under tests/unit/ (utanom versioning.test.js)."""
    unit_dir = root / "tests" / "unit"
    if not unit_dir.exists():
        return []
    return [
        path
        for path in sorted(unit_dir.glob("*.test.js"))
        if path.is_file() and path.name != "versioning.test.js"
    ]


CANONICAL_ENTRY_PATTERNS: tuple[tuple[str, re.Pattern[str], str], ...] = (
    ("public/js/version.js", VERSION_JS_RE, "VERSION"),
    ("public/js/offline-db.js", re.compile(r"(SERVICE_WORKER_URL\s*=\s*['\"]/sw\.js\?v=)([^'\"]+)(['\"])"), "SERVICE_WORKER_URL"),
    ("public/js/i18n.js", re.compile(r"(\./i18n/(?:nb|nn)\.js\?v=)([^'\"]+)"), "i18n-import"),
    ("public/index.html", INLINE_VERSION_RE, "inline VERSION"),
    ("public/index.html", re.compile(r'((?:style\.css|/js/theme\.js|/js/main\.js|/js/force-update\.js)\?v=)([^"\']+)'), "ressurs-URL"),
    ("public/arter.html", SPAN_VERSION_RE, "footer-versjon"),
    ("public/arter.html", re.compile(r'((?:style\.css|/js/theme\.js|/js/arter\.js|/js/force-update\.js)\?v=)([^"\']+)'), "ressurs-URL"),
    ("public/map.html", re.compile(r'(/js/map\.js\?v=)([^"\']+)'), "map.js-URL"),
)


def check_sync(root: Path) -> list[str]:
    """Kontroller at versjonsnummeret er synkronisert i dei kanoniske filene."""
    expected = read_package_version(root)
    problems: list[str] = []

    checked_paths: set[str] = set()
    for rel, pattern, label in CANONICAL_ENTRY_PATTERNS:
        path = root / rel
        if not path.exists():
            if rel not in checked_paths:
                problems.append(f"{rel} manglar")
                checked_paths.add(rel)
            continue
        checked_paths.add(rel)
        text = path.read_text(encoding="utf-8")
        matches = list(pattern.finditer(text))
        if not matches:
            problems.append(f"{rel}: fann ingen {label}-referanse")
            continue
        for m in matches:
            found = m.group(2)
            if found != expected:
                problems.append(f"{rel}: {label} har «{found}», venta «{expected}»")

    # Breidde-sjekk av alle tekstfiler under public/ (utanom public/data/ og changelog.html)
    public_dir = root / "public"
    if public_dir.exists():
        for path in sorted(public_dir.rglob("*")):
            if not path.is_file():
                continue
            rel_path = path.relative_to(root).as_posix()
            rel_pub = path.relative_to(public_dir)
            if rel_pub.parts and rel_pub.parts[0] == "data":
                continue
            if path.name == "changelog.html":
                continue
            if path.suffix.lower() not in PUBLIC_TEXT_EXTS:
                continue
            text = path.read_text(encoding="utf-8")
            if "v1.75" in text:
                problems.append(f"{rel_path}: inneheld gammal «v1.75»-referanse")
            for idx, line in enumerate(text.splitlines(), 1):
                for m in LOCAL_QV_RE.finditer(line):
                    prefix, found = m.group(1), m.group(2)
                    before = line[max(0, m.start() - 16) : m.start()]
                    if "http://" in before or "https://" in before:
                        continue
                    if found == "${VERSION}":
                        continue
                    if found != expected:
                        problems.append(
                            f"{rel_path}:{idx}: {prefix}{found}, venta «{expected}»"
                        )

    # Sjekk versjonerte public/-importar og mockar i tests/unit/*.test.js
    for test_path in iter_synced_unit_test_files(root):
        rel_path = test_path.relative_to(root).as_posix()
        text = test_path.read_text(encoding="utf-8")
        for idx, line in enumerate(text.splitlines(), 1):
            for m in TEST_PUBLIC_QV_RE.finditer(line):
                prefix, found = m.group(1), m.group(2)
                if found != expected:
                    problems.append(
                        f"{rel_path}:{idx}: {prefix}{found}, venta «{expected}»"
                    )

    changelog_md = root / "CHANGELOG.md"
    if changelog_md.exists():
        m = CHANGELOG_MD_HEADER_RE.search(changelog_md.read_text(encoding="utf-8"))
        if not m or m.group(1) != expected:
            found = m.group(1) if m else "manglar"
            problems.append(f"CHANGELOG.md: øvste versjon er «{found}», venta «{expected}»")

    changelog_html = root / "public" / "changelog.html"
    if changelog_html.exists():
        m = CHANGELOG_HTML_VERSION_RE.search(changelog_html.read_text(encoding="utf-8"))
        if not m or m.group(1) != expected:
            found = m.group(1) if m else "manglar"
            problems.append(f"public/changelog.html: øvste versjon er «{found}», venta «{expected}»")

    return problems


def _md_inline_to_html(text: str) -> str:
    escaped = html.escape(text, quote=False)
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    return escaped


def _warn_on_samt(entries: Iterable[str]) -> list[str]:
    return [line for line in entries if SAMT_WARNING_RE.search(line)]


def build_changelog_md_entry(
    version: str,
    date_str: str,
    added: list[str],
    changed: list[str],
    fixed: list[str],
) -> str:
    lines = [f"## [{version}] - {date_str}"]
    sections = [
        ("Lagt til", added),
        ("Endra", changed),
        ("Retta", fixed),
    ]
    for title, items in sections:
        if not items:
            continue
        lines.append(f"### {title}")
        for item in items:
            lines.append(f"- {item.strip()}")
    return "\n".join(lines) + "\n"


def build_changelog_html_entry(
    version: str,
    date_str: str,
    added: list[str],
    changed: list[str],
    fixed: list[str],
    indent: str = "        ",
) -> str:
    inner = indent + "  "
    li_indent = indent + "    "
    lines = [
        f'{indent}<div class="version">',
        f'{inner}<div class="version-header">',
        f'{li_indent}<span class="version-number">{html.escape(version)}</span>',
        f'{li_indent}<span class="version-date">{html.escape(date_str)}</span>',
        f"{inner}</div>",
    ]
    sections = [
        ("Lagt til", added),
        ("Endra", changed),
        ("Retta", fixed),
    ]
    for title, items in sections:
        if not items:
            continue
        lines.append(f'{inner}<div class="section-title">{title}</div>')
        lines.append(f'{inner}<ul class="changes">')
        for item in items:
            lines.append(f"{li_indent}<li>{_md_inline_to_html(item.strip())}</li>")
        lines.append(f"{inner}</ul>")
    lines.append(f"{indent}</div>")
    return "\n".join(lines) + "\n\n"


def apply_bump(
    root: Path,
    target: str,
    *,
    bump_sw: bool = True,
    dry_run: bool = False,
    date_str: str | None = None,
    added: list[str] | None = None,
    changed: list[str] | None = None,
    fixed: list[str] | None = None,
) -> dict[str, object]:
    current = read_package_version(root)
    new_version = compute_next_version(current, target)
    if new_version == current:
        raise ValueError(f"Ny versjon ({new_version}) er lik noverande versjon.")

    added = list(added or [])
    changed = list(changed or [])
    fixed = list(fixed or [])
    has_changelog_entries = bool(added or changed or fixed)
    warnings: list[str] = []
    if has_changelog_entries:
        for line in _warn_on_samt(added + changed + fixed):
            warnings.append(
                f"Åtvaring: Unngå ordet «samt» i endringsloggen (bruk «og» eller «i tillegg til»): {line}"
            )

    updates: list[tuple[Path, str, str]] = []

    # 1. package.json
    pkg_path = root / "package.json"
    pkg_text = pkg_path.read_text(encoding="utf-8")
    new_pkg_text, pkg_count = re.subn(
        r'("version"\s*:\s*")' + re.escape(current) + r'(")',
        rf"\g<1>{new_version}\2",
        pkg_text,
        count=1,
    )
    if pkg_count != 1:
        raise RuntimeError("Fann ikkje \"version\" i package.json.")
    updates.append((pkg_path, pkg_text, new_pkg_text))

    # 2. Alle HTML-, CSS- og JS-filer under public/ (utanom public/data/)
    sw_cache_change: str | None = None
    for path in iter_synced_public_files(root):
        text = path.read_text(encoding="utf-8")
        new_text = text

        if path == root / "public" / "js" / "version.js":
            new_text = VERSION_JS_RE.sub(rf"\g<1>{new_version}\3", new_text, count=1)

        # Oppdater alle ?v=<gammal> til ?v=<ny>
        new_text = re.sub(
            r"(\?v=)" + re.escape(current) + r"(?![\d.])",
            rf"\g<1>{new_version}",
            new_text,
        )

        if path.suffix == ".html":
            new_text = re.sub(
                r"(const\s+VERSION\s*=\s*['\"])" + re.escape(current) + r"(['\"])",
                rf"\g<1>{new_version}\2",
                new_text,
            )
            new_text = re.sub(
                r"(<span\s+id=[\"']version[\"']>)" + re.escape(current) + r"(</span>)",
                rf"\g<1>{new_version}\2",
                new_text,
            )

        if bump_sw and path == root / "public" / "sw.js":
            def _bump_cache(m: re.Match[str]) -> str:
                nonlocal sw_cache_change
                prefix, name_prefix, num_str, suffix = m.groups()
                old_name = f"{name_prefix}{num_str}"
                new_name = f"{name_prefix}{int(num_str) + 1}"
                sw_cache_change = f"{old_name} → {new_name}"
                return f"{prefix}{new_name}{suffix}"

            new_text = SW_CACHE_RE.sub(_bump_cache, new_text, count=1)

        if new_text != text:
            updates.append((path, text, new_text))

    # 2b. Oppdater ?v=<gammal> i public/-importar/mockar under tests/unit/*.test.js
    test_qv_current_re = re.compile(
        r"""(\.\.?/(?:\.\./)*public/[^\s"'`<>()]*?\?v=)""" + re.escape(current) + r"(?![\d.])"
    )
    for test_path in iter_synced_unit_test_files(root):
        text = test_path.read_text(encoding="utf-8")
        new_text = test_qv_current_re.sub(rf"\g<1>{new_version}", text)
        if new_text != text:
            updates.append((test_path, text, new_text))

    # 3. Endringslogg (om oppføringar er oppgitt)
    resolved_date = date_str or dt.date.today().isoformat()
    if has_changelog_entries:
        changelog_md = root / "CHANGELOG.md"
        if changelog_md.exists():
            md_text = changelog_md.read_text(encoding="utf-8")
            md_entry = build_changelog_md_entry(new_version, resolved_date, added, changed, fixed)
            m = CHANGELOG_MD_HEADER_RE.search(md_text)
            if m:
                new_md_text = md_text[: m.start()] + md_entry + "\n" + md_text[m.start() :]
            else:
                new_md_text = md_text.rstrip() + "\n\n" + md_entry
            updates.append((changelog_md, md_text, new_md_text))

        changelog_html = root / "public" / "changelog.html"
        if changelog_html.exists():
            html_text = changelog_html.read_text(encoding="utf-8")
            m = CHANGELOG_HTML_FIRST_BLOCK_RE.search(html_text)
            if not m:
                raise RuntimeError('Fann ikkje <div class="version"> i public/changelog.html.')
            indent = re.match(r"[ \t]*", m.group(1)).group(0)
            html_entry = build_changelog_html_entry(
                new_version, resolved_date, added, changed, fixed, indent=indent
            )
            new_html_text = html_text[: m.start()] + html_entry + html_text[m.start() :]
            updates.append((changelog_html, html_text, new_html_text))

    if not dry_run:
        for path, _, new_text in updates:
            path.write_text(new_text, encoding="utf-8")

    return {
        "old_version": current,
        "new_version": new_version,
        "sw_cache_change": sw_cache_change,
        "updated_files": [p.relative_to(root).as_posix() for p, _, _ in updates],
        "warnings": warnings,
        "dry_run": dry_run,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Synkroniser versjonsnummer, CACHE_NAME og endringslogg i Kryss."
    )
    parser.add_argument(
        "target",
        nargs="?",
        help="«patch», «minor» eller eksplisitt versjonsnummer (t.d. 0.25.0). MAJOR er sperra.",
    )
    parser.add_argument("--check", action="store_true", help="Sjekk om alle filer har same versjonsnummer.")
    parser.add_argument("--dry-run", action="store_true", help="Vis kva som ville blitt endra utan å skriva filer.")
    parser.add_argument("--no-sw", action="store_true", help="Ikkje auk CACHE_NAME i public/sw.js.")
    parser.add_argument("--date", help="Dato for endringsloggen (ÅÅÅÅ-MM-DD). Standard er i dag.")
    parser.add_argument("--added", action="append", default=[], help="Punkt under «Lagt til» (kan gjentakast).")
    parser.add_argument("--changed", action="append", default=[], help="Punkt under «Endra» (kan gjentakast).")
    parser.add_argument("--fixed", action="append", default=[], help="Punkt under «Retta» (kan gjentakast).")
    parser.add_argument("--root", type=Path, default=REPO_ROOT, help=argparse.SUPPRESS)

    args = parser.parse_args(argv)

    if args.check:
        problems = check_sync(args.root)
        if problems:
            print("Versjonsavvik funne:", file=sys.stderr)
            for item in problems:
                print(f"  - {item}", file=sys.stderr)
            return 1
        version = read_package_version(args.root)
        print(f"Alt er synkronisert på versjon {version}.")
        return 0

    if not args.target:
        parser.error("Oppgi «patch», «minor», eit versjonsnummer, eller bruk --check.")

    try:
        result = apply_bump(
            args.root,
            args.target,
            bump_sw=not args.no_sw,
            dry_run=args.dry_run,
            date_str=args.date,
            added=args.added,
            changed=args.changed,
            fixed=args.fixed,
        )
    except (ValueError, RuntimeError) as exc:
        print(f"Feil: {exc}", file=sys.stderr)
        return 1

    for warning in result["warnings"]:
        print(warning, file=sys.stderr)

    prefix = "[dry-run] " if result["dry_run"] else ""
    print(f"{prefix}Versjon: {result['old_version']} → {result['new_version']}")
    if result["sw_cache_change"]:
        print(f"{prefix}SW-cache: {result['sw_cache_change']}")
    print(f"{prefix}Oppdaterte filer ({len(result['updated_files'])}):")
    for rel in result["updated_files"]:
        print(f"  - {rel}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
