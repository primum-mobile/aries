// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Physical sky on the atmospheric astrolabe plate, stereographic or polar
 * azimuthal equidistant: the sunrise and sunset glow, the bright aureole round
 * the Sun, the Earth's shadow with the Belt of Venus opposite it, and twilight
 * fading to night, over a dark plain below the horizon. Atkinson-dithered in
 * the sky's own colours (astrolabe-sky-dither.ts, on the GPU through
 * astrolabe-sky-gpu.ts where WebGPU allows), Horizon Aura's preset 2
 * look, and laid as grit over
 * the daemon's flat sky colour at `strength`, so the plate keeps the flat
 * colour's light tint in bright themes.
 *
 * The sky is Hillaire's (2020): Rayleigh, Mie and ozone scattering in a
 * spherical atmosphere (km), single scattering ray-marched into lookup
 * textures plus a multiple-scattering term. Transmittance and multiple
 * scattering are rebuilt only when haze or ozone change; the sky-view texture
 * when the Sun's altitude changes. The shaders are the horizon-aura
 * prototype's; the plate is
 * geometric, so the Sun disc sits at the true Sun with no refraction lift.
 *
 * Every plate pixel is taken back to the sky with the city's inverse
 * projection (PLATE_INVERSE_GLSL). Exposure metering and lens diffusion come
 * from a fixed plate-space image. The sky is then a picture of the whole
 * plate, like the woodcut city: one dithered dot per CSS px of the unzoomed
 * plate, near the city's grain, magnified with the plate under zoom and pan,
 * so those only redraw it. With the tune's `finerZoom` switch, from
 * FINE_FROM_ZOOM on, as the city switches to its fine picture, a second
 * picture with twice the dots across is drawn, and with the GPU dither one
 * with four times the dots from FINEST_FROM_ZOOM, each dithered on the first
 * one's palette, so a dot stays 0.75..1.5 CSS px up to 6x. A new Sun position
 * or look shades and dithers only the picture shown. The daemon ships the
 * directed Sun's true altitude and azimuth; nothing about the Sun is computed
 * here.
 *
 * With the switch and WebGPU up, the on-screen pictures, the 1x one too, are
 * shaded (astrolabe-sky-wgsl.ts), dithered and copied for display on the GPU
 * (astrolabe-sky-gpu.ts), asynchronously and one at a time. A frame whose
 * plate, Sun or look has no picture yet is not painted: `prepareAstrolabeSky`
 * says "wait", the plate keeps its previous coherent frame, sky and rete
 * together, and the frame is painted once its picture is made. A frame whose
 * picture differs only in dots across draws the nearest one meanwhile. The
 * fine and finest pictures are made only where the view is: plate-anchored
 * Atkinson tiles on screen plus a margin round them, kept per plate, Sun,
 * look and size, so a pan or zoom inside the tier draws tiles already made
 * while those it is heading for are made, and a new Sun shades and dithers
 * only what is on screen. Exports,
 * a frame that cannot keep its predecessor, and plates without WebGPU shade
 * with WebGL and dither on the CPU, synchronously.
 *
 * Needs WebGL2 and EXT_color_buffer_float (or WebGPU); without them the sky
 * paints nothing and the plate keeps the daemon's flat sky colour.
 */

import type { Layout } from "./astrolabe-canvas";
import { PLATE_INVERSE_GLSL, plateDeviceBox, type CityFrame } from "./astrolabe-city";
import { MILLER_ASPECT, MILLER_POLE } from "./astrolabe-miller-projection";
import { ditherPlatePicture, platePalette } from "./astrolabe-sky-dither";
import { ATKINSON_TILE } from "./astrolabe-sky-dither";
import {
  PICTURE_SLOTS, ditherPictureOnGpu, dropGpuSky, gpuSkyReady, makeSkyPicture, makeSkyTiles,
  type SkyPictureTiming, type SkyShading,
} from "./astrolabe-sky-gpu";
import { perfNow, recordChartPerf, speedlogEnabled } from "@/lib/chart/perf";
import { createSkyContentRing, createSkyPictureQueue, type SkyPictureJob } from "./astrolabe-sky-queue";

import {
  BETA, BLOOM_FALLOFF, BLOOM_LEVELS, CAM_C, PLATE_PX, VIEW_R,
  skyPictureSizes, skyShading, type AstrolabeSkyLayer, type AstrolabeSkyProjection, type SkyTiers, type Tier,
} from "./astrolabe-sky-model";

export { ASTROLABE_SKY_DEFAULT, astrolabeSkyLayer, skyPictureSizes } from "./astrolabe-sky-model";
export type { AstrolabeSkyLayer, AstrolabeSkyTune, SkyTiers } from "./astrolabe-sky-model";

// ---------------------------------------------------------------------------
// Shaders (z is up; km). COMMON, MEDIUM, TRANS, MULTI, SKY, skyUv, DOWN and UP
// are the prototype's; the plate's scene and composite replace its camera.
// ---------------------------------------------------------------------------

const COMMON = `
const float PI = 3.14159265358979;
const float RG = 6360.0;
const float RT = 6460.0;
const vec2 T_SIZE = vec2(256.0, 64.0);
const float MS_SIZE = 32.0;
const vec2 SV_SIZE = vec2(192.0, 108.0);
const float SUN_E = 1000.0;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

uniform highp sampler2D uTrans;

float toSub(float x, float n) { return 0.5 / n + x * (1.0 - 1.0 / n); }
float fromSub(float u, float n) { return (u - 0.5 / n) / (1.0 - 1.0 / n); }

// Nearest positive hit of a ray (origin relative to the planet centre) with a sphere; -1 if none.
float raySphere(vec3 ro, vec3 rd, float R) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - R * R;
  float d = b * b - c;
  if (d < 0.0) return -1.0;
  float s = sqrt(d);
  if (-b - s > 0.0) return -b - s;
  if (-b + s > 0.0) return -b + s;
  return -1.0;
}

// Bruneton's parametrisation of transmittance to the top of the atmosphere.
vec2 transmittanceUv(float r, float mu) {
  float H = sqrt(RT * RT - RG * RG);
  float rho = sqrt(max(0.0, r * r - RG * RG));
  float disc = r * r * (mu * mu - 1.0) + RT * RT;
  float d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  float dMin = RT - r;
  float dMax = rho + H;
  float xMu = clamp((d - dMin) / (dMax - dMin), 0.0, 1.0);
  return vec2(toSub(xMu, T_SIZE.x), toSub(rho / H, T_SIZE.y));
}

vec3 transmittance(float r, float mu) {
  return texture(uTrans, transmittanceUv(r, mu)).rgb;
}
`;

const MEDIUM = `
uniform float uHaze;
uniform float uOzone;

struct Medium { vec3 scatR; vec3 scatM; vec3 ext; };

Medium medium(float h) {
  float dR = exp(-h / 8.0);
  float dM = exp(-h / 1.2) * uHaze;
  float dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0) * uOzone;
  Medium m;
  m.scatR = vec3(5.802e-3, 13.558e-3, 33.1e-3) * dR;
  m.scatM = vec3(3.996e-3 * dM);
  m.ext = m.scatR + vec3(4.44e-3 * dM) + vec3(0.650e-3, 1.881e-3, 0.085e-3) * dO;
  return m;
}

float rayleighPhase(float c) {
  return 3.0 / (16.0 * PI) * (1.0 + c * c);
}

// Cornette-Shanks: the forward peak is the bright aureole around the sun.
float miePhase(float c) {
  const float g = 0.8;
  float k = 3.0 / (8.0 * PI) * (1.0 - g * g) / (2.0 + g * g);
  return k * (1.0 + c * c) / pow(1.0 + g * g - 2.0 * g * c, 1.5);
}

float earthShadow(vec3 p, vec3 l) {
  float b = dot(p, l);
  float c = dot(p, p) - RG * RG;
  return (b < 0.0 && b * b - c > 0.0) ? 0.0 : 1.0;
}
`;

