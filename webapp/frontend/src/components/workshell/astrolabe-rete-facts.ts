// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// A rete step's payload. Turning the rete
// by an arc turns most of the plate's geometry about the pole by that same arc;
// the daemon ships only the facts of the new arc (webapp/daemon/astrolabe_rete_facts.py,
// the same contract, checked by tests/test_astrolabe_rete_facts.py, which also
// holds this file's lists to the daemon's). The plate shown is the last full
// payload, its rotating parts turned to the step's arc, with the step's facts:
// every value the daemon would have sent for that arc.

import type {
  AstrolabeAsterisms,
  AstrolabeAtmospheric,
  AstrolabeGeometry,
  AstrolabeZodiacDivisions as Divisions,
  PolarAzimuthalGeometry,
} from "@/lib/daemon/client";

type Plate = AstrolabeGeometry | PolarAzimuthalGeometry;

/** Per plate: subtrees that turn with the rete; fields of their items that are
 * facts (items with an `angle:` id are facts whole); paths that are facts.
 * `houseLines`: shipped whole in `facts` only when the system's lines move. */
export const RETE_CONTRACT = {
  stereographic: {
    rotate: ["zodiacBand", "zodiacDivisions", "rete", "bodies", "asterisms"],
    itemFacts: { bodies: ["above"] },
    facts: [
      "angles", "atmospheric", "circleLabels.ecliptic", "contacts", "delta", "eramc", "infoLabel",
      "information", "pd.nearbyEvents", "symbolicTime", "pdReprojection",
    ],
    houseLines: "tympan.houseLines",
    packed: [],
  },
  polarEquidistant: {
    rotate: ["zodiacDivisions", "stars", "ecliptic", "zodiacDegrees", "zodiacSigns", "objects", "asterisms"],
    itemFacts: { objects: ["above", "ha", "ra", "decl"] },
    facts: [
      "atmospheric", "contacts", "delta", "eramc", "infoLabel", "information", "pd.nearbyEvents",
      "symbolicTime", "frame.zodiacalHorizon", "frame.zodiacalMeridian", "framePoints.eclipticPole",
      "pdReprojection",
    ],
    houseLines: "houseLines",
    packed: ["frame.zodiacalHorizon", "frame.zodiacalMeridian"],
  },
} as const;

/** Chart time (the plate is its chart at the chart's own moment): a step
 * turns the rigid rete by the change in RAMC (`eramc` between the moments);
 * the bodies move against it, with the term and decan rulers' ink
 * (`zodiacDivisions.rulers`, recoloured into the divisions) and the polar
 * plate's fitted rim (`radii.rim`: the `rimLines` are cut to it). `match`
 * values must equal the base plate's (the place), or a whole plate is asked;
 * except the star epoch: a step onto another one is merged as any other and
 * the plate keeps its furniture (every `epoch` and `onEpoch` path, drawn on
 * its own epoch's zodiac, `starEpoch`) and notes the moment's epoch
 * (`factsStarEpoch`). The furniture catches up off the step path
 * (`applyEpochParts`).
 *
 * `items`: each listed item is a row `[key, ...values]` of its family's
 * `moving` fields (`*` without a family), every other field the base item's
 * with that key, or an object shipped whole (an item that comes and goes with
 * the moment). The list names every item in order: base items it leaves out
 * are dropped. `members` families (polar ring objects and marked stars, which
 * come and go) are rows only for keys the step request named as the base's
 * (`baseRing`), else whole. House lines come as items when fixed on the
 * plate, else whole in `facts` (webapp/daemon/astrolabe_rete_facts.py).
 *
 * `asterisms` are epoch furniture; on the polar plate (`rimFigures`) their
 * dots are cut at the moment's `rimDeclination` into `stars` (drawn) and
 * `beyond`, re-cut here when the rim moves (`fitAsterismsToRim`). `packed`
 * facts come as integer deltas (`unpackPaths`). */
