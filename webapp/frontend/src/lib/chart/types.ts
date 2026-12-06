import type { DrawingPoint } from "./chart-coordinates";
import type { WheelComposition } from "./wheel-composition";
import type { WheelGeometryPresetSelections } from "./wheel-geometry-preset";
// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Chart data shape consumed by drawChart().
 * Simplified from chart.py / planets.py — only what the renderer reads.
 * Flask backend will serve this JSON; for now we use static fixtures.
 */

export type PlanetId =
  | "sun" | "moon" | "mercury" | "venus" | "mars" | "jupiter" | "saturn"
  | "uranus" | "neptune" | "pluto" | "nnode" | "snode" | "chiron" | "apogee";

export type ZodiacElement = "fire" | "earth" | "air" | "water";

export type DignityKind = "domicil" | "exil" | "exal" | "casus" | "peregrin";

export interface ChartPlanet extends DrawingPoint {
  id: PlanetId;
  seId: number; // SE_SUN..SE_CHIRON (matches common.py tables)
  longitude: number;
  latitude: number;
  speed: number; // negative = retrograde
  house?: number; // 1–12
  dignity?: DignityKind;
  /** Daemon-owned triplicity/term/face count, independent of color visibility. */
  minorDignityCount?: number;
  hasTermDignity?: boolean;
  hasFaceDignity?: boolean;
  /** First triplicity ruler for chart sect; element in the selected zodiac. */
  primaryTriplicityElement?: ZodiacElement | null;
  // Daemon-resolved render values (export_chart_json.export_planets). The skin
  // prints these; it does not re-derive color/glyph/motion/deg-min.
  color?: string; // CSS rgb() from inspector_service._body_colour
  glyph?: string; // Morinus glyph char from common.common.get_planet_glyph
  motion?: string; // "" | "R" | "S" | station marker, from _motion_marker
  degText?: string;
  minText?: string;
}

/** Body key used by bodyAspects + the click-toggle selection: a planet id, one
 * of the chart points the desktop click target supports, or a daemon-exported
 * secondary-ring point key (`point:<role>:<family>:<id>:<longitude>`). */
export type AspectPointKey = `point:${string}`;
export type CuspAspectKey = `cusp${number}`;
export type AngleAspectKey = "asc" | "mc" | "dc" | "dsc" | "ic";
export type AspectBodyKey = PlanetId | AngleAspectKey | CuspAspectKey | "fortune" | "vertex" | "syzygy" | "eclipse" | AspectPointKey | `reference:${string}`;
export type InterChartAspectKey = AspectBodyKey;

export interface ChartAspect {
  method?: string;
  contactId?: string;
  p1: AspectBodyKey;
  p2: AspectBodyKey;
  type: number; // ASP_CONJUNCTION..ASP_OPPOSITION
  orb: number;
  maxOrb?: number;
  exact?: boolean;
}

export type DrishtiMethod = "parashari" | "jaimini";

/** Native Varga relationship. Parāśari graha dṛṣṭi is directed from a graha
 * to a whole sign; Jaimini rāśi dṛṣṭi is a mutual sign-to-sign relation. */
export interface ChartDrishti {
  drawingActorAngle?: number | null;
  drawingTargetAngle?: number | null;
  id: string;
  method: DrishtiMethod;
  actorKind: "planet" | "sign";
  actorKey?: PlanetId | null;
  actorSeId?: number | null;
  actorSign: number;
  targetSign: number;
  ordinal?: number | null;
  special: boolean;
}

/** One engine-computed aspect record from bodyAspects[X] — the FULL set before
 * the render-time type/visibility filter (export_chart_json.export_body_aspects;
 * desktop force-show source graphchart.py:974-1018). */
export interface BodyAspect {
  method?: string;
  contactId?: string;
  other: AspectBodyKey;
  type: number; // ASP_CONJUNCTION..ASP_OPPOSITION
  orb: number;
  maxOrb?: number;
  exact?: boolean;
  applying?: boolean;
  // Engine verdict for the click force-show path: major-only + ayanamsha-correct
  // whole-sign traditional filter, decided in the chart's zodiac
  // (export_chart_json._click_filter_pass). The skin reads this bit instead of
  // recomputing aspect meaning from tropical longitudes.
  showsOnClick?: boolean;
}

