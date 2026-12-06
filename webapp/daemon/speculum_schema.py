# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Canonical schema for the chart-owned Speculum surface.

Aries stores the two coordinate families calculated for every ordinary chart
body.  Which family is presented belongs to the active chart house system,
not to the independently configured Primary Directions method.
"""
from __future__ import annotations


PLACIDIAN = 0
REGIOMONTAN = 1

# Regiomontanus and Campanus share the Regio/Camp coordinate tuple.  Every
# other supported house system uses the general Placidian coordinate tuple;
# House membership still follows the active chart cusps.
REGIO_CAMP_HOUSE_SYSTEMS = frozenset({"R", "C"})


# ``label``/``labelKey`` is the full name (Settings, header tooltip, text
# export). ``short``/``shortKey``, when present, is the table header: the
# abbreviation attested in the primary-direction literature (Estadella, Marr,
# Polich/Page, Gansten, Millard): RA, Decl, AD, SA, MD, HD, ADP, OA/OD, Pole;
# DH is the hourly distance of the Italian Placidian school.
PLACIDIAN_COLUMNS = (
    {"id": "lon", "idx": 0, "label": "Longitude", "labelKey": "Longitude"},
    {"id": "lat", "idx": 1, "label": "Latitude", "labelKey": "Latitude"},
    {"id": "ra", "idx": 2, "label": "Rectascension", "labelKey": "Rectascension",
     "short": "RA", "shortKey": "SpeculumHeadRA"},
    {"id": "decl", "idx": 3, "label": "Declination", "labelKey": "Declination",
     "short": "Decl", "shortKey": "SpeculumHeadDecl"},
    {"id": "adlat", "idx": 4, "label": "AD (Lat)", "labelKey": "AscDiffLat",
     "short": "AD", "shortKey": "SpeculumHeadAD"},
    {"id": "sa", "idx": 5, "label": "Semiarcus", "labelKey": "Semiarcus",
     "short": "SA", "shortKey": "SpeculumHeadSA"},
    {"id": "md", "idx": 6, "label": "Meridiandist", "labelKey": "Meridiandist",
     "short": "MD", "shortKey": "SpeculumHeadMD"},
    {"id": "hd", "idx": 7, "label": "Horizondist", "labelKey": "Horizondist",
     "short": "HD", "shortKey": "SpeculumHeadHD"},
    {"id": "th", "idx": 8, "label": "Temporalhour", "labelKey": "TemporalHour"},
    {"id": "hod", "idx": 9, "label": "Hourlydist", "labelKey": "HourlyDist",
     "short": "DH", "shortKey": "SpeculumHeadDH"},
    {"id": "pmp", "idx": 10, "label": "PMP", "labelKey": "PMP"},
    {"id": "adph", "idx": 11, "label": "AD (Pole H.)", "labelKey": "AscDiffPole",
     "short": "ADP", "shortKey": "SpeculumHeadADP"},
    {"id": "poh", "idx": 12, "label": "Pole Height", "labelKey": "PoleHeight",
     "short": "Pole", "shortKey": "Pole"},
    {"id": "aodo", "idx": 13, "label": "AO/DO (PH)", "labelKey": "AscDescObl",
     "short": "OA/OD", "shortKey": "SpeculumHeadOAOD"},
    {"id": "azm", "idx": 14, "label": "Astrl. Azimuth", "labelKey": "AZM",
     "short": "Azimuth", "shortKey": "SpeculumHeadAzimuth"},
    {"id": "elv", "idx": 15, "label": "Altitude", "labelKey": "ELV"},
)

# The Regio/Camp family shows the Placidian hourly distance (DH) too. The
# engine's Regio/Camp tuple has 14 fields, so the table appends the body's
# Placidian ``hod`` at this index. Visibility is stored per index in
# ``options.speculums[1]``: a new index after the old ones keeps every saved
# choice in place, and a saved 14-field row is completed with the default.
REGIO_HOURLY_DISTANCE_IDX = 14

REGIOMONTAN_COLUMNS = (
    {"id": "lon", "idx": 0, "label": "Longitude", "labelKey": "Longitude"},
    {"id": "lat", "idx": 1, "label": "Latitude", "labelKey": "Latitude"},
    {"id": "ra", "idx": 2, "label": "Rectascension", "labelKey": "Rectascension",
     "short": "RA", "shortKey": "SpeculumHeadRA"},
    {"id": "decl", "idx": 3, "label": "Declination", "labelKey": "Declination",
     "short": "Decl", "shortKey": "SpeculumHeadDecl"},
    {"id": "md", "idx": 4, "label": "Meridiandist", "labelKey": "Meridiandist",
     "short": "MD", "shortKey": "SpeculumHeadMD"},
    {"id": "hd", "idx": 5, "label": "Horizondist", "labelKey": "Horizondist",
     "short": "HD", "shortKey": "SpeculumHeadHD"},
    # The Placidian hourly distance of the same body.
    {"id": "hod", "idx": REGIO_HOURLY_DISTANCE_IDX, "label": "Hourlydist", "labelKey": "HourlyDist",
     "short": "DH", "shortKey": "SpeculumHeadDH"},
    {"id": "zd", "idx": 6, "label": "ZD", "labelKey": "ZD"},
    {"id": "pole", "idx": 7, "label": "Pole", "labelKey": "Pole"},
    {"id": "q", "idx": 8, "label": "Q", "labelKey": "Q"},
    {"id": "w", "idx": 9, "label": "W", "labelKey": "WReg"},
    {"id": "cmp", "idx": 10, "label": "CMP Vrt. Azmt.", "labelKey": "CMP",
     "short": "CMP", "shortKey": "SpeculumHeadCMP"},
    {"id": "rmp", "idx": 11, "label": "RMP", "labelKey": "RMP"},
    {"id": "azm", "idx": 12, "label": "Astrl. Azimuth", "labelKey": "AZM",
     "short": "Azimuth", "shortKey": "SpeculumHeadAzimuth"},
    {"id": "elv", "idx": 13, "label": "Altitude", "labelKey": "ELV"},
)


# Fields measured from the meridian or horizon of the chart's moment (RAMC):
# the point's mundane (house) position. Longitude, latitude, RA, declination,
# ascensional difference, semi-arc and temporal hour follow from the date and
# place alone. An untimed chart omits these columns (family ``house`` of
# ``untimed_chart.point_unsupported_reason``).
HOUSE_POSITION_FIELD_IDS = frozenset({
    "md", "hd", "hod", "pmp", "adph", "poh", "aodo", "azm", "elv",
    "zd", "pole", "q", "w", "cmp", "rmp",
})


# The coordinate frame of each Speculum column. The table draws a thin line
# where one frame ends and the next begins without frame labels.
# Every field not named here belongs to the house-system frame.
_FIELD_GROUPS = {
    "lon": "ecliptic", "dodec": "ecliptic", "lat": "ecliptic",
    "ra": "equator", "decl": "equator", "adlat": "equator",
    "azm": "horizon", "elv": "horizon",
    "speed": "motion", "house": "motion",
}


def column_group(field_id: object) -> str:
    return _FIELD_GROUPS.get(str(field_id), "system")


def family_for_house_system(hsys: object) -> str:
    return "regiomontan" if str(hsys or "P").upper() in REGIO_CAMP_HOUSE_SYSTEMS else "placidian"


def index_for_house_system(hsys: object) -> int:
    return REGIOMONTAN if family_for_house_system(hsys) == "regiomontan" else PLACIDIAN


def columns_for_index(speculum_index: int):
    return REGIOMONTAN_COLUMNS if int(speculum_index) == REGIOMONTAN else PLACIDIAN_COLUMNS
