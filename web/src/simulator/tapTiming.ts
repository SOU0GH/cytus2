const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

export function tapEntrance(remaining: number, lead: number) {
  const elapsed = lead - remaining;
  const phase = clamp(elapsed / lead);
  return {
    phase,
    opacity: ease(elapsed / Math.min(0.09, lead * 0.2)),
    focus: ease((phase - 0.6) / 0.22) * (1 - ease((phase - 0.9) / 0.1)),
  };
}

export const tapTail = 0.43;

export function tapImpact(age: number) {
  if (age < 0 || age >= tapTail) return { particles: 0, contact: 0, label: 0 };
  return {
    particles: 1 - ease((age - 0.17) / 0.22),
    contact: 1 - ease(age / 0.085),
    label:
      ease((age - 0.055) / 0.09) * (1 - ease((age - 0.31) / (tapTail - 0.31))),
  };
}
