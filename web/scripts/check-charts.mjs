// Node's TypeScript stripping allows the same timing code to be exercised without a DOM.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { approachSeconds, compileScore } from "../src/simulator/score.ts";
import { stageAssetIds } from "../src/simulator/stageAssets.ts";
import { dragReveal, ringAngles, longRailTime, hitKind, hitMotion, hitSequence, judgmentMotion, longRailMotion } from "../src/simulator/effectTiming.ts";
import { nodeAge, judgmentFrames, dragRotation, holdReleaseClip, flickPhases, frameId, holdTileOffset, isClickDrag, noteClips } from "../src/simulator/animation.ts";
import { visualClock } from "../src/simulator/visualClock.ts";
import { tapEntrance, tapImpact, tapTail } from "../src/simulator/tapTiming.ts";
import {
  compilePerformance,
  height,
  parseText,
  targets,
} from "../src/simulator/performance.ts";

// The linked tap uses Click art and bright tap bursts. A regular drag has
// an arrow which must point along the projected line even on its return leg.
assert.deepEqual(noteClips.slice(3, 8), ["drag", "child", "flick", "click", "child"]);
assert.deepEqual([3, 4, 6, 7].map(isClickDrag), [false, false, true, true]);
assert.deepEqual([3, 4, 6, 7].map(hitKind), ["drag", "drag", "click", "click"]);
for (const [dx, dy] of [[0, -30], [36, 22], [-80, 32], [0, 14], [-28, -50]]) {
  const tip = dragRotation(dx, dy) - Math.PI / 4;
  assert(Math.abs(Math.cos(tip) * Math.hypot(dx, dy) - dx) < 1e-7);
  assert(Math.abs(Math.sin(tip) * Math.hypot(dx, dy) - dy) < 1e-7);
}
for (const [end, top, contact] of [[363, 93, 306], [93, 93, 242]]) {
  const origin = top + holdTileOffset(end, top, 12.25);
  const clipped = contact + holdTileOffset(end, contact, 12.25);
  const cells = (clipped - origin) / 12.25;
  assert(Math.abs(cells - Math.round(cells)) < 1e-7);
}

