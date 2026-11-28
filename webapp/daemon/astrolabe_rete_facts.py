"""What a rete step changes on the astrolabe plates.

Turning the rete by an arc turns most of the plate's geometry about the pole
by that same arc, exactly; the rest of the payload is either fixed (the
tympan, the PD snap arcs) or a fact of the new arc (angles, house lines, the
sky's Sun, labels, nearby PD events). A rete step therefore needs only the
facts: the frontend keeps the last full payload and turns its rotating parts
(``astrolabe-rete-facts.ts``, the same contract). ``tests/test_astrolabe_rete_facts.py``
rebuilds full payloads from facts across arcs on both plates and requires every
value to match.
"""

from __future__ import annotations

from typing import Any

# Per plate: subtrees that turn with the rete; per-item fields inside those
# lists that are facts (items with an ``angle:`` id are facts whole); and the
# paths that are facts. Everything else is fixed for a radix and its options.
# ``houseLines``: the house lines' path, shipped whole only when the selected
# system's lines move (``house_lines_move``); otherwise the plate keeps its own.
RETE_CONTRACT: dict[str, dict[str, Any]] = {
    "stereographic": {
        "rotate": ["zodiacBand", "zodiacDivisions", "rete", "bodies", "asterisms"],
        "itemFacts": {"bodies": ["above"]},
        "facts": [
            "angles", "atmospheric", "circleLabels.ecliptic", "contacts", "delta", "eramc", "infoLabel",
            "information", "pd.nearbyEvents", "symbolicTime", "pdReprojection",
        ],
        "houseLines": "tympan.houseLines",
        "packed": [],
    },
    "polarEquidistant": {
        "rotate": ["zodiacDivisions", "stars", "ecliptic", "zodiacDegrees", "zodiacSigns", "objects", "asterisms"],
        "itemFacts": {"objects": ["above", "ha", "ra", "decl"]},
        "facts": [
            "atmospheric", "contacts", "delta", "eramc", "infoLabel", "information", "pd.nearbyEvents",
            "symbolicTime", "frame.zodiacalHorizon", "frame.zodiacalMeridian", "framePoints.eclipticPole",
            "pdReprojection",
        ],
        "houseLines": "houseLines",
        "packed": ["frame.zodiacalHorizon", "frame.zodiacalMeridian"],
    },
}


