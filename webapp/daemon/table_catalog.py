# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Lightweight table catalog for daemon startup paths.

The sidebar manifest and table-document shell only need stable table ids and
titles. Heavy table builders live in ``tables_service`` and are loaded only when
payload rows are requested.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class TableCatalogEntry:
    table_id: str
    title: str
    source: str
    # ``table`` creates a center workspace document. ``right_pane`` is still
    # a Tables navigation action, but its renderer stays beside the live chart.
    # ``bottom_pane`` shows in the window's bottom pane under the chart, for
    # the active chart tab (like an editor's terminal panel).
    surface: str = "table"
    # Postponed tables keep their builders, payload route and tests but are not
    # offered anywhere a user can open them (sidebar, menus, bottom pane).
    postponed: bool = False
    # A table hosted beside a stepping chart (bottom pane) follows each arrow
    # step on the step's own snapshot (live_surface_service). One whose rows
    # cost more than a step's table budget to build is ``step_live=False``:
    # it keeps its rows through the step burst and swaps in the settled ones
    # at the burst's completion edge.
    step_live: bool = True


TABLE_CATALOG: dict[str, TableCatalogEntry] = {
    "calendar": TableCatalogEntry(
        "calendar",
        "Calendar",
        "webapp/frontend/src/components/workshell/calendar-prototype-view.tsx",
        surface="right_pane",
    ),
    "strip": TableCatalogEntry("strip", "30° Strip", "morin.py:14245,14620; stripwnd.py:78-646", surface="bottom_pane", postponed=True),
    "positions": TableCatalogEntry("positions", "Speculum", "webapp/daemon/speculum_schema.py; planets.py; houses.py", surface="bottom_pane"),
    "aspects": TableCatalogEntry("aspects", "Aspects", "morin.py:16752-16766; aspectswnd.py", surface="bottom_pane", postponed=True),
    "aspect_list": TableCatalogEntry("aspect_list", "Aspect List", "webapp/daemon/aspect_list_service.py", surface="right_pane"),
    "rise_set": TableCatalogEntry("rise_set", "Rise/Set", "morin.py:16768-16769; risesetwnd.py", surface="bottom_pane"),
    "planetary_hours": TableCatalogEntry("planetary_hours", "Planetary Hours", "morin.py:16770-16771; hourswnd.py", surface="bottom_pane"),
    "firdaria": TableCatalogEntry("firdaria", "Firdaria", "morin.py:16017-16020,16764-16769,17566-17570; firdaria.py; firdariawnd.py"),
    "vimshottari": TableCatalogEntry("vimshottari", "Vimshottari Dasha", "vimshottari.py"),
    "decennials": TableCatalogEntry("decennials", "Decennials", "morin.py:16014-16031,17164-17181,17699-17729; decennials.py; decennialswnd.py; decennials_popup.py"),
    "triplicity_directions": TableCatalogEntry("triplicity_directions", "Triplicity Directions", "triplicitydirections.py; Bonatti triplicity-lord research feature"),
    "zodiacal_releasing": TableCatalogEntry("zodiacal_releasing", "Zodiacal Releasing", "morin.py:16033-16072,17129-17162,17682-17698,4119-4147; zodiacalreleasing.py; zodiacalreleasingwnd.py"),
    "profections_table": TableCatalogEntry("profections_table", "Profections", "morin.py:16991-17033,17501-17530,4151-4178; profectionswnd.py; profectionsmonwnd.py; profectiontable.py; profectionsmonthly.py"),
    "eclipses": TableCatalogEntry("eclipses", "Eclipses", "morin.py:17677-17680; eclipsesframe.py; eclipseswnd.py; eclipses.py"),
    "lunar_mansions": TableCatalogEntry("lunar_mansions", "Lunar Mansions", "manazil.py; classical Arabic manāzil al-qamar nomenclature", surface="bottom_pane"),
    "arabic_parts": TableCatalogEntry("arabic_parts", "Arabic Parts", "morin.py:16776-16777; arabicpartswnd.py", surface="bottom_pane"),
    "misc": TableCatalogEntry("misc", "Miscellaneous", "morin.py:16862-16863; miscwnd.py", surface="bottom_pane"),
    "midpoints": TableCatalogEntry("midpoints", "Midpoints", "morin.py:16864-16865; midpointswnd.py", surface="bottom_pane"),
    "speeds": TableCatalogEntry("speeds", "Speeds", "morin.py:16866-16867; speedswnd.py", surface="bottom_pane"),
    "pd_positions": TableCatalogEntry("pd_positions", "Directed speculum", "engine/pd_in_chart.py:directed_significator_longitude; pdsinchartframe.py:onPositions", surface="right_pane", postponed=True),
    # The Primary Directions view provides this table.
    "pd_speculum": TableCatalogEntry("pd_speculum", "Directed Speculum", "engine/pd_in_chart.py:directed_significator_longitude; pdsinchartframe.py:onPositions; positionswnd.py", postponed=True),
    "mundane_positions": TableCatalogEntry("mundane_positions", "Mundane Positions", "morin.py:16868-16869; munposwnd.py", surface="bottom_pane"),
    "antiscia": TableCatalogEntry("antiscia", "Antiscia", "morin.py:16870-16871; antisciawnd.py", surface="bottom_pane"),
    "zodpars": TableCatalogEntry("zodpars", "Zodiacal Parallels", "morin.py:16872-16873; zodparswnd.py", surface="bottom_pane"),
    "almuten_zodiacal": TableCatalogEntry("almuten_zodiacal", "Almuten Points", "morin.py:16875-16876; almutenzodswnd.py", surface="bottom_pane"),
    "almuten_chart": TableCatalogEntry("almuten_chart", "Almuten Chart", "morin.py:16877-16878; almutenchartwnd.py", surface="bottom_pane"),
    "almuten_topical": TableCatalogEntry("almuten_topical", "Almuten Topical", "morin.py:14263,14602,17208-17221; almutentopicalswnd.py; almutentopicalsframe.py", surface="bottom_pane"),
    "fixed_stars": TableCatalogEntry("fixed_stars", "Fixed Stars", "morin.py:15883-15896; fixstarswnd.py", surface="bottom_pane"),
    "fixed_stars_aspects": TableCatalogEntry("fixed_stars_aspects", "Fixed Star Aspects", "morin.py:16879-16882; fixstarsaspectswnd.py", surface="bottom_pane"),
    "fixed_stars_parallels": TableCatalogEntry("fixed_stars_parallels", "Fixed Star Parallels", "morin.py:16883-16884; fixstarsparallelswnd.py", surface="bottom_pane"),
    "asteroids": TableCatalogEntry("asteroids", "Asteroids", "morin.py:17188-17190; asteroidswnd.py", surface="bottom_pane"),
    "angle_at_birth": TableCatalogEntry("angle_at_birth", "Angle at Birth", "morin.py:16887-16898; angleatbirthwnd.py", surface="bottom_pane", step_live=False),
    # About 8 to 10 ms to build (a visibility scan of five planets over +/-7
    # days), over the step's table budget: it swaps in the settled rows.
    "phasis": TableCatalogEntry("phasis", "Phasis", "morin.py:15843-15850,17181-17183; phasiswnd.py", surface="bottom_pane", step_live=False),
    "paranatellonta": TableCatalogEntry("paranatellonta", "Paranatellonta", "morin.py:17184-17185; paranwnd.py", surface="bottom_pane", step_live=False),
    "dodecatemoria": TableCatalogEntry("dodecatemoria", "Dodecatemoria", "morin.py:14244,14632,17585-17599; dodecatemoriawnd.py; antiscia.py", surface="bottom_pane"),
    "ascensional_times": TableCatalogEntry("ascensional_times", "Ascensional times", "tables_service.py:_ascensional_times; Almagest II.7-8", surface="bottom_pane"),
    "planetary_years": TableCatalogEntry("planetary_years", "Planetary years", "tables_service.py:_planetary_years; Valens III.15, IV.30; Lilly CA I", surface="bottom_pane"),
    "user_speculum": TableCatalogEntry("user_speculum", "User Speculum", "morin.py:14289,14634,17537-17562; customerwnd.py; customerpd.py", surface="bottom_pane"),
    # This table is outside the bottom-pane document.
    "monthly_transits": TableCatalogEntry("monthly_transits", "Monthly Transits", "morin.py:14293,14622,16790-16793,17314-17332; transits.py; transitmwnd.py", surface="bottom_pane", step_live=False, postponed=True),
    "synodic_cycles": TableCatalogEntry("synodic_cycles", "Synodic Cycles", "engine/synodic_cycle.py; searchbackend station/cazimi/sign-change rows", surface="right_pane"),
    "temporal_confluence": TableCatalogEntry(
        "temporal_confluence",
        "Temporal Confluence",
        "webapp/frontend/src/components/workshell/temporal-confluence-view.tsx; canonical retained list components",
    ),
    # This table is outside the bottom-pane document.
    "fixedstar_angle_directions": TableCatalogEntry("fixedstar_angle_directions", "Angular Directions of Fixed Stars", "morin.py:14287,14641,17628-17675; fixstardirs.py; fixstardirsframe.py", surface="bottom_pane", postponed=True),
}

