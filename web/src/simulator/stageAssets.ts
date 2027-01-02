import type { Frame, Sprites } from "./animation.ts";

// The asset index is regenerated for each library. Match the texture name
// and bundle when ambiguous, never a machine-specific numbered file URL.
const artwork = {
  dragTile: /^drag_line_(?:01dd2eb4\w*|[a-f0-9]{8}_16x16)\.png$/i,
  fanTile: /^Hold_Triangle_/i,
  ring: /^Hold_Ring_/i,
  spectrum: /^audio_spectrum_circle_/i,
  boundary: /^boundaryLine_/i,
  comboLabel: /^combo_(?:sharedassets5_)?-?\d+\.png$/i,
  comboAtlas: /^comboFX_/i,
  comboPattern: /^PatternMap_/i,
  progress: /^progress_bar_/i,
  play: /^pause_btn_icon_play_/i,
  pause: /^button_pause_idle_single_/i,
};
type Key = keyof typeof artwork;
type Ids = Partial<Record<Key, number>>;
export type StageArt = Partial<Record<Key, Frame>> & {
  pauseUrl?: string;
  playUrl?: string;
};

export function stageAssetIds(files: { id: number; path: string }[]) {
  const result: Ids = {};
  const keys = Object.keys(artwork) as Key[];
  for (const { id, path } of files) {
    if (!/^(03 |12 )/.test(path) || !/\.png$/i.test(path)) continue;
    const file = path.split(/[\\/]/).pop()!;
    for (const key of keys) {
      if (result[key] === undefined && artwork[key].test(file)) result[key] = id;
    }
  }
  return result;
}

export function stageArt(ids: Ids, sprites: Sprites) {
  const art: StageArt = {};
  for (const key of Object.keys(ids) as Key[]) {
    const id = ids[key]!;
    const frame = sprites.images.get(id);
    if (!frame) continue;
    art[key] = frame;
    if (key === "pause" || key === "play") art[key === "pause" ? "pauseUrl" : "playUrl"] = "/library-data/file/" + id;
  }
  return art;
}

// CharacterRects of the local comboFX bitmap font, in its 302 x 365
// design space. Unity UV origins are at the bottom of the texture.
const digits = [
  [153, 120, 74, 122], [153, 1, 65, 118], [77, 9, 75, 120], [0, 4, 76, 122],
  [0, 248, 82, 117], [0, 127, 76, 120], [228, 242, 73, 123], [77, 130, 75, 117],
  [153, 243, 74, 122], [228, 119, 73, 122],
] as const;
const masks = new WeakMap<Frame, { text: string; canvas: HTMLCanvasElement }>();

export function comboMask(atlas: Frame, text: string) {
  const last = masks.get(atlas);
  if (last?.text === text) return last.canvas;
  const canvas = document.createElement("canvas");
  const glyphs = Array.from(text, value => digits[Number(value)]!);
  const gap = 22;
  canvas.width = glyphs.reduce((width, glyph) => width + glyph[2] + gap, -gap);
  canvas.height = 123;
  const pen = canvas.getContext("2d")!;
  const sx = atlas.width / 302, sy = atlas.height / 365;
  let left = 0;
  for (const [x, y, w, h] of glyphs) {
    pen.drawImage(atlas.source, x * sx, (365 - y - h) * sy, w * sx, h * sy, left, 123 - h, w, h);
    left += w + gap;
  }
  masks.set(atlas, { text, canvas });
  return canvas;
}

// A colour applied to a recovered alpha mask, shared by both renderers.
const tinted = new WeakMap<Frame, Map<string, HTMLCanvasElement>>();
export function tint(frame: Frame, color: string) {
  let bank = tinted.get(frame);
  if (!bank) tinted.set(frame, bank = new Map());
  const hit = bank.get(color);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(frame.source, 0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  bank.set(color, canvas);
  return canvas;
}