export const CHART_TIME_CONTRACT = {
  stereographic: {
    rotate: ["zodiacBand", "zodiacDivisions", "rete", "asterisms"],
    itemFacts: {},
    facts: [
      "angles", "atmospheric", "chartDateText", "circleLabels.ecliptic", "contacts",
      "cursorDatetime", "eramc", "information", "jd", "ramc", "zodiacDivisions.rulers",
    ],
    items: {
      bodies: { key: "id", moving: { "*": [
        "minorDignityCount", "primaryTriplicityElement", "hasTermDignity", "hasFaceDignity", "dignity",
        "position", "color", "colorRole", "ra", "decl", "lon", "sphere", "ecliptic", "above",
        "diskRadius",
      ] } },
      "tympan.houseLines": { key: "house", moving: { "*": ["longitude"] } },
    },
    houseLines: "tympan.houseLines",
    match: ["starEpoch", "lat", "lon"],
    epoch: [
      "rete", "zodiacBand", "zodiacDivisions", "obliquity", "radii", "tympan.tropicCancer",
      "tympan.tropicCapricorn", "tympan.meridian", "tympan.hourLines", "asterisms",
    ],
    onEpoch: ["tympan.houseLines"],
    rimLines: [],
    packed: [],
    members: [],
    rimFigures: [],
  },
  polarEquidistant: {
    rotate: ["zodiacDivisions", "stars", "ecliptic", "zodiacDegrees", "zodiacSigns", "asterisms"],
    itemFacts: {},
    facts: [
      "atmospheric", "chartDateText", "contacts", "cursorDatetime", "eramc", "information", "jd",
      "ramc", "frame.zodiacalHorizon", "frame.zodiacalMeridian", "framePoints.eclipticPole",
      "radii.rim", "rimDeclination", "zodiacDivisions.rulers",
    ],
    items: {
      objects: { key: "id", moving: {
        body: [
          "ra", "decl", "ha", "x", "y", "above", "color", "colorRole", "hoverPosition",
          "minorDignityCount", "primaryTriplicityElement", "hasTermDignity", "hasFaceDignity", "dignity",
        ],
        point: [
          "ra", "decl", "ha", "x", "y", "above", "glyph", "glyphFont", "label", "color", "colorRole",
          "longitude", "hoverName", "hoverPosition",
        ],
        angle: ["ra", "decl", "ha", "x", "y", "above", "hoverPosition"],
        aries: ["ra", "decl", "ha", "x", "y", "above"],
        ring: [
          "ra", "decl", "ha", "x", "y", "above", "segments", "label", "longitude", "hoverName",
          "hoverPosition",
        ],
      } },
      houseLines: { key: "house", moving: { "*": ["longitude"] } },
    },
    houseLines: "houseLines",
    match: ["starEpoch", "lat", "lon"],
    epoch: [
      "stars", "ecliptic", "zodiacSigns", "zodiacDegrees", "zodiacDivisions", "obliquity", "hourLines",
      "asterisms",
    ],
    onEpoch: ["radii"],
    rimLines: ["frame.meridian", "frame.sixHour"],
    packed: ["frame.zodiacalHorizon", "frame.zodiacalMeridian"],
    members: ["ring"],
    rimFigures: ["asterisms"],
  },
} as const;

type ItemSpec = { readonly key: string; readonly moving: Readonly<Record<string, readonly string[]>> };

/** What the daemon sends for a rete step (`reteFacts=true`). */
export type ReteFacts = {
  reteFacts: true;
  /** A chart-time step (CHART_TIME_CONTRACT). */
  chartTime?: true;
  projection: keyof typeof RETE_CONTRACT;
  facts: Record<string, unknown>;
  itemFacts: Record<string, Array<Record<string, unknown>>>;
  /** Chart time: only the moment's epoch furniture (`applyEpochParts`). */
  epochParts?: true;
  /** Chart time: per list, a row `[key, ...moving values]` or a whole item. */
  items?: Record<string, Array<unknown[] | Record<string, unknown>>>;
  /** A key step: `atmospheric` at the moment one further identical step
   * reaches (daemon `peek_step_jd`); not part of the plate. */
  nextAtmospheric?: AstrolabeAtmospheric;
  handlerMs?: number;
};

/** `packed` paths (astrolabe_rete_facts.pack_paths): per path the first
 * point then each point's change, in 1e-4 plate units. */
const PACK_SCALE = 10_000;

export function unpackPaths(packed: unknown): Array<Array<[number, number]>> | null {
  if (!Array.isArray(packed)) return null;
  const out: Array<Array<[number, number]>> = [];
  for (const flat of packed) {
    if (!Array.isArray(flat) || flat.length % 2) return null;
    const path: Array<[number, number]> = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < flat.length; i += 2) {
      x += flat[i] as number;
      y += flat[i + 1] as number;
      path.push([x / PACK_SCALE, y / PACK_SCALE]);
    }
    out.push(path);
  }
  return out;
}

type FigureStar = AstrolabeAsterisms["stars"][number] & { at?: number };

