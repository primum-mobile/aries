// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// GPU polyline layer: buffers uploaded
// once, the camera as uniforms, so a pan or zoom uploads nothing and costs
// what is on screen (the rasterizer culls off-screen segments before any
// fragment work). One instanced, anti-aliased quad per segment, mitred
// against its neighbours (round joins at sharp turns), butt or round caps,
// box-filtered coverage, and dashes from the world arc length so they never
// crawl. It began as the Graphic Ephemeris curve shader and draws its curves.
//
// The per-frame group state (a rotation about the world origin and an
// opacity) and the clip (up to two analytic world discs and a device
// rectangle) are applied in the shader.

import type { PlanarCamera } from "../camera";
import type { GlProgram, GlSurface } from "./surface";

export const MAX_GROUPS = 8;
const MAX_CLIP_DISCS = 2;

/** A world disc that clips a layer (inside it, or outside with `outside`). */
export type DiscClip = Readonly<{ x: number; y: number; r: number; outside?: boolean; inset?: number }>;
/** Per-group draw state: a rotation about the world origin and an opacity. */
export type GroupState = Readonly<{ rotation?: number; alpha?: number }>;

const COMMON = `
uniform vec2 u_scale;
uniform vec2 u_translate;
uniform vec2 u_offset;
uniform float u_dpr;
uniform vec2 u_canvas;
uniform vec2 u_groupRot[${MAX_GROUPS}];
uniform float u_groupAlpha[${MAX_GROUPS}];
vec2 rotateBy(vec2 p, vec2 cs) { return vec2(p.x * cs.x - p.y * cs.y, p.x * cs.y + p.y * cs.x); }
vec2 toDevice(vec2 world, vec2 cs) { return ((rotateBy(world, cs) + u_offset) * u_scale + u_translate) * u_dpr; }
vec4 clipPosition(vec2 device) {
  return vec4(device.x / u_canvas.x * 2.0 - 1.0, 1.0 - device.y / u_canvas.y * 2.0, 0.0, 1.0);
}
`;

const FRAGMENT_COMMON = `
uniform vec2 u_scale;
uniform vec2 u_translate;
uniform vec2 u_offset;
uniform float u_dpr;
uniform vec2 u_canvas;
uniform vec4 u_clipDisc[${MAX_CLIP_DISCS}];
uniform float u_clipInset[${MAX_CLIP_DISCS}];
uniform vec4 u_clipRect;
uniform int u_clipRectOn;
// Box-filtered coverage of the band |d| <= hw by a one-pixel footprint.
float cover(float d, float hw) { return clamp(min(d + 0.5, hw) - max(d - 0.5, -hw), 0.0, 1.0); }
float clipCoverage() {
  vec2 px = vec2(gl_FragCoord.x, u_canvas.y - gl_FragCoord.y);
  float c = 1.0;
  if (u_clipRectOn == 1) {
    c *= clamp(min(px.x + 0.5, u_clipRect.z) - max(px.x - 0.5, u_clipRect.x), 0.0, 1.0);
    c *= clamp(min(px.y + 0.5, u_clipRect.w) - max(px.y - 0.5, u_clipRect.y), 0.0, 1.0);
  }
  vec2 world = (px / u_dpr - u_translate) / u_scale - u_offset;
  for (int i = 0; i < ${MAX_CLIP_DISCS}; i++) {
    vec4 disc = u_clipDisc[i];
    if (disc.w < 0.5) continue;
    float dist = (length(world - disc.xy) - disc.z) * u_scale.x * u_dpr + u_clipInset[i] * u_dpr;
    c *= disc.w < 1.5 ? clamp(0.5 - dist, 0.0, 1.0) : clamp(0.5 + dist, 0.0, 1.0);
  }
  return c;
}
`;

// Strokes: polylines and rings share the fragment stage.
const STROKE_VARYINGS_OUT = `
out vec2 v_local;
flat out float v_len;
flat out vec2 v_caps;
flat out float v_hw;
flat out vec4 v_color;
flat out vec2 v_dash;
out float v_along;
flat out float v_alpha;
`;

