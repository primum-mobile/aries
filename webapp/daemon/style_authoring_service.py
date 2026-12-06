# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Validated profile-v2 authoring data for the isolated Chart Style Lab.

The legacy public token catalog remains intentionally closed.  Direct wheel
class properties use their own explicit grammar and are persisted alongside a
style profile without becoming active application options.
"""
from __future__ import annotations

import math
import re
from copy import deepcopy
from typing import Any, Mapping, Optional

from webapp.daemon.style_profile_catalog_generated import STYLE_PROFILE_TOKENS
from webapp.daemon.wheel_geometry_ownership import OUTER_DEGREE_BINDINGS, RADIUS_PRIORITY_ROLES


AUTHORING_OVERRIDE_PREFIX = "authoring.wheel."
CHART_STYLE_PROFILE_SCHEMA_VERSION = 2
CHART_STYLE_CLASS_MANIFEST_VERSION = "wheel-v2"
CHART_STYLE_PROFILE_SCHEMA_URL = "https://aries.app/schemas/chart-style-profile-v2.json"
CHART_AUTHORING_REFERENCE_SPACE = {
    "width": 800,
    "height": 800,
    "wheelRadius": 400,
    "unit": "chart-px",
}
VARIANT_SCOPES = ("classic", "compact", "anglo", "houses", "cusps")
# The Vintage magazine wheel shares the Cusp wheel layout but owns its own
# appearance edits, in its 400-unit frame. Nothing folds into it from Base,
# and it carries appearance only: its geometry is the measured mock-up.
VINTAGE_SCOPE = "vintage"
VINTAGE_CLASSES = frozenset({
    "bodies.inner.glyph", "bodies.inner.position.degree", "bodies.inner.position.minute",
    "bodies.inner.position.sign", "bodies.inner.motion", "houses.inner.label",
    "houses.inner.position.degree", "houses.inner.position.minute", "houses.inner.position.sign",
    "rings.angloCuspOuter", "rings.innerBoundary", "rings.aspectBoundary", "houses.inner.cusp",
    "angles.inner.ray", "angles.inner.arrowhead", "bodies.inner.leader", "aspects.primary.line",
})
VINTAGE_PROPERTIES = frozenset({
    "fontRef", "fontWeight", "fontStyle", "fontSize", "tracking", "color", "opacity",
    "strokeWidth", "strokeStyle", "dashLength", "dashGap", "lineCap", "arrowSize",
})
AUTHORING_SCOPES = ("base", *VARIANT_SCOPES, VINTAGE_SCOPE)


class StyleAuthoringError(ValueError):
    """A profile-v2 class property or profile failed validation."""


TYPOGRAPHY_CLASSES = frozenset({
    "zodiac.signGlyph",
    "subdivisions.term.glyph",
    "subdivisions.decan.glyph",
    "houses.inner.label",
    "houses.inner.position.degree",
    "houses.inner.position.sign",
    "houses.inner.position.minute",
    "houses.outer.label",
    "angles.inner.label",
    "angles.inner.position.degree",
    "angles.inner.position.sign",
    "angles.inner.position.minute",
    "angles.outer.label",
    "bodies.inner.glyph",
    "bodies.inner.motion",
    "bodies.inner.position.degree",
    "bodies.inner.position.sign",
    "bodies.inner.position.minute",
    "bodies.outer.glyph",
    "bodies.outer.motion",
    "bodies.outer.position",
    "bodies.outer.position.minute",
    "aspects.primary.glyph",
    "aspects.interchart.glyph",
    "secondaryRing.fixedStar.label",
    "secondaryRing.asteroid.label",
    "secondaryRing.asteroid.motion",
    "secondaryRing.midpoint.glyph",
    "secondaryRing.midpoint.text",
    "secondaryRing.antiscia.glyph",
    "secondaryRing.antiscia.text",
    "secondaryRing.contraAntiscia.glyph",
    "secondaryRing.contraAntiscia.text",
    "secondaryRing.dodecatemoria.glyph",
    "secondaryRing.dodecatemoria.text",
    "secondaryRing.arabicPart.label",
    "secondaryRing.parallelTransit.glyph",
    "secondaryRing.parallelTransit.text",
    "secondaryRing.parallelTransit.motion",
    "surveil.marker.glyph",
    "surveil.marker.label",
    "surveil.sourceLabel",
    "chartOverlay.information.topLeft",
    "chartOverlay.information.bottomLeft",
    "chartOverlay.houseSystem.bottomRight",
    "chartOverlay.events.dayHour.label",
    "chartOverlay.events.dayHour.glyph",
    "chartOverlay.events.dayHour.trailing",
    "chartOverlay.events.header.label",
    "chartOverlay.events.header.glyph",
    "chartOverlay.events.header.trailing",
    "chartOverlay.events.signal.label",
    "chartOverlay.events.signal.glyph",
    "chartOverlay.events.signal.trailing",
})

LINE_CLASSES = frozenset({
    "rings.outerMaximum",
    "rings.outerHouse",
    "rings.outerDegree",
    "rings.zodiacOuter",
    "rings.innerDegree",
    "rings.zodiacInner",
    "rings.term",
    "rings.angloCuspOuter",
    "rings.innerBoundary",
    "rings.aspectBoundary",
    "rings.houseBoundary",
    "rings.base",
    "zodiac.spoke",
    "zodiac.tick.inner.10deg",
    "zodiac.tick.inner.5deg",
    "zodiac.tick.inner.1deg",
    "zodiac.tick.outer.10deg",
    "zodiac.tick.outer.5deg",
    "zodiac.tick.outer.1deg",
    "zodiac.tick.angloCuspRuler.10deg",
    "zodiac.tick.angloCuspRuler.5deg",
    "zodiac.tick.angloCuspRuler.1deg",
    "zodiac.tick.angloHouseCusp",
    "zodiac.tick.angloAngleRuler",
    "subdivisions.term.boundary",
    "subdivisions.decan.boundary",
    "houses.inner.cusp",
    "houses.outer.cusp",
    "angles.inner.ray",
    "angles.inner.arrowhead",
    "angles.outer.ray",
    "angles.outer.arrowhead",
    "bodies.inner.leader",
    "bodies.outer.leader",
    "bodies.inner.minorDignityOutline",
    "bodies.outer.minorDignityOutline",
    "aspects.primary.line",
    "aspects.interchart.line",
    "aspects.interchart.endpointMarker",
    "secondaryRing.fixedStar.leader",
    "secondaryRing.asteroid.leader",
    "secondaryRing.midpoint.leader",
    "secondaryRing.antiscia.leader",
    "secondaryRing.contraAntiscia.leader",
    "secondaryRing.dodecatemoria.leader",
    "secondaryRing.arabicPart.leader",
    "secondaryRing.parallelTransit.leader",
    "surveil.tick",
})

FILL_CLASSES = frozenset({
    "canvas.background",
    "fills.chartField",
    "fills.glyphField",
    "fills.houseField",
    "fills.centerField",
    "fills.cuspDegreeBand",
    "fills.zodiacBand",
    "fills.zodiacElementSlices",
    "fills.termBand",
    "fills.decanBand",
    # Backward-compatible input only. The frontend expands this former shared
    # material into the separate term and decan bands and never paints it as an
    # overlapping annulus.
    "fills.subdivisionBand",
})
ELEMENT_SLICE_FILL_CLASSES = frozenset({"fills.zodiacElementSlices"})

RING_CLASSES = frozenset(class_id for class_id in LINE_CLASSES if class_id.startswith("rings."))
LINE_PROPERTIES = frozenset({
    "strokeWidth", "strokeStyle", "dashLength", "dashGap",
    "color", "opacity", "lineCap", "lineJoin",
})
TYPOGRAPHY_PROPERTIES = frozenset({
    "fontRef", "fontWeight", "fontStyle", "fontSize", "tracking", "color", "opacity",
})
FILL_PROPERTIES = frozenset({
    "fillPattern", "cellSize", "dotSize", "backgroundColor", "patternColor",
    "gradientType", "gradientDirection", "gradientStartColor",
    "gradientEndColor", "gradientAngle",
    "opacity", "density", "angle", "seed",
})
MASK_FILL_PROPERTIES = frozenset({
    "textureMask", "maskDirection", "maskAngle", "maskAmount",
})
SHADOW_FILL_PROPERTIES = frozenset({
    "shadowPattern", "shadowColor", "shadowX", "shadowY", "shadowBlur",
})
COLOR_PROPERTIES = frozenset({
    "backgroundColor", "patternColor", "gradientStartColor", "gradientEndColor",
    "shadowColor", "color",
})
DIMENSION_PROPERTIES = frozenset({
    "fontSize", "tracking", "strokeWidth", "dashLength", "dashGap", "radius", "recipeRadius", "bandWidth",
    "cellSize", "dotSize", "shadowX", "shadowY", "shadowBlur",
})
FONT_REF_PROPERTIES = frozenset({"fontRef"})
# Chart-wide geometry, which belongs to no painted element. `scale` is a
# unitless ratio and deliberately not a DIMENSION_PROPERTY: dimensions are
# reference-space px that get projected onto the real wheel, and projecting a
# ratio would apply it twice.
CHART_CLASSES = frozenset({"canvas.chart"})
# One class per band span; mirrors WHEEL_BAND_SPANS in the frontend.
BAND_SPAN_CLASSES = frozenset({"canvas.span.chartRing"})
BAND_SPAN_PROPERTIES = frozenset({"spanInner", "spanScale"})
# Degree rulers (tick bands) as the parent of their ticks; mirrors
# WHEEL_RULER_CLASS_IDS in the frontend.
RULER_CLASSES = frozenset({"zodiac.tick.outer", "zodiac.tick.inner"})
RULER_PROPERTIES = frozenset({"rulerDepth"})
# Ticks whose length is authored as a share of their ruler band.
TICK_LENGTH_CLASSES = frozenset({
    "zodiac.tick.angloCuspRuler.10deg",
    "zodiac.tick.angloCuspRuler.5deg",
    "zodiac.tick.angloCuspRuler.1deg",
})
# Ratios carried through the flat channel as editor percentages.
PERCENT_RATIO_PROPERTIES = frozenset({"opacity", "spanScale", "rulerDepth", "tickLength"})
CHART_PROPERTIES = frozenset({"scale", "radiusPriority", "outerDegreeBinding", "recipeVersion"})
BOOLEAN_PROPERTIES = frozenset({"radiusAuthored"})
ALL_PROPERTIES = frozenset((
    *DIMENSION_PROPERTIES,
    *COLOR_PROPERTIES,
    *FONT_REF_PROPERTIES,
    *MASK_FILL_PROPERTIES,
    *SHADOW_FILL_PROPERTIES,
    *CHART_PROPERTIES,
    *BOOLEAN_PROPERTIES,
    *BAND_SPAN_PROPERTIES,
    *RULER_PROPERTIES,
    "tickLength",
    "fontWeight", "fontStyle",
    "strokeStyle", "fillPattern", "shadowPattern", "gradientType", "gradientDirection",
    "gradientAngle", "opacity", "density", "angle", "seed",
    "lineCap", "lineJoin", "arrowSize", "arrowStyle",
))

NUMERIC_BOUNDS = {
    "fontWeight": (1.0, 1000.0),
    "fontSize": (1.0, 128.0),
    "tracking": (-32.0, 64.0),
    "arrowSize": (25.0, 800.0),
    "strokeWidth": (0.0, 16.0),
    "dashLength": (0.0, 96.0),
    "dashGap": (0.0, 96.0),
    "cellSize": (0.5, 48.0),
    "dotSize": (0.25, 24.0),
    "shadowX": (-128.0, 128.0),
    "shadowY": (-128.0, 128.0),
    "shadowBlur": (0.0, 64.0),
    "opacity": (0.0, 100.0),
    "density": (0.0, 100.0),
    "angle": (-180.0, 180.0),
    "gradientAngle": (-180.0, 180.0),
    "maskAngle": (-180.0, 180.0),
    "maskAmount": (0.0, 100.0),
    "seed": (0.0, 65535.0),
    "radius": (0.0, 400.0),
    "recipeRadius": (0.0, 400.0),
    "recipeVersion": (1.0, 1.0),
    "bandWidth": (0.0, 400.0),
    # Matches WHEEL_SCALE_RANGE in the frontend's wheel-render-style.ts. At 1 the
    # wheel already fills the pane; below 0.3 its own scale handle would be out
    # of reach and the chart could not be dragged back.
    "scale": (0.3, 1.0),
    # A span edge is a reference-space radius, same space as "radius".
    "spanInner": (0.0, 400.0),
    # Percentages of a factor or share; match WHEEL_BAND_SPAN_SCALE_RANGE,
    # WHEEL_RULER_DEPTH_RANGE and WHEEL_TICK_LENGTH_RANGE in the frontend.
    "spanScale": (10.0, 300.0),
    "rulerDepth": (2.0, 45.0),
    "tickLength": (2.0, 200.0),
}

SYMBOL_TYPOGRAPHY_CLASSES = frozenset({
    "zodiac.signGlyph",
    "subdivisions.term.glyph",
    "subdivisions.decan.glyph",
    "houses.inner.position.sign",
    "angles.inner.position.sign",
    "bodies.inner.glyph",
    "bodies.inner.position.sign",
    "bodies.outer.glyph",
    "aspects.primary.glyph",
    "aspects.interchart.glyph",
    "secondaryRing.midpoint.glyph",
    "secondaryRing.antiscia.glyph",
    "secondaryRing.contraAntiscia.glyph",
    "secondaryRing.dodecatemoria.glyph",
    "secondaryRing.parallelTransit.glyph",
    "secondaryRing.parallelTransit.motion",
    "surveil.marker.glyph",
    "chartOverlay.events.dayHour.glyph",
    "chartOverlay.events.header.glyph",
    "chartOverlay.events.signal.glyph",
})
# The symbol font is the app-wide Glyphs option (glyph_set_service), never theme
# data. These flat tokens once chose it per theme and are retired; a symbol
# class's fontRef is likewise no longer authored.
SYMBOL_FONT_TOKEN_IDS = frozenset({
    "app.type.familySymbols",
    "renderer.wheel.font.symbols",
    "renderer.wheel.font.bodySymbols",
    "renderer.wheel.font.signSymbols",
    "renderer.wheel.font.termSymbols",
    "renderer.wheel.font.decanSymbols",
    "renderer.wheel.font.aspectSymbols",
})
SYMBOL_FONT_CSS_VARS = frozenset({
    "--aries-font-symbols",
    "--aries-wheel-font-symbols",
    "--aries-wheel-font-body-symbols",
    "--aries-wheel-font-sign-symbols",
    "--aries-wheel-font-term-symbols",
    "--aries-wheel-font-decan-symbols",
    "--aries-wheel-font-aspect-symbols",
})
ENUM_VALUES = {
    "radiusPriority": RADIUS_PRIORITY_ROLES,
    "outerDegreeBinding": OUTER_DEGREE_BINDINGS,
    "arrowStyle": frozenset({"filled", "outlined", "open", "stealth", "spear"}),
    "fontStyle": frozenset({"normal", "italic"}),
    "strokeStyle": frozenset({"solid", "dashed", "dotted"}),
    "fillPattern": frozenset({
        "none", "solid", "stipple", "bayer2", "bayer4", "bayer8",
        "noise", "blueNoise", "paper", "newsprint", "hatch", "crosshatch",
        "scanline", "atkinson", "floydSteinberg",
    }),
    "shadowPattern": frozenset({
        "none", "solid", "stipple", "bayer2", "bayer4", "bayer8",
        "noise", "blueNoise", "paper", "newsprint", "hatch", "crosshatch",
        "scanline", "atkinson", "floydSteinberg",
    }),
    "gradientType": frozenset({"none", "linear", "radial"}),
    "gradientDirection": frozenset({"fixed", "sun"}),
    "textureMask": frozenset({"none", "crescent"}),
    "maskDirection": frozenset({"fixed", "sun"}),
    "lineCap": frozenset({"butt", "round", "square"}),
    "lineJoin": frozenset({"bevel", "round", "miter"}),
}


def class_properties(class_id: str) -> frozenset[str]:
    properties: set[str] = set()
    if class_id in {"angles.inner.arrowhead", "angles.outer.arrowhead"}:
        properties.update({"arrowSize", "arrowStyle"})
    if re.fullmatch(r"canvas\.ring\.[a-zA-Z][a-zA-Z0-9_-]{0,63}", class_id):
        properties.add("bandWidth")
    if class_id in TYPOGRAPHY_CLASSES:
        properties.update(TYPOGRAPHY_PROPERTIES)
    if class_id in LINE_CLASSES:
        properties.update(LINE_PROPERTIES)
    if class_id in FILL_CLASSES:
        properties.update(FILL_PROPERTIES)
    if class_id in FILL_CLASSES and class_id != "canvas.background":
        properties.update(MASK_FILL_PROPERTIES)
        properties.update(SHADOW_FILL_PROPERTIES)
    if class_id in RING_CLASSES:
        properties.update({"radius", "recipeRadius", "radiusAuthored"})
    if class_id in CHART_CLASSES:
        properties.update(CHART_PROPERTIES)
    if class_id in BAND_SPAN_CLASSES:
        properties.update(BAND_SPAN_PROPERTIES)
    if class_id in RULER_CLASSES:
        properties.update(RULER_PROPERTIES)
    if class_id in TICK_LENGTH_CLASSES:
        properties.add("tickLength")
    if class_id in ELEMENT_SLICE_FILL_CLASSES:
        # These wedges follow the established four zodiac-element palette
        # roles for their base background. Texture remains an independent
        # overlay and therefore keeps its own pattern colour, as on every
        # other retained fill material.
        properties.difference_update(COLOR_PROPERTIES - {"patternColor"})
        properties.difference_update({
            "gradientType", "gradientDirection", "gradientStartColor",
            "gradientEndColor", "gradientAngle",
        })
        properties.difference_update(MASK_FILL_PROPERTIES)
        properties.difference_update(SHADOW_FILL_PROPERTIES)
    return frozenset(properties)


def _split_override_id(semantic_id: str) -> tuple[str, str, str]:
    if not semantic_id.startswith(AUTHORING_OVERRIDE_PREFIX):
        raise StyleAuthoringError(
            f"authoring override must start with {AUTHORING_OVERRIDE_PREFIX}"
        )
    parts = semantic_id[len(AUTHORING_OVERRIDE_PREFIX):].split(".")
    if len(parts) < 3:
        raise StyleAuthoringError(f"invalid authoring override id: {semantic_id}")
    scope, property_name = parts[0], parts[-1]
    class_id = ".".join(parts[1:-1])
    if scope not in AUTHORING_SCOPES:
        raise StyleAuthoringError(f"unknown authoring scope in {semantic_id}: {scope}")
    if scope == VINTAGE_SCOPE and (class_id not in VINTAGE_CLASSES or property_name not in VINTAGE_PROPERTIES):
        raise StyleAuthoringError(f"the vintage wheel does not paint {class_id}.{property_name}")
    if property_name not in ALL_PROPERTIES:
        raise StyleAuthoringError(f"unknown authoring property in {semantic_id}: {property_name}")
    supported = class_properties(class_id)
    if not supported:
        raise StyleAuthoringError(f"unknown authoring class in {semantic_id}: {class_id}")
    if property_name not in supported:
        raise StyleAuthoringError(
            f"{class_id} does not support authoring property {property_name}"
        )
    return scope, class_id, property_name


def _validated_font_ref(
    semantic_id: str,
    class_id: str,
    value: Any,
) -> dict[str, Any]:
    if not isinstance(value, Mapping):
        raise StyleAuthoringError(f"{semantic_id} must be a font reference object")
    allowed_keys = {
        "role", "source", "family", "cssFamily", "style", "weight",
        "postscriptName", "assetId", "variationAxes",
    }
    unknown_keys = set(value) - allowed_keys
    if unknown_keys:
        raise StyleAuthoringError(
            f"{semantic_id} has unknown font field: {sorted(unknown_keys)[0]}"
        )
    if class_id in SYMBOL_TYPOGRAPHY_CLASSES:
        raise StyleAuthoringError(
            f"{semantic_id}: symbol glyphs use the app-wide Glyphs setting"
        )
    if value.get("role") != "text":
        raise StyleAuthoringError(f"{semantic_id} font role must be text")
    source = value.get("source")
    if source not in {"bundled", "local", "asset", "generic"}:
        raise StyleAuthoringError(
            f"{semantic_id} font source must be bundled, local, asset, or generic"
        )

    def clean_text(field: str, *, required: bool = True, maximum: int = 512) -> str | None:
        raw = value.get(field)
        if raw is None and not required:
            return None
        if (
            not isinstance(raw, str)
            or not raw.strip()
            or len(raw) > maximum
            or any(character in raw for character in ("\x00", "\r", "\n"))
        ):
            raise StyleAuthoringError(f"{semantic_id} font {field} is invalid")
        return raw.strip()

    family = value.get("family")
    if (
        not isinstance(family, (list, tuple))
        or not 1 <= len(family) <= 16
    ):
        raise StyleAuthoringError(
            f"{semantic_id} font family must be a non-empty array"
        )
    normalized_family = []
    for item in family:
        if (
            not isinstance(item, str)
            or not item.strip()
            or len(item) > 200
            or any(character in item for character in ("\x00", "\r", "\n"))
        ):
            raise StyleAuthoringError(
                f"{semantic_id} font family entries are invalid"
            )
        normalized_family.append(item.strip())

    weight = value.get("weight")
    if (
        isinstance(weight, bool)
        or not isinstance(weight, (int, float))
        or not math.isfinite(float(weight))
        or not 1 <= float(weight) <= 1000
    ):
        raise StyleAuthoringError(
            f"{semantic_id} font weight must be between 1 and 1000"
        )
    axes = value.get("variationAxes")
    normalized_axes: dict[str, float | int] | None = None
    if axes is not None:
        if not isinstance(axes, Mapping) or len(axes) > 32:
            raise StyleAuthoringError(
                f"{semantic_id} variationAxes must be an object"
            )
        normalized_axes = {}
        for raw_axis, raw_axis_value in axes.items():
            axis = str(raw_axis)
            if (
                not 1 <= len(axis) <= 32
                or any(character in axis for character in ("\x00", "\r", "\n"))
                or isinstance(raw_axis_value, bool)
                or not isinstance(raw_axis_value, (int, float))
                or not math.isfinite(float(raw_axis_value))
            ):
                raise StyleAuthoringError(
                    f"{semantic_id} variation axis {axis!r} is invalid"
                )
            normalized_axes[axis] = raw_axis_value
    normalized = {
        "role": "text",
        "source": source,
        "family": normalized_family,
        "cssFamily": clean_text("cssFamily"),
        "style": clean_text("style", maximum=80),
        "weight": weight,
    }
    postscript_name = clean_text("postscriptName", required=False, maximum=200)
    asset_id = clean_text("assetId", required=False, maximum=200)
    if source == "asset" and asset_id is None:
        raise StyleAuthoringError(
            f"{semantic_id} asset font requires assetId"
        )
    if source == "local" and postscript_name is None:
        raise StyleAuthoringError(
            f"{semantic_id} local font requires postscriptName"
        )
    if postscript_name is not None:
        normalized["postscriptName"] = postscript_name
    if asset_id is not None:
        normalized["assetId"] = asset_id
    if normalized_axes is not None:
        normalized["variationAxes"] = dict(sorted(normalized_axes.items()))
    return normalized


_AUTHORING_ALIAS_RE = re.compile(r"^\{([A-Za-z0-9][A-Za-z0-9_.-]*)\}$")


def authoring_color_alias_target(value: Any) -> Optional[str]:
    """The palette role an authoring colour follows, or None for a literal.

    A class colour may name one of the chart's colour roles instead of carrying
    its own, in the same brace form the profile's own colour tokens use. Only a
    role may be followed: a class following another class would make the wheel's
    paint a graph over itself, with no fixed point the theme could be read from.
    """
    if not isinstance(value, str):
        return None
    match = _AUTHORING_ALIAS_RE.match(value.strip())
    return match.group(1) if match else None


def _validated_value(
    semantic_id: str,
    class_id: str,
    property_name: str,
    value: Any,
) -> Any:
    if property_name in BOOLEAN_PROPERTIES:
        if not isinstance(value, bool):
            raise StyleAuthoringError(f"{semantic_id} must be a boolean")
        return value
    if property_name in FONT_REF_PROPERTIES:
        return _validated_font_ref(semantic_id, class_id, value)
    if property_name in NUMERIC_BOUNDS:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise StyleAuthoringError(f"{semantic_id} must be a number")
        number = float(value)
        if not math.isfinite(number):
            raise StyleAuthoringError(f"{semantic_id} must be finite")
        if property_name == "seed" and not number.is_integer():
            raise StyleAuthoringError(f"{semantic_id} must be an integer")
        minimum, maximum = NUMERIC_BOUNDS[property_name]
        if number < minimum or number > maximum:
            raise StyleAuthoringError(
                f"{semantic_id} must be between {minimum:g} and {maximum:g}"
            )
        return value
    if property_name in COLOR_PROPERTIES:
        alias = authoring_color_alias_target(value)
        if alias is not None:
            target = STYLE_PROFILE_TOKENS.get(alias)
            if target is None or target.get("type") != "color":
                raise StyleAuthoringError(
                    f"{semantic_id} may only follow a chart color token"
                )
            return f"{{{alias}}}"
        if not isinstance(value, (list, tuple)) or len(value) not in (3, 4):
            raise StyleAuthoringError(f"{semantic_id} must be an RGB or RGBA array")
        color = []
        for channel in value[:3]:
            if isinstance(channel, bool) or not isinstance(channel, int) or not 0 <= channel <= 255:
                raise StyleAuthoringError(
                    f"{semantic_id} RGB channels must be integers from 0 to 255"
                )
            color.append(channel)
        if len(value) == 4:
            alpha = value[3]
            if isinstance(alpha, bool) or not isinstance(alpha, (int, float)):
                raise StyleAuthoringError(f"{semantic_id} alpha must be a number from 0 to 1")
            alpha = float(alpha)
            if not math.isfinite(alpha) or not 0 <= alpha <= 1:
                raise StyleAuthoringError(f"{semantic_id} alpha must be a number from 0 to 1")
            color.append(alpha)
        return color
    if not isinstance(value, str) or value not in ENUM_VALUES[property_name]:
        choices = ", ".join(sorted(ENUM_VALUES[property_name]))
        raise StyleAuthoringError(f"{semantic_id} must be one of: {choices}")
    return value


def is_symbol_font_ref_override(semantic_id: Any) -> bool:
    """Whether a flat authoring id is a symbol class's (retired) fontRef."""
    if not isinstance(semantic_id, str) or not semantic_id.startswith(AUTHORING_OVERRIDE_PREFIX):
        return False
    parts = semantic_id[len(AUTHORING_OVERRIDE_PREFIX):].split(".")
    return (
        len(parts) >= 3
        and parts[-1] == "fontRef"
        and ".".join(parts[1:-1]) in SYMBOL_TYPOGRAPHY_CLASSES
    )


