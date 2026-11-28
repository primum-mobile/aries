// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Decorative picture on the astrolabe plate, stereographic or polar azimuthal
 * equidistant (astrolabe design tuner, development builds only).
 *
 * The city panorama wraps round the plate horizon: picture x is bearing,
 * picture y is altitude, its horizon line on the plate horizon. Each plate pixel
 * is taken back through the plate's projection to the sky, then to the picture's
 * own coordinates, sampled and quantized to one bit
 * or three levels, coloured with two theme tokens (the middle level is their
 * OKLab mix). Assets and calibration: public/astrolabe/README.md.
 *
 * Rendering is a WebGL2 fragment shader that does this mapping for every
 * device pixel of the plate, on an offscreen canvas the size of the plate
 * canvas, copied 1:1 onto it. Each picture is one mipmapped texture
 * (trilinear when minified, bilinear when magnified), uploaded once, so every
 * frame is exact at any zoom and pan with nothing cached or queued. A
 * picture's full-resolution version loads in the background once the base one
 * is up and is drawn from FINE_FROM_ZOOM on, or once the device pixels across
 * the plate reach that share of a Retina screen's (print and poster exports).
 * Only the shown picture stays on the GPU.
 */

import Color from "colorjs.io";
import { OBSERVER_HEIGHTS, OBSERVER_ANCHORS, OBSERVER_FOOT, type ObserverPosition, type ObserverFrame } from "./astrolabe-observers";
import type { AstrolabeViewProjection } from "@/lib/daemon/client";
import type { Layout } from "./astrolabe-canvas";
import { MILLER_ASPECT, MILLER_POLE } from "./astrolabe-miller-projection";
import { ASTROLABE_GRAIN_TILE_SIZE, astrolabeGrainTile } from "./astrolabe-city-grain";

/** A horizon panorama: picture x is bearing, picture y is altitude. */
export type CityPanorama = {
  src: string;
  /** The same picture at twice the resolution, for the zoomed plate. */
  fineSrc?: string;
  /** Degrees of plate horizon the picture spans, centred north. */
  fov: number;
  /** Degrees below the horizon the picture's bottom edge lands. */
  depth: number;
  /** Picture horizon line as a fraction of the picture height. */
  horizon: number;
  /** Where the print is fully printed, as fractions of the picture width (left,
   * right): beyond these the picture runs on as its mirror image, so a pale
   * printed edge is not doubled into a gap. Default the whole width. */
  printed?: readonly [number, number];
  /** Beyond the printed width only the mirrored ground below the horizon is
   * drawn: a city's mirrored hills would rise into the sky. */
  groundBeyond?: boolean;
  /** On the Miller plate the picture is lowered a fixed share of the
   * projection's height, so its bottom edge is the projection's lower edge
   * (altitude -90°, the lower frame), and the tuned lift (`millerLift`) raises
   * it from there; else its horizon line stays on the plate horizon.
   * Decoration only: no astronomy moves. */
  millerLiftable?: boolean;
};

/**
 * Horizon panoramas, each with its own calibration from the print (README).
 * Hollar's dunes and Holmes's cinder cones keep Florence's proportions
 * (vertical degrees per pixel 0.856 of horizontal), so each print reaches as
 * far below the horizon as it is drawn: 26° and 46°.
 */
const PANORAMAS = {
  catena: {
    src: "/astrolabe/catena-woodcut.webp",
    fineSrc: "/astrolabe/catena-woodcut-fine.webp",
    fov: 247,
    depth: 71,
    horizon: 0.205,
    // The stitched side sheets' printed edges lean (0.18° left, 0.39° right):
    // below the horizon up to 10 px (left) and 17 px (right) of the 7200 px
    // fine picture are blank or pale.
    printed: [10 / 7200, 1 - 17 / 7200],
    groundBeyond: true,
    millerLiftable: true,
  },
  naarden: {
    src: "/astrolabe/hollar-naarden.webp",
    fineSrc: "/astrolabe/hollar-naarden-fine.webp",
    fov: 247,
    depth: 26.21,
    horizon: 0.2327,
  },
  cinderCones: {
    src: "/astrolabe/holmes-cinder-cones.webp",
    fineSrc: "/astrolabe/holmes-cinder-cones-fine.webp",
    fov: 247,
    depth: 46.12,
    horizon: 0.3273,
    printed: [5 / 5751, 1 - 1 / 5751],
  },
} as const satisfies Record<string, CityPanorama>;