/** Click-to-toggle option flags (meaning, daemon-owned). options.py:149-151. */
export interface ClickAspectFlags {
  exclusiveOnClick: boolean;
  showMinor: boolean;
  traditional: boolean;
}

/** Per-body engine aspect adjacency, keyed by AspectBodyKey. */
export type BodyAspectsMap = Partial<Record<AspectBodyKey, BodyAspect[]>>;

export interface DegMin {
  degText: string;
  minText: string;
}

export interface ChartAngles {
  drawing?: Partial<Pick<ChartAngles, "asc" | "dsc" | "mc" | "ic" | "vertex">>;
  asc: number;
  mc: number;
  armc: number;
  vertex: number;
  dsc: number;
  ic: number;
  ascDegMin?: DegMin;
  mcDegMin?: DegMin;
}

export interface ChartHouses {
  drawingCusps?: number[];
  system: "P" | "K" | "R" | "C" | "E" | "W" | "F" | "B" | "O" | "M" | "H" | "T";
  cusps: number[]; // 12 values, index 0 = cusp 1 (ASC)
  cuspDegMin?: DegMin[];
}

export interface ChartFortune extends DrawingPoint {
  longitude: number;
  /** The engine's house position (1–12); omitted for an untimed chart. */
  house?: number;
  glyph?: string;
  color?: string;
  degText?: string;
  minText?: string;
}

/** Vertex as a drawable body (export_chart_json.export_vertex). Present only
 * when options.showvertex is on. Glyph/color are daemon-resolved like planets;
 * the Vertex has no motion/speed (it's a chart point, graphchart.py:2905). */
export interface ChartVertex extends DrawingPoint {
  longitude: number;
  house?: number;
  glyph?: string;
  color?: string;
  degText?: string;
  minText?: string;
}

export interface ChartSyzygy extends DrawingPoint {
  longitude: number;
  house?: number;
  label?: string;
  glyph?: string;
  glyphFont?: "text" | "morinus";
  color?: string;
  degText?: string;
  minText?: string;
}

export interface ChartEclipsePoint extends ChartSyzygy {
  eventJd: number;
  isSolar: boolean;
  coincidesWithSyzygy: boolean;
}

export interface ArabicPart {
  id: string;
  label: string;
  glyph?: string; // Morinus glyph; defaults to Fortune
  longitude: number;
}

export interface FixedStar extends DrawingPoint {
  id: string;
  name: string;
  longitude: number;
  magnitude?: number;
}

export interface Midpoint {
  p1: PlanetId;
  p2: PlanetId;
  longitude: number;
}

export interface ChartMeta {
  name: string;
  /** Current visible multi-wheel position; omitted outside a tri/quad wheel. */
  multiwheelRingIndex?: number;
  multiwheelRingNumeral?: "I" | "II" | "III" | "IV";
  kind:
    | "radix"
    | "horary"
    | "transit"
    | "solar-return"
    | "lunar-return"
    | "progression"
    | "revolution"
    | "profection"
    | "primary-direction"
    | "composite"
    | "relationship";
  datetime: string; // ISO
  dateDisplay: string; // e.g. "2000.January.02"
  numericDateDisplay?: string; // locale-order numeric date for compact metadata
  timeDisplay: string; // e.g. "03:04:00, ZN"
  compactTimeDisplay?: string; // e.g. "03:04, ZN"
  anchorDisplay?: string; // daemon-formatted "date time" for biwheel anchor labels
  place: string;
  placeCoords: string; // "4°43'E, 45°59'N"
  latitude: number;
  longitude: number;
  obliquity: number;
  buildStamp: string; // e.g. "Built: 2026-04-22 19:14"
  age: string; // e.g. "Age: 38.16y"
  titleParts?: string[];
  statusFields?: string[];
  houseSystemLines?: string[];
  centerLines?: string[];
  cornerLines?: {
    pairedParticipants?: boolean;
    singleChart?: boolean;
    topLeft?: string[];
    bottomLeft?: string[];
  };
}

