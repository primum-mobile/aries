# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Every keyboard shortcut Aries has, in one place.

The daemon manifest serves these rows to the app. The Help pane (Quick Start),
the Urania walkthrough, the README and doc/aries-help.md are all built from
them, so a shortcut added here appears everywhere. Run
`make shortcut-docs` after changing this file; `make check` fails while the
README, the Quickstart guide or the frontend fallback manifest are out of step.

Row fields:
  keys       glyph notation shown to the user ("⌘ ⇧ E", "← / →").
  label      English fallback; the app shows the ``labelKey`` translation.
  labelKey   frontend locale key for the action.
  group      Help section id (see HELP_SECTIONS); never shown as text.
  commandId  only when the manifest dispatcher owns the binding. Rows without
             one document a handler that lives elsewhere (native menu, a view).
"""

# Stable arrow IDs shared by sessions, cursor steppers and daemon commands.
NAVIGATION_KEYCODES = {'left': 314, 'up': 315, 'right': 316, 'down': 317}
NAVIGATION_NUMPAD_KEYCODES = {'left': 376, 'up': 377, 'right': 378, 'down': 379}


# The hint shown beside a sidebar launcher. Only live bindings appear here.
LAUNCHER_SHORTCUTS = {
	'new_chart': 'CmdOrCtrl+N',
	'open_chart': 'CmdOrCtrl+O',
	'here_and_now': 'CmdOrCtrl+R',
	'astrocart': 'CmdOrCtrl+A',
	'search_module': 'CmdOrCtrl+F',
	'synastry': 'CmdOrCtrl+Y',
	'transits': 'T',
	'solar_return': 'R',
	'lunar_return': 'L',
	'secondary_chart': 'S',
	'profections_chart': 'P',
	'primary_directions': 'D',
	'circumambulation': 'C',
	'eclipses': 'E',
	'zodiacal_releasing': 'Z',
	'synodic_cycles': 'Q',
	'aspect_list': 'X',
	'ephemeris': 'G',
}


def workspace_shortcut(action_id):
	return LAUNCHER_SHORTCUTS.get(action_id, '')


# Single letters that open a technique or toggle a chart layer. The manifest
# dispatcher owns these keys. A (key, action_id) pair takes the launcher's
# label; the layer toggles are full rows.
CHART_KEYS = (
	('T', 'transits'),
	('R', 'solar_return'),
	('L', 'lunar_return'),
	('S', 'secondary_chart'),
	{'keys': 'A', 'label': 'Toggle aspects', 'labelKey': 'help.shortcut.aspects', 'group': 'CHART MODES', 'commandId': 'toggle-aspects'},
	{'keys': 'M', 'label': 'Toggle minor aspects', 'labelKey': 'help.shortcut.minorAspects', 'group': 'CHART MODES', 'commandId': 'toggle-minor-aspects'},
	('P', 'profections_chart'),
	('D', 'primary_directions'),
	('C', 'circumambulation'),
	('E', 'eclipses'),
	('Z', 'zodiacal_releasing'),
	('Q', 'synodic_cycles'),
	('X', 'aspect_list'),
	('G', 'ephemeris'),
	{'keys': 'H', 'label': 'Toggle houses', 'labelKey': 'help.shortcut.houses', 'group': 'CHART MODES', 'commandId': 'toggle-houses'},
)


# Workspace keys the manifest dispatcher owns (? reveals the key-hint bar from
# its own handler, so it has no commandId).
TAURI_MANIFEST_SHORTCUT_ROWS = (
	{'keys': '?', 'label': 'Show key hints', 'labelKey': 'help.shortcut.showKeyHints', 'group': 'WORKSPACE'},
	{'keys': 'I', 'label': 'Toggle Inspector', 'labelKey': 'help.shortcut.inspector', 'group': 'WORKSPACE', 'commandId': 'toggle-inspector'},
	{'keys': '⌘ E', 'label': 'Edit chart data', 'labelKey': 'help.shortcut.editData', 'group': 'WORKSPACE', 'commandId': 'menu.data'},
	{'keys': 'N', 'label': 'Notes', 'labelKey': 'notes.title', 'group': 'WORKSPACE', 'commandId': 'toggle-notes'},
	# The bottom Speculum pane: the editor "toggle panel" key on every platform.
	{'keys': '⌘ J', 'label': 'Speculum', 'labelKey': 'table.positions', 'group': 'WORKSPACE', 'commandId': 'toggle-speculum-pane'},
	{'keys': '⌘ A', 'label': 'Astrocartography', 'labelKey': 'settings.astrocartography', 'group': 'WORKSPACE', 'commandId': 'astrocartography'},
	{'keys': '⇧ E', 'label': 'Events', 'labelKey': 'chartEvents.title', 'group': 'WORKSPACE', 'commandId': 'toggle-events'},
	# The List glyph in the sidebar corner: the chart tab's last list, or home from it.
	{'keys': '⇧ L', 'label': 'List', 'labelKey': 'optmenu.list', 'group': 'WORKSPACE', 'commandId': 'toggle-list'},
	{'keys': '⌘ ⇧ E', 'label': 'Chart Style Lab', 'labelKey': 'styleLab.title', 'group': 'WORKSPACE', 'commandId': 'open-style-lab'},
	{'keys': '⌥ A', 'label': 'In mundo', 'labelKey': 'chartmenu.ascensional', 'group': 'WORKSPACE', 'commandId': 'ascensional-view'},
	{'keys': '⌥ E', 'label': 'Export poster', 'labelKey': 'astrolabe.poster.saveTitle', 'group': 'WORKSPACE', 'commandId': 'export-poster'},
	# Same command as View > Square Chart. Option+M types "µ" on macOS, so the
	# frontend matches the physical key (see manifest-shortcuts.ts).
	{'keys': '⌥ M', 'label': 'Square chart', 'labelKey': 'help.shortcut.squareChart', 'group': 'WORKSPACE', 'commandId': 'menu.chart.square'},
	{'keys': '⌘ ⇧ H', 'label': 'Cycle house system', 'labelKey': 'nativeMenu.cycleHouseSystem', 'group': 'WORKSPACE', 'commandId': 'quick.options.house:next'},
	{'keys': '⌘ ,', 'label': 'Settings', 'labelKey': 'help.shortcut.settings', 'group': 'WORKSPACE', 'commandId': 'menu.app.settings'},
)


# Bound but deliberately left out of Help and every public list.
TAURI_HIDDEN_SHORTCUT_ROWS = (
	{'keys': '⌘ ⇧ 0', 'commandId': 'toggle-presentation-cursor'},
)


# Native menu chords the manifest dispatcher also owns, for the page-drawn
# menu on Windows and in the browser.
LIVE_ACCELERATOR_ROWS = (
	{'keys': '⌘ W', 'label': 'Close active document', 'labelKey': 'help.shortcut.closeDocument', 'group': 'WORKSPACE', 'commandId': 'workspace.close-active'},
	{'keys': '⌘ F', 'label': 'Calendar & Search', 'labelKey': 'sidebar.action.transit-search', 'group': 'WORKSPACE', 'commandId': 'transit-search'},
	{'keys': '⌘ Y', 'label': 'Synastry', 'labelKey': 'sidebar.action.synastry', 'group': 'WORKSPACE', 'commandId': 'synastry'},
	{'keys': '⌘ ⇧ R', 'label': 'Relocate chart', 'labelKey': 'help.shortcut.relocate', 'group': 'WORKSPACE', 'commandId': 'relocate'},
)


# Keys whose handlers live in the frontend or the native shell. Listed for Help
# only: a commandId here would register a second handler.
TAURI_LIVE_SHORTCUT_ROWS = (
	{'keys': '^', 'label': 'Toggle sidebar', 'labelKey': 'toolbar.toggleSidebar', 'group': 'WORKSPACE'},
	{'keys': '⌘ B', 'label': 'Toggle sidebar', 'labelKey': 'toolbar.toggleSidebar', 'group': 'WORKSPACE'},
	{'keys': '⌘ G', 'label': 'Cycle secondary view', 'labelKey': 'nativeMenu.cycleSecondaryView', 'group': 'WORKSPACE'},
	{'keys': '⌘ ⇧ A', 'label': 'Appearance', 'labelKey': 'appearance.title', 'group': 'WORKSPACE'},
	# Transit and here-and-now stepping (engine/cursor_steppers.py).
	{'keys': '← / →', 'label': 'Go back or forward in time. One day at a time in transit charts.', 'labelKey': 'help.shortcut.contextualStep', 'group': 'TIME STEP'},
	{'keys': '⇧ + ← / →', 'label': 'Go back or forward one hour', 'labelKey': 'help.shortcut.finerStep', 'group': 'TIME STEP'},
	{'keys': '⌥ + ← / →', 'label': 'Go back or forward one minute', 'labelKey': 'help.shortcut.finestStep', 'group': 'TIME STEP'},
	{'keys': '⇧ + ⌥ + ← / →', 'label': 'Go back or forward one second', 'labelKey': 'help.shortcut.secondStep', 'group': 'TIME STEP'},
	{'keys': '↑ / ↓', 'label': 'In transit charts, go forward (↑) or back (↓) one week.', 'labelKey': 'help.shortcut.weekOrListStep', 'group': 'TIME STEP'},
	{'keys': '⇧ + ↑ / ↓', 'label': 'Jump to the next (↑) or previous (↓) new, half, or full moon', 'labelKey': 'help.shortcut.lunarQuarter', 'group': 'TIME STEP'},
	{'keys': '⌥ + ↑ / ↓', 'label': 'Go back or forward one month', 'labelKey': 'help.shortcut.monthStep', 'group': 'TIME STEP'},
	{'keys': '⇧ + ⌥ + ↑ / ↓', 'label': 'Go back or forward one year', 'labelKey': 'help.shortcut.yearStep', 'group': 'TIME STEP'},
	{'keys': 'Space', 'label': 'Reset Chart', 'labelKey': 'help.shortcut.resetInitialChart', 'group': 'TIME STEP'},
	{'keys': 'Tab', 'label': 'Toggle the dashboard on a single zodiacal chart. In a comparison, switch between combined and single views.', 'labelKey': 'help.shortcut.toggleComparisonOrDashboard', 'group': 'VIEW'},
	{'keys': '⇧ Tab', 'label': 'Toggle the dashboard on any chart that has one: biwheels, composites and single charts.', 'labelKey': 'help.shortcut.dashboardAnyChart', 'group': 'VIEW'},
	{'keys': 'Esc', 'label': 'Close panel or overlay', 'labelKey': 'help.shortcut.closePanel', 'group': 'VIEW'},
	{'keys': '⇧ ⇧', 'label': 'Open Spotlight', 'labelKey': 'help.shortcut.openSpotlight', 'group': 'VIEW'},
	{'keys': '0–9', 'label': 'Open Spotlight with the digit you type', 'labelKey': 'help.shortcut.openSpotlightSeeded', 'group': 'VIEW'},
)


# Keys that work only in one chart kind, view or pane. Each group is its own
# Help section; the same keys may appear in several groups.
VIEW_SHORTCUT_ROWS = (
	# engine/cursor_steppers.py ProgressionStepper
	{'keys': '← / →', 'label': 'Go back or forward one month', 'labelKey': 'help.shortcut.monthStep', 'group': 'PROGRESSIONS'},
	{'keys': '⇧ + ← / →', 'label': 'Go back or forward one week', 'labelKey': 'help.shortcut.weekStep', 'group': 'PROGRESSIONS'},
	{'keys': '⌥ + ← / →', 'label': 'Go back or forward one day', 'labelKey': 'help.shortcut.dayStep', 'group': 'PROGRESSIONS'},
	{'keys': '↑ / ↓', 'label': 'Go back or forward one year', 'labelKey': 'help.shortcut.yearStep', 'group': 'PROGRESSIONS'},
	# ProfectionStepper
	{'keys': '← / →', 'label': 'Go back or forward one year', 'labelKey': 'help.shortcut.yearStep', 'group': 'PROFECTIONS'},
	{'keys': '⇧ + ← / →', 'label': 'Go back or forward one month', 'labelKey': 'help.shortcut.monthStep', 'group': 'PROFECTIONS'},
	{'keys': '⌥ + ← / →', 'label': 'Go back or forward one day', 'labelKey': 'help.shortcut.dayStep', 'group': 'PROFECTIONS'},
	{'keys': '↑ / ↓', 'label': 'Go to the solar return that begins the profection year', 'labelKey': 'help.shortcut.profectionYearStart', 'group': 'PROFECTIONS'},
	# SolarRevolutionStepper
	{'keys': '← / →', 'label': 'Go back or forward one year', 'labelKey': 'help.shortcut.yearStep', 'group': 'SOLAR_RETURNS'},
	{'keys': '⇧ + ← / →', 'label': 'Move the Sun back or forward 30°', 'labelKey': 'help.shortcut.sunThirtyDegrees', 'group': 'SOLAR_RETURNS'},
	{'keys': '⌥ + ← / →', 'label': 'Move the Sun back or forward 1°', 'labelKey': 'help.shortcut.sunOneDegree', 'group': 'SOLAR_RETURNS'},
	# Transits (any event chart) in mundo: Ascensional Transits cadence
	# (workspace_service._navigate_ascensional_key). Up and down keep the
	# transit steps.
	{'keys': '← / →', 'label': 'Go back or forward one degree of MDO', 'labelKey': 'help.shortcut.mdoDegreeStep', 'group': 'IN_MUNDO_TRANSITS'},
	{'keys': '⇧ + ← / →', 'label': 'Go back or forward one minute', 'labelKey': 'help.shortcut.finestStep', 'group': 'IN_MUNDO_TRANSITS'},
	{'keys': '⌥ + ← / →', 'label': 'Go back or forward one second', 'labelKey': 'help.shortcut.secondStep', 'group': 'IN_MUNDO_TRANSITS'},
	# CycleRevolutionStepper
	{'keys': '← / →', 'label': 'Go to the previous or next return', 'labelKey': 'help.shortcut.returnStep', 'group': 'RETURNS'},
	{'keys': '⇧ + ← / →', 'label': 'In planetary returns, go to the previous or next phase with the Sun', 'labelKey': 'help.shortcut.synodicPhaseStep', 'group': 'RETURNS'},
	# lib/chart/pd-list-navigation.ts
	{'keys': '← / →', 'label': 'Go back or forward one year', 'labelKey': 'help.shortcut.yearStep', 'group': 'DIRECTIONS_LIST'},
	{'keys': '⇧ + ← / →', 'label': 'Go back or forward one month', 'labelKey': 'help.shortcut.monthStep', 'group': 'DIRECTIONS_LIST'},
	{'keys': '⌥ + ← / →', 'label': 'Go back or forward one week', 'labelKey': 'help.shortcut.weekStep', 'group': 'DIRECTIONS_LIST'},
	# astrolabe-view.tsx: the arrows move the directed arc unless the
	# Astrolabe follows chart time.
	{'keys': 'Tab', 'label': 'Show the next projection', 'labelKey': 'help.shortcut.nextProjection', 'group': 'ASTROLABE'},
	{'keys': '← / →', 'label': 'Move the directed arc one year', 'labelKey': 'help.shortcut.arcYear', 'group': 'ASTROLABE'},
	{'keys': '⇧ + ← / →', 'label': 'Move the directed arc one month', 'labelKey': 'help.shortcut.arcMonth', 'group': 'ASTROLABE'},
	{'keys': '⌥ + ← / →', 'label': 'Move the directed arc one week', 'labelKey': 'help.shortcut.arcWeek', 'group': 'ASTROLABE'},
	{'keys': '↑ / ↓', 'label': 'Jump to the next (↑) or previous (↓) direction', 'labelKey': 'help.shortcut.nextDirection', 'group': 'ASTROLABE'},
	{'keys': 'Space', 'label': 'Return the arc to the radix', 'labelKey': 'help.shortcut.arcToRadix', 'group': 'ASTROLABE'},
	{'keys': '+ / −', 'label': 'Zoom in or out', 'labelKey': 'help.shortcut.zoom', 'group': 'ASTROLABE'},
	# graph-ephemeris-view.tsx and lib/chart/ephemeris-camera.ts
	{'keys': '← / →', 'label': 'Go back or forward one month', 'labelKey': 'help.shortcut.monthStep', 'group': 'GRAPHIC_EPHEMERIS'},
	{'keys': '⇧ + ← / →', 'label': 'Go back or forward one day', 'labelKey': 'help.shortcut.dayStep', 'group': 'GRAPHIC_EPHEMERIS'},
	{'keys': '↑ / ↓', 'label': 'Go back or forward one year', 'labelKey': 'help.shortcut.yearStep', 'group': 'GRAPHIC_EPHEMERIS'},
	{'keys': 'Space', 'label': 'Return to the opening view', 'labelKey': 'help.shortcut.openingView', 'group': 'GRAPHIC_EPHEMERIS'},
	{'keys': 'Tab', 'label': 'Show or hide the radix', 'labelKey': 'help.shortcut.radixLayer', 'group': 'GRAPHIC_EPHEMERIS'},
	{'keys': '+ / −', 'label': 'Zoom in or out', 'labelKey': 'help.shortcut.zoom', 'group': 'GRAPHIC_EPHEMERIS'},
	{'keys': '0', 'label': 'Reset zoom', 'labelKey': 'help.shortcut.resetZoom', 'group': 'GRAPHIC_EPHEMERIS'},
	{'keys': 'Esc', 'label': 'Clear the selection', 'labelKey': 'help.shortcut.clearSelection', 'group': 'GRAPHIC_EPHEMERIS'},
	# chart-events-panel.tsx
	{'keys': 'Enter', 'label': 'Open the event', 'labelKey': 'help.shortcut.openEvent', 'group': 'EVENTS'},
	{'keys': '⇧ + ↑ / ↓', 'label': 'Extend the selection', 'labelKey': 'help.shortcut.extendSelection', 'group': 'EVENTS'},
	{'keys': '⌘ A', 'label': 'Select all', 'labelKey': 'help.shortcut.selectAll', 'group': 'EVENTS'},
	{'keys': '⌘ C', 'label': 'Copy the selected events', 'labelKey': 'help.shortcut.copyEvents', 'group': 'EVENTS'},
	{'keys': '⌘ V', 'label': 'Paste events', 'labelKey': 'help.shortcut.pasteEvents', 'group': 'EVENTS'},
	{'keys': '⌫', 'label': 'Delete the selected events', 'labelKey': 'help.shortcut.deleteEvents', 'group': 'EVENTS'},
	{'keys': 'Esc', 'label': 'Clear the selection', 'labelKey': 'help.shortcut.clearSelection', 'group': 'EVENTS'},
	# system-chart-picker.tsx and collection-tree.tsx
	{'keys': 'Enter', 'label': 'Open the selected chart. Two selected charts open together.', 'labelKey': 'help.shortcut.openCharts', 'group': 'CHART_PICKER'},
	{'keys': '⌫', 'label': 'Delete the selected charts', 'labelKey': 'help.shortcut.deleteCharts', 'group': 'CHART_PICKER'},
	{'keys': 'F2', 'label': 'Rename the selected collection', 'labelKey': 'help.shortcut.renameCollection', 'group': 'CHART_PICKER'},
)

VIEW_GROUPS = frozenset(row['group'] for row in VIEW_SHORTCUT_ROWS)
