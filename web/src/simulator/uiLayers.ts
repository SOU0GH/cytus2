import { tapSounds } from "./tapSounds";
import { stageArt, stageAssetIds, type StageArt } from "./stageAssets";
import { emptySprites, flickPhases, judgmentFrames, loadFrames, type AnimationClip, type Sprites } from "./animation";
import type { Catalog } from "./score";

type SceneNode = {
  path: string;
  rect?: { position?: number[]; size?: number[] };
  renderer?: { color?: string; size?: number[] };
  sprite?: { asset?: number };
};
type SceneExport = { scenes: Record<string, { nodes: SceneNode[] }> };
type ClipExport = {
  clips: Record<string, { duration: number; loop: boolean; frames?: [number, string, number | null][] }[]>;
};
type Constants = Record<string, Record<string, string>>;

export type LayerTuning = {
  background: { gain: number; headerHeight: number };
  boundary: { opacity: number; cycles: number; reboundDuration: number; reboundScale: number; thickness: number };
  spectrum: { rows: number; spacing: number; thickness: number };
  combo: { period: number; count: number; scale: number };
};
export type UiLayers = {
  tuning: LayerTuning;
  sprites: Sprites;
  art: StageArt;
  sounds: ReturnType<typeof tapSounds>;
};

export const defaultLayers: UiLayers = {
  tuning: {
    background: { gain: 0.5, headerHeight: 110 },
    boundary: { opacity: 0.376, cycles: 0.6, reboundDuration: 0.1, reboundScale: 4, thickness: 6 },
    spectrum: { rows: 8, spacing: 7, thickness: 3 },
    combo: { period: 0.066, count: 3, scale: 1.25 },
  },
  sprites: emptySprites,
  art: {},
  sounds: [],
};

const stageBanks = new WeakMap<Catalog, Promise<UiLayers>>();

async function read<T>(name: string): Promise<T | undefined> {
  try {
    const res = await fetch(name === "index" ? "/library-data/index" : "/library-data/ui/" + name + ".json");
    if (res.ok) return await res.json() as T;
  } catch {
    // Older library builds can still provide the chart index and its frames.
  }
}

