// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// One WebGL2 surface: the
// context on a canvas, its device-pixel size, programs compiled once per
// context, and context loss. On loss every GPU resource is gone; owners keep
// their scene on the CPU and rebuild from it on restore (§4 rule 5), while the
// page keeps the last frame and the module paints its Canvas 2D fallback.
// The only place in the app's graphical modules that gets a WebGL context.

export type GlSurfaceOptions = Readonly<{
  /** A transparent canvas, blended premultiplied over the layers below. */
  alpha?: boolean;
  /** Multisampling: anti-aliased stencil fills. */
  antialias?: boolean;
  stencil?: boolean;
  preserveDrawingBuffer?: boolean;
}>;

export type GlProgram = Readonly<{
  program: WebGLProgram;
  uniform: (name: string) => WebGLUniformLocation | null;
}>;

type Listener = () => void;

export class GlSurface {
  private context: WebGL2RenderingContext | null = null;
  private lost = false;
  private readonly programs = new Map<string, GlProgram>();
  private readonly lostListeners = new Set<Listener>();
  private readonly restoredListeners = new Set<Listener>();
  /** Bumps on every (re)created context: resources keyed on it are current. */
  generation = 0;
  /** GPU uploads (buffers, textures) since creation: the structural check reads it. */
  uploads = 0;

  private readonly onLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    this.programs.clear();
    for (const listener of this.lostListeners) listener();
  };

  private readonly onRestored = () => {
    this.lost = false;
    if (!this.setup()) return;
    for (const listener of this.restoredListeners) listener();
  };

  private constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, private readonly options: GlSurfaceOptions) {
    if ("addEventListener" in canvas) {
      canvas.addEventListener("webglcontextlost", this.onLost as EventListener);
      canvas.addEventListener("webglcontextrestored", this.onRestored as EventListener);
    }
  }

  /** A surface on `canvas`, or null without WebGL2 (the module keeps its 2D path). */
  static create(canvas: HTMLCanvasElement | OffscreenCanvas, options: GlSurfaceOptions = {}): GlSurface | null {
    const surface = new GlSurface(canvas, options);
    if (!surface.setup()) {
      surface.dispose();
      return null;
    }
    return surface;
  }

  private setup(): boolean {
    try {
      const gl = this.canvas.getContext("webgl2", {
        alpha: this.options.alpha ?? true,
        premultipliedAlpha: true,
        antialias: this.options.antialias ?? false,
        depth: false,
        stencil: this.options.stencil ?? false,
        preserveDrawingBuffer: this.options.preserveDrawingBuffer ?? false,
      }) as WebGL2RenderingContext | null;
      if (!gl || gl.isContextLost()) throw new Error("WebGL2 is unavailable");
      this.context = gl;
      this.generation++;
      return true;
    } catch (err) {
      console.warn("[graphics] WebGL2 is unavailable; the module keeps its Canvas 2D path.", err);
      this.context = null;
      return false;
    }
  }

  get gl(): WebGL2RenderingContext | null {
    return this.context && !this.lost && !this.context.isContextLost() ? this.context : null;
  }

  get active(): boolean {
    return this.gl != null;
  }

  onContextLost(listener: Listener): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }

  onContextRestored(listener: Listener): () => void {
    this.restoredListeners.add(listener);
    return () => this.restoredListeners.delete(listener);
  }

  /** Size the draw buffer to CSS size × dpr; true when it changed (its content is then gone). */
  resize(cssWidth: number, cssHeight: number, dpr: number): boolean {
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width === width && this.canvas.height === height) return false;
    this.canvas.width = width;
    this.canvas.height = height;
    return true;
  }

  get deviceWidth(): number {
    return this.canvas.width;
  }

  get deviceHeight(): number {
    return this.canvas.height;
  }

  /** A program compiled once per context; attribute locations bound in order. */
  program(key: string, vertex: string, fragment: string, attributes: readonly string[] = []): GlProgram | null {
    const gl = this.gl;
    if (!gl) return null;
    const cached = this.programs.get(key);
    if (cached) return cached;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, vertex);
    const fs = compile(gl.FRAGMENT_SHADER, fragment);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    attributes.forEach((name, index) => gl.bindAttribLocation(program, index, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = `${gl.getProgramInfoLog(program)} ${gl.getShaderInfoLog(vs)} ${gl.getShaderInfoLog(fs)}`;
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteProgram(program);
      throw new Error(`[graphics] ${key}: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    const locations = new Map<string, WebGLUniformLocation | null>();
    const entry: GlProgram = {
      program,
      uniform: (name) => {
        if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
        return locations.get(name)!;
      },
    };
    this.programs.set(key, entry);
    return entry;
  }

  /** Upload `data` into `buffer` (counted for the structural check). */
  bufferData(target: number, buffer: WebGLBuffer, data: ArrayBufferView, usage?: number) {
    const gl = this.gl;
    if (!gl) return;
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data as ArrayBufferView<ArrayBuffer>, usage ?? gl.STATIC_DRAW);
    this.uploads++;
  }

  /** Clear the whole draw buffer (colour and, when present, stencil). */
  clear(color: readonly [number, number, number, number] = [0, 0, 0, 0]) {
    const gl = this.gl;
    if (!gl) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.stencilMask(0xff);
    gl.clearColor(color[0], color[1], color[2], color[3]);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | (this.options.stencil ? gl.STENCIL_BUFFER_BIT : 0));
  }

  dispose() {
    if ("removeEventListener" in this.canvas) {
      this.canvas.removeEventListener("webglcontextlost", this.onLost as EventListener);
      this.canvas.removeEventListener("webglcontextrestored", this.onRestored as EventListener);
    }
    const gl = this.gl;
    if (gl) for (const { program } of this.programs.values()) gl.deleteProgram(program);
    this.programs.clear();
    this.lostListeners.clear();
    this.restoredListeners.clear();
    this.context = null;
  }
}