const TRANS = `
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / T_SIZE;
  float xMu = clamp(fromSub(uv.x, T_SIZE.x), 0.0, 1.0);
  float xR = clamp(fromSub(uv.y, T_SIZE.y), 0.0, 1.0);
  float H = sqrt(RT * RT - RG * RG);
  float rho = H * xR;
  float r = sqrt(rho * rho + RG * RG);
  float dMin = RT - r;
  float dMax = rho + H;
  float d = dMin + xMu * (dMax - dMin);
  float mu = d == 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 ro = vec3(0.0, 0.0, r);
  vec3 rd = vec3(sqrt(max(0.0, 1.0 - mu * mu)), 0.0, mu);
  float dt = max(raySphere(ro, rd, RT), 0.0) / 40.0;
  vec3 depth = vec3(0.0);
  for (int i = 0; i < 40; i++) {
    vec3 p = ro + rd * ((float(i) + 0.5) * dt);
    depth += medium(length(p) - RG).ext * dt;
  }
  outColor = vec4(exp(-depth), 1.0);
}
`;

// Hillaire's multiple-scattering LUT: second-order light from a uniform sphere, summed as a geometric series.
const MULTI = `
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / MS_SIZE;
  float sunMu = clamp(fromSub(uv.x, MS_SIZE), 0.0, 1.0) * 2.0 - 1.0;
  float r = clamp(RG + clamp(fromSub(uv.y, MS_SIZE), 0.0, 1.0) * (RT - RG), RG + 0.01, RT - 0.01);
  vec3 ro = vec3(0.0, 0.0, r);
  vec3 l = vec3(sqrt(max(0.0, 1.0 - sunMu * sunMu)), 0.0, sunMu);
  vec3 L2 = vec3(0.0);
  vec3 fms = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    for (int j = 0; j < 8; j++) {
      float th = 2.0 * PI * (float(i) + 0.5) / 8.0;
      float ph = acos(1.0 - 2.0 * (float(j) + 0.5) / 8.0);
      vec3 rd = vec3(cos(th) * sin(ph), sin(th) * sin(ph), cos(ph));
      float tG = raySphere(ro, rd, RG);
      float tMax = tG > 0.0 ? tG : max(raySphere(ro, rd, RT), 0.0);
      float dt = tMax / 20.0;
      vec3 thr = vec3(1.0);
      vec3 L = vec3(0.0);
      vec3 F = vec3(0.0);
      for (int k = 0; k < 20; k++) {
        vec3 p = ro + rd * ((float(k) + 0.5) * dt);
        float pr = length(p);
        Medium m = medium(pr - RG);
        vec3 scat = m.scatR + m.scatM;
        vec3 ext = max(m.ext, vec3(1e-7));
        vec3 stepT = exp(-m.ext * dt);
        vec3 S = transmittance(pr, dot(p / pr, l)) * earthShadow(p, l) * scat / (4.0 * PI);
        L += thr * (S - S * stepT) / ext;
        F += thr * (scat - scat * stepT) / ext;
        thr *= stepT;
      }
      if (tG > 0.0) {
        vec3 p = ro + rd * tG;
        float mu = dot(normalize(p), l);
        L += thr * transmittance(RG, mu) * max(mu, 0.0) * 0.3 / PI;
      }
      L2 += L;
      fms += F;
    }
  }
  L2 /= 64.0;
  fms /= 64.0;
  outColor = vec4(L2 / (1.0 - fms), 1.0);
}
`;

// Sky-view LUT: radiance seen from the observer, indexed by zenith angle (dense near the horizon) and azimuth from the sun.
const SKY = `
uniform highp sampler2D uMS;
uniform float uViewR;
uniform float uBeta;
uniform float uCamC;
uniform float uSunMu;
out vec4 outColor;

vec3 multiScatter(float r, float mu) {
  vec2 uv = vec2(toSub(mu * 0.5 + 0.5, MS_SIZE), toSub(clamp((r - RG) / (RT - RG), 0.0, 1.0), MS_SIZE));
  return texture(uMS, uv).rgb;
}

void main() {
  vec2 uv = gl_FragCoord.xy / SV_SIZE;
  float x = fromSub(uv.x, SV_SIZE.x);
  float y = fromSub(uv.y, SV_SIZE.y);
  float zh = PI - uBeta;
  float viewMu;
  if (y < 0.5) {
    float c = 1.0 - 2.0 * y;
    viewMu = cos(zh * (1.0 - c * c));
  } else {
    float c = y * 2.0 - 1.0;
    viewMu = cos(zh + uBeta * c * c);
  }
  float lvc = 1.0 - 2.0 * x * x;
  float sinV = sqrt(max(0.0, 1.0 - viewMu * viewMu));
  vec3 rd = vec3(sinV * lvc, sinV * sqrt(max(0.0, 1.0 - lvc * lvc)), viewMu);
  vec3 ro = vec3(0.0, 0.0, uViewR);
  vec3 l = vec3(sqrt(max(0.0, 1.0 - uSunMu * uSunMu)), 0.0, uSunMu);

  float tMax;
  if (y >= 0.5) {
    float b = uViewR * viewMu;
    tMax = -b - sqrt(max(b * b - uCamC, 0.0));
  } else {
    tMax = raySphere(ro, rd, RT);
  }

  float cosT = dot(rd, l);
  float pR = rayleighPhase(cosT);
  float pM = miePhase(cosT);
  vec3 L = vec3(0.0);
  vec3 thr = vec3(1.0);
  for (int i = 0; i < 40; i++) {
    float a0 = float(i) / 40.0;
    float a1 = float(i + 1) / 40.0;
    float t0 = tMax * a0 * a0;
    float dt = tMax * a1 * a1 - t0;
    vec3 p = ro + rd * (t0 + 0.3 * dt);
    float pr = length(p);
    Medium m = medium(pr - RG);
    vec3 stepT = exp(-m.ext * dt);
    float sMu = dot(p / pr, l);
    vec3 sunT = transmittance(pr, sMu) * earthShadow(p, l);
    vec3 S = SUN_E * (sunT * (m.scatR * pR + m.scatM * pM) + multiScatter(pr, sMu) * (m.scatR + m.scatM));
    L += thr * (S - S * stepT) / max(m.ext, vec3(1e-7));
    thr *= stepT;
  }
  outColor = vec4(L, 1.0);
}
`;