# Chart time (the plate is its chart at the chart's own moment): a step turns
# the rigid rete (stars, zodiac, ecliptic, signs, asterisms) by the change in
# RAMC, ``eramc`` between the two moments; the bodies move against it, with
# the moment's houses, angles, sky and corners, the term and decan rulers' ink
# (their dignity colours, ``zodiacDivisions.rulers``: the frontend recolours
# the divisions from it) and, on the polar plate, the rim the objects fit
# (``radii.rim`` and ``rimDeclination``; the frontend cuts the meridian and
# six-hour lines to it). ``match`` paths must equal the base plate's, or the
# frontend asks for a whole plate: the star epoch (chart_time_star_epoch) and
# the plate's place, except the star epoch on a chart-time step. Within an
# epoch the plate furniture is drawn on the epoch's zodiac
# (astrolabe_service.plate_zodiac), so it turns rigidly. A step onto another
# epoch is still an ordinary step: the plate keeps its furniture (drawn on its
# own epoch, at most a fraction of an arcminute away) and asks for the epoch's
# furniture off the step path (``epochParts``): ``epoch``, every path drawn on
# that zodiac, and ``onEpoch``, the other paths drawn at the plate's
# obliquity, in the frame of the moment that answers it; the frontend turns
# them to its own frame, keeps its moment's facts under them and adopts the
# epoch.
#
# ``items``: lists whose items ship only their ``moving`` fields, by their
# item's family (``*`` for items without one), as a row ``[key, *values]``;
# every other field is the base plate's item with the same key. An item of a
# family without moving fields, or missing one of them, ships whole as an
# object. The list names every item in the plate's order: an item the base
# has and the list does not is dropped. Dignity flags, colours and labels
# that can change with the moment are moving fields. ``members`` families
# (the polar rim's ring objects and marked stars) come and go with the
# moment: one ships as a row only when the step request names its key among
# the client base's (``baseRing``), else whole, so an unknown base gets whole
# items. House lines ship as items (their cusp longitudes) when their system
# is fixed on the plate (``house_lines_move``), else whole in ``facts``.
#
# ``asterisms`` are epoch furniture (drawn at the star epoch). On the polar
# plate (``rimFigures``) their dots are cut at the moment's ``rimDeclination``
# into ``stars`` (drawn) and ``beyond`` (each with ``at``, its place in the
# figures' order); the frontend re-cuts them when a step or epoch parts move
# the rim (astrolabe_asterisms.fit_to_rim, astrolabe-rete-facts.ts).
# ``packed`` facts ship as ``pack_paths`` integer deltas.
CHART_TIME_CONTRACT: dict[str, dict[str, Any]] = {
    "stereographic": {
        "rotate": ["zodiacBand", "zodiacDivisions", "rete", "asterisms"],
        "itemFacts": {},
        "facts": [
            "angles", "atmospheric", "chartDateText", "circleLabels.ecliptic", "contacts",
            "cursorDatetime", "eramc", "information", "jd", "ramc", "zodiacDivisions.rulers",
        ],
        "items": {
            "bodies": {"key": "id", "moving": {"*": [
                "minorDignityCount", "primaryTriplicityElement", "hasTermDignity", "hasFaceDignity", "dignity",
                "position", "color", "colorRole", "ra", "decl", "lon", "sphere", "ecliptic", "above",
                "diskRadius",
            ]}},
            "tympan.houseLines": {"key": "house", "moving": {"*": ["longitude"]}},
        },
        "houseLines": "tympan.houseLines",
        "match": ["starEpoch", "lat", "lon"],
        "epoch": [
            "rete", "zodiacBand", "zodiacDivisions", "obliquity", "radii", "tympan.tropicCancer",
            "tympan.tropicCapricorn", "tympan.meridian", "tympan.hourLines", "asterisms",
        ],
        "onEpoch": ["tympan.houseLines"],
        "rimLines": [],
        "packed": [],
        "members": [],
        "rimFigures": [],
    },
    "polarEquidistant": {
        "rotate": ["zodiacDivisions", "stars", "ecliptic", "zodiacDegrees", "zodiacSigns", "asterisms"],
        "itemFacts": {},
        "facts": [
            "atmospheric", "chartDateText", "contacts", "cursorDatetime", "eramc", "information", "jd",
            "ramc", "frame.zodiacalHorizon", "frame.zodiacalMeridian", "framePoints.eclipticPole",
            "radii.rim", "rimDeclination", "zodiacDivisions.rulers",
        ],
        "items": {
            "objects": {"key": "id", "moving": {
                "body": [
                    "ra", "decl", "ha", "x", "y", "above", "color", "colorRole", "hoverPosition",
                    "minorDignityCount", "primaryTriplicityElement", "hasTermDignity", "hasFaceDignity", "dignity",
                ],
                "point": [
                    "ra", "decl", "ha", "x", "y", "above", "glyph", "glyphFont", "label", "color", "colorRole",
                    "longitude", "hoverName", "hoverPosition",
                ],
                "angle": ["ra", "decl", "ha", "x", "y", "above", "hoverPosition"],
                "aries": ["ra", "decl", "ha", "x", "y", "above"],
                "ring": [
                    "ra", "decl", "ha", "x", "y", "above", "segments", "label", "longitude", "hoverName",
                    "hoverPosition",
                ],
            }},
            "houseLines": {"key": "house", "moving": {"*": ["longitude"]}},
        },
        "houseLines": "houseLines",
        "match": ["starEpoch", "lat", "lon"],
        "epoch": [
            "stars", "ecliptic", "zodiacSigns", "zodiacDegrees", "zodiacDivisions", "obliquity", "hourLines",
            "asterisms",
        ],
        "onEpoch": ["radii"],
        # Cut to ``radii.rim`` by the frontend: {x1: 0, y1: -rim, x2: 0, y2: rim}
        # and {x1: -rim, y1: 0, x2: rim, y2: 0}, as ``polar_azimuthal_service._rim``.
        "rimLines": ["frame.meridian", "frame.sixHour"],
        "packed": ["frame.zodiacalHorizon", "frame.zodiacalMeridian"],
        "members": ["ring"],
        "rimFigures": ["asterisms"],
    },
}


def _get(payload: dict, path: str):
    node: Any = payload
    for key in path.split("."):
        if not isinstance(node, dict) or key not in node:
            return _MISSING
        node = node[key]
    return node


_MISSING = object()


def epoch_parts_due(star_epoch, base_star_epoch) -> bool:
    """Whether an ``epochParts`` request has furniture to send: the moment's
    star epoch is not the one the client's plate holds (or it names none)."""
    return star_epoch is not None and (base_star_epoch is None or float(base_star_epoch) != float(star_epoch))


def house_lines_move(lines, latitude, *, chart_time: bool) -> bool:
    """Whether a step's house lines differ from the base plate's. In PD time
    the radix's spatial and time systems stand still on the plate and only
    zodiacal meridians turn with the arc; in chart time only the systems fixed
    on the plate at every moment of the place stand still
    (``astrolabe_service.house_lines_fixed``)."""
    from webapp.daemon.astrolabe_house_geometry import CONSTRUCTIONS
    from webapp.daemon.astrolabe_service import house_lines_fixed

    if not chart_time:
        return any(line.get("construction") == "zodiacal-meridians" for line in lines)
    systems = {construction: system for system, construction in CONSTRUCTIONS.items()
               if house_lines_fixed(system, latitude)}
    return not all(line.get("construction") in systems for line in lines)


