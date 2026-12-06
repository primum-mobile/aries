# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Canonical presentation registry for Aries settings surfaces.

The daemon option schema remains the source of truth for values, validation,
persistence, and refresh modes.  This registry owns presentation order and the
small set of settings that can be rendered generically on every settings
surface.  A mirrored boolean added here appears in:

* the native/browser Options menu (via ``manifest_service``),
* the upper-right titlebar options drawer (which renders that same menu tree),
* the full Settings dialog (which renders the registered tab and fields).

Complex settings keep their purpose-built React bodies, but their tab order and
native-menu entry points still live here so future hierarchy cleanup is a data
edit rather than another three-surface rewrite.
"""

from __future__ import annotations

from copy import deepcopy


# The palette preset identities are shared by the daemon options endpoint and
# every quick-options menu.  Keep them here so adding/reordering a preset cannot
# silently update the full Colors settings tab while dropping it from the
# native/titlebar Theme presets drawer.
THEME_PRESET_DEFINITIONS: tuple[dict, ...] = (
    {"name": "System (auto)", "mtextKey": "SystemAuto"},
    {"name": "My Colors", "mtextKey": "MyColors"},
    {"name": "Midnight"},
    {"name": "Daylight"},
    {"name": "NASA Atlas", "mtextKey": "ThemeNasaAtlas"},
    {"name": "Astro Zone"},
    {"name": "Neo Tokyo"},
    {"name": "Neo Tokyo Night"},
    {"name": "Starved Rock"},
    {"name": "Taurus"},
    {"name": "Nocturne"},
    {"name": "Sirius"},
    {"name": "Classic Morinus"},
)
SHIPPING_THEME_PRESET_NAMES = tuple(definition["name"] for definition in THEME_PRESET_DEFINITIONS)
# Existing profiles can still inherit and resolve these older palettes.
THEME_PRESET_NAMES = SHIPPING_THEME_PRESET_NAMES + ("Diurnal", "Susan Miller")


# ``label`` is the English fallback the native menu shows until the frontend
# relabels it from ``labelKey``; ``menuCommands`` are the legacy entry points.
SETTINGS_TABS: tuple[dict, ...] = (
    {"id": "appearance", "labelKey": "settings.tabChartDisplay", "label": "Chart display", "menuCommands": ["appearance.toggle", "menu.symbols", "menu.house-system", "menu.ayanamsha", "menu.options.eclipses", "menu.lunar-mansions"]},
    {"id": "colors", "labelKey": "settings.tabColors", "label": "Colors", "menuCommands": ["menu.colors"]},
    {"id": "location", "labelKey": "settings.tabDefaultLocation", "label": "Default Location", "menuCommands": ["menu.options.default-location"]},
    {"id": "planets", "labelKey": "settings.arabicParts", "label": "Arabic Parts", "menuCommands": ["menu.options.planets-points", "menu.options.nodes", "menu.options.arabic-parts", "menu.options.syzygy"]},
    {"id": "orbs", "labelKey": "settings.tabOrbs", "label": "Orbs", "menuCommands": ["menu.options.orbs"]},
    {"id": "dignities", "labelKey": "settings.tabDignities", "label": "Dignities", "menuCommands": ["menu.options.dignities"]},
    {"id": "revolutions", "labelKey": "settings.tabRevolutions", "label": "Revolutions", "menuCommands": ["menu.options.revolutions"]},
    {"id": "supplementary", "labelKey": "settings.tabProgressions", "label": "Progressions", "menuCommands": ["menu.options.quick-charts", "menu.options.solar-arc"]},
    {"id": "harmonics", "labelKey": "settings.harmonicCharts", "label": "Harmonic charts", "menuCommands": []},
    {"id": "timelords", "labelKey": "settings.tabTimeLords", "label": "Time Lords", "menuCommands": ["menu.options.time-lords"]},
    {"id": "relationship", "labelKey": "settings.tabRelationshipCharts", "label": "Relationship Charts", "menuCommands": ["menu.options.relationship-charts"]},
    {"id": "primarydirections", "labelKey": "settings.tabPrimaryDirections", "label": "Primary Directions", "menuCommands": ["menu.options.primary-directions"]},
    {"id": "search", "labelKey": "settings.tabSearch", "label": "Calendar & Search", "menuCommands": []},
    {"id": "almutens", "labelKey": "settings.tabAlmutens", "label": "Almutens", "menuCommands": ["menu.options.almutens"]},
    {"id": "speculum", "labelKey": "settings.tabSpeculum", "label": "Speculum", "menuCommands": ["menu.options.speculum"]},
    {"id": "fixstars", "labelKey": "settings.tabFixedStars", "label": "Fixed Stars", "menuCommands": ["menu.options.fixed-stars"]},
    {"id": "asteroids", "labelKey": "settings.tabAsteroids", "label": "Asteroids", "menuCommands": ["menu.options.asteroids"]},
    {"id": "astrocartography", "labelKey": "settings.astrocartography", "label": "Astrocartography", "menuCommands": ["menu.options.astrocartography"]},
    {"id": "export", "labelKey": "settings.tabExport", "label": "Export", "menuCommands": []},
    {"id": "languages", "labelKey": "settings.tabLanguages", "label": "Languages", "menuCommands": ["menu.options.languages"]},
    {"id": "interpretation", "labelKey": "settings.tabInterpretation", "label": "Interpretation", "menuCommands": []},
)


# Purpose-built Interpretation settings consume this daemon-owned catalog.
# Values are the canonical concrete subset suitable for user profiles; the
# empty value means "do not override the source definition" and is removed
# before the profile reaches corpus_semantics validation.
CORPUS_SEMANTIC_FIELDS: tuple[dict, ...] = (
    {
        "key": "house_frame",
        "labelKey": "settings.houseSystem",
        "options": (
            {"value": "", "labelKey": "settings.semanticUseSourceDefinition"},
            {"value": "active", "labelKey": "settings.semanticCurrentHouseSystem"},
            {"value": "whole_sign", "labelKey": "optmenu.wholeSign"},
            {"value": "regiomontanus_5deg", "labelKey": "settings.semanticRegiomontanusFiveDegrees"},
        ),
    },
    {
        "key": "aspect_frame",
        "labelKey": "settings.aspects",
        "options": (
            {"value": "", "labelKey": "settings.semanticUseSourceDefinition"},
            {"value": "degree", "labelKey": "settings.semanticDegreeAspects"},
            {"value": "sign", "labelKey": "settings.semanticSignConfigurations"},
        ),
    },
    {
        "key": "point_frame",
        "labelKey": "settings.semanticFieldPointFrame",
        "options": (
            {"value": "", "labelKey": "settings.semanticUseSourceDefinition"},
            {"value": "degree", "labelKey": "dirview.degree"},
            {"value": "sign", "labelKey": "settings.signs"},
            {"value": "unresolved", "labelKey": "settings.semanticUnresolved"},
        ),
    },
    {
        "key": "orb_policy",
        "labelKey": "settings.semanticFieldAspectOrbs",
        "options": (
            {"value": "", "labelKey": "settings.semanticUseSourceDefinition"},
            {"value": "configured", "labelKey": "settings.semanticConfiguredOrbs"},
            {"value": "lilly_moiety", "labelKey": "settings.semanticLillyMoiety"},
            {"value": "unresolved", "labelKey": "settings.semanticUnresolved"},
        ),
    },
    {
        "key": "point_orb_policy",
        "labelKey": "settings.semanticFieldPointOrbs",
        "options": (
            {"value": "", "labelKey": "settings.semanticUseSourceDefinition"},
            {"value": "configured", "labelKey": "settings.semanticConfiguredOrbs"},
            {"value": "lilly_moiety", "labelKey": "settings.semanticLillyMoiety"},
            {"value": "exact", "labelKey": "aspectList.exact"},
            {"value": "unresolved", "labelKey": "settings.semanticUnresolved"},
        ),
    },
    {
        "key": "dignity_frame",
        "labelKey": "settings.tabDignities",
        "options": (
            {"value": "", "labelKey": "settings.semanticUseSourceDefinition"},
            {"value": "active", "labelKey": "settings.semanticCurrentDignities"},
            {"value": "hellenistic", "labelKey": "settings.semanticHellenisticDignities"},
            {"value": "lilly", "labelKey": "settings.semanticLillyDignities"},
        ),
    },
    {
        "key": "solar_condition_profile",
        "labelKey": "settings.solarCondition",
        "options": (
            {"value": "", "labelKey": "settings.semanticUseSourceDefinition"},
            {"value": "active", "labelKey": "settings.semanticCurrentSolarCondition"},
            {"value": "late_hellenistic", "labelKey": "settings.solarConditionLateHellenistic"},
            {"value": "al_qabisi", "labelKey": "settings.solarConditionAlQabisi"},
            {"value": "ibn_ezra", "labelKey": "settings.solarConditionIbnEzra"},
            {"value": "lilly_1647", "labelKey": "settings.solarConditionWilliamLilly"},
            {"value": "morin_1661", "labelKey": "settings.solarConditionMorin"},
            {"value": "unresolved", "labelKey": "settings.semanticUnresolved"},
        ),
    },
)


MIRRORED_SECTIONS: tuple[dict, ...] = (
    {
        "id": "astrocartography",
        "tabId": "astrocartography",
        "menuId": "menu.options.quick.astrocartography",
        "label": "Astrocartography",
        "labelKey": "settings.astrocartography",
        "settings": [
            {"id": "astrocart-ecliptic", "group": "display", "field": "astrocart_show_ecliptic", "kind": "boolean", "label": "Ecliptic and zodiac signs", "labelKey": "settings.astrocartEcliptic"},
            {"id": "astrocart-equator", "group": "display", "field": "astrocart_show_equator", "kind": "boolean", "label": "Celestial equator", "labelKey": "settings.astrocartEquator"},
            {"id": "astrocart-asc-circle", "group": "display", "field": "astrocart_show_asc_circle", "kind": "boolean", "label": "Ascendant line", "labelKey": "settings.astrocartAscCircle"},
            {"id": "astrocart-mc-circle", "group": "display", "field": "astrocart_show_mc_circle", "kind": "boolean", "label": "Midheaven / Imum Coeli great circle", "labelKey": "settings.astrocartMcCircle"},
            {"id": "astrocart-house-lines", "group": "display", "field": "astrocart_show_house_lines", "kind": "boolean", "label": "House lines", "labelKey": "settings.astrocartHouseLines"},
            {"id": "astrocart-zodiac-lines", "group": "display", "field": "astrocart_show_zodiac_lines", "kind": "boolean", "label": "Zodiac lines", "labelKey": "settings.astrocartZodiacLines"},
            {"id": "astrocart-country-labels", "group": "display", "field": "astrocart_show_country_labels", "kind": "boolean", "label": "Show countries", "labelKey": "settings.astrocartCountryLabels"},
            {"id": "astrocart-eclipse-details", "group": "display", "field": "astrocart_show_eclipse_details", "kind": "boolean", "label": "Eclipse detail lines", "labelKey": "settings.astrocartEclipseDetails"},
        ],
    },
)


def registry_payload() -> dict:
    """Return a mutation-safe JSON payload consumed by React and tests."""
    return {
        "version": 1,
        "tabs": deepcopy(list(SETTINGS_TABS)),
        "mirroredSections": deepcopy(list(MIRRORED_SECTIONS)),
        "themePresets": deepcopy(list(THEME_PRESET_DEFINITIONS)),
        "corpusSemanticFields": deepcopy(list(CORPUS_SEMANTIC_FIELDS)),
    }
