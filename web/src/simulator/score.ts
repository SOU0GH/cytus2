import {
  compilePerformance,
  height,
  type EventOrder,
  type Page,
} from "./performance.ts";
import { hitKind, judgmentOnset } from "./effectTiming.ts";
import type { AnimationClip } from "./animation.ts";

export type Descriptor = {
  key: string;
  difficulty: string;
  level: string;
  track: number;
  special?: boolean;
};
export type Catalog = {
  songs: Record<string, Descriptor[]>;
  frames: Record<string, number[]>;
  clips?: Record<string, AnimationClip>;
  pivots?: Record<string, [x: number, y: number]>;
  marks?: Record<string, number>;
  missing: [string, string][];
};

let catalog: Promise<Catalog> | undefined;
export function loadCatalog(): Promise<Catalog> {
  return (catalog ??= fetch("/library-data/charts/index.json")
    .then((response) => {
      if (!response.ok) throw Error("Missing chart index");
      return response.json();
    })
    .catch((err) => {
      catalog = undefined;
      throw err;
    }));
}

export type ChartData = {
  time_base: number;
  start_offset_time: number;
  tempo_list: { tick: number; value: number }[];
  page_list: Page[];
  event_order_list?: EventOrder[];
  is_start_without_ui?: boolean;
  note_list: {
    id: number;
    page_index: number;
    type: number;
    x: number;
    tick: number;
    hold_tick: number;
    next_id: number;
    has_sibling: boolean;
    is_forward: boolean;
    NoteDirection?: number;
  }[];
};

// First item after the target. At exact boundaries the next tempo/page owns the tick.
function upper<T>(items: T[], target: number, value: (item: T) => number) {
  let lo = 0,
    hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (value(items[mid]!) <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export const clamp = (x: number, max = 1) => Math.max(0, Math.min(max, x));

export function compileScore(raw: ChartData) {
  const pages = raw.page_list;
  const tempo = raw.tempo_list.map((t) => ({
    tick: t.tick,
    step: t.value / (raw.time_base * 1e6),
    bpm: 6e7 / t.value,
    time: -raw.start_offset_time,
  }));
  if (!tempo.length || !pages.length || !raw.note_list.length)
    throw Error("Empty score");
  for (let i = 1; i < tempo.length; i++) {
    const prev = tempo[i - 1]!,
      cur = tempo[i]!;
    cur.time = prev.time + (cur.tick - prev.tick) * prev.step;
  }
  function seconds(tick: number) {
    const s = tempo[Math.max(0, upper(tempo, tick, (t) => t.tick) - 1)]!;
    return s.time + (tick - s.tick) * s.step;
  }
  const pageLengths = pages.map(page => seconds(page.end_tick) - seconds(page.start_tick));
  const notes = raw.note_list.map((n) => {
    const page = pages[n.page_index]!;
    // Base the entrance on the sweeps leading up to the note. The clock for
    // a visible sprite must not jump when the current page changes speed.
    const span = pageLengths[n.page_index]!;
    const prior = pageLengths[n.page_index - 1] ?? span;
    const progress = clamp((n.tick - page.start_tick) / Math.max(1, page.end_tick - page.start_tick));
    const approach = Math.min(span, prior + (span - prior) * progress);
    return {
      ...n,
      approach,
      at: seconds(n.tick),
      end: seconds(n.tick + n.hold_tick),
      y: height(page, n.tick),
      tail: height(page, n.tick + n.hold_tick),
      plainY: height(page, n.tick, false),
      plainTail: height(page, n.tick + n.hold_tick, false),
    };
  });
  const byId = new Map(notes.map((n) => [n.id, n]));
  // Releases can cross other notes. Keep sound scheduling independent
  // of the chart's start order and the combo completion clock.
  const soundTimes = [...new Set(notes.map(n =>
    n.type === 1 || n.type === 2 ? n.end + judgmentOnset(hitKind(n.type)) : n.at
  ))].sort((a, b) => a - b);
  const completedTimes = notes.map((n) => n.end).sort((a, b) => a - b);
  // A per-prefix end time keeps holds and connected segments alive after a seek.
  let end = -Infinity;
  const ends = notes.map((n) => {
    const next = n.next_id > 0 ? byId.get(n.next_id) : undefined;
    return (end = Math.max(end, n.end, next?.at ?? 0));
  });
  function position(time: number, original = true) {
    const s = tempo[Math.max(0, upper(tempo, time, (t) => t.time) - 1)]!;
    const tick = s.tick + (time - s.time) / s.step;
    const index = Math.max(
      0,
      upper(pages, tick + 1e-7, (p) => p.start_tick) - 1,
    );
    const page = pages[index]!;
    const hit = upper(notes, time, (n) => n.at);
    const completed = upper(completedTimes, time, (end) => end);
    return {
      index,
      page,
      tick,
      y: height(page, tick, original),
      bpm: s.bpm,
      hit,
      completed,
      lastCompletion: completedTimes[completed - 1],
      milestoneTime: completedTimes[completed - (completed % 25) - 1],
    };
  }
  return {
    raw,
    notes,
    byId,
    soundTimes,
    nextSound: (time: number) => upper(soundTimes, time, t => t),
    tempo,
    seconds,
    position,
    show: compilePerformance(raw, seconds),
    first: (time: number) => upper(ends, time, (t) => t),
    boundaries: pages.map((p) => seconds(p.start_tick)),
  };
}

export type Score = ReturnType<typeof compileScore>;
export type Note = Score["notes"][number];

export const appearance = {
  original: true,
  soft:
    typeof matchMedia !== "undefined" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches,
  size: 100,
  alpha: 100,
  color: "#ffffff",
  width: 2,
  glow: 85,
  light: 45,
  blur: 11,
  effects: true,
  strength: 85,
  offset: 0,
};
export const playback = {
  speed: 1,
  preview: 1.1,
  ids: false,
  pages: false,
  hidden: [] as number[],
};
// The recorded fast sweeps compress the entrance. On slower sweeps each
// note can play its own complete clip, including the final approach frames.
export function approachSeconds(sweep: number, clipDuration?: number) {
  const scaled = playback.preview * (0.4 + 0.41 * Math.max(0, (sweep - 0.27) / 0.40));
  return Math.min(scaled, clipDuration || playback.preview);
}

export type Options = typeof appearance & typeof playback;
export const noteKinds = [
  "Click",
  "Hold",
  "Long Hold",
  "Drag",
  "Drag +",
  "Flick",
  "ClickDrag",
  "ClickDrag +",
  "DropClick",
  "DropDrag",
];

export function clock(seconds: number) {
  const value = Math.floor(Math.max(0, seconds));
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}
