# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The shortcut table the manifest serves, built from shortcut_registry."""
import json
from pathlib import Path

import shortcut_registry

ROOT = Path(__file__).resolve().parents[1]
LOCALES = ROOT / "webapp/frontend/src/locales"


def _shortcuts():
    from webapp.daemon.manifest_service import build_manifest

    return build_manifest()["shortcuts"]


def _global_rows():
    """Rows outside the view groups: one per chord."""
    return {
        row["keys"]: row
        for row in _shortcuts()
        if row["group"] not in shortcut_registry.VIEW_GROUPS
    }


def test_every_visible_row_is_translated_in_every_locale():
    en = json.loads((LOCALES / "en.json").read_text(encoding="utf-8"))
    rows = [row for row in _shortcuts() if not row.get("hidden")]
    assert all(row.get("labelKey") in en for row in rows), [
        row["keys"] for row in rows if row.get("labelKey") not in en
    ]
    help_keys = {row["labelKey"] for row in rows if row["labelKey"].startswith("help.")}
    for catalog in LOCALES.glob("*.json"):
        strings = json.loads(catalog.read_text(encoding="utf-8"))
        assert help_keys <= set(strings), (catalog.name, sorted(help_keys - set(strings)))


def test_a_chord_appears_once_per_scope():
    seen = set()
    for row in _shortcuts():
        scope = row["group"] if row["group"] in shortcut_registry.VIEW_GROUPS else ""
        assert (scope, row["keys"]) not in seen, row
        seen.add((scope, row["keys"]))


def test_view_groups_each_have_a_help_section():
    sections = json.loads(
        (ROOT / "webapp/frontend/src/shortcuts/help-sections.json").read_text(encoding="utf-8")
    )["sections"]
    view_sections = {s["group"] for s in sections if s.get("group") and not s.get("actions")}
    assert view_sections <= set(shortcut_registry.VIEW_GROUPS)
    # A view group without a section of its own steps time with the arrow keys
    # only; the Time steps section explains those rows once.
    for group in set(shortcut_registry.VIEW_GROUPS) - view_sections:
        rows = [row for row in shortcut_registry.VIEW_SHORTCUT_ROWS if row["group"] == group]
        assert all(any(glyph in row["keys"] for glyph in "←→↑↓") for row in rows), group


def test_workspace_rows_dispatch_their_commands():
    rows = _global_rows()
    assert {keys: rows[keys].get("commandId") for keys in (
        "I", "⌘ E", "N", "⌘ J", "⌘ A", "⇧ E", "⇧ L", "⌘ ⇧ E", "⌥ A", "⌥ E", "⌥ M", "⌘ ⇧ H", "⌘ ,",
        "⌘ W", "⌘ F", "⌘ Y",
    )} == {
        "I": "toggle-inspector",
        "⌘ E": "menu.data",
        "N": "toggle-notes",
        "⌘ J": "toggle-speculum-pane",
        "⌘ A": "astrocartography",
        "⇧ E": "toggle-events",
        "⇧ L": "toggle-list",
        "⌘ ⇧ E": "open-style-lab",
        "⌥ A": "ascensional-view",
        "⌥ E": "export-poster",
        "⌥ M": "menu.chart.square",
        "⌘ ⇧ H": "quick.options.house:next",
        "⌘ ,": "menu.app.settings",
        "⌘ W": "workspace.close-active",
        "⌘ F": "transit-search",
        "⌘ Y": "synastry",
    }
    # Plain M stays the minor-aspects key; Cmd+M is untouched.
    assert rows["M"]["commandId"] == "toggle-minor-aspects"
    assert "⌘ M" not in rows


def test_native_menu_and_frontend_handlers_are_listed_without_commands():
    rows = _global_rows()
    for keys in ("⌘ N", "⌘ R", "⌘ O", "⌘ S", "⌘ ⇧ S", "⌘ ⇧ C", "⌘ I", "^", "⌘ B", "⌘ G",
                 "⌘ ⇧ A", "?", "Space", "Tab", "⇧ Tab", "Esc", "⇧ ⇧", "0–9"):
        assert keys in rows and "commandId" not in rows[keys], keys


def test_chart_keys_open_their_techniques():
    rows = _global_rows()
    assert [(row["keys"], row["commandId"]) for row in rows.values() if row["group"] == "CHART MODES"] == [
        ("T", "transits"), ("R", "solar-revolution"), ("L", "lunar-revolution"),
        ("S", "secondary-progression"), ("A", "toggle-aspects"), ("M", "toggle-minor-aspects"),
        ("P", "profections"), ("D", "directions"), ("C", "directions:circumambulation"),
        ("E", "table:eclipses"), ("Z", "table:zodiacal_releasing"), ("Q", "table:synodic_cycles"),
        ("X", "table:aspect_list"), ("G", "ephemeris"), ("H", "toggle-houses"),
    ]


def test_hidden_presentation_cursor_stays_hidden():
    rows = _global_rows()
    assert rows["⌘ ⇧ 0"] == {
        "keys": "⌘ ⇧ 0",
        "label": "",
        "group": "",
        "commandId": "toggle-presentation-cursor",
        "hidden": True,
        "bound": True,
    }


def test_launchers_hint_only_live_bindings():
    from webapp.daemon.manifest_service import build_manifest

    manifest = build_manifest()
    hints = {action["id"]: action.get("shortcut") for action in manifest["topActions"]}
    for group in manifest["groups"]:
        hints.update({action["id"]: action.get("shortcut") for action in group["actions"]})
    assert hints["new"] == "CmdOrCtrl+N"
    assert hints["open"] == "CmdOrCtrl+O"
    assert hints["now"] == "CmdOrCtrl+R"
    assert hints["astrocartography"] == "CmdOrCtrl+A"
    assert hints["table:synodic_cycles"] == "Q"
    assert hints["table:aspect_list"] == "X"
    # The old desktop F-key and Ctrl+digit table keys are not bound.
    assert hints["table:positions"] is None
    assert hints["table:misc"] is None
    assert all(not hint or not hint.startswith(("F", "Ctrl+")) for hint in hints.values())
