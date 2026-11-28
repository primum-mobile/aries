export type GraphicEphemerisStepKey = "left" | "right" | "up" | "down";
export type GraphicEphemerisNavigationKey = GraphicEphemerisStepKey | "space";
/** Shift steps left/right by one day instead of one month. */
export type GraphicEphemerisNavigationModifiers = { shift?: boolean };

export function registerGraphicEphemerisNavigator(
  documentId: string,
  navigate: (key: GraphicEphemerisNavigationKey, modifiers: GraphicEphemerisNavigationModifiers) => void,
  release: (key: GraphicEphemerisStepKey | null) => void,
): () => void;

export function navigateGraphicEphemeris(
  documentId: string,
  key: GraphicEphemerisNavigationKey,
  modifiers?: GraphicEphemerisNavigationModifiers,
): boolean;

export function releaseGraphicEphemerisNavigation(
  documentId: string,
  key: GraphicEphemerisStepKey | null,
): boolean;

export type GraphicEphemerisCamera = { startJd: number; spanDays: number };

export function registerGraphicEphemerisCamera(
  documentId: string,
  apply: (camera: GraphicEphemerisCamera) => void,
  flush: () => Promise<void>,
): () => void;

export function applyGraphicEphemerisCamera(
  documentId: string,
  camera: GraphicEphemerisCamera,
): boolean;

export function flushGraphicEphemerisCamera(documentId: string): Promise<void>;

export function registerGraphicEphemerisRadixToggle(
  documentId: string,
  toggle: () => void,
): () => void;

export function toggleGraphicEphemerisRadix(documentId: string): boolean;

/** ISO date ("2026-11-17", "-0044-03-15") of a calendar triple. */
export function graphicEphemerisIsoDate(date: { year: number; month: number; day: number }): string;

/** The plate's reading-line date (UT, proleptic Gregorian ISO), from its frame. */
export function publishGraphicEphemerisCentreDate(documentId: string, isoDate: string | null): void;

export function graphicEphemerisCentreDate(documentId: string | null | undefined): string | null;

export function subscribeGraphicEphemerisCentreDates(listener: () => void): () => void;
