/**
 * MEASUREMENT ONLY. Section timings inside a module's paint, for the speed
 * log: active only with the speed log on and a gesture open in the frame
 * record (its config names the row). Otherwise every call is a no-op.
 *
 * `mark(name)` charges the time since the previous mark (or the start) to
 * `name`; `done()` records the paint's sections and total
 * (`astrolabe-paint-section` metrics, lib/chart/perf.ts).
 */
import { perfNow, recordChartPerf, speedlogEnabled } from "@/lib/chart/perf";
import { frameRecord } from "@/lib/graphics/frame-record";

export type PaintSections = { mark(section: string): void; done(): void };

const OFF: PaintSections = { mark() {}, done() {} };

export function paintSections(): PaintSections {
  if (!speedlogEnabled()) return OFF;
  const config = frameRecord.config();
  if (!config) return OFF;
  const startedAt = perfNow();
  let last = startedAt;
  const sections: Record<string, number> = {};
  return {
    mark(section) {
      const now = perfNow();
      sections[section] = (sections[section] ?? 0) + (now - last);
      last = now;
    },
    done() {
      recordChartPerf("astrolabe-paint-sections", { config, sections, totalMs: perfNow() - startedAt });
    },
  };
}