export { PANORAMAS as ASTROLABE_CITY_PANORAMAS };

export type CityPicture = keyof typeof PANORAMAS;
export const ASTROLABE_CITY_PICTURES = Object.keys(PANORAMAS) as CityPicture[];

export type CityMode = "one" | "three";
export type Rgb = readonly [number, number, number];
export type AstrolabeCityLayer = {
  picture: CityPicture;
  observers?: ObserverPosition[];
  observerFrame?: (frame: ObserverFrame) => void;
  /** A panorama drawn in place of `picture` (design-lab previews of candidate prints). */
  panorama?: CityPanorama;
  mode: CityMode;
  fg: Rgb;
  bg: Rgb;
  /** Foreground share of the middle level (three-level mode), 0..1. */
  mix: number;
  /** How strongly the picture stands over the plate's ground, 0..1 (1 = full). */
  strength?: number;
  /** Miller plate: share of the projection's height a `millerLiftable`
   * panorama is raised from its resting place (negative lowers it). Default 0:
   * its bottom edge on the projection's lower edge. */
  millerLift?: number;
  /** Three-level mode: the borders between the levels dissolve through a
   * plate-anchored blue-noise grain. `softness` 0..1 (0 = flat levels), `size`
   * a grain in screen points (on screen between it and twice it, finer at each
   * doubling of zoom), `from` the zoom it starts at (flat levels below). */
  grain?: { softness: number; size: number; from: number };
  /** Repaint the plate once a picture has loaded. Export has none and paints what is loaded. */
  requestRepaint?: () => void;
};
/** The chart frame the pictures are placed in: place, rete and moment.
 * `lat` is the plate's own latitude: a southern stereographic plate is drawn
 * for |lat| with the sky reflected (`pole` -1). */
export type CityFrame = {
  lat: number; lon: number; eramc: number; obliquity: number; jd?: number;
  pole?: 1 | -1;
};

/** Woodcut tone (0 ink .. 1 paper) below which a pixel is ink / middle. */
const ONE_BIT_INK = 0.55;
export const ASTROLABE_CITY_TONE_LEVELS = [0.3, 0.72] as const;
/** Zoom from which a picture's full-resolution version is drawn. */
const FINE_FROM_ZOOM = 1.5;

/**
 * Miller plate: how far the panorama's horizon line sits below the plate
 * horizon, in the projection's half-heights (`millerVertical` units, +down).
 * The picture is locked to the projection, never to pane pixels: one picture
 * px covers the same projection units at every pane size, aspect, zoom and
 * device pixel ratio (`millerPictureRows`). A `millerLiftable` panorama rests
 * with its bottom edge on the projection's lower edge (vertical 1, altitude
 * -90°), a constant from its own proportions (`pictureAspect` = width /
 * height) and horizon row, and `lift` (share of the projection's height)
 * raises it from there. Any other panorama keeps its horizon line on the plate
 * horizon. Only where the picture is drawn moves; the plate's horizon line,
 * altitudes and bodies do not read it.
 */
export function millerPanoramaDrop(panorama: CityPanorama, pictureAspect: number, lift = 0): number {
  if (!panorama.millerLiftable) return 0;
  return 1 - (1 - panorama.horizon) / millerPictureRows(pictureAspect) - 2 * lift;
}

/**
 * Miller plate: picture rows (fraction of the picture height) per projection
 * half-height. The picture spans the plate width; its height is laid out at the
 * Miller aspect, so on a frame of exactly that aspect it keeps its own
 * proportions (as at HEAD) and on any other frame it follows the projection's
 * altitude scale with the grid.
 */
export function millerPictureRows(pictureAspect: number): number {
  return pictureAspect / (2 * MILLER_ASPECT);
}

/** Miller plate: the picture row (fraction of its height) drawn at `vertical`
 * (projection half-heights below the plate horizon); the shader's expression. */