const sample = compileScore({
  start_offset_time: 0,
  time_base: 480,
  tempo_list: [
    { tick: 0, value: 500000 },
    { tick: 480, value: 1000000 },
  ],
  page_list: [
    { start_tick: 0, end_tick: 960, scan_line_direction: 1 },
    { start_tick: 960, end_tick: 1920, scan_line_direction: -1 },
  ],
  note_list: [
    { id: 0, tick: 240, page_index: 0, hold_tick: 960, next_id: 0 },
    { id: 1, tick: 1200, page_index: 1, hold_tick: 0, next_id: 0 },
  ],
});
for (const type of [1, 2]) {
  const held = compileScore({ ...sample.raw, note_list: [
    { ...sample.raw.note_list[0], type },
    { ...sample.raw.note_list[1], type: 0 },
  ] });
  assert.deepEqual(held.soundTimes, [held.notes[1].at, held.notes[0].end + 0.156]);
  assert.equal(held.nextSound(held.notes[0].at), 0);
  assert.equal(held.nextSound(held.notes[0].end), 1);
}
for (const type of [4, 7]) {
  assert.equal(nodeAge(type, 1.2), 1.2);
  assert.equal(nodeAge(type, 40 / 30), Infinity);
  assert.equal(nodeAge(type, 44 / 30), Infinity);
}
assert.equal(nodeAge(9, 1.4), 1.4);
const fullFrames = Array.from({ length: 13 }, (_, id) => ({
  id, path: "03 textures/PERFECT_Gold_top_00" + (146 + id) + "_abc_500x500.png",
}));
assert.deepEqual(judgmentFrames([...fullFrames].reverse(), [99]), fullFrames.map(f => f.id));
assert.deepEqual(judgmentFrames([], [99]), [99]);
assert.equal(sample.position(0.5).bpm, 60);
assert.equal(sample.position(1.5).index, 1);
assert.equal(sample.position(2).y, 0.25);
assert.equal(sample.notes[0].end, 2);
assert.equal(sample.first(1.8), 0);
assert.equal(sample.position(0.25).hit, 1);
assert.equal(sample.position(0.25).completed, 0);
assert.equal(sample.position(1.99).completed, 0);
assert.equal(sample.position(2).completed, 2);
assert.equal(sample.position(0).hit, 0);
assert.equal(tapEntrance(1.1, 1.1).opacity, 0);
assert.equal(tapEntrance(1, 1.1).opacity, 1);
assert.equal(tapEntrance(0, 1.1).phase, 1);
assert.equal(tapEntrance(0.17, 1.1).focus, 1);
assert.equal(tapEntrance(0, 0.25).focus, 0);
assert.equal(tapImpact(-0.001).particles, 0);
assert.equal(tapImpact(0).contact, 1);
assert.equal(tapImpact(0.045).label, 0);
assert(tapImpact(0.33).label > tapImpact(0.33).particles);
assert.deepEqual(tapImpact(tapTail), { contact: 0, particles: 0, label: 0 });
assert.equal(judgmentMotion("click", 0.09).opacity, 0);
assert.equal(judgmentMotion("click", 0.28).opacity, 1);
assert.equal(judgmentMotion("click", 0.44).opacity, 0);
assert.equal(judgmentMotion("click", 0.51).opacity, 0);
// A 4/3 second sweep can show both the next taps and the following Flick.
assert.equal(approachSeconds(4 / 3, 41 / 30), 41 / 30);
assert.equal(approachSeconds(4 / 3, 47 / 30), 47 / 30);
assert.ok(Math.abs(approachSeconds(2 / 3, 47 / 30) - 0.887) < 0.001);
assert.ok(approachSeconds(1 / 6, 1.6) > 0);
assert.equal(judgmentMotion("drag", 0.18).opacity, 0);
assert(longRailMotion(0.25, 1.4, false).width > longRailMotion(0.73, 1.4, false).width);
assert.equal(longRailMotion(1.4, 1.4, true).flash, 0);
const motion = {
  duration: 0.3,
  loop: true,
  frames: [
    [0, 101],
    [0.1, 102],
    [0.2, 103],
  ],
};
assert.equal(frameId(motion, 0.16), 102);
assert.equal(frameId(motion, 0.46), 102);
assert.equal(frameId(motion, 0.46, false), 103);
assert.equal(
  frameId(
    {
      ...motion,
      frames: [
        [0, null],
        [0.1, 104],
      ],
    },
    0.03,
  ),
  null,
);
// The last green diamond must stay visible until the scan reaches the note.
// Neither the contact box nor its flash belongs on the approach clock.
const strip = Array.from({ length: 42 }, (_, index) => index + 100);
const short = { duration: 1.2, loop: false, frames: strip.slice(0, 29).map((id, i) => [i / 30, id]) };
const complete = { duration: 1.64, loop: false, frames: strip.map((id, i) => [i * 0.04, id]) };
for (const phases of [flickPhases(short, strip), flickPhases(complete)]) {
  assert.equal(frameId(phases.flick, phases.flick.duration - 0.001), strip[39]);
  assert.equal(frameId(phases.flick, Infinity), strip[39]);
  assert.equal(frameId(phases.flickContact, 0), strip[40]);
  assert.equal(frameId(phases.flickContact, 0.05), strip[41]);
}
assert.equal(flickPhases(complete).flick.duration, 1.6);
assert.equal(flickPhases(short, strip.slice(0, 29)), undefined);
const releaseStrip = { duration: 0.65, loop: false, frames: [[0, 10], [1 / 51, 11], [2 / 51, 12]] };
const releaseClip = holdReleaseClip(releaseStrip, 10);
assert.equal(frameId(releaseClip, 0), undefined);
assert.equal(frameId(releaseClip, 1 / 51), 11);
assert.equal(holdReleaseClip(releaseStrip, 9), releaseStrip);
for (const [kind, burst] of [["hold", "holdBloom"], ["long", "longBloom"]]) {
  assert.equal(hitSequence[kind].burst, burst);
  assert.equal(hitMotion(kind, 0).elapsed, 0);
  assert.ok(hitMotion(kind, 1 / 120).atlas > 0);
}