export interface OverlayInfoRow {
  group?: "dayhour" | "header" | "signal";
  slot?:
    | "planetary-day"
    | "planetary-hour"
    | "term-lord"
    | "lord-of-year"
    | "signal"
    | "void-of-course"
    | "station-signal";
  label: string;
  glyphs: Array<{
    char: string;
    color?: string; // CSS color; optional override of palette.angles
    colorRole?: string; // live `--morinus-*` role for `color`
    kind?: "planet" | "sign" | "aspect";
    seId?: number; // when kind = planet — picks color from palette
  }>;
  trailing?: string; // e.g. "-7d" / "+0.6d"
}

export interface OverlayInfo {
  rows: OverlayInfoRow[];
  // True when current signal rows were intentionally skipped for a step burst.
  // The document cache keeps the prior populated signal slots visible until a
  // generation-guarded full snapshot replaces them atomically.
  deferredSignals?: boolean;
}

export interface ChartTermSegment {
  rulerSeId: number;
  size: number;
  // Daemon-resolved longitudes/glyph — renderer maps longitude→pixel only.
  boundaryLon?: number;
  rulerLon?: number;
  rulerGlyph?: string;
}

export interface ChartDecanRuler {
  rulerSeId: number;
  rulerLon: number;
  rulerGlyph: string;
}

export interface ChartDecanSegment {
  rulerSeIds: number[];
  rulers?: ChartDecanRuler[];
}

export type ChartRenderRole = "primary" | "outer" | "radix" | "anchor";
export type RenderVariant =
  | "round-classic"
  | "round-compact"
  | "round-anglo"
  | "round-houses"
  | "round-cusps";
export type OverlayRenderMode = "full" | "step_fast" | "deferred";
export type OuterRingMode =
  | "none"
  | "fixstars"
  | "asteroids"
  | "midpoints"
  | "hybrid_hits"
  | "antiscia"
  | "dodecatemoria"
  | "contra_antiscia"
  | "arabic_parts"
  | "parallel_transits";

export interface RenderInvalidation {
  geometry: boolean;
  dynamic: boolean;
  outerLabel: boolean;
  deferredOuterLabel?: boolean;
}

export interface RingLabelSegment {
  // "text"   -> UI font (plain label)
  // "planet" -> Morinus symbols font, colored by the body's seId
  // "glyph"  -> Morinus symbols font for a non-body glyph (e.g. Lot of
  //             Fortune in the antiscia ring), no seId / textDim color
  // color     -> optional daemon-resolved override for glyphs sourced from an
  //             auxiliary chart not present as primaryChart/comparisonChart
  text: string;
  kind: "text" | "planet" | "glyph";
  seId?: number;
  color?: string;
  /** Daemon-resolved dignity at a projected body's own longitude. */
  dignity?: DignityKind;
  minorDignityCount?: number;
}

export interface OuterRingItem extends DrawingPoint {
  aspectKey?: AspectBodyKey;
  degText?: string;
  minText?: string;
  /** Existing fixed-star labels already contain their position. */
  positionInLabel?: boolean;
  /** Structured name and existing position suffix for fixed-star word labels. */
  listLabel?: string;
  /** Optional localized display alias; label remains the full semantic name. */
  shortLabel?: string;
  /** Daemon short label (asteroids: first three letters and a period) that
   * the Classic and Hamburg bi-wheels paint; other wheels paint the label. */
  wheelLabel?: string;
  id: string;
  family: string;
  longitude: number;
  label: string;
  role?: ChartRenderRole;
  segments?: RingLabelSegment[];
  fitPolicy?: "bitmap" | "none";
  searchObjectId?: string;
  /** Stable calculation identity retained independently of label/order/lon. */
  semanticId?: string;
  /** Daemon-owned trajectory provenance used by semantic list services. */
  motionRef?: Record<string, unknown>;
  motion?: string;
}

