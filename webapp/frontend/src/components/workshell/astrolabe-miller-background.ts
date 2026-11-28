// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AstrolabeRenderStyle } from "@/lib/chart/astrolabe-render-style";
import type { PolarAzimuthalGeometry } from "@/lib/daemon/client";
import { earthLayerContext } from "./astrolabe-canvas";
import { paintAstrolabeCity, type AstrolabeCityLayer } from "./astrolabe-city";
import type { MillerLayout } from "./astrolabe-miller-projection";
import { astrolabeSkyLayer, prepareAstrolabeSky, type AstrolabeSkyLive, type AstrolabeSkyTune } from "./astrolabe-sky";

type Options = {
  atmospheric: boolean;
  skyTune?: AstrolabeSkyTune | null;
  skyLive?: AstrolabeSkyLive;
  city?: AstrolabeCityLayer;
  observers?: AstrolabeCityLayer;
};

export function prepareMillerBackground(
  ctx: CanvasRenderingContext2D, rect: MillerLayout, geo: PolarAzimuthalGeometry,
  style: AstrolabeRenderStyle, options: Options, fittedRadius: number,
) {
  const radius = rect.width / 2;
  const horizon = rect.top + rect.height / 2;
  const layout = { cx: rect.left + radius, cy: horizon, scale: radius, scaleY: rect.height / 2 };
  const layer = options.atmospheric ? astrolabeSkyLayer(geo.atmospheric, options.skyTune) : null;
  const sky = layer ? prepareAstrolabeSky(ctx, layout, "miller", geo, 1, fittedRadius, layer, options.skyLive) : null;
  if (sky === "wait") return sky;
  const city = options.city;
  const observers = options.observers;
  const paintGroundAndSky = (target: CanvasRenderingContext2D) => {
    const { left, top, width, height } = rect;
    target.fillStyle = style.palette.background;
    target.fillRect(left, top, width, height);
    if (options.atmospheric) {
      target.save();
      target.globalAlpha *= style.effects.atmosphericFillOpacity;
      target.fillStyle = geo.atmospheric.sky;
      target.fillRect(left, top, width, height / 2);
      target.fillStyle = geo.atmospheric.ground;
      target.fillRect(left, horizon, width, height / 2);
      target.restore();
      sky?.paint(target);
    }
    if (city) paintAstrolabeCity(target, layout, "miller", geo, 1, fittedRadius, city);
  };
  return {
    paint: paintGroundAndSky,
    paintGround(ctx: CanvasRenderingContext2D, opacity: number) {
      const target = opacity >= 1 ? ctx : earthLayerContext(ctx);
      if (!target) return;
      target.save();
      target.beginPath();
      target.rect(rect.left, horizon, rect.width, rect.height / 2);
      target.clip();
      paintGroundAndSky(target);
      target.restore();
      if (target === ctx) return;
      ctx.save();
      ctx.resetTransform();
      ctx.globalAlpha = opacity;
      ctx.drawImage(target.canvas, 0, 0);
      ctx.restore();
    },
    paintObservers(target: CanvasRenderingContext2D) {
      if (observers) paintAstrolabeCity(target, layout, "miller", geo, 1, fittedRadius, observers);
    },
  };
}