export function millerPictureRow(vertical: number, panorama: CityPanorama, pictureAspect: number, lift = 0): number {
  return panorama.horizon + (vertical - millerPanoramaDrop(panorama, pictureAspect, lift)) * millerPictureRows(pictureAspect);
}

/**
 * Plate point to the sky, shared by the plate shaders (this picture and the
 * physical sky, astrolabe-sky.ts). Both plates put hour angle H at
 * atan2(x, −y), so h = (x, −y)·k = cos dec·(sin H, cos H) with k = cos dec / r.
 */
export const PLATE_INVERSE_GLSL = `
const float HALF_PI = ${Math.PI / 2};
// Plate point (plate units, +y down) -> (cos dec sin H, cos dec cos H, sin dec).
vec3 plateSphere(vec2 p, bool polarPlate) {
  float r2 = dot(p, p);
  float sinDec;
  float k;
  if (polarPlate) {
    // Polar equidistant: r = (90° - dec) / 90°.
    float r = sqrt(r2);
    float zeta = r * HALF_PI;
    sinDec = cos(zeta);
    k = r > 0.0 ? sin(zeta) / r : HALF_PI;
  } else {
    // Stereographic: r = tan((90° - dec) / 2).
    float q = 1.0 / (1.0 + r2);
    sinDec = (1.0 - r2) * q;
    k = 2.0 * q;
  }
  return vec3(vec2(p.x, -p.y) * k, sinDec);
}
// The same direction in the horizon frame (east, north, up), for the
// latitude's (sin, cos): bearing atan(east, north), altitude asin(up).
vec3 horizonVector(vec3 e, vec2 lat) {
  return vec3(-e.x, e.z * lat.y - e.y * lat.x, lat.x * e.z + lat.y * e.y);
}
`;