def strip_symbol_font_overrides(payload: Any) -> tuple[Any, list[str]]:
    """Drop symbol-font choices a stored style carries; text fonts stay.

    Covers a profile's flat ``overrides`` (the retired symbol-font tokens), its
    ``authoringOverrides`` and ``chartStyleProfileV2`` styles/variants
    (``fontRef`` on symbol classes), and a wheel preset ``appearance`` map
    (the same authoring ids, or the retired tokens by CSS variable). Returns
    the cleaned copy and the stripped ids; a payload with none is returned as
    is.
    """
    if not isinstance(payload, Mapping):
        return payload, []
    stripped: list[str] = []
    result: Optional[dict] = None

    def cleaned_map(key: str, drop) -> None:
        nonlocal result
        value = payload.get(key)
        if not isinstance(value, Mapping):
            return
        removed = [str(item) for item in value if drop(item)]
        if not removed:
            return
        if result is None:
            result = dict(payload)
        result[key] = {item: entry for item, entry in value.items() if not drop(item)}
        stripped.extend(f"{key}:{item}" for item in sorted(removed))

    cleaned_map("overrides", lambda item: item in SYMBOL_FONT_TOKEN_IDS)
    cleaned_map("authoringOverrides", is_symbol_font_ref_override)
    cleaned_map(
        "appearance",
        lambda item: item in SYMBOL_FONT_CSS_VARS or is_symbol_font_ref_override(item),
    )
    chart_style = payload.get("chartStyleProfileV2")
    if isinstance(chart_style, Mapping):
        containers = [("styles", chart_style.get("styles"))]
        variants = chart_style.get("variants")
        if isinstance(variants, Mapping):
            containers.extend(
                (f"variants.{name}", class_map) for name, class_map in variants.items()
            )
        new_style: Optional[dict] = None
        for path, class_map in containers:
            if not isinstance(class_map, Mapping):
                continue
            for class_id, properties in class_map.items():
                if (
                    class_id not in SYMBOL_TYPOGRAPHY_CLASSES
                    or not isinstance(properties, Mapping)
                    or "fontRef" not in properties
                ):
                    continue
                if new_style is None:
                    new_style = deepcopy(dict(chart_style))
                target = (
                    new_style["styles"] if path == "styles"
                    else new_style["variants"][path.split(".", 1)[1]]
                )
                target[class_id] = {
                    name: value for name, value in properties.items() if name != "fontRef"
                }
                stripped.append(f"chartStyleProfileV2.{path}.{class_id}.fontRef")
        if new_style is not None:
            if result is None:
                result = dict(payload)
            result["chartStyleProfileV2"] = new_style
    return (result if result is not None else payload), stripped