// Keep the torch CHAOS has both 3.84 s sustained rails and 0.96 s short rails.
const closingDuration = 38 / 30;
assert.equal(longRailTime(0, 1.33, closingDuration), 0);
assert.equal(longRailTime(2.4, 3.84, closingDuration), 0);
assert.ok(Math.abs(longRailTime(3.34, 3.84, closingDuration) - (closingDuration - 0.5)) < 1e-6);
assert.equal(longRailTime(0.48, 0.96, closingDuration), closingDuration / 2);
assert.equal(longRailTime(0.96, 0.96, closingDuration), closingDuration);
assert.equal(dragReveal(-1.3, 0.12, 1.2), 0);
assert.ok(Math.abs(dragReveal(-1.14, 0.12, 1.2) - 0.5) < 1e-6);
assert.equal(dragReveal(-1.08, 0.12, 1.2), 1);
// Combo 14, Keep the torch: the far node is still offscreen.
assert.ok(Math.abs(dragReveal(12.33 - 13.44, 1.92, 1.6) - 0.49 / 1.92) < 1e-6);
assert.equal(dragReveal(0.25, 1, 0.25), 0.5);
assert.equal(dragReveal(-0.25, 0.5, 1, 0.75), 1);
assert.deepEqual(ringAngles(0), { filled: 0, visible: 0 });
assert.equal(ringAngles(0.8).visible, Math.PI * 2);
assert.ok(ringAngles(0.5).visible > ringAngles(0.5).filled);
assert.deepEqual(stageAssetIds([
  { id: 6, path: "03 test/drag_line_alpha_57601031_16x16.png" },
  { id: 7, path: "03 test/drag_line_5a52d5c4_400x20.png" },
  { id: 27, path: "03 test/drag_line_01dd2eb4_16x16.png" },
  { id: 9, path: "12 test/sharedassets5/combo_282.png" },
]), { dragTile: 27, comboLabel: 9 });

assert.equal(stageAssetIds([{ id: 12, path: "12 test/sharedassets5/combo_sharedassets5_282.png" }]).comboLabel, 12);

const clock = visualClock();
assert.equal(clock.read(0, 10, 1, true), 10);
const between = clock.read(8, 10, 1, true);
assert(between > 10 && between < 10.017);
assert.equal(clock.read(16, 10, 1, false), 10);
assert.equal(clock.read(24, 40, 1, true), 40);
clock.reset();
assert.equal(clock.read(32, 40, 0.5, true), 40);
const page = {
  start_tick: 0,
  end_tick: 480,
  scan_line_direction: 1,
  PositionFunction: { Type: 0, Arguments: [0.5, -0.5] },
};
assert.equal(height(page, 0), 1);
assert.equal(height(page, 480), 0.5);
assert.equal(height(page, 480, false), 0);
assert.equal(
  height({ ...page, PositionFunction: { Type: 0, Arguments: [0, 0.5] } }, 42),
  0.25,
);
assert.equal(
  parseText('I  <color="#ff8822">◀</color>  ,#ffffff').text,
  "I  ◀  ",
);
assert.equal(parseText("one, two, #012345\r\n").text, "one, two");
const show = compilePerformance(
  {
    page_list: [page],
    is_start_without_ui: true,
    event_order_list: [
      { tick: 0, event_list: [{ type: 6, args: "4,5" }] },
      {
        tick: 1,
        event_list: [
          { type: 4, args: "0,1" },
          { type: 8, args: "Hello,#abcdef" },
        ],
      },
      { tick: 3, event_list: [{ type: 5, args: "0,1" }] },
      { tick: 5, event_list: [{ type: 7, args: "4" }] },
      { tick: 7, event_list: [{ type: 2, args: "" }] },
      { tick: 8, event_list: [{ type: 3, args: "2,4,8" }] },
      { tick: 9, event_list: [{ type: 0, args: "R" }] },
      { tick: 10, event_list: [{ type: 1, args: "G" }] },
    ],
  },
  (tick) => tick,
);
assert.equal(show.at(0).layers.combo.alpha, 0);
assert.equal(show.at(1).layers.line.alpha, 1);
assert.ok(Math.abs(show.at(1.65).layers.score.alpha - 0.5) < 1e-6);
assert.equal(show.at(1.7).hint.color, "#abcdef");
assert.ok(Math.abs(show.at(3.65).layers.combo.alpha - 0.5) < 1e-6);
assert.equal(show.at(4.5).hint, undefined);
assert.equal(show.at(6).layers.line.alpha, 0);
assert.equal(show.at(7.5).layers.song.alpha, 1);
assert.equal(show.at(8.5).layers.line.alpha, 0);
assert.equal(show.at(9).hint.text, "SPEED UP");
assert.equal(show.at(10).hint.text, "SPEED DOWN");
assert.equal(show.at(1).hint.text, "Hello");
console.log("Synthetic tempo, hold, reversal and seek checks passed.");
if (!process.argv.includes("--local")) process.exit(0);

const root = fileURLToPath(new URL("../../build/library/", import.meta.url));
const read = (name) =>
  JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