# The bottom pane is one document: the Speculum (``positions``) at its head,
# then the open tables as tiles below it. The shipped set is every other
# bottom-pane table, in the tile order of the design (the first fifteen,
# bottom-pane-tiles/index.ts, then the generic tiles).
BOTTOM_PANE_DOCUMENT_HEAD = "positions"
BOTTOM_PANE_DOCUMENT_DEFAULT: tuple[str, ...] = (
    "fixed_stars", "mundane_positions", "fixed_stars_aspects", "zodpars", "planetary_hours",
    "antiscia", "rise_set", "almuten_chart", "lunar_mansions", "dodecatemoria",
    "almuten_zodiacal", "speeds", "misc", "fixed_stars_parallels", "paranatellonta",
    "almuten_topical", "user_speculum", "angle_at_birth", "asteroids", "midpoints", "arabic_parts",
    "phasis", "ascensional_times", "planetary_years",
)


# The Tables menu row of each bottom-pane table (native-menu-manifest.json
# ids; home-client TABLE_ID_BY_MENU_COMMAND is the reverse). A table that is
# unavailable for the active chart greys its row and its sidebar launcher
# through the document's enabledActions.
BOTTOM_PANE_MENU_COMMANDS: dict[str, str] = {
    "positions": "menu.table.positions", "antiscia": "menu.table.antiscia",
    "zodpars": "menu.table.zodiacal-parallels", "speeds": "menu.table.speeds",
    "rise_set": "menu.table.rise-set", "planetary_hours": "menu.table.planetary-hours",
    "midpoints": "menu.table.midpoints", "asteroids": "menu.table.asteroids",
    "arabic_parts": "menu.table.arabic-parts", "misc": "menu.table.misc",
    "almuten_chart": "menu.table.almuten-chart", "almuten_zodiacal": "menu.table.almuten-points",
    "almuten_topical": "menu.table.almuten-topical", "fixed_stars": "menu.table.fixed-stars",
    "fixed_stars_aspects": "menu.table.fixed-star-aspects",
    "fixed_stars_parallels": "menu.table.fixed-star-parallels",
    "paranatellonta": "menu.table.paranatellonta", "angle_at_birth": "menu.table.angle-at-birth",
    "mundane_positions": "menu.table.mundane-positions", "dodecatemoria": "menu.table.dodecatemoria",
    "user_speculum": "menu.table.user-speculum", "phasis": "menu.table.phasis",
    "ascensional_times": "menu.table.ascensional-times",
    "planetary_years": "menu.table.planetary-years",
}