const STROKE_FRAGMENT = `#version 300 es
precision highp float;
${FRAGMENT_COMMON}
in vec2 v_local;
flat in float v_len;
flat in vec2 v_caps;
flat in float v_hw;
flat in vec4 v_color;
flat in vec2 v_dash;
in float v_along;
flat in float v_alpha;
out vec4 o_color;
float dashCover(float pos, float on, float period) {
  float p = mod(pos, period);
  float a = clamp(min(p + 0.5, on) - max(p - 0.5, 0.0), 0.0, 1.0);
  float b = clamp(min(p + 0.5 - period, on) - max(p - 0.5 - period, 0.0), 0.0, 1.0);
  return clamp(a + b, 0.0, 1.0);
}
void main() {
  float u = v_local.x;
  float w = v_local.y;
  float d = abs(w);
  float along = 1.0;
  // Caps: 0 mitred, 1 round (also a non-mitred join), 2 butt.
  if (u < 0.0) {
    if (v_caps.x == 1.0) d = length(vec2(u, w));
    else if (v_caps.x == 2.0) along = clamp(u + 0.5, 0.0, 1.0);
  } else if (u > v_len) {
    if (v_caps.y == 1.0) d = length(vec2(u - v_len, w));
    else if (v_caps.y == 2.0) along = clamp(v_len - u + 0.5, 0.0, 1.0);
  }
  float c = cover(d, v_hw) * along;
  if (v_dash.x > 0.0 && v_dash.y > 0.0) c *= dashCover(v_along, v_dash.x, v_dash.x + v_dash.y);
  c *= clipCoverage() * v_alpha;
  if (c <= 0.0) discard;
  o_color = v_color * c;
}
`;

const STYLE_FETCH = `
uniform highp sampler2D u_styles;
uniform int u_columns;
uniform int u_rowFilter;
uniform int u_rowFilterKeep;
// Style row: colour per column, then [width, dash on, dash off, group] and
// [cap (1 round), visible, -, -]. Widths and dashes are CSS px.
`;

const POLYLINE_VERTEX = `#version 300 es
precision highp float;
precision highp int;
${COMMON}
${STYLE_FETCH}
in vec2 a_p0;
in vec2 a_p1;
in vec2 a_p2;
in vec2 a_p3;
in float a_s1;
in uvec4 a_m1;
in uvec4 a_m2;
${STROKE_VARYINGS_OUT}
// A join mitres when the turn is gentle and the mitre stays inside both
// segments; otherwise both sides end in round caps (a round join).
bool mitres(vec2 a, vec2 b, float la, float lb, float ext) {
  float c = dot(a, b);
  if (c < 0.5) return false;
  float tanHalf = sqrt(max(0.0, (1.0 - c) / (1.0 + c)));
  return ext * tanHalf <= 0.5 * min(la, lb);
}
void main() {
  int corner = gl_VertexID;
  uint flags1 = a_m1.z;
  int row = int(a_m1.x) | (int(a_m1.y) << 8);
  vec4 meta = texelFetch(u_styles, ivec2(u_columns, row), 0);
  vec4 meta2 = texelFetch(u_styles, ivec2(u_columns + 1, row), 0);
  bool filtered = u_rowFilter >= 0 && ((row == u_rowFilter) != (u_rowFilterKeep == 1));
  if ((flags1 & 2u) == 0u || meta2.y < 0.5 || filtered) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  int group = int(meta.w + 0.5);
  vec2 cs = u_groupRot[group];
  vec2 p0 = toDevice(a_p0, cs);
  vec2 p1 = toDevice(a_p1, cs);
  vec2 p2 = toDevice(a_p2, cs);
  vec2 p3 = toDevice(a_p3, cs);
  vec2 d = p2 - p1;
  float len = length(d);
  vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float hw = 0.5 * meta.x * u_dpr;
  float ext = hw + 1.0;
  bool isEnd = corner == 2 || corner == 3 || corner == 5;
  float side = (corner == 1 || corner == 4 || corner == 5) ? 1.0 : -1.0;
  bool startLinked = (flags1 & 1u) != 0u;
  bool endLinked = (a_m2.z & 1u) != 0u;
  vec2 base = isEnd ? p2 : p1;
  vec2 other = isEnd ? p3 : p0;
  bool linked = isEnd ? endLinked : startLinked;
  vec2 od = isEnd ? other - p2 : p1 - other;
  float ol = length(od);
  bool mitre = linked && ol > 1e-6 && len > 1e-6 && mitres(od / ol, dir, ol, len, ext);
  vec2 pos;
  if (mitre) {
    vec2 tng = normalize(od / ol + dir);
    vec2 mn = vec2(-tng.y, tng.x);
    pos = base + mn * (side * ext / dot(mn, nrm));
  } else {
    pos = base + dir * (isEnd ? ext : -ext) + nrm * (side * ext);
  }
  vec2 sd = p1 - p0;
  float sl = length(sd);
  bool startMitre = startLinked && sl > 1e-6 && len > 1e-6 && mitres(sd / sl, dir, sl, len, ext);
  vec2 ed = p3 - p2;
  float el = length(ed);
  bool endMitre = endLinked && el > 1e-6 && len > 1e-6 && mitres(dir, ed / el, len, el, ext);
  float capKind = meta2.x > 0.5 ? 1.0 : 2.0;
  v_caps = vec2(startMitre ? 0.0 : (startLinked ? 1.0 : capKind), endMitre ? 0.0 : (endLinked ? 1.0 : capKind));
  v_local = vec2(dot(pos - p1, dir), dot(pos - p1, nrm));
  v_len = len;
  v_hw = hw;
  v_color = texelFetch(u_styles, ivec2(int(a_m1.w), row), 0);
  v_dash = meta.yz * u_dpr;
  v_along = a_s1 * u_scale.x * u_dpr + v_local.x;
  v_alpha = u_groupAlpha[group];
  gl_Position = clipPosition(pos);
}
`;

