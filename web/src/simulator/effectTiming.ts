const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};

export const hitSequence = {
  click: { burst: "bloom", delay: 0.033, tail: 0.45, pixels: 177, scale: 3.18, color: "#57e6d9" },
  drag: { burst: "dragBloom", delay: 0.017, tail: 0.49, pixels: 200, scale: 3.30, color: "#d38df7" },
  flick: { burst: "flickBloom", delay: 0.078, tail: 0.65, pixels: 255, scale: 3.78, color: "#51efb9" },
  // Successful releases start on the first bloom frame. The standalone
  // vanish clip draws a black disc over the release point.
  hold: { burst: "holdBloom", delay: 0, tail: 0.65, pixels: 250, scale: 3.30, color: "#ffaf6c" },
  long: { burst: "longBloom", delay: 0, tail: 0.63, pixels: 250, scale: 3.58, color: "#ffda7f" },
} as const;

export type HitKind = keyof typeof hitSequence;

export function hitKind(type: number): HitKind {
  if (type === 1) return "hold";
  if (type === 2) return "long";
  if (type === 5) return "flick";
  // Types 6 and 7 both burst in cyan, including the linked nodes.
  if (type === 3 || type === 4 || type === 9) return "drag";
  return "click";
}

// Timing is relative to the chart event, so a seek renders the same frame
// as playback. The judge strip and the note burst have separate clocks.
export function judgmentOnset(kind: HitKind) {
  return kind === "drag" ? 0.225 : kind === "flick" ? 0.175 : 0.156;
}

export function judgmentMotion(kind: HitKind, age: number) {
  const elapsed = age - judgmentOnset(kind);
  return {
    frameTime: Math.max(0, elapsed * 0.92),
    opacity: smooth(elapsed / 0.043) * (1 - smooth((elapsed - 0.246) / 0.03)),
  };
}

export const impactTail = Math.max(...Object.values(hitSequence).map(({ delay, tail }) => delay + tail));

export function hitMotion(kind: HitKind, age: number) {
  const { delay, tail } = hitSequence[kind];
  const elapsed = age - delay;
  const active = elapsed >= 0 && elapsed < tail;
  const progress = clamp(elapsed / tail);
  const flash = kind === "flick" && age >= 0.012 && elapsed < 0
    ? 1 - smooth((age - 0.044) / 0.039)
    : 0;
  const fall = (start: number, end: number) =>
    active ? 1 - smooth((elapsed - start) / (end - start)) : 0;
  const tracer = kind === "hold" || kind === "long" || kind === "flick";
  return {
    elapsed,
    progress,
    flash,
    atlas: fall(tail * 0.53, tail),
    contact: fall(0.016, 0.108),
    glow: fall(0.064, Math.min(tail, 0.38)),
    ripple: kind === "flick" ? 0 : smooth(elapsed / 0.027) * fall(0.072, 0.28),
    scatter: smooth(elapsed / 0.059) * fall(0.14, tail),
    streak: tracer ? smooth(elapsed / 0.027) * fall(0.08, 0.32) : 0,
    label: smooth((elapsed - 0.038) / 0.027) * fall(0.24, tail),
  };
}

// LineHold contains the alternating edges, stripes, contraction and release
// flashes. Sample from chart time so seeking and variable-speed playback agree.
export function longRailTime(age: number, length: number, clipDuration: number) {
  // LineHold is the closing sequence. Longer notes loop LineHoldRepeat
  // at full width until the final clip fits. Compress only short holds.
  const window = Math.min(length, clipDuration);
  return clipDuration * clamp((age - (length - window)) / Math.max(0.001, window));
}

export function dragReveal(age: number, interval: number, lead: number, nextLead = lead) {
  if (age >= interval - nextLead) return 1;
  return clamp((age + lead) / Math.max(0.001, interval + lead - nextLead));
}

export function ringAngles(progress: number) {
  const turn = Math.PI * 2;
  return { filled: turn * clamp(progress), visible: turn * clamp(progress * 1.3) };
}

export function longRailMotion(age: number, length: number, calm: boolean) {
  // Length-scaled out-cue keeps very short holds readable as well.
  const closeTime = Math.min(0.55, length * 0.28);
  const remaining = length - age;
  const close = clamp(1 - remaining / Math.max(0.001, closeTime));
  const taper = longRailTime(age, length, 38 / 30) / (38 / 30);
  const fade = 1 - smooth((close - 0.28) / 0.38);
  const earlyBlink = age < 0.24 && Math.floor(age * 30) % 2 === 0;
  const sinceFlash = closeTime * 0.41 - remaining;
  let flash = 0;
  if (!calm && closeTime >= 0.22) {
    if (sinceFlash >= 0 && sinceFlash < 0.032) flash = 1;
    else if (sinceFlash >= 0.066 && sinceFlash < 0.098) flash = 0.6;
  }
  return {
    width: Math.max(0.026, 1 - taper),
    stripes: fade * (calm || !earlyBlink ? 1 : 0.58),
    edges: fade * (calm ? 0.75 : earlyBlink || taper > 0.57 ? 1 : 0.10),
    flash,
  };
}

// Default stage presentation. It is keyed to the song's edges.
export function backdropOpening(time: number, duration: number) {
  const window = Math.min(0.8, duration / 4);
  if (window <= 0) return 1;
  return smooth(Math.min(time, duration - time) / window);
}
