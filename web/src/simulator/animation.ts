import type { StageContext } from "./gpu";
import type { Catalog } from "./score.ts";

export type AnimationClip = {
  duration: number;
  loop: boolean;
  frames: [time: number, id: number | null][];
};

export type Frame = {
  source: CanvasImageSource;
  alternate?: CanvasImageSource;
  tapChain?: { up: CanvasImageSource; down: CanvasImageSource };
  width: number;
  height: number;
  x: number;
  y: number;
};

export type Sprites = {
  clips: Record<string, AnimationClip>;
  images: Map<number, Frame>;
  tail: number;
};

export const emptySprites: Sprites = {
  clips: {},
  images: new Map(),
  tail: 0.32,
};
// A ClickDrag starts with the unrotated tap animation. The moving head
// and the small track nodes are separate from that entrance sprite.
export const noteClips = ["click", "hold", "long", "drag", "child", "flick", "click", "child", "click", "child"] as const;
export const isClickDrag = (type: number) => type === 6 || type === 7;

// flick_enter stops at 00028. The complete all_enter track closes the
// chevrons through 00039, then switches to the contact box and white flash.
// Keep those last two frames on the hit clock, even on a very slow page.
export function flickPhases(clip?: AnimationClip, strip?: number[]) {
  let frames = clip?.frames;
  if (frames?.length !== 42) {
    // Older libraries have the short binding plus a complete sorted strip.
    // The first seven keys last two ticks each, the remainder one at 30 Hz.
    if (strip?.length !== 42) return;
    frames = strip.map((id, i) => [(i + Math.min(i, 7)) / 30, id]);
  }
  const contact = frames[40]![0];
  const duration = clip?.frames.length === 42 ? clip.duration : 49 / 30;
  return {
    flick: { frames: frames.slice(0, 40), duration: contact, loop: false },
    flickContact: {
      frames: frames.slice(40).map(([time, id]): [number, number | null] => [time - contact, id]),
      duration: duration - contact,
      loop: false,
    },
  };
}

export function dragRotation(dx: number, dy: number) {
  // The tip in the unrotated atlas points up and right (−45° in canvas space).
  return Math.atan2(dy, dx) + Math.PI / 4;
}

// The white tick is centered four pixels into the 21 px high rail cell.
export function holdTileOffset(end: number, top: number, pitch: number) {
  return ((end - top) % pitch) - pitch * 4 / 21;
}

const banks = new WeakMap<Catalog, Promise<Sprites>>();
const fallbackLoops = new Set([
  "holdButton",
  "longButton",
  "holdBackLoop",
  "longBackLoop",
  "fire",
  "longFire",
]);

// Full textures have a fixed origin. Old indexes may point to cropped
// sprites of varying sizes instead, without the offsets from their atlas.
export function judgmentFrames(files: { id: number; path: string }[], fallback: number[] = []) {
  const full = new Map<number, number>();
  for (const { id, path } of files) {
    const match = /^03 .*[/\\]PERFECT_Gold_top_(\d{5})_\w+_500x500\.png$/i.exec(path);
    if (match) full.set(Number(match[1]), id);
  }
  if (full.size < 13 || full.size < fallback.length) return fallback;
  return [...full.keys()].sort((a, b) => a - b).map(n => full.get(n)!);
}

// DragChild_in frames 40/42/44 alternate dark and bright. Keep the
// entrance and settle on the authored idle pose for the two linked nodes.
export function nodeAge(type: number, elapsed: number) {
  return (type === 4 || type === 7) && elapsed >= 40 / 30 - 1e-6 ? Infinity : elapsed;
}

export function frameId(
  clip: AnimationClip,
  elapsed: number,
  repeat = clip.loop,
) {
  const time =
    repeat && Number.isFinite(elapsed) && clip.duration > 0
      ? Math.max(0, elapsed) % clip.duration
      : Math.max(0, elapsed);
  let lo = 0;
  let hi = clip.frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (clip.frames[mid]![0] <= time + 1e-7) lo = mid + 1;
    else hi = mid;
  }
  return clip.frames[lo - 1]?.[1];
}

// Cache the page-direction palette at decode time. Keep alpha, white rims
// and dark centers intact; only the chromatic part of the artwork changes.
type Palette = "light" | "tap" | "press" | "coral" | "violet" | "indigo" | "sky" | "mint" | "flick";

function material(image: HTMLImageElement, width: number, height: number, mode: Palette) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return image;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    if (mode === "tap") {
      const cyan = Math.max(0, Math.min(g, b) - r);
      data[i + 1] = g + cyan * 0.35;
      data[i + 2] = b - cyan * 0.31;
      continue;
    }
    if (mode === "flick") {
      const green = Math.max(0, g - r);
      data[i] = r - 0.38 * green;
      data[i + 1] = g - 0.04 * green;
      data[i + 2] = b + 0.68 * green;
      continue;
    }
    if (mode === "press" || mode === "coral") {
      const red = Math.max(0, r - Math.max(g, b));
      data[i + 2] = b + (mode === "press" ? 0.79 : -0.40) * red;
      continue;
    }
    if (mode !== "light") {
      const chroma = Math.max(0, b - g);
      if (mode === "sky" || mode === "mint") {
        data[i] = r - 0.36 * chroma;
        data[i + 1] = g + (mode === "sky" ? 0.77 : 1.04) * chroma;
        data[i + 2] = b - (mode === "sky" ? 0 : 0.20) * chroma;
      } else {
        data[i] = r + (mode === "violet" ? 0.27 : -0.39) * chroma;
        data[i + 1] = g - (mode === "violet" ? 0.13 : 0.03) * chroma;
      }
      continue;
    }
    const peak = Math.max(r, g, b);
    // Keep the premultiplied light and let the cover show through black.
    data[i + 3] = data[i + 3]! * (peak / 255);
    if (peak === 0) continue;
    const gain = 255 / peak;
    data[i] = data[i]! * gain;
    data[i + 1] = data[i + 1]! * gain;
    data[i + 2] = data[i + 2]! * gain;
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