/**
 * The polar plate's asterisms cut at `rimDeclination`: the same stars in the
 * figures' order (`stars` and `beyond` merged by each beyond star's `at`),
 * those at or north of the rim drawn (`stars`), the others `beyond`, each
 * with its `at` (astrolabe_asterisms.fit_to_rim). A declination comparison;
 * nothing is projected.
 */
export function fitAsterismsToRim(figures: AstrolabeAsterisms, rimDeclination: number): AstrolabeAsterisms {
  const beyond = (figures.beyond ?? []) as FigureStar[];
  const all: FigureStar[] = [];
  let inside = 0;
  let next = 0;
  for (let at = 0; at < figures.stars.length + beyond.length; at++) {
    if (next < beyond.length && beyond[next].at === at) {
      const star: FigureStar = { ...beyond[next++] };
      delete star.at;
      all.push(star);
    } else {
      all.push(figures.stars[inside++]);
    }
  }
  const stars: AstrolabeAsterisms["stars"] = [];
  const out: NonNullable<AstrolabeAsterisms["beyond"]> = [];
  all.forEach((star, at) => {
    if (star.decl >= rimDeclination) stars.push(star);
    else out.push({ ...star, at });
  });
  return { ...figures, stars, beyond: out };
}

/** The rim figures of `out` re-cut when its rim is not `cutAt`'s. */
function refitRimFigures(out: Record<string, unknown>, paths: readonly string[], cutAt: unknown) {
  const rim = out.rimDeclination;
  if (typeof rim !== "number" || rim === cutAt) return;
  for (const path of paths) {
    const figures = out[path] as AstrolabeAsterisms | undefined;
    if (figures?.beyond) out[path] = fitAsterismsToRim(figures, rim);
  }
}

export function isReteFacts(value: unknown): value is ReteFacts {
  return Boolean(value && typeof value === "object" && (value as { reteFacts?: unknown }).reteFacts === true);
}

const PAIRS = [["x", "y"], ["cx", "cy"], ["tx", "ty"]] as const;

/** Every point pair of `node` turned about the pole (the plate origin). */
function turn(node: unknown, c: number, s: number): unknown {
  if (Array.isArray(node)) {
    if (node.length === 2 && typeof node[0] === "number" && typeof node[1] === "number") {
      return [c * node[0] - s * node[1], s * node[0] + c * node[1]];
    }
    return node.map((item) => turn(item, c, s));
  }
  if (node && typeof node === "object") {
    const source = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key in source) out[key] = turn(source[key], c, s);
    for (const [kx, ky] of PAIRS) {
      const x = source[kx];
      const y = source[ky];
      if (typeof x === "number" && typeof y === "number") {
        out[kx] = c * x - s * y;
        out[ky] = s * x + c * y;
      }
    }
    return out;
  }
  return node;
}

/**
 * The full plate for a rete step: `base` (the last full payload of the same
 * plate and query) with its rotating parts turned by the arc between them and
 * the step's facts in place. Null when `step` does not fit `base` (another
 * plate, or items that changed), so the caller asks for a full payload.
 */
