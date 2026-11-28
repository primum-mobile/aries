// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The Typography panel's values (lib/typeface-text.ts) for canvas text in the
// app-wide UI font. DOM text follows the root's `--aries-font-face-*` custom
// properties through CSS; canvas ignores CSS spacing, so canvas surfaces that
// paint the UI font read the same values here (getComputedStyle sees both the
// panel's inline values and any baked `:root[data-ui-face]` rule) and apply
// them per draw. At the shipped values every helper is the plain canvas call.

export type UiTextSpacing = Readonly<{
  /** Letter spacing, em. */
  tracking: number;
  /** Extra space between words, em. */
  wordSpacing: number;
  /** Line-height factor for stacked lines (1 = unchanged). */
  leading: number;
}>;

export const NO_UI_TEXT_SPACING: UiTextSpacing = Object.freeze({ tracking: 0, wordSpacing: 0, leading: 1 });

function cssNumber(value: string, fallback: number): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Read the values from computed CSS (an element inherits them from the root). */
export function readUiTextSpacing(readCss: (cssVar: string) => string): UiTextSpacing {
  const tracking = cssNumber(readCss("--aries-font-face-tracking"), 0);
  const wordSpacing = cssNumber(readCss("--aries-font-face-word-spacing"), 0);
  const leading = cssNumber(readCss("--aries-font-face-leading"), 1);
  if (tracking === 0 && wordSpacing === 0 && leading === 1) return NO_UI_TEXT_SPACING;
  return Object.freeze({ tracking, wordSpacing, leading: leading > 0 ? leading : 1 });
}

/** Cache-key fragment: empty at the shipped values. */
export function uiTextSpacingKey(spacing: UiTextSpacing | undefined): string {
  if (!spacing || (spacing.tracking === 0 && spacing.wordSpacing === 0)) return "";
  return `|t${spacing.tracking}|w${spacing.wordSpacing}`;
}

function hasSpacing(spacing: UiTextSpacing | undefined): spacing is UiTextSpacing {
  return Boolean(spacing && (spacing.tracking !== 0 || spacing.wordSpacing !== 0));
}

type SpacingContext = CanvasRenderingContext2D & { letterSpacing?: string; wordSpacing?: string };

/** Canvas letterSpacing / wordSpacing, where the engine has them. */
function nativeSpacing(ctx: CanvasRenderingContext2D): boolean {
  return "letterSpacing" in ctx && "wordSpacing" in ctx;
}

/** Run `paint` with the context's letter/word spacing set natively, or report
 * that the caller must lay the text out by hand. */
function withNativeSpacing<T>(ctx: CanvasRenderingContext2D, sizePx: number, spacing: UiTextSpacing, paint: () => T): T {
  const target = ctx as SpacingContext;
  const letter = target.letterSpacing;
  const word = target.wordSpacing;
  target.letterSpacing = `${spacing.tracking * sizePx}px`;
  target.wordSpacing = `${spacing.wordSpacing * sizePx}px`;
  try {
    return paint();
  } finally {
    target.letterSpacing = letter ?? "0px";
    target.wordSpacing = word ?? "0px";
  }
}

/** Advance width of `text` in the context's current font with the spacing. */
export function measureUiText(ctx: CanvasRenderingContext2D, text: string, sizePx: number, spacing?: UiTextSpacing): number {
  if (!hasSpacing(spacing)) return ctx.measureText(text).width;
  if (nativeSpacing(ctx)) return withNativeSpacing(ctx, sizePx, spacing, () => ctx.measureText(text).width);
  const chars = Array.from(text);
  const spaces = chars.filter((ch) => ch === " ").length;
  return ctx.measureText(text).width + chars.length * spacing.tracking * sizePx + spaces * spacing.wordSpacing * sizePx;
}

/** fillText / strokeText in the context's current font with the spacing, at
 * the context's textAlign and textBaseline. */
export function drawUiText(
  ctx: CanvasRenderingContext2D,
  mode: "fill" | "stroke",
  text: string,
  x: number,
  y: number,
  sizePx: number,
  spacing?: UiTextSpacing,
): void {
  const draw = (value: string, at: number) => (mode === "fill" ? ctx.fillText(value, at, y) : ctx.strokeText(value, at, y));
  if (!hasSpacing(spacing)) {
    draw(text, x);
    return;
  }
  if (nativeSpacing(ctx)) {
    withNativeSpacing(ctx, sizePx, spacing, () => draw(text, x));
    return;
  }
  // No native canvas spacing: place each glyph at its kerned prefix advance
  // plus the added spacing, aligned as the whole run would be.
  const chars = Array.from(text);
  const total = measureUiText(ctx, text, sizePx, spacing);
  const align = ctx.textAlign;
  const direction = ctx.direction === "rtl" ? -1 : 1;
  let start = x;
  if (align === "center") start = x - total / 2;
  else if (align === "right" || (align === "end" && direction > 0) || (align === "start" && direction < 0)) start = x - total;
  ctx.textAlign = "left";
  let prefix = "";
  let added = 0;
  for (const ch of chars) {
    draw(ch, start + ctx.measureText(prefix).width + added);
    prefix += ch;
    added += spacing.tracking * sizePx + (ch === " " ? spacing.wordSpacing * sizePx : 0);
  }
  ctx.textAlign = align;
}