def validate_authoring_override(semantic_id: str, value: Any) -> Any:
    """Validate one flat profile-v2 authoring value."""
    _, class_id, property_name = _split_override_id(semantic_id)
    return _validated_value(semantic_id, class_id, property_name, value)


def validate_authoring_overrides(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, Mapping):
        raise StyleAuthoringError("authoring overrides must be an object")
    if len(payload) > len(AUTHORING_SCOPES) * len(ALL_PROPERTIES) * (
        len(LINE_CLASSES) + len(TYPOGRAPHY_CLASSES) + len(FILL_CLASSES)
    ):
        raise StyleAuthoringError("too many authoring overrides")
    normalized = {
        str(semantic_id): validate_authoring_override(str(semantic_id), value)
        for semantic_id, value in payload.items()
    }
    return dict(sorted(normalized.items()))


def apply_authoring_patch(
    current: Mapping[str, Any],
    patch: Mapping[str, Any],
) -> tuple[dict[str, Any], list[str], list[str]]:
    if not isinstance(patch, Mapping):
        raise StyleAuthoringError("authoring overrides patch must be an object")
    merged = validate_authoring_overrides(current)
    changed: list[str] = []
    removed: list[str] = []
    for raw_id, value in patch.items():
        semantic_id = str(raw_id)
        _split_override_id(semantic_id)
        if value is None:
            if semantic_id in merged:
                del merged[semantic_id]
                removed.append(semantic_id)
            continue
        normalized = validate_authoring_override(semantic_id, value)
        if merged.get(semantic_id) != normalized:
            merged[semantic_id] = normalized
            changed.append(semantic_id)
    return dict(sorted(merged.items())), sorted(changed), sorted(removed)