// The plate's scene: sky from the LUT and the Sun disc above the true
// horizon, a dark plain below it; exposed HDR.
const PLATE = `
uniform highp sampler2D uSky;
uniform bool uPolar;
uniform bool uMiller;
uniform float uEdge;
uniform vec2 uLat;      // sin, cos of the plate latitude
uniform vec3 uSunDir;   // true Sun in the plate's horizon frame (east, north, up)
uniform float uViewR;
uniform float uBeta;
uniform float uCamC;
uniform vec3 uExt0;
uniform float uExpK;
uniform float uExpMax;
uniform float uExpScale;

const float SUN_R = 0.004675;
const vec3 NIGHT_SKY = vec3(0.35, 0.5, 1.0) * 8e-5;
const vec3 GROUND_ALBEDO = vec3(0.12, 0.11, 0.09);

float horizonMu() { return -cos(uBeta); }

// Sky direction of a plate point. The polar plate ends at the south pole
// (r = 2); points beyond it, outside every plate, stay on it.
vec3 plateDir(vec2 p) {
  if (uMiller) {
    float azimuth = PI * (1.0 + p.x / uEdge);
    float altitude = atan(sinh(-p.y / uEdge * ${MILLER_POLE})) / 0.8;
    float ca = cos(altitude);
    return vec3(sin(azimuth) * ca, cos(azimuth) * ca, sin(altitude));
  }
  if (uPolar) p *= min(1.0, 2.0 / max(length(p), 1e-6));
  return normalize(horizonVector(plateSphere(p, uPolar), uLat));
}

vec2 skyUv(vec3 dir) {
  float zh = PI - uBeta;
  float th = acos(clamp(dir.z, -1.0, 1.0));
  float y = th <= zh
    ? 0.5 * (1.0 - sqrt(max(0.0, 1.0 - th / zh)))
    : 0.5 + 0.5 * sqrt(clamp((th - zh) / uBeta, 0.0, 1.0));
  float hl = length(dir.xy);
  float sl = length(uSunDir.xy);
  float lvc = (hl > 1e-5 && sl > 1e-5) ? dot(dir.xy / hl, uSunDir.xy / sl) : 1.0;
  float x = sqrt(clamp(0.5 - 0.5 * lvc, 0.0, 1.0));
  return vec2(toSub(x, SV_SIZE.x), toSub(y, SV_SIZE.y));
}

// The Sun disc, darkened toward its limb and reddened by its path through the
// air. Where a pixel is wider than the disc its light spreads over the pixel,
// so the Sun neither flickers nor brightens with the plate's scale.
vec3 sunDisc(vec3 dir, float pixAng) {
  float x = 2.0 * asin(min(1.0, 0.5 * length(dir - uSunDir)));
  float R = max(SUN_R, pixAng);
  float aa = pixAng / R;
  if (x > R * (1.0 + aa)) return vec3(0.0);
  float mask = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, x / R);
  float s = min(x / R, 1.0);
  float limb = 1.0 - 0.6 * (1.0 - sqrt(max(0.0, 1.0 - s * s)));
  vec3 T = transmittance(uViewR, max(uSunDir.z, horizonMu() + 1e-4));
  return SUN_E / (PI * R * R) * T * limb * mask;
}

// The plain below the observer: its sunlit and skylit ground, veiled by
// airlight toward the horizon. Plate altitudes 0..-90 deg span the LUT's
// ground rows, so the ground meets the sky on the plate's true horizon.
vec3 ground(vec3 dir, vec3 avg) {
  float zh = PI - uBeta;
  float th = mix(zh, PI, clamp(-asin(clamp(dir.z, -1.0, 1.0)) / HALF_PI, 0.0, 1.0));
  vec2 across = length(dir.xy) > 1e-6 ? normalize(dir.xy) : vec2(0.0, 1.0);
  vec3 d = vec3(across * sin(th), cos(th));
  float b = uViewR * d.z;
  float t = -b - sqrt(max(b * b - uCamC, 0.0));
  vec3 airlight = textureLod(uSky, skyUv(d), 0.0).rgb;
  float sunVis = clamp(asin(clamp(uSunDir.z, -1.0, 1.0)) / (2.0 * SUN_R) + 0.5, 0.0, 1.0);
  vec3 sunIrr = SUN_E * transmittance(uViewR, max(uSunDir.z, horizonMu() + 1e-4)) * sunVis;
  vec3 surface = GROUND_ALBEDO / PI * (sunIrr * max(uSunDir.z, 0.0) + PI * (avg + NIGHT_SKY));
  return airlight + exp(-uExt0 * t) * surface;
}

// Exposed radiance: eye-like adaptation to the whole sky's mean (the LUT's
// last mip), only partial so twilight stays darker than day.
vec3 radiance(vec3 dir, float pixAng) {
  vec3 avg = textureLod(uSky, vec2(0.5), 7.0).rgb;
  float E = min(uExpK * pow(max(dot(avg, LUMA), 1e-9), -0.75), uExpMax) * uExpScale;
  vec3 L = dir.z >= 0.0
    ? textureLod(uSky, skyUv(dir), 0.0).rgb + NIGHT_SKY + sunDisc(dir, pixAng)
    : ground(dir, avg);
  vec3 c = L * E;
  return c * min(1.0, 30000.0 / max(max(c.r, c.g), max(c.b, 1e-6)));
}
`;

// The whole plate square (±uEdge) as HDR, for metering and diffusion.
const PLATE_HDR = `
uniform vec2 uSize;
out vec4 outColor;
void main() {
  vec2 p = (gl_FragCoord.xy / uSize * 2.0 - 1.0) * uEdge;
  vec3 dir = plateDir(p);
  float pixAng = max(length(dFdx(dir)), length(dFdy(dir)));
  outColor = vec4(radiance(dir, pixAng), 1.0);
}
`;

// Lens diffusion: a 13-tap downsample / tent upsample pyramid (Jimenez 2014).
const DOWN = `
uniform highp sampler2D uSrc;
uniform vec2 uTexel;
uniform vec2 uDst;
uniform float uFirst;
out vec4 outColor;

vec3 tap(vec2 uv) {
  vec3 c = texture(uSrc, uv).rgb;
  if (uFirst > 0.5) c *= min(1.0, 400.0 / max(max(c.r, c.g), max(c.b, 1e-6)));
  return c;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec2 t = uTexel;
  vec3 a = tap(uv + t * vec2(-2.0, 2.0));
  vec3 b = tap(uv + t * vec2(0.0, 2.0));
  vec3 c = tap(uv + t * vec2(2.0, 2.0));
  vec3 d = tap(uv + t * vec2(-2.0, 0.0));
  vec3 e = tap(uv);
  vec3 f = tap(uv + t * vec2(2.0, 0.0));
  vec3 g = tap(uv + t * vec2(-2.0, -2.0));
  vec3 h = tap(uv + t * vec2(0.0, -2.0));
  vec3 i = tap(uv + t * vec2(2.0, -2.0));
  vec3 j = tap(uv + t * vec2(-1.0, 1.0));
  vec3 k = tap(uv + t * vec2(1.0, 1.0));
  vec3 l = tap(uv + t * vec2(-1.0, -1.0));
  vec3 m = tap(uv + t * vec2(1.0, -1.0));
  vec3 sum = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  outColor = vec4(sum, 1.0);
}
`;

const UP = `
uniform highp sampler2D uSrc;
uniform vec2 uTexel;
uniform vec2 uDst;
out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uDst;
  vec2 t = uTexel;
  vec3 c = texture(uSrc, uv).rgb * 4.0;
  c += (texture(uSrc, uv + vec2(t.x, 0.0)).rgb + texture(uSrc, uv - vec2(t.x, 0.0)).rgb
      + texture(uSrc, uv + vec2(0.0, t.y)).rgb + texture(uSrc, uv - vec2(0.0, t.y)).rgb) * 2.0;
  c += texture(uSrc, uv + t).rgb + texture(uSrc, uv - t).rgb
     + texture(uSrc, uv + vec2(t.x, -t.y)).rgb + texture(uSrc, uv + vec2(-t.x, t.y)).rgb;
  outColor = vec4(c / 16.0, 1.0);
}
`;

