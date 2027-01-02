// The stage uses immutable decoded animation frames. Only gradients and
// individual text masks need a small scratch canvas for browser typography.
type Key = CanvasImageSource | string;
type Entry = { texture: WebGLTexture; width: number; height: number; bytes: number; advance: number };
type TextStyle = {
  font: string;
  letterSpacing: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  shadowBlur: number;
  shadowColor: string;
};

export class Ramp implements CanvasGradient {
  stops: [number, string][] = [];
  constructor(readonly x: number, readonly y: number, readonly dx: number, readonly dy: number, readonly radial: boolean) {}
  addColorStop(offset: number, color: string) {
    this.stops.push([offset, color]);
  }
}

export class Tile implements CanvasPattern {
  private transform = new DOMMatrix();
  constructor(readonly source: CanvasImageSource) {}

  setTransform(matrix?: DOMMatrix2DInit) {
    this.transform = DOMMatrix.fromMatrix(matrix);
  }

  uv(x: number, y: number, w: number, h: number) {
    const { a, d, e, f } = this.transform;
    const source = this.source as TexImageSource & { width: number; height: number };
    const sx = a * source.width, sy = d * source.height;
    return [w / sx, h / sy, (x - e) / sx, (y - f) / sy];
  }
}

export class Textures {
  private cache = new Map<Key, Entry>();
  private bytes = 0;
  private pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;

  constructor(private gl: WebGL2RenderingContext) {}

  private find(key: Key) {
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
    }
    return hit;
  }

  private upload(key: Key, source: CanvasImageSource, repeat = false, mipmap = false) {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
    const { width, height } = source as HTMLCanvasElement;
    const bytes = width * height * 4 * (mipmap ? 4 / 3 : 1);
    const entry = { texture, width, height, bytes, advance: 0 };
    this.bytes += bytes;
    this.cache.set(key, entry);
    return entry;
  }

  // Run after submission so eviction cannot invalidate a queued quad.
  trim() {
    for (const [key, entry] of this.cache) {
      if (this.bytes <= 192 * 1024 * 1024 && this.cache.size <= 1024) break;
      this.cache.delete(key);
      this.gl.deleteTexture(entry.texture);
      this.bytes -= entry.bytes;
    }
  }

  sprite(source: CanvasImageSource, repeat = false) {
    return (this.find(source) ?? this.upload(source, source, repeat, true)).texture;
  }

  ramp(ramp: Ramp) {
    const key = "r:" + ramp.stops.join("|");
    const hit = this.find(key);
    if (hit) return hit.texture;
    const ctx = this.pen;
    ctx.canvas.width = 1024;
    ctx.canvas.height = 1;
    const gradient = ctx.createLinearGradient(0, 0, 1024, 0);
    for (const [offset, color] of ramp.stops) gradient.addColorStop(offset, color);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1024, 1);
    return this.upload(key, ctx.canvas).texture;
  }

  measure(style: TextStyle, text: string) {
    const ctx = this.pen;
    ctx.font = style.font;
    ctx.letterSpacing = style.letterSpacing;
    ctx.textAlign = style.textAlign;
    ctx.textBaseline = style.textBaseline;
    return ctx.measureText(text);
  }

  label(style: TextStyle, text: string, maxWidth: number | undefined, scale: number) {
    const { font, letterSpacing, textAlign, textBaseline, shadowBlur, shadowColor } = style;
    const key = ["t", font, letterSpacing, textAlign, textBaseline, shadowBlur, shadowColor, maxWidth, scale, text].join("|");
    const hit = this.find(key);
    if (hit) return hit;
    const ctx = this.pen;
    const metrics = this.measure(style, text);
    const width = Math.min(metrics.width, maxWidth ?? Infinity);
    const pad = Math.ceil((parseFloat(font.match(/[.\d]+(?=px)/)?.[0] ?? "12") * 0.3 + shadowBlur * 2 + 2) * scale);
    const ascent = Math.max(Math.abs(metrics.actualBoundingBoxAscent), Math.abs(metrics.actualBoundingBoxDescent));
    ctx.canvas.width = Math.ceil(width * scale) + 2 * pad;
    ctx.canvas.height = 2 * (Math.ceil(ascent * scale) + pad);
    ctx.scale(scale, scale);
    ctx.font = font;
    ctx.letterSpacing = letterSpacing;
    ctx.textBaseline = textBaseline;
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.shadowBlur = shadowBlur;
    ctx.shadowColor = shadowColor;
    ctx.fillText(text, ctx.canvas.width / (2 * scale), ctx.canvas.height / (2 * scale), maxWidth);
    const entry = this.upload(key, ctx.canvas);
    entry.advance = width;
    return entry;
  }
}