/** The uniforms every layer reads for one draw. */
export type LayerFrame = Readonly<{
  camera: PlanarCamera;
  groups?: readonly GroupState[];
  /** World units added before scaling (the ephemeris' per-block day offset). */
  offset?: readonly [number, number];
  clipDiscs?: readonly DiscClip[];
  /** Device px [x0, y0, x1, y1], y down. */
  clipRect?: readonly [number, number, number, number] | null;
}>;

const groupRot = new Float32Array(MAX_GROUPS * 2);
const groupAlpha = new Float32Array(MAX_GROUPS);
const clipDiscs = new Float32Array(MAX_CLIP_DISCS * 4);
const clipInsets = new Float32Array(MAX_CLIP_DISCS);

function setFrame(gl: WebGL2RenderingContext, program: GlProgram, frame: LayerFrame, surface: GlSurface) {
  const { camera } = frame;
  gl.uniform2f(program.uniform("u_scale"), camera.sx, camera.sy);
  gl.uniform2f(program.uniform("u_translate"), camera.tx, camera.ty);
  gl.uniform2f(program.uniform("u_offset"), frame.offset?.[0] ?? 0, frame.offset?.[1] ?? 0);
  gl.uniform1f(program.uniform("u_dpr"), camera.dpr);
  gl.uniform2f(program.uniform("u_canvas"), surface.deviceWidth, surface.deviceHeight);
  for (let i = 0; i < MAX_GROUPS; i++) {
    const rotation = frame.groups?.[i]?.rotation ?? 0;
    groupRot[i * 2] = Math.cos(rotation);
    groupRot[i * 2 + 1] = Math.sin(rotation);
    groupAlpha[i] = frame.groups?.[i]?.alpha ?? 1;
  }
  gl.uniform2fv(program.uniform("u_groupRot[0]"), groupRot);
  gl.uniform1fv(program.uniform("u_groupAlpha[0]"), groupAlpha);
  clipDiscs.fill(0);
  clipInsets.fill(0);
  frame.clipDiscs?.slice(0, MAX_CLIP_DISCS).forEach((disc, i) => {
    clipDiscs.set([disc.x, disc.y, disc.r, disc.outside ? 2 : 1], i * 4);
    clipInsets[i] = disc.inset ?? 0;
  });
  gl.uniform4fv(program.uniform("u_clipDisc[0]"), clipDiscs);
  gl.uniform1fv(program.uniform("u_clipInset[0]"), clipInsets);
  const rect = frame.clipRect;
  gl.uniform1i(program.uniform("u_clipRectOn"), rect ? 1 : 0);
  if (rect) gl.uniform4f(program.uniform("u_clipRect"), rect[0], rect[1], rect[2], rect[3]);
}

/** Premultiplied blending over what is drawn ("over"), or taking the source's
 * alpha out of it ("erase", destination-out). */
export function setBlend(gl: WebGL2RenderingContext, mode: "over" | "erase" = "over") {
  gl.enable(gl.BLEND);
  if (mode === "erase") gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
  else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

// ---------------------------------------------------------------------------
// Style table (polylines and rings)
// ---------------------------------------------------------------------------

/** RGBA32F rows: `columns` colours, then two meta texels (see STYLE_FETCH). */
export class StyleTable {
  private texture: WebGLTexture | null = null;
  private generation = -1;
  private uploaded: Float32Array | null = null;
  constructor(private readonly surface: GlSurface) {}

  /** Bind on unit 0, uploading `data` when it changed or the context is new. */
  bind(gl: WebGL2RenderingContext, data: Float32Array, columns: number) {
    const width = columns + 2;
    const rows = Math.max(1, data.length / (width * 4));
    if (!this.texture || this.generation !== this.surface.generation) {
      this.texture = gl.createTexture();
      this.generation = this.surface.generation;
      this.uploaded = null;
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    if (this.uploaded !== data) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, rows, 0, gl.RGBA, gl.FLOAT, data);
      this.surface.uploads++;
      this.uploaded = data;
    }
  }

  dispose() {
    const gl = this.surface.gl;
    if (gl && this.texture && this.generation === this.surface.generation) gl.deleteTexture(this.texture);
    this.texture = null;
  }
}