// One dither block per fragment: the exact scene at its centre, the plate's
// diffusion mixed in, metered over the whole plate, then the per-channel
// exponential curve (saturated skies; over-bright light runs to white) and
// sRGB. Alpha marks the plate disc.
const COMPOSITE = `
uniform highp sampler2D uBloom;  // plate-space diffusion over the square ±uEdge
uniform highp sampler2D uMeter;  // the pyramid's smallest level
uniform vec2 uOrigin;   // top-left corner of block (0, 0), device px, y down
uniform float uBlock;   // device px per block
uniform float uRows;    // blocks down
uniform vec2 uCentre;   // plate centre, device px, y down
uniform float uUnit;    // plate units per device px
uniform float uDiffuse;
uniform float uBloomNorm;
out vec4 outColor;

vec3 srgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec2 device = uOrigin + vec2(gl_FragCoord.x, uRows - gl_FragCoord.y) * uBlock;
  vec2 p = (device - uCentre) * uUnit;
  vec3 dir = plateDir(p);
  float pixAng = max(length(dFdx(dir)), length(dFdy(dir)));
  float meter = 0.0;
  for (int i = 0; i < 4; i++) {
    for (int j = 0; j < 4; j++) {
      meter += dot(texture(uMeter, (vec2(float(i), float(j)) + 0.5) / 4.0).rgb, LUMA);
    }
  }
  float gain = clamp(pow(0.3 / max(meter / 16.0, 1e-4), 0.5), 0.4, 1.25);
  vec3 bloom = texture(uBloom, p / (2.0 * uEdge) + 0.5).rgb / uBloomNorm;
  vec3 c = mix(radiance(dir, pixAng), bloom, uDiffuse) * gain;
  outColor = vec4(srgb(1.0 - exp(-max(c, vec3(0.0)))), uMiller || dot(p, p) <= uEdge * uEdge ? 1.0 : 0.0);
}
`;