export interface InterChartAspect {
  method?: string;
  contactId?: string;
  outer: InterChartAspectKey;
  inner: InterChartAspectKey;
  type: number;
  orb: number;
  maxOrb?: number;
  exact?: boolean;
  applying?: boolean;
  showsNormally?: boolean;
  showsOnClick?: boolean;
}

/** Per-endpoint comparison aspect adjacency. Inner endpoints use their raw key
 * (`sun`, `fortune`, `dc`); outer endpoints are prefixed (`outer:sun`). */
export type InterChartAspectSelectionKey = InterChartAspectKey | `outer:${InterChartAspectKey}`;
export type InterChartBodyAspectsMap = Partial<Record<InterChartAspectSelectionKey, InterChartAspect[]>>;

export interface MultiwheelConjunction {
  innerRing: number;
  outerRing: number;
  inner: InterChartAspectKey;
  outer: InterChartAspectKey;
  orb: number;
  maxOrb: number;
}

export interface Chart {
  bodyAspectRefs?: Partial<Record<AspectBodyKey, {aspectIndex: number; other: AspectBodyKey}[]>>;
  coordinatePoints?: Record<string, number | null>;
  coordinateFrame?: {
    mode: "ascensional";
    revision: number;
    ramc: number;
    showEquatorialSigns: boolean;
    readout: ChartPresentation["readout"];
    aspectGlyphs?: Record<number, string>;
  };
  meta: ChartMeta;
  planets: ChartPlanet[];
  angles: ChartAngles;
  houses: ChartHouses;
  fortune?: ChartFortune;
  vertex?: ChartVertex;
  syzygy?: ChartSyzygy;
  eclipse?: ChartEclipsePoint;
  arabicParts?: ArabicPart[];
  fixedStars?: FixedStar[];
  midpoints?: Midpoint[];
  surveilMarks?: SurveilMark[];
  aspects: ChartAspect[];
  drishti?: ChartDrishti[];
  // Additive click-to-toggle data (export_chart_json). Option flags own the
  // meaning; bodyAspects is the force-show source. Optional for older payloads.
  clickAspectFlags?: ClickAspectFlags;
  bodyAspects?: BodyAspectsMap;
  overlay?: OverlayInfo;
  palette?: Partial<ChartPalette>;
  options: {
    viewDisplayOverrides?: ChartPresentation["displayOverrides"];
    uranus: boolean;
    pluto: number;
    signVariant: 1 | 2;
    useDignityColors?: boolean;
    blendMinorDignities?: boolean;
    showDignityGlyphs?: boolean;
    showTermGlyphs?: boolean;
    usePlanetColorsForSubdivisions?: boolean;
    showFaceGlyphs?: boolean;
    useZodiacElementColors?: boolean;
    useZodiacElementFieldColors?: boolean;
    zodiacElementFieldOpacity?: number;
    // Wheel layout: 0 classic, 1 compact, 2 anglo, 3 house-fixed.
    theme?: 0 | 1 | 2 | 3 | 4;
    wheelComposition?: WheelComposition;
    /** Independent wheel geometry; saved themes recall frozen copies here. */
    wheelGeometryPresets?: WheelGeometryPresetSelections;
    angloDenseLabelLayout?: "leader-columns" | "routed-cusps" | "sign-locked";
    ascmcSize?: number;
    chartRingThickness?: number;
    showLoF?: boolean;
    showVertex?: boolean;
    showPrenatalSyzygy?: boolean;
    showPrenatalEclipse?: boolean;
    showAspectsToVertex?: boolean;
    showFixstarsToHcs?: boolean;
    showFixstarsToLoF?: boolean;
    showHouses?: boolean;
    /** Daemon-owned house-line capability, including angles-only comparisons. */
    houseLinesAvailable?: boolean;
    /** "None" house system: 0° Aries fixed on the left, angles not drawn. */
    fixedZodiacWheel?: boolean;
    /** "Birth time unknown": angles, Lots, houses and clock-bound techniques are unavailable for this chart. */
    timeUnknown?: boolean;
    /** Untimed chart only: the Moon's longitudes at local 00:00 and 24:00 of its date (chart zodiac); the forward arc is its possible positions. */
    moonDayRange?: { start: number; end: number };
    showOuterHouseLines?: boolean;
    showPositions?: boolean;
    showPositionMinutes?: boolean;
    showOuterPositions?: boolean;
    showOuterMinutes?: boolean;
    showInformation?: boolean;
    showRadixNameInCanvas?: boolean;
    showHouseSystem?: boolean;
    showSymbols?: boolean;
    showAspects?: boolean;
    showMinorAspects?: boolean;
    aspectThicknessMode?: boolean;
    aspectOpacityMode?: boolean;
    showTerms?: boolean;
    showAngleArrowheads?: boolean;
    showCusplessAscMcLabels?: boolean;
    multiwheelShowPositions?: boolean;
    multiwheelShowMinutes?: boolean;
    multiwheelUseSignColors?: boolean;
    biwheelStyle?: "standard" | "classic" | "hamburg";
    multiwheelShowAngleLabels?: boolean;
    multiwheelSignColors?: string[];
    selectedTermSet?: number;
    terms?: ChartTermSegment[][];
    showDecans?: boolean;
    selectedDecanSet?: number;
    decans?: ChartDecanSegment[];
    signColors?: string[];
  };
}