def _item_rows(items: list, spec: dict, members=(), base_members=None) -> list:
    """A list's items as a step ships them (``CHART_TIME_CONTRACT`` ``items``):
    an item of a ``members`` family (one that comes and goes with the moment)
    is a row only when ``base_members`` names its key on the client's base."""
    key, moving = spec["key"], spec["moving"]
    out = []
    for item in items:
        family = item.get("family", "*")
        fields = moving.get(family)
        on_base = family not in members or (base_members is not None and item[key] in base_members)
        if fields and on_base and all(field in item for field in fields):
            out.append([item[key], *(item[field] for field in fields)])
        else:
            out.append(item)
    return out


# ``packed`` paths: polylines of the polar plate (its 4-decimal coordinates,
# ``polar_azimuthal_service._ROUND``) shipped as integer deltas, each path
# ``[X0, Y0, dX1, dY1, ...]`` in units of ``PACK_SCALE``; the frontend sums
# and divides them back (astrolabe-rete-facts.ts unpackPaths), the same
# numbers exactly. Half the bytes of the JSON pairs; no astronomy moves.
PACK_SCALE = 10_000


def pack_paths(paths) -> list:
    out = []
    for path in paths:
        flat, last_x, last_y = [], 0, 0
        for x, y in path:
            ix, iy = round(x * PACK_SCALE), round(y * PACK_SCALE)
            flat += [ix - last_x, iy - last_y]
            last_x, last_y = ix, iy
        out.append(flat)
    return out


def unpack_paths(packed) -> list:
    """``pack_paths`` undone (the frontend's unpackPaths)."""
    out = []
    for flat in packed:
        path, x, y = [], 0, 0
        for i in range(0, len(flat), 2):
            x, y = x + flat[i], y + flat[i + 1]
            path.append([x / PACK_SCALE, y / PACK_SCALE])
        out.append(path)
    return out


def epoch_parts(payload: dict, base_star_epoch=None) -> dict:
    """A chart-time ``epochParts`` answer: the moment's ``match`` values and
    ``eramc`` (the frame its parts are drawn in) and, when its epoch is not
    ``base_star_epoch`` (the payload was then built with them), its ``epoch``
    and ``onEpoch`` paths. House lines that move ship whole with every step,
    at the step's own epoch, and are left out."""
    projection = payload.get("projection")
    contract = CHART_TIME_CONTRACT.get(projection)
    if contract is None:
        return payload
    lines = _get(payload, contract["houseLines"])
    moving = isinstance(lines, list) and house_lines_move(lines, payload.get("lat", 0.0), chart_time=True)
    paths = ["eramc", *contract["match"]]
    if epoch_parts_due(payload.get("starEpoch"), base_star_epoch):
        paths += [*contract["epoch"], *contract["onEpoch"]]
    facts = {}
    for path in paths:
        value = _get(payload, path)
        if value is not _MISSING and not (moving and path == contract["houseLines"]):
            facts[path] = value
    return {"reteFacts": True, "chartTime": True, "epochParts": True, "projection": projection,
            "facts": facts, "itemFacts": {}}


def rete_facts(payload: dict, *, chart_time: bool = False, base_members=None) -> dict:
    """The facts of one full astrolabe payload, as a rete step ships them:
    ``{"reteFacts": True, "projection": ..., "facts": {path: value},
    "itemFacts": {list: [{"id": ..., field: value} | whole angle item]}}``;
    a chart-time step adds ``"chartTime": True``, its ``match`` values and its
    ``items`` rows, never the epoch furniture (``epoch_parts``). An untimed
    chart's unavailable payload (no projection) ships unchanged.
    ``base_members``: the keys of the client base's items of the contract's
    ``members`` families (``baseRing``); None ships those items whole."""
    projection = payload.get("projection")
    contract = (CHART_TIME_CONTRACT if chart_time else RETE_CONTRACT).get(projection)
    if contract is None:
        return payload
    facts = {}
    paths = [*contract["facts"], *contract.get("match", ())]
    lines = _get(payload, contract["houseLines"])
    if isinstance(lines, list) and house_lines_move(lines, payload.get("lat", 0.0), chart_time=chart_time):
        paths.append(contract["houseLines"])
    for path in paths:
        value = _get(payload, path)
        if value is not _MISSING:
            facts[path] = pack_paths(value) if path in contract["packed"] else value
    item_facts = {}
    for key, fields in contract["itemFacts"].items():
        items = payload.get(key)
        if not isinstance(items, list):
            continue
        out = []
        for item in items:
            if str(item.get("id", "")).startswith("angle:"):
                out.append(item)
            else:
                out.append({"id": item.get("id"), **{f: item[f] for f in fields if f in item}})
        item_facts[key] = out
    out = {"reteFacts": True, "projection": projection, "facts": facts, "itemFacts": item_facts}
    if chart_time:
        out["chartTime"] = True
        rows = {}
        for path, spec in contract["items"].items():
            items = _get(payload, path)
            if isinstance(items, list) and path not in facts:
                rows[path] = _item_rows(items, spec, contract["members"], base_members)
        out["items"] = rows
    return out
