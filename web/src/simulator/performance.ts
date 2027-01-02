// Chart effects are indexed by song time. No animation depends on the last frame,
// so pausing, looping and scrubbing backwards all reconstruct the same state.
export type EventOrder = {
  tick: number;
  event_list: { type: number; args: string }[];
};
export type Page = {
  start_tick: number;
  end_tick: number;
  scan_line_direction: number;
  PositionFunction?: { Type: number; Arguments: number[] } | null;
};
export const targets = [
  "combo",
  "score",
  "song",
  "difficulty",
  "line",
  "bounds",
  "spectrum",
  "progress",
] as const;
export type Target = (typeof targets)[number];
export const names = [
  "SpeedUp",
  "SpeedDown",
  "ShowUI",
  "HideUI",
  "FadeInUI",
  "FadeOutUI",
  "AnimationInUI",
  "AnimationOutUI",
  "Message",
];
const ease = (t: number) => t * t * (3 - 2 * t);
const unit = (t: number) => Math.min(1, Math.max(0, t));

export function height(page: Page, tick: number, original = true) {
  const t = unit((tick - page.start_tick) / (page.end_tick - page.start_tick));
  const fn = page.PositionFunction;
  const [a = 1, b = 0] = original && fn?.Type === 0 ? fn.Arguments : [];
  // Unity Y increases upward and spans [-1,1]. Only the slope changes sign.
  return unit((1 - b - a * page.scan_line_direction * (2 * t - 1)) * 0.5);
}

type Piece = { text: string; color: string };
export function parseText(args: string) {
  // Whitespace is part of the choreography (including the spaces before the comma).
  const match = /,\s*#([a-f\d]{5,8})\s*$/i.exec(args);
  const text = match ? args.slice(0, match.index) : args;
  const hex = match?.[1] ?? "ffffff";
  const color = "#" + ([6, 8].includes(hex.length) ? hex : "ffffff");
  const pieces: Piece[] = [];
  const stack = [color];
  let head = 0;
  // Interpret only Unity colour markup. Keep strings like "Compl<." literal.
  for (const tag of text.matchAll(
    /<color=["']?(#[a-f\d]{6}(?:[a-f\d]{2})?)["']?>|<\/color>/gi,
  )) {
    if (tag.index > head)
      pieces.push({ text: text.slice(head, tag.index), color: stack.at(-1)! });
    if (tag[1]) stack.push(tag[1]);
    else if (stack.length > 1) stack.pop();
    head = tag.index + tag[0].length;
  }
  if (head < text.length)
    pieces.push({ text: text.slice(head), color: stack.at(-1)! });
  const plain = pieces.map((p) => p.text).join("");
  // The moving tape is typeset on a fixed grid. Each triangle replaces four
  // spaces, so changing the number of arrows never moves the left target.
  const cells = plain.replace(/[◀▶▲▼]/g, "    ").length;
  const tape = cells >= 40 && /^[I ◀▶▲▼]+$/.test(plain);
  return { color, pieces, text: plain, cells: tape ? cells : 0 };
}

type Transition = {
  at: number;
  duration: number;
  from: number;
  to: number;
  motion: boolean;
};
type Cue = { at: number; tick: number; type: number; args: string };
type Hint = ReturnType<typeof parseText> & { at: number; dense: boolean };
export type Layer = { alpha: number; reveal: number };
export type Scene = {
  layers: Record<Target, Layer>;
  hint?: Hint;
  age: number;
  cursor: number;
};
export type Section = { time: number; label: string };
const duration = [0.54, 1, 1, 0.48, 0.45, 0.24, 0.42, 0.5];

function last<T extends { at: number }>(items: T[], time: number) {
  let lo = 0,
    hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid]!.at <= time + 1e-8) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
function value(transition: Transition, time: number) {
  if (!transition.duration) return transition.to;
  const p = unit((time - transition.at) / transition.duration);
  return (
    transition.from +
    (transition.to - transition.from) * (transition.motion ? ease(p) : p)
  );
}