// Signified-real-time + age readout for an open symbolic derived chart.
// Every value is derived daemon-side from canonical session/engine state; the
// React skin renders these strings and never computes symbolic math. Used by
// progression and PD-in-Chart documents.
export interface SymbolicTimeReadout {
  method: number | string;
  direction?: "direct" | "converse";
  signifiedDatetime: string;
  signifiedDateText: string;
  signifiedDateDisplay?: string;
  signifiedTimeDisplay?: string;
  progressedDatetime: string;
  ageYears: number;
  ageYearsInt: number;
  ageText: string;
  realText: string;
  symbolicRealText: string;
}

// Live session metadata block the daemon attaches to a document snapshot
// (workspace_service.document_snapshot -> snapshot['document']).
export interface ChartPresentation {
  schemaVersion: 1;
  revision: number;
  coordinateMode: "zodiacal" | "ascensional";
  /** How a single wheel is drawn; the daemon sends squareChart while it applies. */
  chartDrawing?: "wheel" | "square";
  convention: "aries-mdo-asc0-ic90-dsc180-mc270";
  showEquatorialSigns: boolean;
  readout: "mdo-quadrant" | "absolute" | "equatorial-signs";
  displayOverrides: Partial<Record<
    "drawAspects" | "houses" | "positions" | "information" | "planetarydayhour" |
    "housesystem" | "showlof" | "showvertex" | "showprenatalsyzygy" | "showprenataleclipse", boolean
  >> & { showfixstars?: number };
  squareLayerOverrides?: Record<string, boolean>;
}

export interface AscensionalScenePoint {
  id: string;
  semanticKey: string;
  chartRole: string;
  documentId: string;
  revision: number;
  kind: string;
  /** Source longitude remains semantic data, never a drawing coordinate. */
  longitude: number;
  latitude?: number;
  ra?: number;
  declination?: number;
  status: "available" | "undefined" | "unavailable";
  reason?: string;
  drawingAngle?: number;
  mdo?: number;
  quadrant?: number;
  coordinateKind?: "structural" | "mdo";
  metadata: Record<string, unknown>;
  ringItem?: OuterRingItem;
}