export function applyReteFacts(base: Plate, step: ReteFacts): Plate | null {
  const contract = (step.chartTime ? CHART_TIME_CONTRACT : RETE_CONTRACT)[step.projection];
  if (!contract || base.projection !== step.projection || step.epochParts) return null;
  // The rete turns by the arc (PD time) or by the change in RAMC (chart time).
  const angleKey = step.chartTime ? "eramc" : "delta";
  const baseAngle = (base as unknown as Record<string, unknown>)[angleKey];
  const angle = step.facts[angleKey];
  if (typeof baseAngle !== "number" || typeof angle !== "number") return null;
  if ("match" in contract) {
    for (const path of contract.match) {
      if (path !== "starEpoch" && (base as unknown as Record<string, unknown>)[path] !== step.facts[path]) return null;
    }
  }
  const theta = ((angle - baseAngle) * Math.PI) / 180;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const out: Record<string, unknown> = { ...(base as unknown as Record<string, unknown>) };
  for (const key of contract.rotate) {
    if (key in out) out[key] = turn(out[key], c, s);
  }
  for (const [key, facts] of Object.entries(step.itemFacts)) {
    const items = out[key];
    if (!Array.isArray(items) || items.length !== facts.length) return null;
    const merged = items.map((item, i) => {
      const fact = facts[i];
      if (String(fact.id ?? "").startsWith("angle:")) return fact;
      if ((item as { id?: unknown }).id !== fact.id) return null;
      return { ...(item as Record<string, unknown>), ...fact };
    });
    if (merged.some((item) => item === null)) return null;
    out[key] = merged;
  }
  if ("items" in contract && step.items) {
    const specs = contract.items as Readonly<Record<string, ItemSpec>>;
    for (const [path, rows] of Object.entries(step.items)) {
      const spec = specs[path];
      const items = spec ? mergeItems(getPath(out, path), rows, spec) : null;
      if (!items || !setPath(out, path, items)) return null;
    }
  }
  const packed: readonly string[] = contract.packed;
  for (const [path, shipped] of Object.entries(step.facts)) {
    const value = packed.includes(path) ? unpackPaths(shipped) : shipped;
    if (value === null || !setPath(out, path, value)) return null;
  }
  if ("rimFigures" in contract) refitRimFigures(out, contract.rimFigures, base.projection === "polarEquidistant"
    ? (base as PolarAzimuthalGeometry).rimDeclination : undefined);
  // The next step's sky rides on the plate shown, never part of its match.
  if (step.nextAtmospheric) out.nextAtmospheric = step.nextAtmospheric;
  else delete out.nextAtmospheric;
  const rimLines: readonly string[] = "rimLines" in contract ? contract.rimLines : [];
  if (rimLines.length === 2) {
    // The meridian and six-hour lines span the fitted rim.
    const rim = (out.radii as { rim?: unknown } | undefined)?.rim;
    if (typeof rim !== "number") return null;
    const [meridian, sixHour] = rimLines;
    if (!setPath(out, meridian, { x1: 0, y1: -rim, x2: 0, y2: rim })) return null;
    if (!setPath(out, sixHour, { x1: -rim, y1: 0, x2: rim, y2: 0 })) return null;
  }
  const rulers = step.facts["zodiacDivisions.rulers"];
  if (rulers && typeof rulers === "object" && out.zodiacDivisions) {
    out.zodiacDivisions = recolourDivisions(out.zodiacDivisions as Divisions, rulers as Divisions["rulers"]);
  }
  if ("match" in contract) {
    // The furniture stays the base's, on its epoch; the moment's is noted.
    const furniture = (base as unknown as Record<string, unknown>).starEpoch;
    const moment = step.facts.starEpoch;
    out.starEpoch = furniture;
    if (moment === furniture || moment === undefined) delete out.factsStarEpoch;
    else out.factsStarEpoch = moment;
  }
  return out as unknown as Plate;
}

/** A chart-time step request's `baseRing` for `base`: the ids of its polar
 * ring objects (the `members` families), so those staying ship their moving
 * fields only; undefined (whole items) on a plate without objects. */
export function baseRingIds(base: Plate): string[] | undefined {
  if (base.projection !== "polarEquidistant") return undefined;
  const members: readonly string[] = CHART_TIME_CONTRACT.polarEquidistant.members;
  return base.objects.filter((item) => members.includes(String(item.family))).map((item) => String(item.id));
}

/** The star epoch of a chart-time plate's moment (its furniture's, `starEpoch`,
 * unless a step onto another epoch noted its own). */
export function factsStarEpoch(plate: Plate): number | undefined {
  return plate.factsStarEpoch ?? plate.starEpoch;
}

/**
 * A chart-time plate with an `epochParts` answer's furniture in place: every
 * `epoch` and `onEpoch` path it carries, turned from the frame of the moment
 * that answered it to the plate's (by the change in RAMC, as a step turns the
 * rete), with the plate's own moment facts under those paths kept (the rulers'
 * ink, the polar rim, the fixed house lines' cusp longitudes). The plate takes
 * the answer's epoch. Null when the answer does not fit the plate (another
 * plate or place) or carries no furniture.
 */
