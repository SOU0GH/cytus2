import { WebGLStage, type StageContext } from "./gpu";
import { comboMask, tint, type StageArt } from "./stageAssets";
import type { Layer, Scene } from "./performance";
import { clamp, type Score } from "./score";
import type { LayerTuning, UiLayers } from "./uiLayers";

export type StageInfo = {
  title: string;
  character?: string;
  pack: string;
  difficulty: string;
  chaosLabel: string;
  level: string;
  duration: number;
  mediaTime: number;
  cover: boolean;
  layers: UiLayers;
  spectrum?: Spectrum;
};

export type Spectrum = readonly [left: number[], right: number[]];

function bandLevels(bins: Uint8Array) {
  return bandEdges.slice(1).map((last, band) => {
    const first = bandEdges[band]!;
    let energy = 0;
    for (let k = first; k < last; k++) energy += bins[k]! ** 2;
    return clamp((Math.sqrt(energy / (last - first)) / 255 - 0.17) / 0.83);
  });
}

// Keep the original audio output independent of the visualiser. A captured
// clone is only inspected, never routed back to the device.
export function spectrumFor(audio: HTMLAudioElement) {
  const media = audio as HTMLAudioElement & {
    captureStream?: () => MediaStream;
  };
  if (!media.captureStream || typeof AudioContext === "undefined") return;
  const ctx = new AudioContext();
  const splitter = ctx.createChannelSplitter(2);
  const analysers = [ctx.createAnalyser(), ctx.createAnalyser()] as const;
  const levels = analysers.map((analyser, channel) => {
    analyser.fftSize = 512;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -16;
    analyser.smoothingTimeConstant = 0.72;
    splitter.connect(analyser, channel);
    return new Uint8Array(analyser.frequencyBinCount);
  });
  // Only retain the eight display levels per side. Seeking within the last
  // minute can show the corresponding meter even when the audio is paused.
  const recent = new Map<number, Spectrum>();
  let node: MediaStreamAudioSourceNode | undefined;
  let stream: MediaStream | undefined;
  function connect() {
    if (!stream?.getAudioTracks().length || node) return;
    node = ctx.createMediaStreamSource(stream);
    node.connect(splitter);
  }
  function start() {
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    if (stream) return;
    try {
      stream = media.captureStream!();
      stream.addEventListener("addtrack", connect);
      connect();
    } catch {
      /* Audio can still play when capture is unavailable. */
    }
  }
  audio.addEventListener("playing", start);
  if (!audio.paused) start();
  return {
    read(time: number, moving: boolean) {
      const slot = Math.round(time * 24);
      if (!moving) return recent.get(slot) ?? recent.get(slot - 1) ?? recent.get(slot + 1);
      if (!node) return;
      const left = levels[0]!, right = levels[1]!;
      analysers[0].getByteFrequencyData(left);
      analysers[1].getByteFrequencyData(right);
      const mono = stream?.getAudioTracks()[0]?.getSettings().channelCount === 1;
      const a = bandLevels(left);
      const current: Spectrum = [a, mono ? a : bandLevels(right)];
      if (recent.size >= 1440 && !recent.has(slot)) recent.delete(recent.keys().next().value!);
      recent.set(slot, current);
      return current;
    },
    close() {
      audio.removeEventListener("playing", start);
      stream?.removeEventListener("addtrack", connect);
      node?.disconnect();
      stream?.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

const mono = '"Rajdhani", "Bahnschrift", "Arial Narrow", "Segoe UI", sans-serif';
const bandEdges = [1, 3, 6, 10, 17, 30, 55, 105, 146];
const difficultyColor: Record<string, string> = {
  Easy: "#70dfbf",
  Hard: "#ffba74",
  Chaos: "#ed51ea",
  Glitch: "#ff819f",
  Crash: "#ff819f",
  Dream: "#83beff",
  Drop: "#83beff",
};

function perfectScore(completed: number, total: number) {
  if (completed === total) return 1_000_000;
  if (completed <= 0) return 0;
  const judgments = 900_000 * completed * (total - 1);
  const combo = 100_000 * completed * (completed - 1);
  return Math.floor((judgments + combo) / (total * (total - 1)));
}

function drawSpectrum(
  ctx: StageContext,
  center: number,
  y: number,
  gap: number,
  width: number,
  layer: Layer,
  design: LayerTuning["spectrum"],
  height: number,
  bands?: Spectrum,
  dot?: StageArt["spectrum"],
) {
  if (layer.alpha <= 0 || layer.reveal <= 0) return;
  const rows = Math.min(design.rows, bandEdges.length - 1);
  const spacing = Math.max(2, design.spacing * height / 650);
  const thickness = Math.max(0.95, design.thickness * height / 780);
  const step = Math.max(3, width / 9);
  for (const [channel, side] of [-1, 1].entries()) {
    const bins = bands?.[channel];
    const start = center + side * gap;
    ctx.save();
    ctx.fillStyle = "#f3f8fc";
    for (let i = 0; i < rows; i++) {
      const band = rows - 1 - i;
      const level = bins?.[band] ?? 0;
      const reach = (step * 0.82 + (width - step * 0.82) * level ** 1.62) * layer.reveal;
      const row = y + (i - (rows - 1) / 2) * spacing;
      for (let d = 0; d < reach; d += step) {
        const leading = clamp((reach - d) / step);
        ctx.globalAlpha = layer.alpha * (0.43 + level * 0.51) * leading;
        const left = start + side * d - thickness / 2;
        if (dot) ctx.drawImage(dot.source, left, row - thickness / 2, thickness * dot.width / dot.height, thickness);
        else ctx.fillRect(left, row - thickness / 2, thickness * 1.26, thickness);
      }
    }
    ctx.restore();
  }
}

const stripes = new WeakMap<HTMLCanvasElement, WeakMap<StageContext, CanvasPattern>>();
const nativeMasks = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

export function drawComboTrail(ctx: StageContext, w: number, h: number, age: number, count: number, opacity: number, art: StageArt) {
  if (age < 0 || age >= 0.539 || opacity <= 0) return;
  const unit = Math.min(h, w * 0.56);
  const text = String(count - count % 25);
  const mask = art.comboAtlas && comboMask(art.comboAtlas, text);
  const ink = art.comboPattern && tint(art.comboPattern, "#de5f66");
  let pattern: CanvasPattern | undefined;
  if (ink) {
    let patterns = stripes.get(ink);
    if (!patterns) stripes.set(ink, patterns = new WeakMap());
    pattern = patterns.get(ctx);
    if (!pattern) {
      // The WebGL texture must repeat seamlessly across the slanted UVs.
      const tile = document.createElement("canvas");
      tile.width = tile.height = ink.height;
      const pen = tile.getContext("2d")!;
      pen.transform(1, -1, 0, 1, 0, 0);
      pen.fillStyle = pen.createPattern(ink, "repeat")!;
      pen.fillRect(0, 0, tile.width, tile.height * 2);
      pattern = ctx.createPattern(tile, "repeat") ?? undefined;
      if (pattern) patterns.set(ctx, pattern);
    }
  }
  const s = unit / 650;
  const pitch = s * 0.50;
  const shift = -s * Math.max(0, age - 0.11) * 64;
  pattern?.setTransform(new DOMMatrix([pitch, 0, 0, pitch, 0, shift]));
  ctx.save();
  ctx.translate(w / 2, h * 0.565);
  ctx.font = "600 " + unit * 0.445 + "px " + mono;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = pattern ?? "#de5f66";
  for (const second of [true, false]) {
    const motion = clamp(age / (second ? 0.55 : 0.275));
    const scale = second ? 1 + 0.15 * motion : 1 - (1 - motion) ** 3;
    const fade = second ? 0.25 * (1 - clamp((age - 0.22) / 0.319)) : 1 - clamp((age - 0.275) / 0.198);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.globalAlpha = opacity * fade;
    if (mask && pattern) {
      const height = unit * 0.32;
      const width = Math.min(w * 0.64, height * mask.width / mask.height * 1.12);
      if (ctx instanceof WebGLStage) {
        ctx.patternedMask(mask, pattern, -width / 2, -height / 2, width, height);
      } else {
        let layer = nativeMasks.get(mask);
        if (!layer) {
          layer = document.createElement("canvas");
          layer.width = mask.width;
          layer.height = mask.height;
          nativeMasks.set(mask, layer);
        }
        if (second) {
          const pen = layer.getContext("2d")!;
          pen.save();
          pen.globalCompositeOperation = "copy";
          pen.drawImage(mask, 0, 0);
          pen.globalCompositeOperation = "source-in";
          pen.scale(mask.width / width, mask.height / height);
          pen.fillStyle = pattern;
          pen.translate(width / 2, height / 2);
          pen.fillRect(-width / 2, -height / 2, width, height);
          pen.restore();
        }
        ctx.drawImage(layer, -width / 2, -height / 2, width, height);
      }
    } else ctx.fillText(text, 0, 0, w * 0.64);
    ctx.restore();
  }
  ctx.restore();
}

export function drawHud(
  ctx: StageContext,
  width: number,
  height: number,
  info: StageInfo,
  score: Score,
  time: number,
  pos: ReturnType<Score["position"]>,
  scene: Scene,
  soft: boolean,
) {
  const { layers, hint, age } = scene;
  const unit = Math.min(height, width * 0.58);
  const edge = Math.max(7, width * 0.015);
  const row = Math.max(15, unit * 0.056);
  const footer = height - row;
  const available = width - 2 * edge;
  const center = width * 0.5;
  const digits = pos.completed ? String(pos.completed) : "";
  const size = Math.max(14, unit * 0.077);
  const sinceHit = pos.lastCompletion === undefined ? Infinity : time - pos.lastCompletion;
  const comboMotion = info.layers.tuning.combo;
  const settle = 1 - clamp(Math.max(0, sinceHit) / (comboMotion.period * comboMotion.count));
  const pulse = soft ? 0 : settle ** 2;
  const comboY = size * 0.59;
  const dockY = footer;
  ctx.save();
  ctx.textBaseline = "middle";

  if (layers.progress.alpha > 0 && info.duration > 0) {
    const length = width * layers.progress.reveal;
    const played = length * clamp(info.mediaTime / info.duration);
    const rail = Math.max(1, height / 148);
    ctx.save();
    ctx.globalAlpha = layers.progress.alpha;
    ctx.fillStyle = "#e49fbd55";
    ctx.fillRect(0, 0, length, rail * 0.5);
    const bar = info.layers.art.progress;
    if (bar) {
      ctx.globalAlpha *= 0.59;
      ctx.drawImage(tint(bar, "#ed98be"), 0, 0, played, rail);
      ctx.globalAlpha = layers.progress.alpha;
    } else {
      ctx.fillStyle = "#ed98be96";
      ctx.fillRect(0, 0, played, rail);
    }
    const glow = ctx.createRadialGradient(played, 0, 0, played, 0, rail * 4);
    glow.addColorStop(0, "#ffcfedef");
    glow.addColorStop(0.35, "#ed95c691");
    glow.addColorStop(1, "#ed95c600");
    ctx.fillStyle = glow;
    ctx.fillRect(played - rail * 4, 0, rail * 8, rail * 4);
    ctx.restore();
  }

  if (layers.score.alpha > 0) {
    const scoreY = row * 0.98 - (1 - layers.score.reveal) * row;
    const value = perfectScore(pos.completed, score.notes.length);
    ctx.save();
    ctx.globalAlpha = layers.score.alpha;
    ctx.textAlign = "right";
    ctx.font = "400 " + Math.max(11, size * 0.80) + "px " + mono;
    ctx.letterSpacing = "0.015em";
    ctx.fillStyle = "#e5edf5";
    ctx.fillText(String(value).padStart(7, "0"), width - edge, scoreY, available * 0.23);
    ctx.restore();
  }

  ctx.font = "400 " + size + "px " + mono;
  ctx.letterSpacing = "0.11em";
  const scale = 1 + pulse * (comboMotion.scale - 1) * 0.7;
  const digitWidth = ctx.measureText(digits.padStart(2, "0")).width;
  const gap = Math.max(unit * 0.105, digitWidth * 0.5 + unit * 0.016);
  const wingWidth = Math.max(4, Math.min(unit * 0.16, width * 0.235 - gap));
  const spectrumY = unit * 0.057 - (1 - layers.spectrum.reveal) * row;
  drawSpectrum(
    ctx, center, spectrumY, gap, wingWidth, layers.spectrum, info.layers.tuning.spectrum,
    height, info.spectrum, info.layers.art.spectrum,
  );

  if (layers.combo.alpha > 0) {
    ctx.save();
    ctx.globalAlpha = layers.combo.alpha;
    const centerY = comboY - (1 - layers.combo.reveal) * row;
    ctx.textAlign = "center";
    if (digits) {
      ctx.save();
      ctx.translate(center, centerY);
      ctx.scale(scale, scale);
      ctx.fillStyle = pulse > 0.45 ? "#fbff94" : "#f4fc5f";
      ctx.fillText(digits, 0, 0);
      ctx.restore();
    }
    ctx.font = "400 " + Math.max(7, size * 0.31) + "px " + mono;
    ctx.letterSpacing = "0.33em";
    ctx.fillStyle = "#c0ced7";
    const label = info.layers.art.comboLabel;
    if (label) {
      const h = size * 0.25, w = h * label.width / label.height;
      ctx.drawImage(label.source, center - w / 2, centerY + size * 0.61 - h / 2, w, h);
    } else ctx.fillText("COMBO", center, centerY + size * 0.61);
    ctx.restore();
  }

  ctx.letterSpacing = "0em";
  const iconId = info.layers.sprites.clips["mark/" + info.pack]?.frames[0]?.[1];
  const icon = typeof iconId === "number" ? info.layers.sprites.images.get(iconId) : undefined;
  if (layers.song.alpha > 0) {
    const y = dockY + (1 - layers.song.reveal) * row;
    const square = row * 1.30;
    ctx.save();
    ctx.globalAlpha = layers.song.alpha * 0.37;
    if (icon) ctx.drawImage(icon.source, edge, y - square / 2, square, square);
    ctx.textAlign = "left";
    ctx.font = "400 " + Math.max(10, row * 0.59) + "px " + mono;
    ctx.fillStyle = "#bcc3c8";
    ctx.fillText(icon ? info.title : [info.character, info.title].filter(Boolean).join(" · "),
      edge + (icon ? square + 7 : 0), y, available * 0.34);
    ctx.restore();
  }

  if (layers.difficulty.alpha > 0) {
    const accent = difficultyColor[info.difficulty] ?? "#d5dcef";
    const difficulty = info.difficulty === "Chaos" ? info.chaosLabel : info.difficulty.toUpperCase();
    const label = difficulty + " " + info.level;
    const y = dockY + (1 - layers.difficulty.reveal) * row;
    ctx.save();
    if (icon) {
      const side = unit * 0.52;
      ctx.globalAlpha = layers.difficulty.alpha * 0.045;
      ctx.filter = "brightness(0)";
      ctx.drawImage(icon.source, width - side * 0.74, height - side * 0.80, side, side);
      ctx.filter = "none";
    }
    ctx.globalAlpha = layers.difficulty.alpha * 0.89;
    ctx.font = "500 " + Math.max(10, row * 0.60) + "px " + mono;
    const labelWidth = Math.min(available * 0.3, ctx.measureText(label).width);
    const boxWidth = labelWidth + row * 0.96;
    ctx.fillStyle = info.difficulty === "Chaos" ? "#310334b0" : "#0d0f19b8";
    ctx.fillRect(width - edge - boxWidth, y - row * 0.32, boxWidth, row * 0.70);
    ctx.fillStyle = accent;
    ctx.textAlign = "center";
    ctx.fillText(label, width - edge - boxWidth * 0.5, y + row * 0.05, labelWidth);
    ctx.restore();
  }

  if (hint?.text.trim()) {
    const phase = age / 1.333;
    const flash =
      !soft && !hint.dense && age < 0.33 && Math.floor(age / 0.066) % 2 === 1;
    ctx.globalAlpha = (flash ? 0.45 : 1) * (1 - clamp((phase - 0.89) / 0.06));
    ctx.font = "400 " + Math.max(11, row * 0.68) + "px " + mono;
    const cellWidth = hint.cells ? (available * 0.67) / hint.cells : 0;
    const gap = soft || hint.dense ? 0 : (0.04 + Math.pow(phase, 6) * 0.96) * row;
    const glyphs = hint.pieces.flatMap((piece) =>
      Array.from(piece.text, (glyph) => ({
        glyph,
        color: piece.color,
        width: cellWidth
          ? cellWidth * ("◀▶▲▼".includes(glyph) ? 4 : 1)
          : ctx.measureText(glyph).width + gap,
      })),
    );
    const content = glyphs.reduce((total, item) => total + item.width, 0);
    const fit = Math.min(1, (available * 0.84) / Math.max(1, content));
    ctx.translate(width / 2, footer);
    ctx.scale(fit, 1);
    ctx.textAlign = "center";
    let x = -content / 2;
    for (const item of glyphs) {
      ctx.fillStyle = item.color;
      if (item.glyph !== " ") ctx.fillText(item.glyph, x + item.width / 2, 0);
      x += item.width;
    }
  }
  ctx.restore();
}