/** One triangle over the viewport. */
const VERTEX_SHADER = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID & 1) << 2), float((gl_VertexID & 2) << 1));
  gl_Position = vec4(p - 1.0, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform bool observers;
uniform vec2 observerPositions[3];
const float observerHeights[3] = float[3](${OBSERVER_HEIGHTS.map(value => value.toFixed(3)).join(",")});
const float observerAnchors[3] = float[3](${OBSERVER_ANCHORS.join(",")});
uniform vec2 centre;   // plate centre, device px from the drawing buffer's bottom left
uniform float unit;    // plate units per device px
uniform bool miller;
uniform float millerAspect;
uniform float millerDrop; // Miller panorama's horizon line below the plate horizon, projection half-heights
uniform bool polar;   // polar azimuthal equidistant plate, else stereographic
uniform float rEdge2;  // plate edge radius squared, plate units
uniform vec2 lat;      // sin, cos of the chart latitude
uniform vec2 levels;   // tone below which a pixel is ink, middle
uniform vec3 ink;
uniform vec3 middle;
uniform vec3 paper;
uniform vec3 panorama;     // horizon panorama: fov, depth (deg), horizon line (fraction of height)
uniform vec2 printed;      // panorama's fully printed width (fractions); mirrored beyond
uniform bool groundBeyond; // beyond it, only the mirrored ground below the horizon
uniform bool holes;        // output the panorama's empty ground (below the horizon, not drawn) instead
uniform bool grain;           // soft grain between the three levels, else flat levels
uniform float grainBand;      // softness: width of a level border, share of the ink..paper span
uniform float grainCell;      // device px per grain cell
uniform sampler2D grainTile;  // 64 x 64 blue-noise thresholds (astrolabe-city-grain.ts)
out vec4 colour;
${PLATE_INVERSE_GLSL}
// Level 0 ink, 1 middle, 2 paper; near a cut the level is chosen by the
// blue-noise threshold of this pixel's grain cell, anchored to the plate centre.
float grainLevel(float tone) {
  float u = (tone - levels.x) / (levels.y - levels.x);
  float v = clamp(u / grainBand + 0.5, 0.0, 1.0) + clamp((u - 1.0) / grainBand + 0.5, 0.0, 1.0);
  if (v >= 2.0) return 2.0;
  vec2 q = vec2(gl_FragCoord.x - centre.x, centre.y - gl_FragCoord.y);
  ivec2 cellIndex = ivec2(floor(q / grainCell)) & ${ASTROLABE_GRAIN_TILE_SIZE - 1};
  float noise = (texelFetch(grainTile, cellIndex, 0).r * 255.0 + 0.5) / 256.0;
  float base = min(floor(v), 1.0);
  return base + (v - base > noise ? 1.0 : 0.0);
}
vec3 levelColour(float level) {
  return level < 0.5 ? ink : level < 1.5 ? middle : paper;
}
void main() {
  // Plate point of this pixel's centre (+y down).
  vec2 p = vec2(gl_FragCoord.x - centre.x, centre.y - gl_FragCoord.y) * unit;
  // Back to the sky (PLATE_INVERSE_GLSL), then altitude and bearing
  // (azimuth from north) for the panorama.
  float r2 = dot(p, p);
  float edge = sqrt(rEdge2);
  bool inPlate = r2 <= rEdge2;
  vec3 ray = horizonVector(plateSphere(p, polar), lat);
  if (miller) {
    inPlate = abs(p.x) <= edge && abs(p.y) <= edge / millerAspect;
    float az = 3.14159265359 * (1.0 + p.x / edge);
    float alt = atan(sinh(-p.y / edge * millerAspect * ${MILLER_POLE})) / 0.8;
    ray = vec3(sin(az) * cos(alt), cos(az) * cos(alt), sin(alt));
    if (!observers) {
      // The picture spans the plate width, locked to the projection: rows
      // follow the projection's half-heights (millerPictureRows), its horizon
      // line millerDrop below the plate horizon (millerPanoramaDrop). Full
      // strength up to its edges; below its bottom edge the ground is paper.
      // The canvas is premultiplied: the print's sky (alpha 0) above its
      // skyline stays clear, so the plate's sky shows down to the skyline.
      vec2 size = vec2(textureSize(picture, 0));
      vec2 st = vec2(0.5 + p.x / (2.0 * edge), panorama.z + (p.y / edge * millerAspect - millerDrop) / (2.0 * ${MILLER_ASPECT}) * size.x / size.y);
      vec4 texel = texture(picture, st);
      float tone = texel.r / max(texel.a, 0.0001);
      vec3 paint = grain ? levelColour(grainLevel(tone)) : tone < levels.x ? ink : tone < levels.y ? middle : paper;
      vec4 result = st.y > 1.0 ? vec4(paper, 1.0) : st.y >= 0.0 ? vec4(paint * texel.a, texel.a) : vec4(0.0);
      colour = inPlate && !holes ? result : vec4(0.0);
      return;
    }
  }
  if (observers) {
    vec4 result = vec4(0.0);
    float nearest = 1e20;
    for (int i = 0; i < 3; i++) {
      vec2 pos = observerPositions[i];
      float distance = length(pos);
      vec2 normal = pos / distance;
      float facing = dot(ray.xy, normal);
      float travel = distance / max(facing, 0.00001);
      float h = observerHeights[i];
      float across = dot(ray.xy, vec2(normal.y, -normal.x)) * travel;
      float up = 1.6 + ray.z * travel;
      vec2 local = vec2(observerAnchors[i] + across / h, ${OBSERVER_FOOT} - up / h);
      vec2 st = vec2((float(i) + local.x) / 3.0, local.y);
      vec4 texel = texture(picture, st);
      if (facing > 0.0 && all(greaterThanEqual(local, vec2(0.0))) && all(lessThanEqual(local, vec2(1.0))) && texel.a > 0.1 && travel < nearest) {
        nearest = travel;
        // Each mip stores premultiplied coverage of the shared tone bands.
        // Color after filtering: fine hatching survives at any distance.
        vec3 rgb = texel.r * ink + texel.g * middle + texel.b * paper;
        result = vec4(rgb, texel.a);
      }
    }
    colour = inPlate ? result : vec4(0.0);
    return;
  }
  float alt = asin(clamp(ray.z, -1.0, 1.0));
  bool below = alt < 0.0;
  float bearing = atan(ray.x, ray.y);
  float horizon = panorama.z;
  vec2 st = vec2(0.5 - degrees(bearing) / panorama.x, horizon - degrees(alt) * (1.0 - horizon) / panorama.y);
  // Beyond its fully printed width the print runs on as its own mirror
  // image, so its skyline and texture are unbroken; the two mirrored ends
  // meet due south. A city (groundBeyond) keeps only the mirrored ground
  // there, up to the horizon. Gradients come from the bearing, unwrapped
  // across south.
  float span = 360.0 / panorama.x;
  vec2 dx = dFdx(st), dy = dFdy(st);
  if (abs(dx.x) > 0.5 * span) dx.x -= sign(dx.x) * span;
  if (abs(dy.x) > 0.5 * span) dy.x -= sign(dy.x) * span;
  float u = (st.x - printed.x) / (printed.y - printed.x);
  vec2 folded = vec2(printed.x + (1.0 - abs(mod(u, 2.0) - 1.0)) * (printed.y - printed.x), st.y);
  // Premultiplied texel: rgb = tone * city, a = city; sky reads as paper.
  vec4 texel = textureGrad(picture, folded, dx, dy);
  float tone = 1.0 - texel.a + texel.r;
  bool beyond = st.x < printed.x || st.x > printed.y;
  bool drawn = (beyond && groundBeyond ? alt < 0.0 : texel.a >= 0.5) && st.y >= 0.0 && st.y <= 1.0;
  // Ground below the print's bottom edge is paper, so the plate's whole
  // ground is covered.
  if (st.y > 1.0 && alt < 0.0) {
    tone = 1.0;
    drawn = true;
  }
  if (holes) {
    colour = inPlate && below && !drawn ? vec4(1.0) : vec4(0.0);
    return;
  }
  if (grain) {
    float level = grainLevel(tone);
    colour = inPlate && drawn ? vec4(levelColour(level), 1.0) : vec4(0.0);
    return;
  }
  bool shown = inPlate && drawn;
  colour = shown ? vec4(tone < levels.x ? ink : tone < levels.y ? middle : paper, 1.0) : vec4(0.0);
}`;

export { FRAGMENT_SHADER as ASTROLABE_CITY_FRAGMENT_SHADER };

const UNIFORMS = [
  "observers", "observerPositions[0]", "centre", "unit", "polar", "miller", "millerAspect", "millerDrop", "rEdge2", "lat", "levels", "ink", "middle", "paper", "panorama",
  "printed", "groundBeyond", "holes", "grain", "grainBand", "grainCell", "grainTile",
] as const;
type CityGl = {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  /** Uploaded pictures and pending loads, by source. */
  textures: Map<string, WebGLTexture>;
  loads: Map<string, Promise<void>>;
  /** Picture sources (base and fine) of the latest plates drawn, newest first. */
  recent: string[][];
};

/** Keep the two most recently drawn panoramas uploaded. */
const KEPT_PICTURES = 2;

/** undefined = not set up yet (or the context was lost), null = no WebGL2. */
let city: CityGl | null | undefined;
/** The latest plate's repaint, run when a picture finishes loading. */
let repaintOnLoad: (() => void) | undefined;

/** The city's last picture and holes kept as 2D copies, each for the exact
 * inputs of its WebGL pass (camera, plate, picture, colours): a
 * frame with the same inputs (a rete step, a repaint) draws the copy instead
 * of shading again and reading the WebGL canvas back. A copy is made only
 * when the same inputs come twice in a row, so a pan, whose every frame has
 * new inputs, pays nothing extra. */
type CityCopy = { key: string; canvas: HTMLCanvasElement | null; ready: boolean };
const cityCopies: Record<"picture" | "holes", CityCopy> = {
  picture: { key: "", canvas: null, ready: false },
  holes: { key: "", canvas: null, ready: false },
};
const textureIds = new WeakMap<WebGLTexture, number>();
/** Each uploaded picture's width / height. */
const textureAspects = new WeakMap<WebGLTexture, number>();
let textureCount = 0;
const textureId = (texture: WebGLTexture) => {
  let id = textureIds.get(texture);
  if (id === undefined) textureIds.set(texture, (id = ++textureCount));
  return id;
};

function compileProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  const shaders = ([[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]] as const).map(([type, source]) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  console.error("[astrolabe-city]", gl.getProgramInfoLog(program), ...shaders.map((shader) => gl.getShaderInfoLog(shader)));
  return null;
}

function cityGl(): CityGl | null {
  if (city !== undefined) return city;
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: true,
  });
  const program = gl && compileProgram(gl);
  if (!gl || !program) {
    if (!gl) console.warn("[astrolabe-city] WebGL2 is unavailable; the city is not drawn.");
    city = null;
    return city;
  }
  gl.useProgram(program);
  const uniforms = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as CityGl["uniforms"];
  // The grain's blue-noise thresholds, uploaded once on texture unit 1; the
  // pictures stay on unit 0, which is left active for their bindTexture calls.
  const grainTile = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, grainTile);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, ASTROLABE_GRAIN_TILE_SIZE, ASTROLABE_GRAIN_TILE_SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, astrolabeGrainTile());
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(uniforms.grainTile, 1);
  // A lost context is dropped whole; the next paint sets up and uploads again.
  canvas.addEventListener("webglcontextlost", () => {
    if (city?.canvas === canvas) city = undefined;
  });
  city = { canvas, gl, uniforms, textures: new Map(), loads: new Map(), recent: [] };
  return city;
}

/** The picture's texture, or null while it loads (the load starts on first ask). */
function pictureTexture(c: CityGl, src: string): WebGLTexture | null {
  const texture = c.textures.get(src);
  if (texture) return texture;
  if (!c.loads.has(src)) {
    c.loads.set(src, (async () => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const { gl } = c;
      if (gl.isContextLost()) return;
      if (Math.max(img.naturalWidth, img.naturalHeight) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) {
        throw new Error(`${img.src} exceeds the GPU texture size`);
      }
      const next = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, next);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      textureAspects.set(next, img.naturalWidth / img.naturalHeight);
      c.textures.set(src, next);
      repaintOnLoad?.();
    })().catch((err) => console.error("[astrolabe-city]", src, err)));
  }
  return null;
}

/** Mark `sources` as the latest picture drawn and free the uploads of pictures
 * older than the last KEPT_PICTURES; loads still in flight finish and are freed later. */
function releaseOtherPictures(c: CityGl, sources: string[]) {
  if (sources[0].includes("/munster-observers-")) return;
  c.recent = [sources, ...c.recent.filter((one) => one[0] !== sources[0])].slice(0, KEPT_PICTURES);
  const keep = [...c.recent.flat(), "/astrolabe/munster-observers-three-coverage.png", "/astrolabe/munster-observers-one-coverage.png"];
  for (const [src, texture] of c.textures) {
    if (keep.includes(src)) continue;
    c.gl.deleteTexture(texture);
    c.textures.delete(src);
    c.loads.delete(src);
  }
}

let probe: CanvasRenderingContext2D | null = null;

/** A CSS colour (any syntax the canvas parses) as sRGB bytes, or null. */
export function cssColorRgb(value: string): Rgb | null {
  if (!value) return null;
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!probe) return null;
  probe.canvas.width = probe.canvas.height = 1;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a === 0 ? null : [r, g, b];
}

/** A token's colour as resolved on `host` (var() chains substituted). */
export function tokenRgb(host: HTMLElement, token: string): Rgb | null {
  return cssColorRgb(getComputedStyle(host).getPropertyValue(token).trim());
}

export function mixOklab(fg: Rgb, bg: Rgb, fgShare: number): Rgb {
  const a = new Color("srgb", fg.map((v) => v / 255) as [number, number, number]).to("oklab").coords;
  const b = new Color("srgb", bg.map((v) => v / 255) as [number, number, number]).to("oklab").coords;
  const t = Math.min(1, Math.max(0, fgShare));
  const mixed = new Color("oklab", [0, 1, 2].map((i) => (b[i] ?? 0) + ((a[i] ?? 0) - (b[i] ?? 0)) * t) as [number, number, number])
    .to("srgb").toGamut().coords;
  return mixed.map((v) => Math.round(Math.min(1, Math.max(0, v ?? 0)) * 255)) as unknown as Rgb;
}

const D = Math.PI / 180;

function layerPicture(layer: AstrolabeCityLayer) {
  if (layer.observers) return {
    panorama: null, src: `/astrolabe/munster-observers-${layer.mode}-coverage.png`, fineSrc: undefined,
  };
  const panorama: CityPanorama = layer.panorama ?? PANORAMAS[layer.picture];
  return { panorama, src: panorama.src, fineSrc: panorama.fineSrc };
}

/** Upload the layer's picture and its full-resolution version, for an export
 * that must paint them on its first pass. Resolves without them when the GPU
 * cannot draw the pictures. */
export async function loadAstrolabeCityPictures(layer: AstrolabeCityLayer): Promise<void> {
  const c = cityGl();
  if (!c) return;
  const { src, fineSrc } = layerPicture(layer);
  for (const source of fineSrc ? [src, fineSrc] : [src]) {
    pictureTexture(c, source);
    await c.loads.get(source);
  }
}

export function plateDeviceBox(ctx: CanvasRenderingContext2D, layout: Layout, rEdge: number) {
  const m = ctx.getTransform();
  const ox = m.a * layout.cx + m.e;
  const oy = m.d * layout.cy + m.f;
  const radius = rEdge * layout.scale * m.a;
  const radiusY = rEdge * (layout.scaleY ?? layout.scale) * m.d;
  const { width, height } = ctx.canvas;
  const x0 = Math.max(0, Math.floor(ox - radius));
  const y0 = Math.max(0, Math.floor(oy - radiusY));
  const x1 = Math.min(width, Math.ceil(ox + radius));
  const y1 = Math.min(height, Math.ceil(oy + radiusY));
  return x1 > x0 && y1 > y0 ? { ox, oy, x0, y0, x1, y1 } : null;
}

/**
 * Paint the picture onto the plate, between the atmospheric fill and the
 * lattice: one quantized colour per device pixel inside the plate edge (the
 * Capricorn circle, or the polar plate's rim), at the current zoom and pan.
 * `rEdge` is that edge in plate units and `fittedRadiusPx` the unzoomed
 * plate's edge radius in CSS px. Synchronous; draws nothing until the picture
 * is up. `output` "holes" instead erases, from what `ctx` holds, a panorama's
 * empty ground: below the horizon, where its cut-out is sky (the earth in
 * front stays open there).
 */
export function paintAstrolabeCity(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  projection: AstrolabeViewProjection,
  frame: CityFrame,
  rEdge: number,
  fittedRadiusPx: number,
  layer: AstrolabeCityLayer,
  output: "picture" | "holes" = "picture",
) {
  const c = cityGl();
  if (!c) return;
  if (layer.requestRepaint) repaintOnLoad = layer.requestRepaint;
  const { panorama, src, fineSrc } = layerPicture(layer);
  releaseOtherPictures(c, fineSrc ? [src, fineSrc] : [src]);
  const base = pictureTexture(c, src);
  const fine = base && fineSrc ? pictureTexture(c, fineSrc) : null;
  const m = ctx.getTransform();
  // Zoom, or device pixels beyond a Retina (2x) screen's, as on a print.
  const magnification = Math.max(1, m.a / 2) * (layout.scale * rEdge) / fittedRadiusPx;
  const texture = fine && magnification >= FINE_FROM_ZOOM ? fine : base;
  if (!texture) return;

  const { canvas, gl, uniforms } = c;
  const { width, height } = ctx.canvas;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) return;
  const plate = plateDeviceBox(ctx, layout, rEdge);
  if (!plate) return;
  const { ox, oy, x0, y0, x1, y1 } = plate;

  gl.uniform1i(uniforms.observers, layer.observers ? 1 : 0);
  if (layer.observers) {
    gl.uniform2fv(uniforms["observerPositions[0]"], layer.observers.flat());
    layer.observerFrame?.({ layout, projection, lat: frame.lat, edge: rEdge });
  }
  const one = layer.mode === "one";
  const middle = one ? layer.fg : mixOklab(layer.fg, layer.bg, layer.mix);
  gl.viewport(x0, height - y1, x1 - x0, y1 - y0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform2f(uniforms.centre, ox, height - oy);
  gl.uniform1f(uniforms.unit, 1 / (layout.scale * m.a));
  const millerAspect = layout.scaleY == null ? MILLER_ASPECT : layout.scale / layout.scaleY;
  gl.uniform1i(uniforms.miller, projection === "miller" ? 1 : 0);
  gl.uniform1f(uniforms.millerAspect, millerAspect);
  const millerDrop = projection === "miller" && panorama
    ? millerPanoramaDrop(panorama, textureAspects.get(texture) ?? 1, layer.millerLift) : 0;
  gl.uniform1f(uniforms.millerDrop, millerDrop);
  gl.uniform1i(uniforms.polar, projection === "polarEquidistant" ? 1 : 0);
  gl.uniform1f(uniforms.rEdge2, rEdge * rEdge);
  gl.uniform2f(uniforms.lat, Math.sin(frame.lat * D), Math.cos(frame.lat * D));
  const [inkLevel, middleLevel] = ASTROLABE_CITY_TONE_LEVELS;
  gl.uniform2f(uniforms.levels, one ? ONE_BIT_INK : inkLevel, one ? ONE_BIT_INK : middleLevel);
  gl.uniform3f(uniforms.ink, layer.fg[0] / 255, layer.fg[1] / 255, layer.fg[2] / 255);
  gl.uniform3f(uniforms.middle, middle[0] / 255, middle[1] / 255, middle[2] / 255);
  gl.uniform3f(uniforms.paper, layer.bg[0] / 255, layer.bg[1] / 255, layer.bg[2] / 255);
  gl.uniform1i(uniforms.holes, output === "holes" ? 1 : 0);
  if (panorama) gl.uniform3f(uniforms.panorama, panorama.fov, panorama.depth, panorama.horizon);
  if (panorama) gl.uniform2f(uniforms.printed, ...(panorama.printed ?? [0, 1]));
  gl.uniform1i(uniforms.groundBeyond, panorama?.groundBeyond ? 1 : 0);
  // Soft grain: three levels, the picture pass only, from the tuned zoom. A
  // grain cell is `size` screen points times the zoom's part within its
  // doubling, so a finer grain takes over at each doubling, plate-anchored.
  const zoom = (layout.scale * rEdge) / fittedRadiusPx;
  const grain = layer.grain;
  const softness = grain && layer.mode === "three" && !layer.observers && output === "picture" && zoom >= grain.from && grain.size > 0
    ? Math.min(1, Math.max(0, grain.softness)) : 0;
  const cell = softness > 0 ? grain!.size * m.a * zoom / 2 ** Math.floor(Math.log2(Math.max(1, zoom))) : 0;
  gl.uniform1i(uniforms.grain, softness > 0 ? 1 : 0);
  gl.uniform1f(uniforms.grainBand, softness);
  gl.uniform1f(uniforms.grainCell, cell);
  const key = [
    output, width, height, x0, y0, x1, y1, ox, oy, 1 / (layout.scale * m.a), projection, rEdge, frame.lat, millerAspect, millerDrop,
    layer.mode, ...layer.fg, ...layer.bg, layer.mix, layer.observers?.flat().join(",") ?? "", textureId(texture),
    panorama ? JSON.stringify(panorama) : "", softness, cell,
  ].join("|");
  const copy = cityCopies[output];
  let source: HTMLCanvasElement = canvas;
  if (copy.ready && copy.key === key && copy.canvas) {
    source = copy.canvas;
  } else {
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (copy.key === key) {
      // The same inputs a second time: keep this pass for the frames after.
      copy.canvas ??= document.createElement("canvas");
      const kept = copy.canvas;
      if (kept.width !== width) kept.width = width;
      if (kept.height !== height) kept.height = height;
      const keep = kept.getContext("2d");
      if (keep) {
        keep.globalCompositeOperation = "copy";
        keep.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
        copy.ready = true;
        source = kept;
      }
    } else {
      copy.key = key;
      copy.ready = false;
    }
  }

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  if (output === "holes") {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-out";
  } else {
    // Foreground people are solid cutouts. Background strength and any
    // caller's decorative fade must not make the landscape show through them.
    ctx.globalAlpha = layer.observers ? 1 : ctx.globalAlpha * (layer.strength ?? 1);
  }
  ctx.drawImage(source, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  ctx.restore();
}