const library = read("index.json"),
  index = read("charts/index.json");
const rows = fs
  .readFileSync(path.join(root, "../db/chart.jsonl"), "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => JSON.parse(line));
const recordings = new Map(
  rows.map((row) => [
    row.game_id.toLowerCase(),
    (row.music_id || row.song_id.slice(5)).toLowerCase(),
  ]),
);
const tracks = new Set(),
  failures = [],
  overrun = [];
let special = 0,
  actions = 0,
  transformed = 0,
  withEvents = 0;
let storyCount = 0;
let count = 0,
  notes = 0,
  variable = 0;
for (const [song, levels] of Object.entries(index.songs)) {
  for (const level of levels) {
    try {
      const chart = compileScore(read("charts/" + level.key + ".json"));
      const fx = chart.show;
      if (fx.events.length) withEvents++;
      const isSpecial = !!(
        fx.custom ||
        chart.raw.is_start_without_ui ||
        fx.events.some((e) => e.type >= 2)
      );
      assert.equal(level.special, isSpecial);
      if (level.special) special++;
      transformed += fx.custom;
      actions += fx.events.length;
      for (const e of fx.events) {
        const state = fx.at(e.at);
        assert.equal(fx.events[state.cursor].tick, e.tick);
        for (const key of targets) {
          const { alpha, reveal } = state.layers[key];
          assert.ok(alpha >= 0 && alpha <= 1 && reveal >= 0 && reveal <= 1);
        }
      }
      if (level.key === "paff001_000_4" && fx.events.length === 3614) {
        assert.ok(fx.hints.slice(1).every((h) => h.cells === 68));
        assert.equal(fx.at(chart.seconds(32160)).layers.line.alpha, 0);
        assert.equal(
          fx.at(chart.seconds(32160)).hint.pieces[0].color,
          "#7066ff",
        );
        assert.equal(chart.position(chart.seconds(24960)).y, 0.25);
        assert.equal(chart.position(chart.seconds(21120)).y, 0.75);
        assert.equal(chart.first(80), 0);
      }
      if (level.key === "paff001_016_3" && fx.events.length === 566) {
        assert.equal(fx.at(chart.seconds(94320)).layers.combo.alpha, 0);
        assert.equal(fx.at(chart.seconds(94360)).layers.combo.alpha, 1);
        assert.equal(fx.at(chart.seconds(95600)).hint.text, "Fractured Strug");
        assert.equal(
          fx.at(chart.seconds(126720)).hint.text,
          "Complex Thoughts",
        );
        assert.equal(fx.at(chart.seconds(94320)).hint.text, "F");
      }
      const track = library[level.track];
      assert.ok(track.seconds > 0 && track.ext === "flac");
      assert.ok(track.src.toLowerCase() === "songdata_" + song + ".ab");
      if (["Boss", "Story"].includes(level.difficulty)) {
        assert.equal(level.key, song + "_0");
        assert.ok(chart.notes.length);
        storyCount++;
      } else {
        assert.equal(
          path.basename(track.path, ".flac").split(" - ")[0].toLowerCase(),
          recordings.get((song + "@" + level.difficulty).toLowerCase()),
        );
      }
      tracks.add(track.id);
      let prev = -Infinity;
      for (const n of chart.notes) {
        const pos = chart.position(n.at);
        assert.ok(n.at >= prev && n.end >= n.at && Number.isFinite(n.x));
        assert.ok(
          Math.abs(pos.tick - n.tick) < 1e-4 && Math.abs(pos.y - n.y) < 1e-5,
          "scan " + n.id + " at " + n.at,
        );
        prev = n.at;
      }
      const last = Math.max(...chart.notes.map((n) => n.end));
      if (last > track.seconds + 0.05)
        overrun.push([level.key, last, track.seconds]);
      count++;
      notes += chart.notes.length;
      if (chart.tempo.length > 1) variable++;
    } catch (e) {
      failures.push([level.key, e.message]);
    }
  }
}
console.log({
  count,
  storyCount,
  notes,
  variable,
  special,
  actions,
  transformed,
  withEvents,
  tracks: tracks.size,
  missing: index.missing.length,
  failures: failures.length,
  overrun: overrun.length,
});
console.log(failures.slice(0, 6), overrun.slice(0, 6));
if (
  !count ||
  count - storyCount + index.missing.length !== rows.length ||
  failures.length ||
  overrun.length
)
  process.exitCode = 1;