// ---------------------------------------------------------------------------
// Polylines
// ---------------------------------------------------------------------------

/** Bytes per polyline point: x, y, s (f32), style row (u16), flags, column (u8). */
export const POLYLINE_POINT_BYTES = 16;
/** Flag: the segment from this point to the next is drawn. */
export const POLYLINE_DRAWN = 2;
/** Flag: this point joins the segments before and after it. */
export const POLYLINE_JOINED = 1;

export type PolylineBuffer = { buffer: WebGLBuffer; vao: WebGLVertexArrayObject; instances: number; generation: number };

const POLYLINE_ATTRIBUTES = ["a_p0", "a_p1", "a_p2", "a_p3", "a_s1", "a_m1", "a_m2"] as const;

/** Packs points for the polyline layer: a leading and trailing pad point
 * give every segment its four-point window. */
export class PolylinePacker {
  private bytes: ArrayBuffer;
  private f32: Float32Array;
  private u8: Uint8Array;
  private count = 0;

  constructor(points = 64) {
    this.bytes = new ArrayBuffer(points * POLYLINE_POINT_BYTES);
    this.f32 = new Float32Array(this.bytes);
    this.u8 = new Uint8Array(this.bytes);
  }

  private grow(points: number) {
    if ((this.count + points) * POLYLINE_POINT_BYTES <= this.bytes.byteLength) return;
    const next = new ArrayBuffer(Math.max(this.bytes.byteLength * 2, (this.count + points) * POLYLINE_POINT_BYTES));
    new Uint8Array(next).set(this.u8);
    this.bytes = next;
    this.f32 = new Float32Array(next);
    this.u8 = new Uint8Array(next);
  }

  point(x: number, y: number, s: number, row: number, flags: number, column = 0) {
    this.grow(1);
    const i = this.count++;
    this.f32[i * 4] = x;
    this.f32[i * 4 + 1] = y;
    this.f32[i * 4 + 2] = s;
    const b = i * POLYLINE_POINT_BYTES + 12;
    this.u8[b] = row & 0xff;
    this.u8[b + 1] = (row >> 8) & 0xff;
    this.u8[b + 2] = flags;
    this.u8[b + 3] = column;
  }

  /** A polyline through flat world pairs; closed paths join their ends. */
  path(points: ArrayLike<number>, row: number, closed: boolean, s0 = 0, column = 0) {
    const n = points.length / 2;
    if (n < 2) return;
    const total = closed ? n + 2 : n;
    this.grow(total + 1);
    // Pad (window start): a closed path's previous point, else the first.
    const px = closed ? points[(n - 1) * 2] : points[0];
    const py = closed ? points[(n - 1) * 2 + 1] : points[1];
    this.point(px, py, s0, row, 0, column);
    let s = s0;
    let lastX = points[0];
    let lastY = points[1];
    for (let k = 0; k < (closed ? n + 1 : n); k++) {
      const i = k % n;
      const x = points[i * 2];
      const y = points[i * 2 + 1];
      if (k > 0) s += Math.hypot(x - lastX, y - lastY);
      lastX = x;
      lastY = y;
      const hasNext = closed ? k < n : k < n - 1;
      // A closed path joins at every point, its start/end too.
      const joined = closed || (hasNext && k > 0) ? POLYLINE_JOINED : 0;
      this.point(x, y, s, row, (hasNext ? POLYLINE_DRAWN : 0) | joined, column);
    }
    // Pad (window end): a closed path's second point, else the last.
    const ex = closed ? points[2] : points[(n - 1) * 2];
    const ey = closed ? points[3] : points[(n - 1) * 2 + 1];
    this.point(ex, ey, s, row, closed ? POLYLINE_JOINED : 0, column);
  }

  get points(): number {
    return this.count;
  }

  /** The packed bytes (a view; copy before packing more). */
  data(): Uint8Array {
    return this.u8.subarray(0, this.count * POLYLINE_POINT_BYTES);
  }
}

export class PolylineLayer {
  constructor(private readonly surface: GlSurface) {}

