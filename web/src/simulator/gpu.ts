import { Batch, Brush, white, type Color } from "./gpuBatch";
import { Ramp, Textures, Tile } from "./gpuTextures";

export type StageContext = CanvasRenderingContext2D | WebGLStage;
const contexts = new WeakMap<HTMLCanvasElement, StageContext>();

export function stageContext(canvas: HTMLCanvasElement) {
  const cached = contexts.get(canvas);
  if (cached) return cached;
  const gl = new URLSearchParams(location.search).get("renderer") === "canvas" ? null :
    canvas.getContext("webgl2", {
      alpha: true, premultipliedAlpha: true, antialias: false,
      depth: false, stencil: false, powerPreference: "high-performance",
    });
  if (!gl) {
    const ctx = canvas.getContext("2d");
    if (ctx) contexts.set(canvas, ctx);
    canvas.dataset.renderer = "canvas";
    return ctx;
  }
  if (gl.isContextLost()) return null;
  const stage = new WebGLStage(gl);
  canvas.dataset.renderer = "webgl2";
  contexts.set(canvas, stage);
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    stage.lost = true;
    contexts.delete(canvas);
  }, { once: true });
  return stage;
}

const colors = new Map<string, Color>();
function rgba(hex: string) {
  let color = colors.get(hex);
  if (!color) {
    const rgb = parseInt(hex.slice(1, 7), 16);
    color = [(rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255,
      hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1];
    colors.set(hex, color);
  }
  return color;
}

// Only these enumerable properties participate in save/restore. The GPU
// resources and the current path remain shared across nested transforms.
class PaintState {
  a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
  alpha = 1;
  get globalAlpha() { return this.alpha }
  set globalAlpha(value: number) {
    if (value >= 0 && value <= 1) this.alpha = value;
  }
  globalCompositeOperation: GlobalCompositeOperation = "source-over";
  fillStyle: string | CanvasGradient | CanvasPattern = "#000000";
  strokeStyle: string | CanvasGradient = "#000000";
  filter = "none";
  lineWidth = 1;
  lineCap: CanvasLineCap = "butt";
  dash: number[] = [];
  lineDashOffset = 0;
  shadowColor = "#00000000";
  shadowBlur = 0;
  font = "10px sans-serif";
  letterSpacing = "0px";
  textAlign: CanvasTextAlign = "start";
  textBaseline: CanvasTextBaseline = "alphabetic";
  clipBox?: number[];
}

const black: Color = [0, 0, 0, 1];

// The stage only needs straight line segments, circles, pills, tiled artwork
// and axis-aligned clips. Keep the scene and its timing shared with Canvas.
export class WebGLStage extends PaintState {
  #lost = false;
  get lost() { return this.#lost }
  set lost(value: boolean) { this.#lost = value }
  #batch: Batch;
  #textures: Textures;
  #stack: Partial<PaintState>[] = [];
  #scale = 1;
  #segments: number[] = [];
  #arc?: [number, number, number, number, number];
  #rect?: [number, number, number, number, number];

  constructor(gl: WebGL2RenderingContext) {
    super();
    this.#batch = new Batch(gl);
    this.#textures = new Textures(gl);
  }
  save() { this.#stack.push({ ...this }) }
  restore() { Object.assign(this, this.#stack.pop()) }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.a = a; this.b = b; this.c = c; this.d = d; this.e = e; this.f = f;
    this.#scale = Math.max(a, d);
  }
  translate(x: number, y: number) {
    this.e += this.a * x + this.c * y;
    this.f += this.b * x + this.d * y;
  }
  scale(x: number, y: number) {
    this.a *= x; this.b *= x; this.c *= y; this.d *= y;
  }
  rotate(angle: number) {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const { a, b, c, d } = this;
    this.a = a * cos + c * sin;
    this.b = b * cos + d * sin;
    this.c = c * cos - a * sin;
    this.d = d * cos - b * sin;
  }

  drawImage(source: CanvasImageSource, x: number, y: number, w: number, h: number) {
    if (!this.globalAlpha || !w || !h) return;
    this.#batch.quad(this, x, y, w, h, Brush.Image, this.filter === "brightness(0)" ? black : white,
      { texture: this.#textures.sprite(source) });
  }
  createPattern(source: CanvasImageSource, _repeat: string) { return new Tile(source) }
  createLinearGradient(x: number, y: number, x2: number, y2: number) {
    return new Ramp(x, y, x2 - x, y2 - y, false);
  }
  createRadialGradient(x: number, y: number, _r0: number, _x2: number, _y2: number, r: number) {
    return new Ramp(x, y, r, r, true);
  }
  fillRect(x: number, y: number, w: number, h: number) {
    if (!this.globalAlpha || !w || !h) return;
    const fill = this.fillStyle;
    if (fill instanceof Ramp) {
      const { dx, dy, radial } = fill;
      const length2 = dx * dx + dy * dy;
      const tx = x - fill.x, ty = y - fill.y;
      const uv = radial ? [w / dx, h / dy, tx / dx, ty / dy] :
        [w * dx / length2, h * dy / length2, (tx * dx + ty * dy) / length2, 0];
      this.#batch.quad(this, x, y, w, h, radial ? Brush.Radial : Brush.Linear, white,
        { params: uv, texture: this.#textures.ramp(fill) });
    } else if (fill instanceof Tile) {
      this.#batch.quad(this, x, y, w, h, Brush.Image, white,
        { params: fill.uv(x, y, w, h), texture: this.#textures.sprite(fill.source, true) });
    } else if (typeof fill === "string") {
      this.#batch.quad(this, x, y, w, h, Brush.Box, rgba(fill), { pad: 1 / this.#scale });
    }
  }

  measureText(text: string) { return this.#textures.measure(this, text) }
  fillText(text: string, x: number, y: number, maxWidth?: number) {
    if (!text || !this.globalAlpha || (maxWidth !== undefined && maxWidth <= 0)) return;
    const fill = this.fillStyle;
    const label = this.#textures.label(this, text, maxWidth, this.#scale);
    const w = label.width / this.#scale, h = label.height / this.#scale;
    if (this.textAlign === "end" || this.textAlign === "right") x -= label.advance / 2;
    else if (this.textAlign !== "center") x += label.advance / 2;
    x -= w / 2;
    y -= h / 2;
    if (fill instanceof Tile) {
      this.#batch.quad(this, x, y, w, h, Brush.Stripes, white, {
        params: fill.uv(x, y, w, h), texture: label.texture, mask: this.#textures.sprite(fill.source, true),
      });
    } else if (typeof fill === "string") {
      // Snap stationary labels to device pixels, keeping animated scales smooth.
      if (this.a === this.#scale && this.d === this.#scale) {
        x = (Math.round(x * this.a + this.e) - this.e) / this.a;
        y = (Math.round(y * this.d + this.f) - this.f) / this.d;
      }
      this.#batch.quad(this, x, y, w, h, Brush.Image, rgba(fill), { texture: label.texture });
    }
  }

  beginPath() {
    this.#segments.length = 0;
    this.#arc = this.#rect = undefined;
  }
  arc(x: number, y: number, r: number, start: number, end: number) {
    this.#arc = [x, y, r, start, end];
  }
  rect(x: number, y: number, w: number, h: number) { this.#rect = [x, y, w, h, 0] }
  roundRect(x: number, y: number, w: number, h: number, r: number) { this.#rect = [x, y, w, h, r] }
  clip() {
    const rect = this.#rect!;
    this.clipBox = [Math.round(rect[0] * this.a + this.e), Math.round(rect[1] * this.d + this.f),
      Math.round(rect[2] * this.a), Math.round(rect[3] * this.d)];
  }
  fill() {
    const color = rgba(this.fillStyle as string);
    const pad = 1 / this.#scale;
    if (this.#arc) {
      const a = this.#arc, r = a[2];
      this.#batch.quad(this, a[0] - r, a[1] - r, r * 2, r * 2, Brush.Box, color, { radius: r, pad });
    } else if (this.#rect) {
      const rect = this.#rect;
      this.#batch.quad(this, rect[0], rect[1], rect[2], rect[3], Brush.Box, color, { radius: rect[4], pad });
    }
  }

  fan(source: CanvasImageSource | undefined, width: number, anchor: number, contact: number, x: number, near: number, spread: number, step: number) {
    const head = [x - near, x + near], tail = [Math.max(0, x - spread), Math.min(width, x + spread)];
    this.#batch.quad(this, 0, Math.min(anchor, contact), width, Math.abs(contact - anchor),
      Brush.Fan, white, {
        radius: source ? step : -step, params: anchor < contact ? head.concat(tail) : tail.concat(head),
        texture: source && this.#textures.sprite(source, true),
      });
  }

  holdRing(source: CanvasImageSource, x: number, y: number, size: number, filled: number, visible: number, color: string) {
    const [r, g, b] = rgba(color);
    this.#batch.quad(this, x - size / 2, y - size / 2, size, size, Brush.HoldRing, white,
      { radius: visible, params: [r, g, b, filled], texture: this.#textures.sprite(source) });
  }

  patternedMask(mask: CanvasImageSource, fill: CanvasPattern, x: number, y: number, w: number, h: number) {
    if (fill instanceof Tile)
      this.#batch.quad(this, x, y, w, h, Brush.Stripes, white, {
        params: fill.uv(x, y, w, h), texture: this.#textures.sprite(mask), mask: this.#textures.sprite(fill.source, true),
      });
  }
  moveTo(x: number, y: number) { this.#segments.push(x, y) }
  lineTo(x: number, y: number) { this.#segments.push(x, y) }
  setLineDash(dash: number[]) { this.dash = dash }

  stroke() {
    const color = rgba(this.strokeStyle as string);
    const size = this.lineWidth, half = size / 2, pad = 1 / this.#scale;
    if (this.#arc) {
      const a = this.#arc, r = a[2], outer = r + half;
      if (a[4] > a[3]) this.#batch.quad(this, a[0] - outer, a[1] - outer, 2 * outer, 2 * outer,
        Brush.Arc, color, { radius: r, params: [half, a[3], a[4] - a[3], 0], pad });
      return;
    }

    const path = this.#segments;
    const cap = this.lineCap === "round" ? half : 0;
    const { a, b, c, d, e, f } = this;
    for (let i = 0; i < path.length; i += 4) {
      const x = path[i]!, y = path[i + 1]!;
      const dx = path[i + 2]! - x, dy = path[i + 3]! - y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      this.translate(x, y);
      this.rotate(Math.atan2(dy, dx));
      if (this.dash.length) {
        this.#batch.quad(this, 0, -half, length, size, Brush.Dash, color, {
          radius: cap, params: [this.dash[0]!, this.dash[1]!, this.lineDashOffset, 0], pad: pad + cap,
        });
      } else {
        this.#batch.quad(this, -cap, -half, length + 2 * cap, size, Brush.Box, color, { radius: cap, pad });
      }
      this.a = a; this.b = b; this.c = c; this.d = d; this.e = e; this.f = f;
    }
  }

  flush() {
    this.#batch.flush();
    this.#textures.trim();
  }
}
