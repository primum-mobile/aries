"""Compact Time Lords lanes on the Graphic Ephemeris UT axis."""

import math

import zodiacalreleasing

from .chart_service import chart_snapshot_service

ZR_PERIOD_BINDING_KEYS = ("releaser", "start_sign", "apply_spirit_shift")
# The part of the ZR period binding one chart owns (the releaser and the
# Spirit shift are shared options).
ZR_CHART_BINDING_KEYS = ("start_sign",)

# Period rulers are chart body ids, as the Time Lord lists carry them: the
# seven planets 0..6, and the lunar nodes of Vimshottari (Rahu, Ketu) and
# Firdaria as the chart's North Node 10 and South Node 11 (common.common.Planets
# 'K' and 'L'). On the ephemeris plate both 10 and 11 are North Node curves
# (mean and true), so a node ruler never takes the plate's curve, glyph or
# position: the payload names its glyph (`rulerGlyphs`) and its start sign
# is left out.
NORTH_NODE_LORD = 10
SOUTH_NODE_LORD = 11
NODE_LORDS = frozenset({NORTH_NODE_LORD, SOUTH_NODE_LORD})


def _valid_periods(periods) -> list[tuple[float, float, int]]:
    return sorted(
        (start, end, ruler)
        for start, end, ruler in periods
        if isinstance(ruler, int) and (0 <= ruler < 7 or ruler in NODE_LORDS)
        and start is not None and end is not None
        and math.isfinite(start) and math.isfinite(end) and start < end
    )