  private program(): GlProgram | null {
    return this.surface.program("graphics-polyline", POLYLINE_VERTEX, STROKE_FRAGMENT, POLYLINE_ATTRIBUTES);
  }

  /** Upload packed points into `previous` (reused when current) or a new buffer. */
  upload(data: Uint8Array, previous?: PolylineBuffer | null): PolylineBuffer | null {
    const gl = this.surface.gl;
    if (!gl) return null;
    let entry = previous && previous.generation === this.surface.generation ? previous : null;
    if (!entry) {
      const buffer = gl.createBuffer()!;
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (let k = 0; k < 4; k++) {
        gl.enableVertexAttribArray(k);
        gl.vertexAttribPointer(k, 2, gl.FLOAT, false, POLYLINE_POINT_BYTES, k * POLYLINE_POINT_BYTES);
        gl.vertexAttribDivisor(k, 1);
      }
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 1, gl.FLOAT, false, POLYLINE_POINT_BYTES, POLYLINE_POINT_BYTES + 8);
      gl.vertexAttribDivisor(4, 1);
      for (const [location, point] of [[5, 1], [6, 2]] as const) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribIPointer(location, 4, gl.UNSIGNED_BYTE, POLYLINE_POINT_BYTES, point * POLYLINE_POINT_BYTES + 12);
        gl.vertexAttribDivisor(location, 1);
      }
      gl.bindVertexArray(null);
      entry = { buffer, vao, instances: 0, generation: this.surface.generation };
    }
    this.surface.bufferData(gl.ARRAY_BUFFER, entry.buffer, data);
    entry.instances = Math.max(0, data.byteLength / POLYLINE_POINT_BYTES - 3);
    return entry;
  }

  /** The program in use with the styles, row filter and frame uniforms set. */
  private use(
    gl: WebGL2RenderingContext, styles: StyleTable, styleData: Float32Array, columns: number, frame: LayerFrame,
    rowFilter: { row: number; keep: boolean } | null,
  ): GlProgram | null {
    const program = this.program();
    if (!program) return null;
    gl.useProgram(program.program);
    styles.bind(gl, styleData, columns);
    gl.uniform1i(program.uniform("u_styles"), 0);
    gl.uniform1i(program.uniform("u_columns"), columns);
    gl.uniform1i(program.uniform("u_rowFilter"), rowFilter ? rowFilter.row : -1);
    gl.uniform1i(program.uniform("u_rowFilterKeep"), rowFilter?.keep ? 1 : 0);
    setFrame(gl, program, frame, this.surface);
    return program;
  }

  draw(
    buffer: PolylineBuffer, styles: StyleTable, styleData: Float32Array, columns: number, frame: LayerFrame,
    rowFilter: { row: number; keep: boolean } | null = null,
  ): boolean {
    const gl = this.surface.gl;
    if (!gl || buffer.generation !== this.surface.generation || buffer.instances <= 0) return false;
    if (!this.use(gl, styles, styleData, columns, frame, rowFilter)) return false;
    gl.bindVertexArray(buffer.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, buffer.instances);
    gl.bindVertexArray(null);
    return true;
  }

  /** Draw several buffers under one frame, each at its own world offset
   * (the ephemeris' month blocks): the program, styles and frame uniforms are
   * set once, then only the offset changes per buffer, as many draws cost
   * what one does in state. Returns how many buffers were drawn. */
  drawEach(
    items: readonly Readonly<{ buffer: PolylineBuffer; offset: readonly [number, number] }>[],
    styles: StyleTable, styleData: Float32Array, columns: number, frame: LayerFrame,
    rowFilter: { row: number; keep: boolean } | null = null,
  ): number {
    const gl = this.surface.gl;
    const program = gl && items.length ? this.use(gl, styles, styleData, columns, frame, rowFilter) : null;
    if (!gl || !program) return 0;
    const offset = program.uniform("u_offset");
    let drawn = 0;
    for (const { buffer, offset: [x, y] } of items) {
      if (buffer.generation !== this.surface.generation || buffer.instances <= 0) continue;
      gl.uniform2f(offset, x, y);
      gl.bindVertexArray(buffer.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, buffer.instances);
      drawn++;
    }
    gl.bindVertexArray(null);
    return drawn;
  }

  release(buffer: PolylineBuffer | null | undefined) {
    const gl = this.surface.gl;
    if (!gl || !buffer || buffer.generation !== this.surface.generation) return;
    gl.deleteBuffer(buffer.buffer);
    gl.deleteVertexArray(buffer.vao);
  }
}
