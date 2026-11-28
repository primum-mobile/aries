// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

type SpeculumFitOptions = {
  angleColumns: readonly string[];
  onFit: (available: number, required: number) => void;
};

/**
 * Fit the native table against its actual content box, including current
 * fonts.
 *
 * The fit steps only ever lower the table's min-content width, and an
 * auto-layout table at `width: 100%` overflows exactly when its min-content
 * width exceeds the space. So the min-content width after each cumulative
 * step is measured once per content (a falling ladder), and a resize only
 * picks the first ladder state that fits: no layout reads and no DOM writes
 * per frame unless the state changes, so dragging a pane edge stays fluid.
 * The ladder is measured again when the table's rendered width disagrees
 * with it (its content changed) and when fonts finish loading.
 */
export function observeInspectorSpeculumFit(
  container: HTMLElement,
  table: HTMLTableElement,
  options?: SpeculumFitOptions,
) {
  const viewport = table.parentElement ?? container;
  const setAngle = (column: string, precision: "seconds" | "minutes" | "degrees") => {
    if (!options) {
      container.dataset[`${column}Precision`] = precision;
      return;
    }
    for (const variant of table.querySelectorAll<HTMLElement>(
      `[data-speculum-angle="${CSS.escape(column)}"] > [data-speculum-variant]`,
    )) {
      variant.hidden = variant.dataset.speculumVariant !== precision;
    }
  };
  const angleColumns = options?.angleColumns ?? ["lat", "ra", "decl", "lon"];
  // Daily speed's seconds are as redundant as a coordinate's; longitude, the
  // column read most, keeps its seconds longest. Speed has no degree form and
  // is container state in both modes (`data-speed-precision`).
  const secondsColumns = angleColumns.includes("lon")
    ? [...angleColumns.filter((column) => column !== "lon"), "speed", "lon"]
    : [...angleColumns, "speed"];
  const setPrecision = (column: string, precision: "seconds" | "minutes" | "degrees") => {
    if (column === "speed") container.dataset.speedPrecision = precision;
    else setAngle(column, precision);
  };
  const reset = () => {
    container.dataset.fitHeadings = "false";
    container.dataset.speedWords = "full";
    container.dataset.hyphenateNames = "false";
    container.dataset.wrapSpeed = "false";
    for (const column of secondsColumns) setPrecision(column, "seconds");
  };
  // The steps in order, each applied only while the table still overflows.
  const steps: Array<() => void> = [
    // Headings stop reserving width first.
    () => { container.dataset.fitHeadings = "true"; },
    // A speed word never pushes other columns: before any column loses a
    // second, speed words keep only the shortest word's width and ellipsize.
    () => { container.dataset.speedWords = "compact"; },
    // Seconds are the most redundant information, so they go before any word
    // breaks, one column at a time so a few pixels of overflow never strip
    // every column at once.
    ...secondsColumns.map((column) => () => setPrecision(column, "minutes")),
    // Then speed values break and words hyphenate, before any minutes are lost.
    () => { container.dataset.wrapSpeed = "true"; },
    () => { container.dataset.hyphenateNames = "true"; },
    ...angleColumns.map((column) => () => setAngle(column, "degrees")),
  ];

  let ladder: number[] | null = null;
  let level = -1;
  let available = 0;
  const contentWidth = () => {
    // The table's own viewport is the hard edge. The section's outer padding,
    // borders and any native scrollbar gutter are not usable column space.
    const style = getComputedStyle(viewport);
    return viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  };
  const measure = () => {
    const width = table.style.width;
    table.style.width = "min-content";
    reset();
    const widths = [table.getBoundingClientRect().width];
    for (const step of steps) {
      step();
      widths.push(table.getBoundingClientRect().width);
    }
    table.style.width = width;
    ladder = widths;
    level = steps.length;
  };
  // The table resizes after a state switch; that is the fit's own change.
  let ownResize = false;
  const apply = (next: number) => {
    if (next === level) return;
    reset();
    for (let index = 0; index < next; index += 1) steps[index]();
    level = next;
    ownResize = true;
  };
  const fitTo = (space: number) => {
    available = space;
    if (!ladder) measure();
    const widths = ladder!;
    let next = 0;
    while (next < steps.length && widths[next] > space + 0.5) next += 1;
    apply(next);
    options?.onFit(space, Math.max(space, widths[next]));
  };
  const remeasure = () => {
    ladder = null;
    fitTo(contentWidth());
    // A measure restores the table synchronously; nothing of its own to skip.
    ownResize = false;
  };
  remeasure();

  const observer = new ResizeObserver((entries) => {
    // A resize: the entry carries the viewport's content box (its width
    // without padding or scrollbar gutter), so the frame reads no layout.
    const viewportEntry = entries.find((entry) => entry.target === viewport);
    if (viewportEntry) {
      fitTo(viewportEntry.contentRect.width);
      return;
    }
    // Only the table changed size. After a state switch that is expected;
    // otherwise (layout is clean while observers run) a width other than the
    // ladder predicts means its content changed.
    if (ownResize) {
      ownResize = false;
      return;
    }
    const expected = ladder ? Math.max(available, ladder[level]) : Number.NaN;
    if (!(Math.abs(table.getBoundingClientRect().width - expected) <= 0.5)) remeasure();
  });
  observer.observe(viewport);
  observer.observe(table);
  document.fonts.addEventListener("loadingdone", remeasure);
  return () => {
    observer.disconnect();
    document.fonts.removeEventListener("loadingdone", remeasure);
  };
}