def _with_start_signs(payload: dict) -> dict:
    """Append to each period the sign its ruler transits at the period's start
    (0 Aries .. 11 Pisces, in the plate's zodiac: the same longitude context
    and call as the plate curves, `_daily_samples`), so the lane can take the
    curve's dignity ink. A period whose position cannot be computed keeps
    its three fields."""
    import astrology
    import planets

    from .ephemeris_service import _longitude_context

    context = _longitude_context(chart_snapshot_service.options)
    with context.activate():

        def signed(source):
            periods = []
            for start, end, ruler in source:
                if ruler in NODE_LORDS:
                    periods.append((start, end, ruler))
                    continue
                try:
                    _serr, ecl = astrology.swe_calc_ut(float(start), int(ruler), context.flags)
                    lon = float(ecl[planets.Planet.LONG])
                except Exception:
                    lon = math.nan
                periods.append(
                    (start, end, ruler, int(lon % 360.0 // 30.0)) if math.isfinite(lon) else (start, end, ruler)
                )
            return periods

        payload["periods"] = signed(payload["periods"])
        if "subLevels" in payload:
            payload["subLevels"] = [
                {**sub_level, "periods": signed(sub_level["periods"])} for sub_level in payload["subLevels"]
            ]
    return payload


def _with_planet_colors(payload: dict, radix, *, start_signs: bool = True) -> dict:
    """Each ruling or contacted planet's radix glyph colour, exactly as the
    wheel paints it (`inspector_service._body_colour`, the graphchart port the
    Inspector and chart overlays use, with its live `chart_body_color_role`):
    dignity or planet colours per the global option, in the active style's
    palette, never the ephemeris plate's ink mode. Keyed by planet id."""
    from .display_palette import chart_body_color_role, effective_display_options
    from .inspector_service import _body_colour
    from .tables_service import _planet_glyph, _rgb_hex

    options = effective_display_options(chart_snapshot_service.options)
    rulers = {period[2] for period in payload["periods"]}
    rulers.update(period[2] for sub_level in payload.get("subLevels", ()) for period in sub_level["periods"])
    ids = set(rulers)
    ids.update(contact["planetId"] for contact in payload.get("contacts", ()) if contact["planetId"] >= 0)
    colors = {}
    for planet_id in sorted(ids):
        rgb = _body_colour(radix, planet_id, options)
        entry = {}
        hex_color = _rgb_hex(rgb)
        if hex_color:
            entry["colorHex"] = hex_color
        role = chart_body_color_role(options, radix, planet_id, resolved_color=rgb)
        if role:
            entry["colorRole"] = role
        if entry:
            colors[str(planet_id)] = entry
    payload["planetColors"] = colors
    glyphs = {str(planet_id): _planet_glyph(planet_id) for planet_id in sorted(rulers & NODE_LORDS)}
    if glyphs:
        payload["rulerGlyphs"] = glyphs
    return _with_start_signs(payload) if start_signs else payload


def _from_point(label, glyph=None, short_label=None, label_key=None) -> dict | None:
    """The point a lane currently runs from, as the lane menu's choice shows it:
    the AriesMorinus glyph when it has one, its name, an optional short name.
    A `labelKey` names a frontend catalog key the lane renders in place of
    the (English) label."""
    if not label:
        return None
    point = {"label": str(label)}
    if glyph:
        point["glyph"] = str(glyph)
    if short_label and short_label != label:
        point["shortLabel"] = str(short_label)
    if label_key:
        point["labelKey"] = str(label_key)
    return point


def _planet_from_point(planet_id: int) -> dict | None:
    """A planet as a from-point: its AriesMorinus glyph and localized name."""
    from .tables_service import _planet_export_name, _planet_glyph

    return _from_point(_planet_export_name(planet_id), _planet_glyph(planet_id))


def _zr_from_point(resolution, options, start_sign: int) -> dict | None:
    import common

    from webapp.frontend.scripts.export_chart_json import lot_label_short_name

    from .tables_service import _signs, _txt

    releaser = resolution["releaser"]
    if releaser == zodiacalreleasing.RELEASER_FORTUNE:
        return _from_point(_txt("ZRReleaserFortune", "Fortune"), common.common.fortune)
    if releaser == zodiacalreleasing.RELEASER_SIGN:
        signs = _signs(options)
        sign = int(start_sign) % 12
        return _from_point(zodiacalreleasing.sign_names()[sign], signs[sign] if sign < len(signs) else "")
    if releaser == zodiacalreleasing.RELEASER_SPIRIT:
        return _from_point(_txt("ZRReleaserSpirit", "Spirit (Daimon)"), short_label=_txt("ZRReleaserSpiritShort", "Spirit"))
    # Another Lot: its name, with the chart's short Lot name where it has one.
    name = zodiacalreleasing.arabic_part_name_from_releaser(releaser)
    return _from_point(name, short_label=lot_label_short_name(name) if name else None)


def _jd_levels(radix, levels) -> dict:
    """List periods (level -> [(start, end, ruler)] in chart datetimes) as a
    lane: level 1 the chapters, every deeper level a strip."""
    from .tables_service import _period_bound_jd_ut

    def jd_periods(periods):
        return _valid_periods(
            (_period_bound_jd_ut(radix, start), _period_bound_jd_ut(radix, end), int(ruler))
            for start, end, ruler in periods
        )

    payload = {"periods": jd_periods(levels.get(1, ()))}
    deeper = sorted(level for level in levels if level > 1)
    if deeper:
        payload["subLevels"] = [{"level": level, "periods": jd_periods(levels[level])} for level in deeper]
    return payload


def _is_bc(radix) -> bool:
    return bool(getattr(getattr(radix, "time", None), "bc", False))


def _vimshottari_lane(workspace, owner: str, options) -> dict:
    """The Vimshottari list's periods (its producer, effective binding and
    depth): mahadasha, antardasha and pratyantardasha. Rahu and Ketu are the
    list's North and South Node ids."""
    from .tables_service import _vimshottari_effective_binding, vimshottari_timeline

    context = workspace.table_context(owner, requested_table_id="vimshottari")
    radix = context["chart"]
    if _is_bc(radix):
        return _with_planet_colors({"periods": []}, radix)
    binding = _vimshottari_effective_binding(options, context.get("binding"))
    timeline, resolved = vimshottari_timeline(radix, options, binding)
    levels: dict[int, list] = {}
    for row in timeline.rows:
        levels.setdefault(int(row["level"]), []).append((row["start"], row["end"], int(row["planet"])))
    return _with_planet_colors({**_jd_levels(radix, levels), "fromPoint": _vimshottari_from_point(timeline, resolved)}, radix)


def _vimshottari_from_point(timeline, resolved) -> dict | None:
    """The list's anchor: the Moon (its glyph) with the nakshatra the
    sequence starts from as the list names it (`startNakshatraKey`); the
    Ascendant anchor is written as text, as angles always are."""
    import astrology
    import vimshottari

    from .tables_service import _planet_glyph, _txt

    if resolved.get("anchor") == vimshottari.ANCHOR_ASCENDANT:
        return _from_point(_txt("Asc", "Asc"))
    key = timeline.start_nakshatra_key
    return _from_point(
        key.replace("_", " ").title(), _planet_glyph(astrology.SE_MOON), label_key=f"nakshatra.{key}",
    )


def _decennials_lane(workspace, owner: str, options) -> dict:
    """The Decennials list's periods under its binding: levels 1 and 2 from
    its main rows, level 3 from its lower-level method under every level 2."""
    from .tables_service import decennial_binding, decennial_main_rows

    context = workspace.table_context(owner, requested_table_id="decennials")
    radix = context["chart"]
    resolved = None if _is_bc(radix) else decennial_binding(radix, context.get("binding"))
    if resolved is None:
        return _with_planet_colors({"periods": []}, radix)
    levels: dict[int, list] = {1: [], 2: [], 3: []}
    for row in decennial_main_rows(radix, options, resolved):
        level = int(row.get("level", 0))
        if level not in (1, 2):
            continue
        levels[level].append((row["start"], row["end"], int(row["planet"])))
        if level == 2:
            levels[3].extend(
                (child["start"], child["end"], int(child["planet"]))
                for child in resolved["lower_level_builder"](radix, options, row, level=3)
            )
    payload = _jd_levels(radix, levels)
    # The starting planet the list's start selector chose: its first chapter's lord.
    if levels[1]:
        payload["fromPoint"] = _planet_from_point(levels[1][0][2])
    return _with_planet_colors(payload, radix)


def _firdaria_lane(workspace, owner: str, options) -> dict:
    """The Firdaria list's major periods and sub-periods under its binding;
    the node majors (no sub-periods) are the North and South Node."""
    from .tables_service import FIRDARIA_BODY_IDS, firdaria_schedule

    context = workspace.table_context(owner, requested_table_id="firdaria")
    radix = context["chart"]
    if _is_bc(radix):
        return _with_planet_colors({"periods": []}, radix)
    _fird, _years, _bonatti, mains = firdaria_schedule(radix, options, context.get("binding"))
    levels: dict[int, list] = {1: [], 2: []}
    for main in mains:
        levels[1].append((main["start"], main["end"], FIRDARIA_BODY_IDS[int(main["planet"])]))
        levels[2].extend(
            (start, end, FIRDARIA_BODY_IDS[int(planet)]) for _subrow, planet, start, end in main["subs"]
        )
    payload = _jd_levels(radix, levels)
    # The sequence's first lord (the sect light, or as the list's order begins).
    if levels[1]:
        payload["fromPoint"] = _planet_from_point(levels[1][0][2])
    return _with_planet_colors(payload, radix)


_PERIOD_LANES = {
    "vimshottari": _vimshottari_lane,
    "decennials": _decennials_lane,
    "firdaria": _firdaria_lane,
}


def time_lord_timeline(workspace, document_id: str, technique: str) -> dict:
    from .tables_service import (
        ZR_MAX_LEVEL,
        _period_bound_jd_ut,
        _txt,
        _zr_resolution,
        normalize_profect_from,
        profect_from_options,
        profection_periods,
        zodiacal_releasing_levels,
        zr_binding_options,
    )

    owner = workspace.ephemeris_radix_document_id(document_id)
    options = chart_snapshot_service.options
    if technique in _PERIOD_LANES:
        return _PERIOD_LANES[technique](workspace, owner, options)
    if technique == "circumambulation":
        from primdirs import PrimDirs

        from .directions_service import circumambulation_service, directions_service

        # The term periods are the Circumambulation list's; the marks are every
        # row of the radix's Primary Directions list, direct and converse
        # (its own producer and options). The view filters direct/converse.
        payload = circumambulation_service.circumambulations(
            document_id=owner,
            use_exact_oa=getattr(options, "pdcircumoa", 0) == PrimDirs.CIRCUM_OA_USE_PD,
            compact_timeline=True,
        )
        payload["periods"] = _valid_periods(payload["periods"])
        payload["contacts"] = directions_service.primary_direction_timeline(document_id=owner)
        radix = directions_service._load_radix_context(None, "Morinus", document_id=owner)[0]
        # The lane menu: the Circumambulation list's Method option and its
        # significator drawer (the shared significator on the owning radix).
        significator = payload.pop("customSignificator", None)
        payload["menu"] = {
            "bindingDocumentId": owner,
            "useExactOa": getattr(options, "pdcircumoa", 0) == PrimDirs.CIRCUM_OA_USE_PD,
            "significatorId": (significator or {}).get("id") or "default:asc",
            "significators": payload.pop("significators", []),
        }
        payload["fromPoint"] = next(
            (
                _from_point(item.get("label"), item.get("glyph"))
                for item in payload["menu"]["significators"]
                if item.get("id") == payload["menu"]["significatorId"]
            ),
            None,
        )
        return _with_planet_colors(payload, radix)

    if technique == "profections":
        context = workspace.table_context(owner, requested_table_id="profections_table")
        radix = context["chart"]
        profect_from = normalize_profect_from(radix, options, (context.get("binding") or {}).get("profect_from"))
        annual, monthly = profection_periods(radix, options, count=150, profect_from=profect_from)

        def jd_periods(periods):
            return _valid_periods(
                (_period_bound_jd_ut(radix, start), _period_bound_jd_ut(radix, end), ruler)
                for start, end, ruler in periods
            )

        # The lane menu's choices: the Profections list's mode options.
        menu = {
            "bindingDocumentId": owner,
            "profectFrom": profect_from,
            "binding": dict(context.get("binding") or {}),
            "profectFromOptions": profect_from_options(radix, options),
            "zodiacal": bool(getattr(options, "zodprof", True)),
            "useZodProjs": bool(getattr(options, "usezodprojsprof", False)),
        }
        chosen = next((o for o in menu["profectFromOptions"] if o.get("value") == profect_from), None)
        return _with_planet_colors(
            {
                "periods": jd_periods(annual),
                "subLevels": [{"level": 2, "periods": jd_periods(monthly)}],
                "menu": menu,
                "fromPoint": _from_point(chosen.get("label"), chosen.get("glyph")) if chosen else None,
            },
            radix,
        )

    context = workspace.table_context(owner, requested_table_id="zodiacal_releasing")
    binding = context.get("binding") or {}
    radix = context["chart"]
    period_binding = {key: binding[key] for key in ZR_PERIOD_BINDING_KEYS if key in binding}
    levels = zodiacal_releasing_levels(radix, options, period_binding, depth=ZR_MAX_LEVEL)

    def zr_periods(rows):
        # A ZR period is a sign: its start sign is the period's own sign
        # (not its ruler's transit position), its ruler that sign's ruler.
        periods = []
        for row in rows:
            start = _period_bound_jd_ut(radix, row["start"])
            end = _period_bound_jd_ut(radix, row["end"])
            if start is None or end is None or not (math.isfinite(start) and math.isfinite(end)) or start >= end:
                continue
            periods.append((start, end, int(row["ruler"]), int(row["sign"]) % 12))
        return sorted(periods)

    # The lane menu writes the ZR list's own binding on the owning document.
    resolution = _zr_resolution(radix, options, period_binding)
    payload = {
        "periods": zr_periods(levels[0]) if levels else [],
        "menu": {
            "bindingDocumentId": owner,
            "releaser": resolution["releaser"],
            "startSign": resolution["start_sign"],
            "applySpiritShift": resolution["apply_spirit_shift"],
            "options": zr_binding_options(resolution["arabic_part_releaser_options"], options),
            "shiftLabel": _txt("ZRApplySpiritShift", "Apply Spirit↔Fortune shift"),
        },
    }
    payload["fromPoint"] = _zr_from_point(resolution, options, resolution["start_sign"])
    if len(levels) > 1:
        payload["subLevels"] = [
            {"level": index + 1, "periods": zr_periods(rows)} for index, rows in enumerate(levels) if index > 0
        ]
    return _with_planet_colors(payload, radix, start_signs=False)
