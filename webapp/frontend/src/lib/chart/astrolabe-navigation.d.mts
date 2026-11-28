export type AstrolabeNavigationKey = "left" | "right" | "up" | "down" | "space";
export type AstrolabeNavigationModifiers = { shift?: boolean; alt?: boolean };

export function registerAstrolabeNavigator(
  documentId: string,
  navigate: (key: AstrolabeNavigationKey, modifiers: AstrolabeNavigationModifiers) => boolean,
): () => void;

export function navigateAstrolabe(
  documentId: string,
  key: AstrolabeNavigationKey,
  modifiers?: AstrolabeNavigationModifiers,
): boolean;

/** One chart-time key step of an Astrolabe: the plate query the source
 * chart's step carries, and where its answer goes. `settle` takes the plate
 * at the stepped moment (undefined when there is none: refused, superseded or
 * failed) and the moment the step reached. */
export type AstrolabeChartStep = {
  query: import("../daemon/client").AstrolabeStepQuery;
  settle: (
    plate: import("../daemon/client").AstrolabeGeometry | import("../daemon/client").PolarAzimuthalGeometry | undefined,
    reached: { documentId: string; displayDatetime: string | null } | null,
  ) => void;
};

/** Register a mounted chart-time Astrolabe's step; returns the unregister. */
export function registerAstrolabeChartStep(
  documentId: string,
  begin: () => AstrolabeChartStep | null,
): () => void;

/** Start a key step for this Astrolabe, or null (none mounted, or not in chart time). */
export function beginAstrolabeChartStep(documentId: string): AstrolabeChartStep | null;

/** Mark a mounted Astrolabe as following its source chart's time (chart
 * time); returns the unmark. */
export function setAstrolabeChartTime(documentId: string, chartTime: boolean): () => void;

/** Whether this Astrolabe's step keys go to its source chart's cursor. */
export function astrolabeFollowsChartTime(documentId: string): boolean;

/** The mode the last Astrolabe reported (the preference is shared). */
export function lastAstrolabeChartTime(): boolean;

/** Re-render on a chart-time change of any mounted Astrolabe. */
export function subscribeAstrolabeChartTime(listener: () => void): () => void;