export function compilePerformance(
  raw: {
    page_list: Page[];
    event_order_list?: EventOrder[];
    is_start_without_ui?: boolean;
  },
  seconds: (tick: number) => number,
) {
  const events: Cue[] = (raw.event_order_list ?? [])
    .flatMap((order) =>
      order.event_list.map((e) => ({
        at: seconds(order.tick),
        tick: order.tick,
        type: e.type,
        args: e.args ?? "",
      })),
    )
    .sort((a, b) => a.at - b.at);
  const tracks = targets.map(() => [] as Transition[]);
  const hints: Hint[] = [];
  const markers: Section[] = [];
  const start = raw.is_start_without_ui ? 0 : 1;
  for (const e of events) {
    if (e.type === 8 || e.type === 0 || e.type === 1) {
      const up = e.type === 0;
      const color =
        (
          { G: "#75ffb0", R: "#ff616b", W: "#ffffff" } as Record<string, string>
        )[e.args[0]?.toUpperCase() ?? ""] ?? (up ? "#ff616b" : "#75ffb0");
      const msg = parseText(
        e.type === 8 ? e.args : (up ? "SPEED UP," : "SPEED DOWN,") + color,
      );
      const prev = hints.at(-1);
      // Per-frame captions must replace each other without restarting flashes.
      const dense = !!prev && e.at - prev.at < 0.19;
      if (prev && dense) prev.dense = true;
      hints.push({ ...msg, at: e.at, dense });
      if (e.type === 8)
        markers.push({
          time: e.at,
          label: msg.text.trim().replace(/\s+/g, " ").slice(0, 38) || "Message",
        });
      continue;
    }
    if (e.type < 2 || e.type > 7) continue;
    const ids = e.args.trim()
      ? e.args.split(",").map((s) => Number(s.trim()))
      : targets.map((_, i) => i);
    for (const id of new Set(ids)) {
      const seq = tracks[id];
      if (!seq) continue;
      const prev = seq.at(-1);
      const to = e.type % 2 === 0 ? 1 : 0;
      const motion = e.type >= 6;
      const from = prev ? value(prev, e.at) : start;
      seq.push({
        at: e.at,
        from: motion && from === to ? 1 - to : from,
        to,
        motion,
        duration: motion ? duration[id]! : e.type >= 4 ? 1.3 : 0,
      });
    }
    markers.push({ time: e.at, label: names[e.type]! });
  }
  let custom = 0,
    previous = false;
  for (const p of raw.page_list) {
    const [a = 1, b = 0] = p.PositionFunction?.Arguments ?? [];
    const changed = a !== 1 || b !== 0;
    if (changed) custom++;
    if (changed && !previous)
      markers.push({ time: seconds(p.start_tick), label: "Position" });
    previous = changed;
  }
  const sections: Section[] = [];
  let prevTime = -Infinity;
  for (const m of markers.sort((a, b) => a.time - b.time)) {
    // Keep a few useful entry points even for a 30+ fps stream of text cues.
    const prior = sections.at(-1);
    if (!prior || m.time - prevTime > 1.45 || m.time - prior.time >= 12)
      sections.push(m);
    else if (m.time === prior.time && !names.includes(m.label))
      prior.label = m.label;
    prevTime = m.time;
  }
  function at(time: number, soft = false): Scene {
    const layers = {} as Record<Target, Layer>;
    for (let i = 0; i < targets.length; i++) {
      const seq = tracks[i]!,
        idx = last(seq, time),
        tr = seq[idx];
      let alpha = tr ? value(tr, time) : start;
      if (soft && tr && !tr.duration) {
        const before = seq[idx - 1],
          after = seq[idx + 1];
        if (after && after.at - tr.at < 0.16) alpha = 0.85 + alpha * 0.15;
        else if (before && tr.at - before.at < 0.16)
          alpha = alpha + (0.85 - alpha) * (1 - unit((time - tr.at) / 0.12));
      }
      layers[targets[i]!] = { alpha, reveal: tr?.motion && !soft ? alpha : 1 };
    }
    const hint = hints[last(hints, time)],
      age = hint ? Math.max(0, time - hint.at) : 0;
    return {
      layers,
      hint: age < 1.333 ? hint : undefined,
      age,
      cursor: last(events, time),
    };
  }
  return { events, at, custom, sections, hints };
}
