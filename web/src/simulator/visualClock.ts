// Bridge small media-clock steps between display frames. A seek, pause or
// buffering event resets the prediction to the exact audio position.
export function visualClock() {
  let previous:
    { wall: number; sample: number; shown: number; rate: number } | undefined;

  function read(wall: number, sample: number, rate: number, playing: boolean) {
    const old = previous;
    const elapsed = old ? (wall - old.wall) / 1000 : 0;
    const driftBudget = 0.017 * rate;
    let shown = sample;
    if (
      playing &&
      old &&
      old.rate === rate &&
      elapsed > 0 &&
      elapsed < 0.12 &&
      sample >= old.sample &&
      Math.abs(sample - old.shown) < 0.12
    ) {
      const expected = old.shown + elapsed * rate;
      const anchored = expected + (sample - expected) * 0.18;
      shown = Math.max(
        old.shown,
        Math.min(
          sample + driftBudget,
          Math.max(sample - driftBudget, anchored),
        ),
      );
    }
    previous = { wall, sample, shown, rate };
    return shown;
  }
  return {
    read,
    reset: () => {
      previous = undefined;
    },
  };
}