function tuning(scene?: SceneExport, constants?: Constants): LayerTuning {
  const nodes = scene?.scenes?.level5?.nodes ?? [];
  const base = defaultLayers.tuning;
  const get = (owner: string, name: string, fallback: number) => {
    const value = Number(constants?.[owner]?.[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const header = nodes.find((node) => node.path.endsWith("/Canvas/HeaderBG"));
  const bg = nodes.find((node) => node.path === "MainView/BG");
  const rgb = bg?.renderer?.color?.match(/^#([0-9a-f]{2})/i);
  const boundary = nodes.find((node) => node.path.endsWith("/BoundaryLines/BoundaryTopLine"));
  const rows = nodes.filter((node) => /\/AudioSpectrum\/Right\/[^/]+Line$/.test(node.path));
  const rowStep = Math.abs((rows[0]?.rect?.position?.[1] ?? 0) - (rows[1]?.rect?.position?.[1] ?? 0));
  return {
    background: {
      gain: rgb ? parseInt(rgb[1]!, 16) / 255 : base.background.gain,
      headerHeight: header?.rect?.size?.[1] ?? base.background.headerHeight,
    },
    boundary: {
      opacity: get("BoundaryLinesView", "LINE_ALPHA", base.boundary.opacity),
      cycles: 60 * get("BoundaryLinesView", "LINE_MOVE_ANIMATION_SPEED", base.boundary.cycles / 60),
      reboundDuration: get("BoundaryLinesView", "LINE_SCALE_TIME", base.boundary.reboundDuration),
      reboundScale: get("BoundaryLinesView", "LINE_MAX_SCALE_Y", base.boundary.reboundScale),
      thickness: boundary?.renderer?.size?.[1] ?? base.boundary.thickness,
    },
    spectrum: {
      rows: rows.length || base.spectrum.rows,
      spacing: rowStep || base.spectrum.spacing,
      thickness: rows[0]?.renderer?.size?.[1] ?? base.spectrum.thickness,
    },
    combo: {
      period: get("Combo", "FLASH_DURATION", base.combo.period),
      count: get("Combo", "FLASH_TIMES", base.combo.count),
      scale: get("Combo", "MAX_SIZE_SCALE", base.combo.scale),
    },
  };
}

function sceneClip(exported: ClipExport | undefined, key: string, prefix = ""): AnimationClip | undefined {
  const clip = exported?.clips?.[key]?.find((candidate) =>
    candidate.frames?.some(([, name, id]) => typeof id === "number" && (name ?? "").startsWith(prefix)),
  );
  if (!clip) return;
  const frames: AnimationClip["frames"] = [];
  for (const [time, name, id] of clip.frames ?? []) {
    if (!Number.isFinite(time)) continue;
    if (typeof id === "number") frames.push([time, id]);
    else if (!name) frames.push([time, null]);
  }
  if (frames.some(([, id]) => id !== null))
    return { frames, duration: clip.duration, loop: clip.loop };
}

async function buildLayers(catalog: Catalog): Promise<UiLayers> {
  const [scene, constants, animations, files] = await Promise.all([
    read<SceneExport>("scene"),
    read<Constants>("constants"),
    read<ClipExport>("animations"),
    read<{ id: number; path: string }[]>("index"),
    document.fonts.load("400 32px Rajdhani").catch(() => undefined),
  ]);
  const clips = { ...catalog.clips };
  const fullFlick = sceneClip(animations, "all_enter", "Note-Flick-Enter-Textures-Flick_in");
  Object.assign(clips, flickPhases(fullFlick ?? clips.flick, catalog.frames.flick));
  // AllEnter includes the final idle sprite. Use the authored frame times
  // instead of cutting to idle a fixed number of milliseconds before a hit.
  const fullClick = sceneClip(animations, "AllEnter", "Note-Click-Enter-Textures-Click_in");
  if (fullClick) clips.click = fullClick;
  for (const [slot, name, prefix] of [
    ["dragFlash", "drag_node_flash", "node_flash_"],
    ["dragLight", "drag_light_normal", ""],
    ["holdPress", "hold_pressing1", ""],
    ["holdTrackEnter", "LineEnter", "Hold_Line_Single_"],
    ["holdTrackIdle", "LineEnterEnd", "Hold_Line_Single_"],
    ["longTrackEnter", "LinePageEnter", "Hold_Line_Sample_"],
    ["longTrackIdle", "LineEnterEnd", "Hold_Line_Sample_"],
    ["longTrackHold", "LineHold", "Hold_Line_Sample_"],
  ] as const) {
    const clip = sceneClip(animations, name, prefix);
    if (clip) clips[slot] = clip;
  }
  // The two exported loops are also useful independently as rail materials.
  const rail = sceneClip(animations, "LineHoldRepeat", "Hold_Line_Sample_");
  if (rail) clips.longTrackRepeat = rail;
  const edge = rail?.frames[0]?.[1];
  const stripe = rail?.frames[1]?.[1];
  if (typeof edge === "number" && typeof stripe === "number") {
    clips.longTrackEdge = { frames: [[0, edge]], duration: 0, loop: false };
    clips.longTrackStripe = { frames: [[0, stripe]], duration: 0, loop: false };
  }
  const nodes = scene?.scenes?.level5?.nodes ?? [];
  const ids = stageAssetIds(files ?? []);
  for (const node of nodes) {
    const asset = node.sprite?.asset;
    if (asset === undefined) continue;
    if (node.path.endsWith("/BoundaryLines/BoundaryTopLine")) ids.boundary = asset;
    if (node.path.endsWith("/AudioSpectrum/Right/1stLine")) ids.spectrum = asset;
  }
  for (const [key, id] of Object.entries(ids))
    clips["stage/" + key] = { frames: [[0, id]], duration: 0, loop: false };
  // A frame strip exported outside the sprite atlas has no clip binding.
  const gold = judgmentFrames(files ?? [], catalog.frames.goldJudgment);
  if (gold?.length) {
    clips.goldJudgment = {
      frames: gold.map((id, i) => [i / 60, id]),
      duration: gold.length / 60,
      loop: false,
    };
  }
  for (const [pack, id] of Object.entries(catalog.marks ?? {}))
    clips["mark/" + pack] = { frames: [[0, id]], duration: 0, loop: false };
  const sprites = await loadFrames({ ...catalog, clips });
  return {
    tuning: tuning(scene, constants),
    sprites,
    art: stageArt(ids, sprites),
    sounds: tapSounds(files ?? []),
  };
}

export function loadUiLayers(catalog: Catalog) {
  let bank = stageBanks.get(catalog);
  if (!bank) {
    bank = buildLayers(catalog);
    stageBanks.set(catalog, bank);
  }
  return bank;
}