const VERT = `#version 300 es
void main() {
  vec2 v = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\n";
const FRAGMENTS = {
  trans: HEAD + COMMON + MEDIUM + TRANS,
  multi: HEAD + COMMON + MEDIUM + MULTI,
  sky: HEAD + COMMON + MEDIUM + SKY,
  plate: HEAD + COMMON + PLATE_INVERSE_GLSL + PLATE + PLATE_HDR,
  down: HEAD + COMMON + DOWN,
  up: HEAD + COMMON + UP,
  composite: HEAD + COMMON + PLATE_INVERSE_GLSL + PLATE + COMPOSITE,
} as const;
type ProgramName = keyof typeof FRAGMENTS;
/** The shader sources, for an offline compile check. */
export const ASTROLABE_SKY_SHADERS = { vertex: VERT, fragments: FRAGMENTS };

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

/** WebGL-shaded pictures (exports) up to this many dots across are dithered
 * on the CPU even with the GPU up: with the readback, upload and copy back
 * the GPU is no faster there (800 px: ~20 ms either way). */
const CPU_DITHER_MAX = 1024;

const TIERS: readonly Tier[] = ["base", "fine", "finest"];
type Uniform = number | readonly number[] | { int: number };
type Program = { program: WebGLProgram; locations: Map<string, WebGLUniformLocation | null> };
type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer; w: number; h: number };
type SkyGl = {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  programs: Record<ProgramName, Program>;
  trans: Target;
  multi: Target;
  skyView: Target;
  hdr: Target;
  mips: Target[];
  /** The shaded pictures before dithering, read back from here. */
  pictures: Record<Tier, Target | null>;
  /** What the lookup textures and the plate-space image were last built for. */
  atmosKey: string;
  skyKey: string;
  plateKey: string;
};

/** undefined = not set up yet (or the context was lost), null = unavailable. */
let sky: SkyGl | null | undefined;

/** The last dithered pictures of the whole plate square, one per tier, each
 * kept while its plate, Sun, look and size stay the same. */
const pictures: Record<Tier, { key: string; size: number; canvas: HTMLCanvasElement } | null> = {
  base: null, fine: null, finest: null,
};

/** The base picture's palette, which the finer ones share, so zooming shifts
 * neither the sky's colours nor the Sun's. */
let palette: { key: string; colours: Float32Array } | null = null;

function compile(gl: WebGL2RenderingContext, vertex: WebGLShader, source: string): Program {
  const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, shader);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`${gl.getProgramInfoLog(program)} ${gl.getShaderInfoLog(shader)}`);
  }
  return { program, locations: new Map() };
}

function target(gl: WebGL2RenderingContext, w: number, h: number, kind: "float" | "float-mips" | "bytes"): Target {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (kind === "bytes") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, kind === "float-mips" ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error("the GPU cannot render to this texture format");
  }
  return { texture, framebuffer, w, h };
}

function dropTarget(gl: WebGL2RenderingContext, t: Target | null) {
  if (!t) return;
  gl.deleteTexture(t.texture);
  gl.deleteFramebuffer(t.framebuffer);
}

function skyGl(): SkyGl | null {
  if (sky !== undefined) return sky;
  if (typeof document === "undefined") return (sky = null);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false });
  try {
    if (!gl) throw new Error("WebGL2 is unavailable");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("EXT_color_buffer_float is unavailable");
    const vertex = gl.createShader(gl.VERTEX_SHADER)!;
    gl.shaderSource(vertex, VERT);
    gl.compileShader(vertex);
    const programs = Object.fromEntries(Object.entries(FRAGMENTS).map(([name, source]) => (
      [name, compile(gl, vertex, source)]))) as Record<ProgramName, Program>;
    gl.bindVertexArray(gl.createVertexArray());
    const mips: Target[] = [];
    for (let i = 1, size = PLATE_PX >> 1; i <= BLOOM_LEVELS; i++, size >>= 1) mips.push(target(gl, size, size, "float"));
    sky = {
      gl, canvas, programs, mips,
      trans: target(gl, 256, 64, "float"),
      multi: target(gl, 32, 32, "float"),
      skyView: target(gl, 192, 108, "float-mips"),
      hdr: target(gl, PLATE_PX, PLATE_PX, "float"),
      pictures: { base: null, fine: null, finest: null },
      atmosKey: "", skyKey: "", plateKey: "",
    };
  } catch (err) {
    console.warn("[astrolabe-sky] The physical sky is unavailable; the plate keeps its flat sky.", err);
    return (sky = null);
  }
  // A lost context is dropped whole; the next paint sets up again.
  canvas.addEventListener("webglcontextlost", () => {
    if (sky?.canvas === canvas) sky = undefined;
  });
  return sky;
}

function uniformLocation(s: SkyGl, program: Program, name: string) {
  if (!program.locations.has(name)) program.locations.set(name, s.gl.getUniformLocation(program.program, name));
  return program.locations.get(name) ?? null;
}

function pass(
  s: SkyGl,
  name: ProgramName,
  dst: Target,
  uniforms: Record<string, Uniform>,
  textures: Record<string, WebGLTexture> = {},
) {
  const { gl } = s;
  const program = s.programs[name];
  gl.bindFramebuffer(gl.FRAMEBUFFER, dst.framebuffer);
  gl.viewport(0, 0, dst.w, dst.h);
  gl.useProgram(program.program);
  Object.entries(textures).forEach(([uniform, texture], unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uniformLocation(s, program, uniform), unit);
  });
  for (const [uniform, value] of Object.entries(uniforms)) {
    const location = uniformLocation(s, program, uniform);
    if (location === null) continue;
    if (typeof value === "number") gl.uniform1f(location, value);
    else if ("int" in value) gl.uniform1i(location, value.int);
    else if (value.length === 2) gl.uniform2f(location, value[0], value[1]);
    else gl.uniform3f(location, value[0], value[1], value[2]);
  }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** Lookup textures, then the plate-space image and its diffusion pyramid, for this Sun and look. */
function preparePlate(s: SkyGl, shading: SkyShading) {
  const { gl } = s;
  const atmos = { uHaze: shading.haze, uOzone: shading.ozone };
  if (shading.atmosKey !== s.atmosKey) {
    pass(s, "trans", s.trans, atmos);
    pass(s, "multi", s.multi, atmos, { uTrans: s.trans.texture });
    s.atmosKey = shading.atmosKey;
    s.skyKey = "";
  }
  if (shading.skyKey !== s.skyKey) {
    pass(s, "sky", s.skyView, { ...atmos, uViewR: VIEW_R, uBeta: BETA, uCamC: CAM_C, uSunMu: shading.sunDir[2] },
      { uTrans: s.trans.texture, uMS: s.multi.texture });
    gl.bindTexture(gl.TEXTURE_2D, s.skyView.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    s.skyKey = shading.skyKey;
    s.plateKey = "";
  }
  if (shading.plateKey === s.plateKey) return;
  pass(s, "plate", s.hdr, { ...glUniforms(shading), uSize: [PLATE_PX, PLATE_PX] },
    { uTrans: s.trans.texture, uSky: s.skyView.texture });
  let src = s.hdr;
  s.mips.forEach((m, i) => {
    pass(s, "down", m, { uTexel: [1 / src.w, 1 / src.h], uDst: [m.w, m.h], uFirst: i === 0 ? 1 : 0 },
      { uSrc: src.texture });
    src = m;
  });
  // Each wider level adds at BLOOM_FALLOFF of the one inside it: a long, soft tail.
  gl.enable(gl.BLEND);
  gl.blendColor(BLOOM_FALLOFF, BLOOM_FALLOFF, BLOOM_FALLOFF, 1);
  gl.blendFunc(gl.CONSTANT_COLOR, gl.ONE);
  for (let i = s.mips.length - 1; i > 0; i--) {
    const from = s.mips[i];
    const to = s.mips[i - 1];
    pass(s, "up", to, { uTexel: [1 / from.w, 1 / from.h], uDst: [to.w, to.h] }, { uSrc: from.texture });
  }
  gl.disable(gl.BLEND);
  s.plateKey = shading.plateKey;
}

function composite(s: SkyGl, dst: Target, uniforms: Record<string, Uniform>) {
  pass(s, "composite", dst, uniforms, {
    uTrans: s.trans.texture,
    uSky: s.skyView.texture,
    uBloom: s.mips[0].texture,
    uMeter: s.mips[s.mips.length - 1].texture,
  });
}

/** The whole plate square shaded `size` dots across, read back (RGBA, rows bottom-up). */
function shadePicture(s: SkyGl, uniforms: Record<string, Uniform>, rEdge: number, size: number, tier: Tier): Uint8Array {
  const { gl } = s;
  let dst = s.pictures[tier];
  if (dst?.w !== size) {
    dropTarget(gl, dst);
    dst = s.pictures[tier] = target(gl, size, size, "bytes");
  }
  composite(s, dst, {
    ...uniforms, uOrigin: [-rEdge, -rEdge], uBlock: (2 * rEdge) / size, uRows: size, uCentre: [0, 0], uUnit: 1,
  });
  const pixels = new Uint8Array(size * size * 4);
  gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

/** Dither a shaded picture onto `colours` into the tier's canvas: on the GPU
 * when `gpu` and the picture is larger than CPU_DITHER_MAX, else on the CPU. */
function installPicture(tier: Tier, key: string, size: number, pixels: Uint8Array, colours: Float32Array, gpu: boolean) {
  const canvas = pictures[tier]?.canvas ?? document.createElement("canvas");
  if (!gpu || size <= CPU_DITHER_MAX || !ditherPictureOnGpu(pixels, size, colours, canvas)) {
    if (canvas.width !== size) canvas.width = size;
    if (canvas.height !== size) canvas.height = size;
    canvas.getContext("2d")?.putImageData(new ImageData(ditherPlatePicture(pixels, size, colours), size, size), 0, 0);
  }
  return (pictures[tier] = { key, size, canvas });
}

/** Free a stale tier's picture and, above the base tier (whose target shades
 * every palette), its shading target. */
function releasePicture(s: SkyGl, tier: Tier) {
  const canvas = pictures[tier]?.canvas;
  if (canvas) canvas.width = canvas.height = 0;
  pictures[tier] = null;
  if (tier === "base") return;
  dropTarget(s.gl, s.pictures[tier]);
  s.pictures[tier] = null;
}

/** The WebGL passes' uniforms for one plate, Sun and look. */
function glUniforms(shading: SkyShading): Record<string, Uniform> {
  return {
    uPolar: { int: shading.polar ? 1 : 0 },
    uMiller: { int: shading.miller ? 1 : 0 },
    uLat: shading.lat,
    uSunDir: shading.sunDir,
    uViewR: shading.viewR,
    uBeta: shading.beta,
    uCamC: shading.camC,
    uExt0: shading.ext0,
    uExpK: shading.expK,
    uExpMax: shading.expMax,
    uExpScale: shading.expScale,
    uEdge: shading.edge,
    uDiffuse: shading.diffuse,
    uBloomNorm: shading.bloomNorm,
  };
}

/** A kept picture of the whole plate square. */
type Picture = { size: number; canvas: HTMLCanvasElement };

/** The WebGL-shaded picture for this frame, made now; null when WebGL cannot draw it. */
function glPicture(
  shading: SkyShading,
  content: string,
  fittedRadiusPx: number,
  magnification: number,
  tiers: SkyTiers,
): Picture | null {
  const s = skyGl();
  if (!s) return null;
  const { base, shown: size, tier } = skyPictureSizes(fittedRadiusPx, magnification, tiers);
  const paletteKey = `${content}|${base}`;
  const key = `${paletteKey}|${size}`;
  let shown = pictures[tier];
  try {
    if (shown?.key !== key) {
      preparePlate(s, shading);
      const uniforms = glUniforms(shading);
      let pixels: Uint8Array | null = null;
      if (palette?.key !== paletteKey) {
        // A new plate, Sun or look leaves every kept picture stale.
        for (const other of TIERS) if (other !== tier) releasePicture(s, other);
        pixels = shadePicture(s, uniforms, shading.edge, base, "base");
        palette = { key: paletteKey, colours: platePalette(pixels) };
      }
      if (tier !== "base" || !pixels) pixels = shadePicture(s, uniforms, shading.edge, size, tier);
      shown = installPicture(tier, key, size, pixels, palette.colours, tiers === "gpu");
    }
  } catch (err) {
    console.warn("[astrolabe-sky] The physical sky failed; the plate keeps its flat sky.", err);
    sky = null;
    pictures.base = pictures.fine = pictures.finest = null;
    palette = null;
    return null;
  }
  return shown;
}

// ---------------------------------------------------------------------------
// The GPU's pictures (`finerZoom` with WebGPU up), made asynchronously
// ---------------------------------------------------------------------------

type GpuPicture = Picture & { content: string };
/** `tiles`: only these plate-anchored tiles of a fine or finest picture (its tile cache), else the whole picture. */
type GpuWant = {
  content: string; paletteKey: string; base: number; size: number; tier: Tier; shading: SkyShading; tiles?: Set<number>;
};
type GpuRequest = GpuWant & SkyPictureJob & {
  requestedAt: number;
  /** The 2D canvas its tiles are drawn into. */
  canvas?: HTMLCanvasElement;
};

/**
 * The deep-zoom sky's tile cache of one content and tier: a 2D canvas the
 * whole picture's size, holding the tiles made so far for one plate, Sun,
 * look and size (`key`). Unmade tiles are clear.
 */
type TileCache = {
  key: string; content: string; size: number; canvas: HTMLCanvasElement; made: Set<number>;
  /** The dots on screen at the last frame drawn from it. */
  view: string;
};

/** Everything kept of one plate, Sun and look: per tier a whole picture or a
 * tile cache, and the base picture's palette, which the finer ones share. */
type ContentPictures = {
  whole: Partial<Record<Tier, GpuPicture>>;
  tiles: Partial<Record<Tier, TileCache>>;
  palette?: { key: string; colours: Float32Array };
};

/** Contents kept: the step on screen, the one before it (a step back or a
 * reversed burst) and the predicted next one. Each holds at most one canvas
 * per tier, size² × 4 bytes: base ≤ 2048² (an 800 px plate: 2.6 MB), fine
 * ≤ 3200² (6.6–41 MB), finest ≤ 3200² (41 MB); the finer tiers only once
 * zoom has drawn them. */
export const SKY_CONTENTS_KEPT = 3;

const kept = new Map<string, ContentPictures>();
/** Canvases of contents just evicted, reused by the picture that evicted
 * them and released at once otherwise, so a tier never holds more than
 * SKY_CONTENTS_KEPT canvases. */
const freed: Record<Tier, HTMLCanvasElement[]> = { base: [], fine: [], finest: [] };
const ring = createSkyContentRing(SKY_CONTENTS_KEPT, (content) => {
  const entry = kept.get(content);
  kept.delete(content);
  if (!entry) return;
  for (const tier of TIERS) {
    const canvas = entry.whole[tier]?.canvas ?? entry.tiles[tier]?.canvas;
    if (canvas) freed[tier].push(canvas);
    const other = entry.tiles[tier]?.canvas;
    if (other && other !== canvas) releaseCanvas(other);
  }
});

/** While the view moves, tiles are made this share of its extent beyond each
 * side of it (at least one tile), ahead of the pan or zoom. A new Sun is made
 * for the view and one tile round it only, so a rete step pays for no margin. */
const TILE_MARGIN = 0.25;

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined) {
  if (canvas) canvas.width = canvas.height = 0;
}

/** A canvas for a new picture of `tier`: an evicted one, else a new one; the other evicted ones are released. */
function takeCanvas(tier: Tier): HTMLCanvasElement {
  const canvas = freed[tier].pop() ?? document.createElement("canvas");
  for (const other of TIERS) {
    for (const spare of freed[other]) releaseCanvas(spare);
    freed[other] = [];
  }
  return canvas;
}

function picturesOf(content: string): ContentPictures {
  let entry = kept.get(content);
  if (!entry) kept.set(content, (entry = { whole: {}, tiles: {} }));
  return entry;
}

/** Drop every GPU picture (the GPU sky failed). */
function releaseGpuPictures() {
  ring.clear();
  for (const tier of TIERS) {
    for (const spare of freed[tier]) releaseCanvas(spare);
    freed[tier] = [];
  }
}

/** The GPU's picture of this plate, Sun and look nearest `size` dots across. */
function nearestGpuPicture(content: string, size: number): GpuPicture | null {
  let nearest: GpuPicture | null = null;
  const whole = kept.get(content)?.whole;
  for (const tier of TIERS) {
    const held = whole?.[tier];
    if (!held) continue;
    if (!nearest || Math.abs(held.size - size) < Math.abs(nearest.size - size)) nearest = held;
  }
  return nearest;
}

/** The pictures being made, one at a time (PICTURE_SLOTS), each starting once
 * the one before has queued all its GPU work, so a rete step's GPU work runs
 * while the last one's dots are copied out and drawn. */
const queue = createSkyPictureQueue<GpuRequest>({
  slots: PICTURE_SLOTS,
  ready: gpuSkyReady,
  make: (request, submitted) => (request.tiles ? makeGpuTiles(request, submitted) : makeWholeGpuPicture(request, submitted)),
  failed(err) {
    dropGpuSky(err);
    queue.clear();
    releaseGpuPictures();
  },
});

/** Ask the GPU for a picture; `callback` runs once it is made, or once the
 * GPU sky failed. A newer frame's request replaces the one waiting, whose
 * frame is then never painted. A speculative request (the predicted next
 * step) is made only when no frame's picture waits, and its picture is kept
 * as the least recently used content. */
function requestGpuPicture(want: GpuWant, callback?: () => void, speculative = false) {
  queue.request({
    ...want, key: `${want.paletteKey}|${want.size}${want.tiles ? "|tiles" : ""}`,
    callbacks: callback ? [callback] : [], speculative, slot: 0, submitted: false,
    requestedAt: speedlogEnabled() ? perfNow() : 0,
  });
}

/** Speed log only: one GPU sky picture or set of tiles, split by stage. */
function recordSkyPicture(request: GpuRequest, startedAt: number, timing: SkyPictureTiming | undefined, tiles?: number) {
  if (!timing) return;
  recordChartPerf("astrolabe-sky-picture", {
    tier: tiles === undefined ? request.tier : `${request.tier}-tiles`,
    size: request.size,
    ...(tiles === undefined ? {} : { tiles }),
    ...(request.speculative ? { speculative: 1 } : {}),
    queuedMs: startedAt - request.requestedAt,
    paletteMs: timing.paletteMs,
    gpuMs: timing.gpuMs,
    presentMs: timing.presentMs,
    totalMs: perfNow() - startedAt,
  });
}

/** Make a tile request's tiles not yet in its content's tier cache; a new
 * size starts on another canvas and replaces the cache once made. */
async function makeGpuTiles(request: GpuRequest, submitted: () => void) {
  ring.admit(request.content, request.speculative);
  const entry = picturesOf(request.content);
  const key = `${request.content}|${request.size}`;
  const held = entry.tiles[request.tier];
  const fresh = held?.key !== key;
  const canvas = held && !fresh ? held.canvas : takeCanvas(request.tier);
  if (fresh) {
    if (canvas.width !== request.size || canvas.height !== request.size) {
      canvas.width = canvas.height = request.size;
    } else {
      canvas.getContext("2d")?.clearRect(0, 0, request.size, request.size);
    }
  }
  request.canvas = canvas;
  const made = fresh ? new Set<number>() : held!.made;
  const tiles = Uint32Array.from([...request.tiles!].filter((tile) => !made.has(tile)));
  if (!tiles.length && !fresh) return;
  const known = entry.palette?.key === request.paletteKey ? entry.palette.colours : null;
  const startedAt = request.requestedAt ? perfNow() : 0;
  const timing: SkyPictureTiming | undefined = request.requestedAt ? { paletteMs: 0, gpuMs: 0, presentMs: 0 } : undefined;
  const colours = await makeSkyTiles(
    request.shading, request.base, request.size, known, tiles, canvas, timing, request.paletteKey, request.slot, submitted);
  recordSkyPicture(request, startedAt, timing, tiles.length);
  for (const tile of tiles) made.add(tile);
  // Evicted while it was made (a newer content took its place): let it go.
  if (kept.get(request.content) !== entry) {
    if (fresh) releaseCanvas(canvas);
    return;
  }
  entry.palette = { key: request.paletteKey, colours };
  if (fresh) {
    const previous = entry.tiles[request.tier];
    if (previous && previous.canvas !== canvas) releaseCanvas(previous.canvas);
    entry.tiles[request.tier] = { key, content: request.content, size: request.size, canvas, made, view: "" };
  }
}

async function makeWholeGpuPicture(request: GpuRequest, submitted: () => void) {
  ring.admit(request.content, request.speculative);
  const entry = picturesOf(request.content);
  // Another size of this content's tier is redrawn in place; otherwise a canvas no kept picture uses.
  const canvas = entry.whole[request.tier]?.canvas ?? takeCanvas(request.tier);
  const known = entry.palette?.key === request.paletteKey ? entry.palette.colours : null;
  const startedAt = request.requestedAt ? perfNow() : 0;
  const timing: SkyPictureTiming | undefined = request.requestedAt ? { paletteMs: 0, gpuMs: 0, presentMs: 0 } : undefined;
  const colours = await makeSkyPicture(
    request.shading, request.base, request.size, known, canvas, timing, request.paletteKey, request.slot, submitted);
  recordSkyPicture(request, startedAt, timing);
  if (kept.get(request.content) !== entry) {
    releaseCanvas(canvas);
    return;
  }
  entry.palette = { key: request.paletteKey, colours };
  entry.whole[request.tier] = { content: request.content, size: request.size, canvas };
}

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

/** One frame's physical sky, painted over the plate disc (the caller clips to
 * it and has filled the flat sky): true when it was drawn, false when there
 * is no physical sky and the flat one stays. The earth in front paints it a
 * second time over the ground. */
export type AstrolabeSkyFrame = { paint(ctx: CanvasRenderingContext2D): boolean };

/** A live plate's part in the GPU's asynchronous pictures. */
export type AstrolabeSkyLive = {
  /** When given, a frame whose plate, Sun or look has no picture yet is not
   * painted (`prepareAstrolabeSky` returns "wait") and this runs once its
   * picture is made: the caller keeps its previous frame meanwhile. */
  wait?: () => void;
  /** Runs when a picture painted for now (another size, or WebGL's) has the
   * GPU's own one ready. */
  repaint?: () => void;
};

const NO_SKY: AstrolabeSkyFrame = { paint: () => false };
const OFF_CANVAS: AstrolabeSkyFrame = { paint: () => true };

/** The dots of a plate picture `size` across that are on the canvas, and
 * where the picture's corner and one dot fall in device px; null when none is. */
function visibleDots(ctx: CanvasRenderingContext2D, layout: Layout, rEdge: number, size: number, miller: boolean) {
  const box = plateDeviceBox(ctx, layout, rEdge);
  if (!box) return null;
  const radius = rEdge * layout.scale * ctx.getTransform().a;
  const halfHeight = miller ? rEdge * (layout.scaleY ?? layout.scale / MILLER_ASPECT) * ctx.getTransform().d : radius;
  const spanX = 2 * radius / size;
  const spanY = 2 * halfHeight / size;
  const left = Math.round(box.ox - radius);
  const top = Math.round(box.oy - halfHeight);
  const sx0 = Math.max(0, Math.floor((box.x0 - left) / spanX));
  const sy0 = Math.max(0, Math.floor((box.y0 - top) / spanY));
  const sx1 = Math.min(size, Math.ceil((box.x1 - left) / spanX));
  const sy1 = Math.min(size, Math.ceil((box.y1 - top) / spanY));
  if (sx1 <= sx0 || sy1 <= sy0) return null;
  return { left, top, spanX, spanY, sx0, sy0, sx1, sy1 };
}

/** Draw a picture's visible dots, each a block of the plate's current scale, without smoothing. */
function skyFrame(layout: Layout, rEdge: number, strength: number, picture: Picture | null, miller: boolean): AstrolabeSkyFrame {
  if (!picture) return NO_SKY;
  return {
    paint(ctx) {
      const { canvas } = picture;
      const dots = visibleDots(ctx, layout, rEdge, picture.size, miller);
      if (!dots) return true;
      const { left, top, spanX, spanY, sx0, sy0, sx1, sy1 } = dots;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha *= strength;
      ctx.drawImage(canvas, sx0, sy0, sx1 - sx0, sy1 - sy0,
        left + sx0 * spanX, top + sy0 * spanY, (sx1 - sx0) * spanX, (sy1 - sy0) * spanY);
      ctx.restore();
      return true;
    },
  };
}

/** The tiles (indices ty · tilesAcross + tx) of a picture `size` across
 * within its dots x0..x1, y0..y1 (exclusive) that touch the plate disc. */
function tilesIn(size: number, x0: number, y0: number, x1: number, y1: number, miller: boolean): number[] {
  const T = ATKINSON_TILE;
  const across = Math.ceil(size / T);
  const r = size / 2;
  const tiles: number[] = [];
  const tx0 = Math.max(0, Math.floor(x0 / T)), tx1 = Math.min(across - 1, Math.floor((x1 - 1) / T));
  const ty0 = Math.max(0, Math.floor(y0 / T)), ty1 = Math.min(across - 1, Math.floor((y1 - 1) / T));
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      // The tile's nearest dot to the plate centre.
      const nx = Math.max(tx * T, Math.min(r, (tx + 1) * T)) - r;
      const ny = Math.max(ty * T, Math.min(r, (ty + 1) * T)) - r;
      if (miller || nx * nx + ny * ny <= r * r) tiles.push(ty * across + tx);
    }
  }
  return tiles;
}

/**
 * A fine or finest frame from its tier's tile cache: drawn when every tile on
 * screen is made for this plate, Sun and look (while the view moves, the
 * margin ahead of it is made meanwhile, so a pan finds its tiles ready);
 * otherwise the tiles on screen and one round them are asked for, and the
 * frame draws the nearest
 * picture of this plate, Sun and look meanwhile or, with none and with
 * `live.wait`, waits for them ("wait"). Null when it can do neither: the
 * whole-picture path then draws what it can.
 */
function tiledSkyFrame(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  rEdge: number,
  strength: number,
  want: GpuWant,
  live: AstrolabeSkyLive,
  miller: boolean,
): AstrolabeSkyFrame | "wait" | null {
  const { size, tier } = want;
  const dots = visibleDots(ctx, layout, rEdge, size, miller);
  if (!dots) return OFF_CANVAS;
  const { sx0, sy0, sx1, sy1 } = dots;
  const T = ATKINSON_TILE;
  const visible = tilesIn(size, sx0, sy0, sx1, sy1, miller);
  const cache = kept.get(want.content)?.tiles[tier];
  const current = cache?.key === `${want.content}|${size}` ? cache : null;
  const missing = (tiles: number[]) => tiles.filter((tile) => !current?.made.has(tile));
  if (current && !missing(visible).length) {
    const view = `${sx0},${sy0},${sx1},${sy1}`;
    if (current.view && current.view !== view) {
      // The view moves under this Sun: make the margin ahead of it.
      const mx = Math.max(T, Math.ceil(TILE_MARGIN * (sx1 - sx0)));
      const my = Math.max(T, Math.ceil(TILE_MARGIN * (sy1 - sy0)));
      const ahead = missing(tilesIn(size, sx0 - mx, sy0 - my, sx1 + mx, sy1 + my, miller));
      if (ahead.length) requestGpuPicture({ ...want, tiles: new Set(ahead) });
    }
    current.view = view;
    return skyFrame(layout, rEdge, strength, current, miller);
  }
  const tiles = new Set(missing(tilesIn(size, sx0 - T, sy0 - T, sx1 + T, sy1 + T, miller)));
  // Only the dots across differ (a zoom into this tier): the nearest picture meanwhile.
  const near = nearestGpuPicture(want.content, size);
  if (near) {
    requestGpuPicture({ ...want, tiles }, live.repaint);
    return skyFrame(layout, rEdge, strength, near, miller);
  }
  if (!live.wait) return null;
  requestGpuPicture({ ...want, tiles }, live.wait);
  return "wait";
}

/** What the last live frame asked of the GPU apart from its Sun: plate,
 * picture sizes and, at the finer tiers, the tiles on screen and one round
 * them. A rete step keeps all of it (the camera stays), so its sky can be
 * asked for as soon as its Sun is known (`prefetchAstrolabeSky`). */
type LiveSky = {
  projection: AstrolabeSkyProjection;
  frame: { lat: number; pole?: 1 | -1 };
  rEdge: number;
  base: number;
  size: number;
  tier: Tier;
  tiles: number[] | null;
};
let liveSky: LiveSky | null = null;

/** The request for `layer`'s picture at the last live frame's plate, camera
 * and tiles, or null when it is already made (or nothing can be made). */
function liveWant(projection: AstrolabeSkyProjection, layer: AstrolabeSkyLayer | null): GpuWant | null {
  const live = liveSky;
  if (!live || !layer || live.projection !== projection || (layer.tune.finerZoom ?? 0) <= 0 || !gpuSkyReady()) return null;
  const { shading, content } = skyShading(projection, live.frame, live.rEdge, layer);
  const want: GpuWant = { content, paletteKey: `${content}|${live.base}`, base: live.base, size: live.size, tier: live.tier, shading };
  const entry = kept.get(content);
  if (live.tiles) {
    const cache = entry?.tiles[live.tier];
    const current = cache?.key === `${content}|${live.size}` ? cache : null;
    const tiles = live.tiles.filter((tile) => !current?.made.has(tile));
    return current && !tiles.length ? null : { ...want, tiles: new Set(tiles) };
  }
  return entry?.whole[live.tier]?.size === live.size ? null : want;
}

/**
 * Start making the sky of a rete step's Sun now, before its frame is drawn,
 * so the GPU works while the plate is rebuilt and React renders: the same
 * request the frame then makes, which waits on it rather than starting
 * another. Call it with the newest step only (one picture is made at a time,
 * so an obsolete Sun would hold the newest one up); nothing is drawn by it.
 * Only for the plate and camera of the last live frame, with the GPU sky up.
 * `made` runs once the picture is made (the step's frame may then paint),
 * even when no frame of that step has asked yet.
 */
export function prefetchAstrolabeSky(
  projection: AstrolabeSkyProjection, layer: AstrolabeSkyLayer | null, made?: () => void,
) {
  const want = liveWant(projection, layer);
  if (want) requestGpuPicture(want, made);
}

/**
 * Make, ahead of need, the sky a predicted next step will ask for: `layer`
 * is formed from the plate's `nextAtmospheric` exactly as a frame forms its
 * own from `atmospheric`, at the last live frame's plate, camera and tiles,
 * so the next step's frame finds its picture made when the prediction holds.
 * It is made only while no frame's picture waits (a frame's request always
 * goes first), and kept as the least recently used content: unused, it is
 * the first to go. Nothing is drawn by it.
 */
export function speculateAstrolabeSky(projection: AstrolabeSkyProjection, layer: AstrolabeSkyLayer | null) {
  const want = liveWant(projection, layer);
  if (want) requestGpuPicture(want, undefined, true);
}

/**
 * The physical sky of one frame at the current zoom and pan: sky above the
 * horizon, ground below. `rEdge` is the plate edge (the Capricorn circle or
 * the polar rim) in plate units and `fittedRadiusPx` the unzoomed plate's
 * edge radius in CSS px; `frame` is the city's plate frame (plate latitude
 * and pole). Call it before painting anything of the frame: with `live.wait`
 * it may return "wait" (see AstrolabeSkyLive). Without `live` the picture is
 * always made now (exports).
 */
export function prepareAstrolabeSky(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  projection: AstrolabeSkyProjection,
  frame: CityFrame,
  rEdge: number,
  fittedRadiusPx: number,
  layer: AstrolabeSkyLayer,
  live?: AstrolabeSkyLive,
): AstrolabeSkyFrame | "wait" {
  const { tune } = layer;
  const miller = projection === "miller";
  const finer = (tune.finerZoom ?? 0) > 0;
  const gpuLive = Boolean(finer && live && gpuSkyReady());
  if (!gpuLive && !skyGl()) return NO_SKY;
  if (!plateDeviceBox(ctx, layout, rEdge)) return OFF_CANVAS;
  const { shading, content } = skyShading(projection, frame, rEdge, layer);
  // The city's measure: zoom, or device pixels beyond a Retina (2x) screen's, as on a poster.
  const magnification = Math.max(1, ctx.getTransform().a / 2) * (layout.scale * rEdge) / fittedRadiusPx;
  if (gpuLive && live) {
    const { base, shown: size, tier } = skyPictureSizes(fittedRadiusPx, magnification, "gpu");
    const want: GpuWant = { content, paletteKey: `${content}|${base}`, base, size, tier, shading };
    // This content is on screen (or about to be): the last of the kept ones to go.
    ring.use(content);
    const dots = tier === "base" ? null : visibleDots(ctx, layout, rEdge, size, miller);
    const T = ATKINSON_TILE;
    liveSky = {
      projection, frame: { lat: frame.lat, pole: frame.pole }, rEdge, base, size, tier,
      tiles: dots && tilesIn(size, dots.sx0 - T, dots.sy0 - T, dots.sx1 + T, dots.sy1 + T, miller),
    };
    if (tier !== "base") {
      const tiled = tiledSkyFrame(ctx, layout, rEdge, tune.strength, want, live, miller);
      if (tiled) return tiled;
    }
    const exact = kept.get(content)?.whole[tier];
    if (exact && exact.size === size) return skyFrame(layout, rEdge, tune.strength, exact, miller);
    const near = nearestGpuPicture(content, size);
    if (!near && live.wait) {
      requestGpuPicture(want, live.wait);
      return "wait";
    }
    requestGpuPicture(want, live.repaint);
    // Nothing of this plate, Sun and look on the GPU yet, and the caller
    // cannot keep its frame: WebGL and the CPU's base picture for now.
    return skyFrame(layout, rEdge, tune.strength, near ?? glPicture(shading, content, fittedRadiusPx, magnification, "single"), miller);
  }
  const tiers: SkyTiers = !finer ? "single" : gpuSkyReady() ? "gpu" : "cpu";
  return skyFrame(layout, rEdge, tune.strength, glPicture(shading, content, fittedRadiusPx, magnification, tiers), miller);
}