export interface AscensionalScene {
  contactMethod: "mdo" | "ascensional-transits" | "mundane-primary-direction";
  schemaVersion: 1;
  documentId: string;
  revision: number;
  convention: "aries-mdo-asc0-ic90-dsc180-mc270";
  referenceFrame: {
    identity: "equinoctial-zero-declination";
    ownerDocumentId: string;
    ownerRole: string;
    ramc: number;
    declination: 0;
    sectors: Array<{ sign: number; absoluteStart: number; drawingStart: number; drawingCenter: number }>;
  };
  rings: Array<{
    chartRole: string; documentId: string; revision: number;
    ramc: number; geographicLatitude: number; sourceJd: number;
    ayanamshaOffset: number; points?: AscensionalScenePoint[];
  }>;
  /** PDs-in-Chart terrestrial wheel, `subprimarydir` Both, no row: the
   * zodiacal conjunctions near the current arc (daemon
   * `ascensional_scene.zodiacal_ghosts`). Absent when there are none. */
  zodiacalGhosts?: ZodiacalGhosts;
}

export interface ZodiacalGhostPoint {
  id: string;
  /** "primary" = fixed radix ring, "outer" = moving ring. */
  chartRole: string;
  semanticKey: string;
  role: "promissor" | "significator";
  drawingAngle: number;
  glyph: string;
  glyphFont: "morinus" | "text";
}

export interface ZodiacalGhosts {
  points: ZodiacalGhostPoint[];
  /** The localized "Z" mark; absent when it has no text. */
  mark?: string;
}

export interface SnapshotDocumentMeta {
  chartPresentation?: ChartPresentation;
  documentId: string;
  featureKind?: string | null;
  launcherKind?: string | null;
  ascensionalMethod?: {
    purpose: string;
    method: "ordinary" | "marr-estadella" | "experimental";
    applyPrecession: boolean;
    measure: "ecliptic" | "equatorial";
    experimental: boolean;
  };
  chartVisualMode?: "zodiac" | "mdo" | "mundane" | "ascensional_transits" | string | null;
  comparisonName?: string | null;
  compoundKind?: string | null;
  compositeVariant?: string | null;
  viewMode: number;
  displayDatetime?: string | null;
  titleSuffix?: string | null;
  viewTitle?: string | null;
  binding?: unknown;
  dirty: boolean;
  editDirty: boolean;
  stepDirty: boolean;
  isActive: boolean;
  showRadixComparison?: boolean;
  symbolicTime?: SymbolicTimeReadout | null;
}

export type SplitAspectSource = {
  id: string;
  side: "left" | "right";
  documentId: string;
  ownerDocumentId: string | null;
  label: string;
  ringIndex: number;
  cursorIdentity: string;
};

export type SplitAspectSelection = {
  sources: SplitAspectSource[];
  primarySourceId: string | null;
  outerSourceId: string | null;
  /** Both sources sit in one pane whose view is ascensional. */
  ascensional?: boolean;
};

export type SideBySideView = {
  enabled: boolean;
  leftDocumentId: string | null;
  rightDocumentId: string | null;
  activeSide: "left" | "right";
  revision: number;
  aspectList?: SplitAspectSelection;
};

/** Chart dashboard (Tab on singleton charts): daemon chart_dashboard.py. */
export type ChartDashboardBody = {
  id: string;
  planet: number;
  glyph?: string;
  label?: string;
  /** The wheel's motion marker: "R", "SR"/"SD" at a station, or "". */
  motion?: string;
  color?: string;
  colorRole?: string;
};

export type ChartDashboardCell = {
  orb?: string;
  aspectType?: number;
  /** Aspects table flag: applying (else separating). */
  applying?: boolean;
  glyph?: string;
  color?: string;
  colorRole?: string;
  /** Engine in-orb declination flag (Aspects table cell `parallel`). */
  parallel?: "parallel" | "contraparallel";
  /** Print ink for the parallel mark (set by export print appearance). */
  parallelColor?: string;
};

export type ChartDashboardMoonContact = {
  planet: number;
  aspectType: number;
  glyph: string;
  orb: number;
  applying: boolean;
  color?: string;
  colorRole?: string;
};