// Hold_Boom_00057 contains the stationary button backing. The recorded
// release clears the button before the sparks, keeping the next key's time.
export function holdReleaseClip(clip: AnimationClip, backing?: number) {
  if (backing == null || clip.frames.length < 2 || clip.frames[0]?.[1] !== backing) return clip;
  return { ...clip, frames: clip.frames.slice(1) };
}

async function load(catalog: Catalog): Promise<Sprites> {
  const clips = { ...catalog.clips };
  for (const [key, ids] of Object.entries(catalog.frames)) {
    if (clips[key] || !ids.length) continue;
    const fps = key === "perfect" ? 60 : 30;
    clips[key] = {
      duration: ids.length / fps,
      loop: fallbackLoops.has(key),
      frames: ids.map((id, i) => [i / fps, id]),
    };
  }
  // Previously built libraries may still list the black vanish overlay.
  delete clips.holdVanish;
  if (clips.holdBloom) clips.holdBloom = holdReleaseClip(clips.holdBloom, catalog.frames.holdBloom?.[0]);
  // Decode one copy per sprite, on a bounded queue so playback can start while
  // the local atlas finishes loading. Keep the original size and pivot for layout.
  const ids = Array.from(
    new Set(
      Object.values(clips).flatMap((c) =>
        c.frames.flatMap(([, id]) => (id == null ? [] : [id])),
      ),
    ),
  );
  const images = new Map<number, Frame>();
  const idsFor = (...keys: string[]) => new Set(keys.flatMap(key => clips[key]?.frames.map(([, id]) => id) ?? []));
  const lights = idsFor("dragLight", "dragFlash", "goldJudgment");
  const taps = idsFor("click", "clickIdle");
  const holds = idsFor("hold", "holdIdle", "holdButton");
  const chains = idsFor("drag", "child");
  const tapNodes = idsFor("child");
  const flicks = idsFor("flick", "flickContact", "flickBloom");
  let next = 0;
  async function decodeQueue() {
    while (next < ids.length) {
      const id = ids[next++]!;
      const image = new Image();
      image.src = "/library-data/file/" + id;
      try {
        await image.decode();
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        if (!width || !height) continue;
        const pivot = catalog.pivots?.[String(id)];
        let source: CanvasImageSource = image;
        const scale = Math.min(1, (lights.has(id) ? 500 : 360) / Math.max(width, height));
        const rasterWidth = Math.max(1, Math.round(width * scale));
        const rasterHeight = Math.max(1, Math.round(height * scale));
        if (lights.has(id)) {
          source = material(image, rasterWidth, rasterHeight, "light");
        } else if (!chains.has(id) && !holds.has(id) && typeof createImageBitmap === "function") {
          try {
            source = await createImageBitmap(image, {
              resizeWidth: rasterWidth,
              resizeHeight: rasterHeight,
              resizeQuality: "high",
              premultiplyAlpha: "premultiply",
            });
          } catch {
            /* The decoded image works as a fallback. */
          }
        }
        const paint = (palette: Palette) => material(image, rasterWidth, rasterHeight, palette);
        const alternate = taps.has(id) ? paint("tap") : holds.has(id) ? paint("press")
          : chains.has(id) ? paint("indigo") : flicks.has(id) ? paint("flick") : undefined;
        images.set(id, {
          source: chains.has(id) ? paint("violet") : holds.has(id) ? paint("coral") : source,
          alternate,
          tapChain: tapNodes.has(id) ? { up: paint("mint"), down: paint("sky") } : undefined,
          width,
          height,
          x:
            pivot && Math.abs(pivot[0] - width / 2) <= width / 2
              ? pivot[0]
              : width / 2,
          y:
            pivot && Math.abs(pivot[1] - height / 2) <= height / 2
              ? height - pivot[1]
              : height / 2,
        });
      } catch {
        /* The renderer can display the note without this frame. */
      }
    }
  }
  await Promise.all(Array.from({ length: 10 }, decodeQueue));
  const tail = Math.max(
    0.32,
    ...Object.entries(clips)
      .filter(([key]) => /bloom$/i.test(key))
      .map(([, clip]) => clip.duration),
  );
  return { clips, images, tail };
}

const tiles = new WeakMap<StageContext, WeakMap<Frame, CanvasPattern>>();

export function tileFrame(
  ctx: StageContext,
  frame: Frame,
  [x, y, width, height]: [number, number, number, number],
  scale: number,
  [shiftX, shiftY] = [0, 0],
  scaleY = scale,
) {
  if (width <= 0 || height <= 0 || scale <= 0) return;
  let patterns = tiles.get(ctx);
  if (!patterns) {
    patterns = new WeakMap();
    tiles.set(ctx, patterns);
  }
  let pattern = patterns.get(frame);
  if (!pattern) {
    const repeated = ctx.createPattern(frame.source, "repeat");
    if (!repeated) return;
    pattern = repeated;
    patterns.set(frame, repeated);
  }
  const source = frame.source;
  const widthPx = "width" in source && typeof source.width === "number" ? source.width : frame.width;
  const heightPx = "height" in source && typeof source.height === "number" ? source.height : frame.height;
  pattern.setTransform(new DOMMatrix([scale * frame.width / widthPx, 0, 0, scaleY * frame.height / heightPx, shiftX, shiftY]));
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function loadFrames(catalog: Catalog) {
  let result = banks.get(catalog);
  if (!result) {
    result = load(catalog);
    banks.set(catalog, result);
  }
  return result;
}