export function applyEpochParts(plate: Plate, parts: ReteFacts): Plate | null {
  const contract = CHART_TIME_CONTRACT[parts.projection];
  if (!parts.epochParts || !contract || plate.projection !== parts.projection) return null;
  const source = plate as unknown as Record<string, unknown>;
  for (const path of contract.match) {
    if (path !== "starEpoch" && source[path] !== parts.facts[path]) return null;
  }
  const epoch = parts.facts.starEpoch;
  const baseAngle = source.eramc;
  const angle = parts.facts.eramc;
  if (typeof epoch !== "number" || typeof baseAngle !== "number" || typeof angle !== "number") return null;
  const paths = [...contract.epoch, ...contract.onEpoch] as string[];
  if (!paths.some((path) => path in parts.facts)) return null;
  const theta = ((baseAngle - angle) * Math.PI) / 180;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const rotate: readonly string[] = contract.rotate;
  const specs = contract.items as Readonly<Record<string, ItemSpec>>;
  const out: Record<string, unknown> = { ...source };
  for (const path of paths) {
    if (!(path in parts.facts)) continue;
    let value = parts.facts[path];
    if (rotate.includes(path)) value = turn(value, c, s);
    const spec = specs[path];
    if (spec) value = keepMoving(value, getPath(source, path), spec);
    if (!setPath(out, path, value)) return null;
  }
  // The plate's moment facts under the new furniture (`radii.rim`, the rulers).
  for (const fact of contract.facts as readonly string[]) {
    if (paths.some((path) => fact.startsWith(`${path}.`)) && hasPath(source, fact)) {
      if (!setPath(out, fact, getPath(source, fact))) return null;
    }
  }
  const rulers = (out.zodiacDivisions as Divisions | undefined)?.rulers;
  if (rulers && out.zodiacDivisions) out.zodiacDivisions = recolourDivisions(out.zodiacDivisions as Divisions, rulers);
  // The answer's figures were cut at its own moment's rim: re-cut at the plate's.
  refitRimFigures(out, (contract.rimFigures as readonly string[]).filter((path) => path in parts.facts), undefined);
  const moment = factsStarEpoch(plate);
  out.starEpoch = epoch;
  if (moment === epoch || moment === undefined) delete out.factsStarEpoch;
  else out.factsStarEpoch = moment;
  return out as unknown as Plate;
}

/** An `epochParts` list with each item's moving fields from the plate's item
 * with the same key (the moment on screen, not the one that answered). */
function keepMoving(value: unknown, current: unknown, spec: ItemSpec): unknown {
  if (!Array.isArray(value) || !Array.isArray(current)) return value;
  const byKey = new Map<unknown, Record<string, unknown>>();
  for (const item of current as Array<Record<string, unknown>>) byKey.set(item[spec.key], item);
  return (value as Array<Record<string, unknown>>).map((item) => {
    const now = byKey.get(item[spec.key]);
    const fields = now ? spec.moving[String(item.family ?? "*")] : undefined;
    if (!now || !fields) return item;
    const merged = { ...item };
    for (const field of fields) if (field in now) merged[field] = now[field];
    return merged;
  });
}

/** Each term and decan in its ruler's ink at the step's moment. */
function recolourDivisions(divisions: Divisions, rulers: Divisions["rulers"]): Divisions {
  if (!rulers) return divisions;
  const ink = (item: Divisions["terms"][number]) => {
    const ruler = rulers[String(item.planetId)];
    return ruler ? { ...item, color: ruler.color, colorRole: ruler.colorRole } : item;
  };
  return { ...divisions, terms: divisions.terms.map(ink), decans: divisions.decans.map(ink) };
}

/** A chart-time step's list: each row is the base item with its key and the
 * row's moving values, each object a whole item. Null when a row's key is not
 * on the base list or its values do not fit its family's fields. */
function mergeItems(
  base: unknown, rows: Array<unknown[] | Record<string, unknown>>, spec: ItemSpec,
): Array<Record<string, unknown>> | null {
  if (!Array.isArray(base)) return null;
  const byKey = new Map<unknown, Record<string, unknown>>();
  for (const item of base as Array<Record<string, unknown>>) byKey.set(item[spec.key], item);
  const out: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    if (!Array.isArray(row)) {
      out.push(row);
      continue;
    }
    const item = byKey.get(row[0]);
    const fields = item ? spec.moving[String(item.family ?? "*")] : undefined;
    if (!item || !fields || fields.length !== row.length - 1) return null;
    const merged = { ...item };
    fields.forEach((field, i) => { merged[field] = row[i + 1]; });
    out.push(merged);
  }
  return out;
}

function getPath(node: unknown, path: string): unknown {
  for (const key of path.split(".")) {
    if (!node || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

/** Puts `value` at `path`, copying each parent on the way so the base payload
 * is never changed. False when a parent is missing. */
function setPath(out: Record<string, unknown>, path: string, value: unknown): boolean {
  const keys = path.split(".");
  let node = out;
  for (const key of keys.slice(0, -1)) {
    const child = node[key];
    if (!child || typeof child !== "object") return false;
    node[key] = { ...(child as Record<string, unknown>) };
    node = node[key] as Record<string, unknown>;
  }
  node[keys[keys.length - 1]] = value;
  return true;
}

function hasPath(node: unknown, path: string): boolean {
  for (const key of path.split(".")) {
    if (!node || typeof node !== "object" || !(key in node)) return false;
    node = (node as Record<string, unknown>)[key];
  }
  return true;
}