export type ChartDashboardMoon = {
  elongation: number;
  increasingInLight: boolean;
  increasingInLatitude: boolean;
  swift: boolean;
  longitudeSpeed: number;
  /** Speed trend (the Inspector's arrow); null at the exact slowest/fastest moment. */
  speedTrend?: "up" | "down" | null;
  latitude: number;
  lunarDay: { day: number; meanDay: number | null };
  /** Null where the Inspector hides lunar mansions (show_manzil_in_inspector). */
  mansion: { number: number; arabic: string; transliteration: string } | null;
  voidOfCourse: { isVoid: boolean | null };
  last: ChartDashboardMoonContact | null;
  next: ChartDashboardMoonContact | null;
};

export type ChartDashboardModules = { aspectGrid: boolean; declination: boolean; moon: boolean };

/** Which dashboard a chart view has (daemon `chart_dashboard.dashboard_kind`):
 * radix (every module, Tab), relationship (composite/Davison: the triangle
 * grid), biwheel (the cross grid between the two rings). */
export type ChartDashboardKind = "radix" | "relationship" | "biwheel";

/** Biwheel cross grid: rows are the inner chart's grid bodies (`bodies`),
 * columns the outer chart's same bodies; cells keyed `planet:<inner>:planet:<outer>`. */
export type ChartDashboardCross = {
  innerName: string;
  outerName: string;
  outer: ChartDashboardBody[];
  cells: Record<string, ChartDashboardCell>;
};

export interface ChartDashboard {
  /** The view has a dashboard: Shift+Tab switches it (Tab too on radix charts). */
  eligible: boolean;
  /** Absent on older payloads: radix. */
  kind?: ChartDashboardKind;
  enabled: boolean;
  modules: ChartDashboardModules;
  gridOrbs: boolean;
  /** Enlarge the aspect triangle without changing the other modules. */
  gridLarge?: boolean;
  /** Heavy ∥ / # marks for declination parallels in orb (absent: shown). */
  gridParallels?: boolean;
  declinationMirrored: boolean;
  /** Wide surfaces keep the horizontal declination bar (placement A2). */
  declinationHorizontal?: boolean;
  /** Moon Last/Next include every enabled body, not only Sun–Saturn. */
  moonAllBodies?: boolean;
  /** A time step taken while the dashboard view was hidden left the module
   * data out; showing the dashboard refreshes the snapshot once. */
  dataOmitted?: boolean;
  /** Present only while the dashboard shows. */
  bodies?: ChartDashboardBody[];
  grid?: { cells: Record<string, ChartDashboardCell> };
  /** Biwheel only, in place of `grid`. */
  cross?: ChartDashboardCross;
  declination?: {
    obliquity: number;
    points: Array<{ planet: number; declination: number }>;
    /** Per body (SE id key): parallels / contraparallels in orb, engine flags. */
    contacts?: Record<string, Array<{ partner: number; kind: "parallel" | "contraparallel"; orb: number }>>;
  };
  moon?: ChartDashboardMoon;
}

