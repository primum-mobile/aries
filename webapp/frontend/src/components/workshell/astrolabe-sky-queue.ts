// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The order in which the GPU makes sky pictures, and which pictures are kept
//. Pure bookkeeping, no GPU or DOM:
// astrolabe-sky.ts supplies the making.

/** One picture (or set of tiles) to make. */
export type SkyPictureJob = {
  key: string;
  /** Tiles of a fine or finest picture; absent for a whole picture. */
  tiles?: Set<number>;
  /** Run once it is made (the frames that wait for it or repaint with it). */
  callbacks: Array<() => void>;
  /** Asked ahead of need (the predicted next step): made only when no frame waits for a picture. */
  speculative: boolean;
  /** The targets it is made in, and whether all its GPU work is queued (the next may start). */
  slot: number;
  submitted: boolean;
};

export type SkyPictureQueue<J extends SkyPictureJob> = {
  /**
   * Ask for a picture. A job already being made or waiting with the same key
   * takes the callbacks (and a waiting one the tiles) instead. A newer real
   * job replaces the real one waiting; a speculative one replaces the
   * speculative one waiting, never a real one, and is started only when no
   * real job waits. A real job for the speculative one waiting promotes it;
   * any other real job drops it (its prediction came from an older plate).
   */
  request(job: J): void;
  /** Start what may start (after the GPU came up). */
  start(): void;
  /** Forget what waits (the GPU sky is gone). */
  clear(): void;
  /** Tests: what is being made and what waits. */
  state(): { building: readonly J[]; queued: J | null; speculative: J | null };
};

export function createSkyPictureQueue<J extends SkyPictureJob>(options: {
  slots: number;
  ready(): boolean;
  /** Make the job; `submitted` once all its GPU work is queued. Rejects when the GPU sky failed. */
  make(job: J, submitted: () => void): Promise<void>;
  failed(err: unknown): void;
}): SkyPictureQueue<J> {
  const building: J[] = [];
  let queued: J | null = null;
  let speculative: J | null = null;
  let nextSlot = 0;

  const merge = (into: J, job: J, tiles: boolean) => {
    if (tiles && job.tiles) for (const tile of job.tiles) into.tiles?.add(tile);
    for (const callback of job.callbacks) if (!into.callbacks.includes(callback)) into.callbacks.push(callback);
  };

  const start = () => {
    if (building.length >= options.slots || building.some((held) => !held.submitted)) return;
    if (!options.ready()) return;
    // A frame's own picture always goes first.
    const job = queued ?? speculative;
    if (!job) return;
    if (job === queued) queued = null;
    else speculative = null;
    // A slot no picture being made uses.
    while (building.some((held) => held.slot === nextSlot % options.slots)) nextSlot++;
    job.slot = nextSlot++ % options.slots;
    void run(job);
  };

  const run = async (job: J) => {
    building.push(job);
    const submitted = () => {
      if (job.submitted) return;
      job.submitted = true;
      start();
    };
    try {
      await options.make(job, submitted);
    } catch (err) {
      options.failed(err);
    }
    job.submitted = true;
    building.splice(building.indexOf(job), 1);
    // Start the next picture before the frames run, so their own requests queue behind it.
    const next = queued;
    start();
    if (!options.ready() && !building.length) {
      speculative = null;
      if (next && queued === next) {
        // The GPU sky is gone: the waiting frame paints with WebGL.
        queued = null;
        job.callbacks.push(...next.callbacks);
      }
    }
    for (const callback of job.callbacks) callback();
  };

  return {
    request(job) {
      const covers = (held: J) => !job.tiles || [...job.tiles].every((tile) => held.tiles?.has(tile));
      const same = building.find((held) => held.key === job.key && covers(held));
      if (same) {
        merge(same, job, false);
        return;
      }
      if (queued?.key === job.key) {
        // A tile request waiting takes the newer frame's tiles too.
        merge(queued, job, true);
        return;
      }
      if (speculative?.key === job.key) {
        merge(speculative, job, true);
        if (!job.speculative) {
          // A frame needs it now: it waits as that frame's picture.
          queued = speculative;
          queued.speculative = false;
          speculative = null;
        }
        start();
        return;
      }
      if (job.speculative) speculative = job;
      else {
        queued = job;
        // A frame of another plate asks: the prediction, made from an older one, is stale.
        speculative = null;
      }
      start();
    },
    start,
    clear() {
      queued = null;
      speculative = null;
    },
    state: () => ({ building, queued, speculative }),
  };
}

/**
 * The plate, Sun and look contents whose pictures are kept, least recently
 * used first, at most `bound`. A frame drawing a content uses it; a picture
 * made for a frame admits its content as the most recent, one made ahead of
 * need (speculative) as the least recent, so it is the first to go unless a
 * frame uses it. Admitting past the bound evicts the least recent content
 * first (`evict`), so its canvases can be reused for the new picture.
 */
export type SkyContentRing = {
  use(content: string): void;
  admit(content: string, speculative: boolean): void;
  has(content: string): boolean;
  clear(): void;
  contents(): readonly string[];
};

export function createSkyContentRing(bound: number, evict: (content: string) => void): SkyContentRing {
  const order: string[] = [];
  const touch = (content: string) => {
    const at = order.indexOf(content);
    if (at < 0) return;
    order.splice(at, 1);
    order.push(content);
  };
  return {
    use: touch,
    admit(content, speculative) {
      if (order.includes(content)) {
        if (!speculative) touch(content);
        return;
      }
      while (order.length >= bound) evict(order.shift()!);
      if (speculative) order.unshift(content);
      else order.push(content);
    },
    has: (content) => order.includes(content),
    clear() {
      while (order.length) evict(order.shift()!);
    },
    contents: () => order,
  };
}

/**
 * The frames of plates that wait for their sky picture (a frame waits for
 * its sky: sky and rete of one step, always). The scheduler's frame paints
 * the newest plate; when that one still waits but an older plate's picture
 * is made, it paints that older plate with its own picture instead, so a
 * burst of answers faster than pictures still moves and never starves.
 */
export type SkyWaitingFrames = {
  /** Plate `seq`'s picture is made; `paint` paints that plate (true when it did). */
  ready(seq: number, paint: () => boolean): void;
  /** One frame: the newest plate, else the newest ready one newer than the plate on screen. */
  run(newest: (() => boolean) | null | undefined, paintedSeq: () => number): void;
};

export function createSkyWaitingFrames(): SkyWaitingFrames {
  let waiting: { seq: number; paint: () => boolean } | null = null;
  return {
    ready(seq, paint) {
      if (seq > (waiting?.seq ?? 0)) waiting = { seq, paint };
    },
    run(newest, paintedSeq) {
      const ready = waiting;
      waiting = null;
      if (newest?.()) return;
      // An older plate whose picture is gone after all asks for it again:
      // the newest plate then asks last, so its picture stays the one to make.
      if (ready && ready.seq > paintedSeq() && !ready.paint()) newest?.();
    },
  };
}