def _dimension(value: Any) -> dict[str, Any]:
    return {"value": value, "unit": "px"}


def _color(value: Any) -> str | dict[str, Any]:
    # A role swatch authors a reference, not a copy of its current RGB value.
    # Keep it intact in the portable profile and resolve it only for paint.
    alias = authoring_color_alias_target(value)
    if alias is not None:
        return f"{{{alias}}}"
    result = {
        "colorSpace": "srgb",
        "components": list(value[:3]),
    }
    if len(value) == 4:
        result["alpha"] = value[3]
    return result


def build_chart_style_profile_v2(
    overrides: Mapping[str, Any],
    *,
    base: Mapping[str, Any] | None = None,
    reference_space: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Compile flat CAS-friendly keys into the portable nested profile."""
    normalized = validate_authoring_overrides(overrides)
    styles: dict[str, dict[str, Any]] = {}
    variants: dict[str, dict[str, dict[str, Any]]] = {
        variant: {} for variant in (*VARIANT_SCOPES, VINTAGE_SCOPE)
    }
    for semantic_id, value in normalized.items():
        scope, class_id, property_name = _split_override_id(semantic_id)
        class_map = styles if scope == "base" else variants[scope]
        properties = class_map.setdefault(class_id, {})
        if property_name in DIMENSION_PROPERTIES:
            properties[property_name] = _dimension(value)
        elif property_name in COLOR_PROPERTIES:
            properties[property_name] = _color(value)
        elif property_name in FONT_REF_PROPERTIES:
            properties[property_name] = deepcopy(value)
        elif property_name in PERCENT_RATIO_PROPERTIES:
            properties[property_name] = float(value) / 100.0
        else:
            properties[property_name] = value
    profile = {
        "$schema": CHART_STYLE_PROFILE_SCHEMA_URL,
        "profileSchemaVersion": CHART_STYLE_PROFILE_SCHEMA_VERSION,
        "classManifestVersion": CHART_STYLE_CLASS_MANIFEST_VERSION,
        "base": deepcopy(dict(base or {"id": "aries-default", "contentHash": "runtime-default"})),
        "referenceSpace": deepcopy(dict(reference_space or CHART_AUTHORING_REFERENCE_SPACE)),
        "styles": dict(sorted(styles.items())),
        "variants": {
            variant: dict(sorted(class_map.items()))
            for variant, class_map in variants.items()
            # The vintage container is written only when it holds edits.
            if variant != VINTAGE_SCOPE or class_map
        },
    }
    return validate_chart_style_profile_v2(profile)


def _validate_base(value: Any) -> dict[str, str]:
    if not isinstance(value, Mapping):
        raise StyleAuthoringError("chart style profile base must be an object")
    base_id = value.get("id")
    content_hash = value.get("contentHash")
    if not isinstance(base_id, str) or not base_id.strip() or len(base_id) > 80:
        raise StyleAuthoringError("chart style profile base id is invalid")
    if not isinstance(content_hash, str) or not content_hash.strip() or len(content_hash) > 160:
        raise StyleAuthoringError("chart style profile base contentHash is invalid")
    return {"id": base_id.strip(), "contentHash": content_hash.strip()}


def _validate_reference_space(value: Any) -> dict[str, Any]:
    if not isinstance(value, Mapping) or value.get("unit") != "chart-px":
        raise StyleAuthoringError("chart style referenceSpace must use chart-px")
    result: dict[str, Any] = {"unit": "chart-px"}
    for key in ("width", "height", "wheelRadius"):
        number = value.get(key)
        if isinstance(number, bool) or not isinstance(number, (int, float)):
            raise StyleAuthoringError(f"chart style referenceSpace {key} must be a number")
        if not math.isfinite(float(number)) or float(number) <= 0:
            raise StyleAuthoringError(f"chart style referenceSpace {key} must be positive")
        result[key] = number
    return {"width": result["width"], "height": result["height"], "wheelRadius": result["wheelRadius"], "unit": "chart-px"}


def flatten_chart_style_profile_v2(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, Mapping):
        raise StyleAuthoringError("chart style profile v2 must be an object")
    if payload.get("profileSchemaVersion") != CHART_STYLE_PROFILE_SCHEMA_VERSION:
        raise StyleAuthoringError(
            f"unsupported chart style profile version: {payload.get('profileSchemaVersion')}"
        )
    if payload.get("classManifestVersion") != CHART_STYLE_CLASS_MANIFEST_VERSION:
        raise StyleAuthoringError(
            f"unsupported chart style class manifest: {payload.get('classManifestVersion')}"
        )
    _validate_base(payload.get("base"))
    _validate_reference_space(payload.get("referenceSpace"))
    styles = payload.get("styles")
    variants = payload.get("variants")
    if not isinstance(styles, Mapping) or not isinstance(variants, Mapping):
        raise StyleAuthoringError("chart style styles and variants must be objects")
    unknown_variants = set(variants) - {*VARIANT_SCOPES, VINTAGE_SCOPE}
    if unknown_variants:
        raise StyleAuthoringError(f"unknown chart style variant: {sorted(unknown_variants)[0]}")
    flat: dict[str, Any] = {}
    containers = [("base", styles), *(
        (variant, variants.get(variant, {}))
        for variant in (*VARIANT_SCOPES, VINTAGE_SCOPE)
    )]
    for scope, class_map in containers:
        if not isinstance(class_map, Mapping):
            raise StyleAuthoringError(f"chart style {scope} classes must be an object")
        for raw_class_id, raw_properties in class_map.items():
            class_id = str(raw_class_id)
            if not isinstance(raw_properties, Mapping):
                raise StyleAuthoringError(f"chart style class {class_id} must be an object")
            for raw_property_name, raw_value in raw_properties.items():
                property_name = str(raw_property_name)
                semantic_id = (
                    f"{AUTHORING_OVERRIDE_PREFIX}{scope}.{class_id}.{property_name}"
                )
                _split_override_id(semantic_id)
                if property_name in DIMENSION_PROPERTIES:
                    if not isinstance(raw_value, Mapping) or raw_value.get("unit") != "px":
                        raise StyleAuthoringError(f"{semantic_id} must be a px dimension")
                    value = raw_value.get("value")
                elif property_name in COLOR_PROPERTIES:
                    if authoring_color_alias_target(raw_value) is not None:
                        value = raw_value
                    elif (
                        not isinstance(raw_value, Mapping)
                        or raw_value.get("colorSpace") != "srgb"
                        or not isinstance(raw_value.get("components"), (list, tuple))
                    ):
                        raise StyleAuthoringError(f"{semantic_id} must be an sRGB color")
                    else:
                        value = list(raw_value["components"])
                        if "alpha" in raw_value:
                            value.append(raw_value["alpha"])
                elif property_name in FONT_REF_PROPERTIES:
                    if not isinstance(raw_value, Mapping):
                        raise StyleAuthoringError(
                            f"{semantic_id} must be a font reference object"
                        )
                    value = deepcopy(dict(raw_value))
                elif property_name in PERCENT_RATIO_PROPERTIES:
                    if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
                        raise StyleAuthoringError(f"{semantic_id} must be a number")
                    value = float(raw_value) * 100.0
                else:
                    value = raw_value
                flat[semantic_id] = validate_authoring_override(semantic_id, value)
    return dict(sorted(flat.items()))


def validate_chart_style_profile_v2(payload: Any) -> dict[str, Any]:
    """Normalize a nested profile-v2 payload and reject unknown class data."""
    if not isinstance(payload, Mapping):
        raise StyleAuthoringError("chart style profile v2 must be an object")
    flat = flatten_chart_style_profile_v2(payload)
    return build_chart_style_profile_v2_unchecked(
        flat,
        base=_validate_base(payload.get("base")),
        reference_space=_validate_reference_space(payload.get("referenceSpace")),
    )


def build_chart_style_profile_v2_unchecked(
    normalized_overrides: Mapping[str, Any],
    *,
    base: Mapping[str, Any],
    reference_space: Mapping[str, Any],
) -> dict[str, Any]:
    """Build a canonical profile after flat/base/reference validation."""
    styles: dict[str, dict[str, Any]] = {}
    variants: dict[str, dict[str, dict[str, Any]]] = {
        variant: {} for variant in (*VARIANT_SCOPES, VINTAGE_SCOPE)
    }
    for semantic_id, value in normalized_overrides.items():
        scope, class_id, property_name = _split_override_id(semantic_id)
        class_map = styles if scope == "base" else variants[scope]
        properties = class_map.setdefault(class_id, {})
        if property_name in DIMENSION_PROPERTIES:
            properties[property_name] = _dimension(value)
        elif property_name in COLOR_PROPERTIES:
            properties[property_name] = _color(value)
        elif property_name in FONT_REF_PROPERTIES:
            properties[property_name] = deepcopy(value)
        elif property_name in PERCENT_RATIO_PROPERTIES:
            properties[property_name] = float(value) / 100.0
        else:
            properties[property_name] = value
    return {
        "$schema": CHART_STYLE_PROFILE_SCHEMA_URL,
        "profileSchemaVersion": CHART_STYLE_PROFILE_SCHEMA_VERSION,
        "classManifestVersion": CHART_STYLE_CLASS_MANIFEST_VERSION,
        "base": deepcopy(dict(base)),
        "referenceSpace": deepcopy(dict(reference_space)),
        "styles": dict(sorted(styles.items())),
        "variants": {
            variant: dict(sorted(class_map.items()))
            for variant, class_map in variants.items()
            # The vintage container is written only when it holds edits.
            if variant != VINTAGE_SCOPE or class_map
        },
    }


def authoring_schema() -> dict[str, Any]:
    classes = sorted(
        LINE_CLASSES | TYPOGRAPHY_CLASSES | FILL_CLASSES
    )
    return {
        "profileSchemaVersion": CHART_STYLE_PROFILE_SCHEMA_VERSION,
        "classManifestVersion": CHART_STYLE_CLASS_MANIFEST_VERSION,
        "overridePrefix": AUTHORING_OVERRIDE_PREFIX,
        "keyPattern": "authoring.wheel.<base|classic|compact|anglo|houses|cusps|vintage>.<classId>.<property>",
        "scopes": list(AUTHORING_SCOPES),
        "referenceSpace": deepcopy(CHART_AUTHORING_REFERENCE_SPACE),
        "properties": {
            property_name: (
                {
                    "type": "number",
                    "unit": {
                        "opacity": "%",
                        "spanScale": "%",
                        "rulerDepth": "%",
                        "tickLength": "%",
                        "density": "%",
                        "angle": "deg",
                        "gradientAngle": "deg",
                        "maskAngle": "deg",
                        "maskAmount": "%",
                        "seed": "",
                        "fontWeight": "",
                        # A ratio, not a length — the default below is px.
                        "scale": "",
                        "recipeVersion": "",
                        "arrowSize": "%",
                    }.get(property_name, "px"),
                    "min": bounds[0],
                    "max": bounds[1],
                }
                if (bounds := NUMERIC_BOUNDS.get(property_name)) is not None
                else {"type": "color", "supportsAlpha": True}
                if property_name in COLOR_PROPERTIES
                else {
                    "type": "fontRef",
                    "roles": ["text", "symbols"],
                    "sources": ["asset", "bundled", "generic", "local"],
                    "required": [
                        "role", "source", "family", "cssFamily", "style", "weight",
                    ],
                }
                if property_name in FONT_REF_PROPERTIES
                else {"type": "boolean"}
                if property_name in BOOLEAN_PROPERTIES
                else {"type": "enum", "values": sorted(ENUM_VALUES[property_name])}
            )
            for property_name in sorted(ALL_PROPERTIES)
        },
        "classes": [
            {
                "classId": class_id,
                "properties": sorted(class_properties(class_id)),
                **(
                    {
                        "fontRole": (
                            "symbols"
                            if class_id in SYMBOL_TYPOGRAPHY_CLASSES
                            else "text"
                        )
                    }
                    if class_id in TYPOGRAPHY_CLASSES
                    else {}
                ),
            }
            for class_id in classes
        ],
    }