def table_ids() -> list[str]:
    return sorted(TABLE_CATALOG)


def bottom_pane_table_ids() -> list[str]:
    """Tables the skin shows in the bottom pane, never as workspace tabs."""
    return sorted(
        table_id
        for table_id, entry in TABLE_CATALOG.items()
        if entry.surface == "bottom_pane" and not entry.postponed
    )


def step_live_table(table_id: str) -> bool:
    """Whether a hosted table's rows ride on each step's snapshot."""
    entry = TABLE_CATALOG.get(str(table_id or ""))
    return entry is None or entry.step_live


def bottom_pane_document_tables(stored) -> list[str]:
    """The open tiles of the bottom-pane document from a stored list: offered
    tables only (a postponed id stays stored and returns when it is offered
    again), the Speculum never (it heads the document), each once."""
    offered = set(bottom_pane_table_ids()) - {BOTTOM_PANE_DOCUMENT_HEAD}
    out: list[str] = []
    for table_id in stored if isinstance(stored, (list, tuple)) else ():
        if isinstance(table_id, str) and table_id in offered and table_id not in out:
            out.append(table_id)
    return out


def postponed_table_ids() -> frozenset[str]:
    """Catalog tables hidden from every user-facing entry point."""
    return frozenset(table_id for table_id, entry in TABLE_CATALOG.items() if entry.postponed)
