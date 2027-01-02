// One vertex stream for the entire stage. Adjacent quads may share a draw,
// but never reorder translucent sprites, rail lights or the HUD.
const vertex = `#version 300 es
layout(location=0) in vec4 positionUV;
layout(location=1) in vec4 tint;
layout(location=2) in vec4 shape;
layout(location=3) in vec4 params;
uniform vec2 viewport;
out vec2 uv;
flat out vec4 color;
flat out vec4 box;
flat out vec4 data;
void main() {
  gl_Position = vec4(positionUV.xy / viewport * vec2(2.,-2.) + vec2(-1.,1.), 0., 1.);
  uv = positionUV.zw;
  color = tint;
  box = shape;
  data = params;
}`;

const fragment = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform sampler2D stripes;
in vec2 uv;
flat in vec4 color;
flat in vec4 box;
flat in vec4 data;
out vec4 pixel;

float coverage(float d) {
  return clamp(.5 - d / max(.0001, length(vec2(dFdx(d),dFdy(d)))), 0., 1.);
}
float rounded(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return min(max(q.x,q.y),0.) + length(max(q,0.)) - r;
}
void main() {
  int mode = int(box.z);
  vec2 p = (uv - .5) * box.xy;
  vec2 halfSize = box.xy * .5;
  float r = box.w;
  pixel = color;
  if (mode == 0) {
    pixel *= texture(image, uv * data.xy + data.zw);
  } else if (mode == 1) {
    pixel *= coverage(rounded(p,halfSize,r));
  } else if (mode == 2) {
    float d = abs(length(p) - r) - data.x;
    if (data.z < 6.28318) {
      // Clip a clockwise arc with the two radial half planes.
      float a = data.y, b = a + data.z;
      float s = dot(p,vec2(sin(a),-cos(a)));
      float e = dot(p,vec2(-sin(b),cos(b)));
      d = max(d, data.z <= 3.141593 ? max(s,e) : min(s,e));
    }
    pixel *= coverage(d);
  } else if (mode == 3 || mode == 4) {
    float t = mode == 3 ? dot(uv,data.xy) + data.z : length(uv * data.xy + data.zw);
    pixel *= texture(image,vec2(t,.5));
  } else if (mode == 5) {
    // Hold fan. Both edges interpolate between the anchor and scan line.
    vec2 edges = mix(data.xy,data.zw,uv.y);
    float x = uv.x * box.x;
    float mask = coverage(max(edges.x-x,x-edges.y));
    if (r > 0.) {
      pixel *= mask * texture(image,uv * box.xy / r);
    } else {
      float phase = x + uv.y * box.y;
      float stripe = abs(mod(phase - .5*r,-r) + .5*r) + .185*r*sqrt(2.);
      pixel *= mask * coverage(stripe);
    }
  } else if (mode == 6) {
    float stepSize = data.x + data.y;
    float x = uv.x * box.x;
    float center = floor((x + data.z + .5*data.y) / stepSize) * stepSize - data.z;
    float left = max(0.,center), right = min(box.x,center+data.x);
    float d = rounded(vec2(x - .5*(left+right),p.y),vec2(.5*(right-left)+r,halfSize.y),r);
    pixel *= coverage(d) * float(right > left);
  } else if (mode == 7) {
    pixel *= texture(image,uv).a * texture(stripes,uv * data.xy + data.zw);
  } else {
    // Hold_Ring provides both edges of the ring. The shader only reveals
    // the completed angle and colours the moving white tip.
    float angle = mod(atan(p.x, -p.y) + 6.283185, 6.283185);
    float arc = coverage((angle - r) * length(p));
    vec3 ink = mix(data.rgb,vec3(1.),step(data.w,angle));
    pixel *= texture(image,uv).a * arc * vec4(ink,1.);
  }
}`;

function program(gl: WebGL2RenderingContext) {
  const result = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(result, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(result);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
    const errors = gl.getAttachedShaders(result)?.map(s => gl.getShaderInfoLog(s));
    throw new Error([gl.getProgramInfoLog(result), ...errors ?? []].join("\n"));
  }
  return result;
}

export type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number };
export type Color = [number, number, number, number];
export const white: Color = [1, 1, 1, 1];
export const enum Brush { Image, Box, Arc, Linear, Radial, Fan, Dash, Stripes, HoldRing }
type QuadOptions = {
  radius?: number;
  params?: number[];
  texture?: WebGLTexture;
  mask?: WebGLTexture;
  pad?: number;
};
const identityUV = [1, 1, 0, 0];
type Run = {
  image: WebGLTexture;
  mask?: WebGLTexture;
  blend: GlobalCompositeOperation;
  clip?: number[];
  end: number;
};
const stride = 16;
const corners = [0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1];

export class Batch {
  private vertices = new Float32Array(256 * 6 * stride);
  private used = 0;
  private runs: Run[] = [];
  private viewport: WebGLUniformLocation;
  private blank: WebGLTexture;
  private capacity = 0;

  constructor(private gl: WebGL2RenderingContext) {
    const shaders = program(gl);
    gl.useProgram(shaders);
    this.viewport = gl.getUniformLocation(shaders, "viewport")!;
    gl.uniform1i(gl.getUniformLocation(shaders, "stripes"), 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride * 4, i * 16);
    }
    gl.enable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.blank = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.blank);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4).fill(255));
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blank);
    gl.activeTexture(gl.TEXTURE0);
  }

  quad(
    state: Matrix & { globalAlpha: number; globalCompositeOperation: GlobalCompositeOperation; clipBox?: number[] },
    x: number, y: number, w: number, h: number, brush: Brush, color: Color,
    { radius = 0, params = identityUV, texture, mask, pad = 0 }: QuadOptions = {},
  ) {
    if (!w || !h || !state.globalAlpha) return;
    const blend = state.globalCompositeOperation, clip = state.clipBox;
    const image = texture ?? this.blank;
    const last = this.runs.at(-1);
    const end = this.used / stride + 6;
    if (last && last.image === image && last.blend === blend && last.mask === mask && last.clip === clip)
      last.end = end;
    else this.runs.push({ image, blend, mask, clip, end });

    if (this.used + 6 * stride > this.vertices.length) {
      const next = new Float32Array(this.vertices.length * 2);
      next.set(this.vertices);
      this.vertices = next;
    }
    const { a, b, c, d, e, f } = state;
    const alpha = state.globalAlpha * color[3];
    const v = this.vertices;
    let i = this.used;
    for (let j = 0; j < corners.length; j += 2) {
      const dx = corners[j] ? w + pad : -pad, dy = corners[j + 1] ? h + pad : -pad;
      v[i++] = a * (x + dx) + c * (y + dy) + e;
      v[i++] = b * (x + dx) + d * (y + dy) + f;
      v[i++] = dx / w;
      v[i++] = dy / h;
      v[i++] = color[0] * alpha;
      v[i++] = color[1] * alpha;
      v[i++] = color[2] * alpha;
      v[i++] = alpha;
      v[i++] = w;
      v[i++] = h;
      v[i++] = brush;
      v[i++] = radius;
      v[i++] = params[0]!;
      v[i++] = params[1]!;
      v[i++] = params[2]!;
      v[i++] = params[3]!;
    }
    this.used = i;
  }

  flush() {
    const gl = this.gl;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    gl.viewport(0, 0, w, h);
    gl.uniform2f(this.viewport, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.capacity < this.vertices.byteLength) {
      this.capacity = this.vertices.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, this.capacity, gl.DYNAMIC_DRAW);
    }
    if (this.used) gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vertices, 0, this.used);
    let start = 0;
    for (const { image, mask, blend, clip, end } of this.runs) {
      if (mask) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, mask);
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.blendFunc(gl.ONE, blend === "lighter" ? gl.ONE :
        blend === "screen" ? gl.ONE_MINUS_SRC_COLOR : gl.ONE_MINUS_SRC_ALPHA);
      if (clip) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(clip[0]!, h - clip[1]! - clip[3]!, clip[2]!, clip[3]!);
      }
      gl.drawArrays(gl.TRIANGLES, start, end - start);
      if (clip) gl.disable(gl.SCISSOR_TEST);
      start = end;
    }
    this.used = this.runs.length = 0;
  }
}