export interface ChartRenderSnapshot {
  dashboard?: ChartDashboard | null;
  /** What Tab does on this view (daemon `_tab_action`); null: nothing. */
  tabAction?: string | null;
  /** Present only while the view draws the chart as the square figure (a
   * single timed zodiacal wheel). Absent: the wheel draws round. */
  squareChart?: import("@/lib/daemon/client").SquareChartData | null;
  ascensionalScene?: AscensionalScene;
  /** Both visible panes are exported from one committed daemon state. */
  viewSide?: "left" | "right";
  sideBySideSnapshotsBySide?: Partial<Record<"left" | "right", ChartRenderSnapshot>>;
  sideBySideSnapshots?: Record<string, ChartRenderSnapshot>;
  mundaneChart?: import("@/lib/daemon/client").MundaneChartData | null;
  sideBySide?: SideBySideView;
  primaryChart: Chart;
  comparisonChart?: Chart | null;
  radixChart?: Chart | null;
  displayAnchorChart?: Chart | null;
  /** Branch-owned tri/quad comparison charts, innermost first. Empty for the
   * established singleton and biwheel renderers. */
  rings?: Chart[];
  /** Daemon-owned visible ring taxonomy, always ordered innermost first. */
  ringTaxonomy?: Array<{
    ringIndex: number;
    numeral: "I" | "II" | "III" | "IV";
    documentId?: string;
    chartName?: string;
  }>;
  ringCount?: number;
  ringZodiac?: "rim" | "centre";
  displayDatetime: string;
  renderVariant: RenderVariant;
  overlayRenderMode: OverlayRenderMode;
  /** Step snapshots only: payloads of the visible live surfaces, keyed by
   * surface key (lib/live-surfaces.ts, daemon live_surface_service). */
  liveSurfaces?: Record<string, import("@/lib/live-surfaces").LiveSurfaceResult>;
  // The post-burst snapshot updates semantic/store truth only. The immediately
  // preceding step frame already painted current wheel geometry and a validated
  // collision layout, so repainting canvas layers here would create a late snap.
  settleOverlayOnly?: boolean;
  renderInvalidation?: RenderInvalidation;
  outerRingChartIndex?: number;
  outerRingMode: OuterRingMode;
  // Daemon-owned comparison grammar. Classic/Compact may use `with-houses` for
  // a second house annulus. Anglo keeps one coherent comparison layout and
  // expresses the outer chart's houses as simple cusp lines in either mode.
  comparisonLayout?: "standard" | "with-houses";
  comparisonWholeSign?: boolean;
  interChartAspects?: InterChartAspect[];
  interChartBodyAspects?: InterChartBodyAspectsMap;
  interChartBodyAspectIndices?: Partial<Record<InterChartAspectSelectionKey, number[]>>;
  /** Daemon-owned, current-orb cross-ring contacts used only to color feet. */
  multiwheelConjunctions?: MultiwheelConjunction[];
  outerRingItems?: Partial<Record<OuterRingMode, OuterRingItem[]>>;
  // Compatibility mirrors used by older snapshots. Current payloads keep the
  // canonical click-toggle data on primaryChart to avoid serializing the same
  // aspect adjacency graph twice.
  clickAspectFlags?: ClickAspectFlags;
  bodyAspects?: BodyAspectsMap;
  // Live session metadata (only on workspace document snapshots).
  document?: SnapshotDocumentMeta | null;
  debugTiming?: {
    documentId: string;
    overlayRenderMode: OverlayRenderMode;
    totalMs: number;
    phases: Array<{ name: string; ms: number }>;
    export?: {
      phases?: Array<{ name: string; ms: number }>;
      outerRingCounts?: Record<string, number>;
    };
  } | null;
}

export interface ChartPalette {
  background: string;
  frame: string;
  signs: string;
  angles: string;
  houses: string;
  houseNums: string;
  positions: string;
  peregrin: string;
  domicil: string;
  exil: string;
  exal: string;
  casus: string;
  textDim: string;
  textBright: string;
  fortune: string;
  /** Fire, earth, air, water — the canonical zodiac-element palette. */
  elements?: readonly string[];
  /** Global semantic palette for one, two, and three minor dignities. */
  minorDignities?: readonly string[];
  planets: string[];   // 13-entry palette indexed by SE id
  aspects: string[];   // 14-entry palette indexed by aspect type
                       // (0=Conj, 1=Semisext, 2=Semisq, 3=Sext, 4=Quint,
                       //  5=Sq, 6=Trine, 7=Sesq, 8=Biquint, 9=Quinc,
                       //  10=Opp, 11=Septile, 12=Parallel, 13=Contraparallel)
  // Warm orange accent for Surveil study marks, luminance-picked daemon-side
  // (tokens.SURVEIL_ACCENT_*_RGB). Optional for older payloads.
  surveilAccent?: string;
}

// Global Surveil study mark: a captured zodiacal longitude rendered as a tick +
// glyph/label outside the wheel (graphchart.drawSurveilMarks).
export interface SurveilMark extends DrawingPoint {
  id: string;
  longitude: number;
  label: string;
  glyph: string;
  glyphFont: "morinus" | "text";
  sourceName?: string;
  studyName?: string;
}
