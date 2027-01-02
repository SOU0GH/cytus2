import { tint } from "./stageAssets";
import { stageContext, WebGLStage } from "./gpu";
import { dragRotation, frameId, holdTileOffset, isClickDrag, nodeAge, noteClips, tileFrame, type Frame } from "./animation";
import { dragReveal, hitKind, hitMotion, hitSequence, impactTail, judgmentMotion, longRailMotion, longRailTime, ringAngles, type HitKind } from "./effectTiming";
import { height } from "./performance";
import { drawBackdrop, drawBounds } from "./scenery";
import { approachSeconds, clamp, playback, type Note, type Options, type Score } from "./score";
import { drawComboTrail, drawHud, type StageInfo } from "./stage";
import { tapEntrance } from "./tapTiming";

export function resizeStage(canvas: HTMLCanvasElement) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return null;
  const ctx = stageContext(canvas);
  if (!ctx) return null;
  const scale = Math.min(
    window.devicePixelRatio || 1,
    2,
    Math.sqrt(3_800_000 / (w * h)),
  );
  const backingWidth = Math.round(w * scale);
  const backingHeight = Math.round(h * scale);
  if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
    canvas.width = backingWidth;
    canvas.height = backingHeight;
  }
  ctx.setTransform(backingWidth / w, 0, 0, backingHeight / h, 0, 0);
  return { ctx, w, h };
}

const colors = [
  "#91e6fa", "#ff9d82", "#ffda8c", "#b5a5ff", "#c7baff",
  "#93ebc6", "#f9b4e6", "#f9b4e6", "#9cc7ff", "#ebbcff",
];
const artScale = { click: 177, hold: 250, long: 250, drag: 200, child: 170, flick: 255 } as const;
type Impact = { kind: HitKind; id: number; at: number; x: number; y: number; size: number };

export function drawStage(
  stage: NonNullable<ReturnType<typeof resizeStage>>,
  score: Score,
  time: number,
  opt: Options,
  info: StageInfo,
) {
  const { ctx, w, h } = stage;
  if (ctx instanceof WebGLStage && ctx.lost) return;
  const { sprites, tuning, art: assets } = info.layers;
  const pos = score.position(time, opt.original);
  const scene = opt.original ? score.show.at(time, opt.soft) : undefined;
  // The lane coordinates exclude the fixed header, footer and side gutters.
  const top = h * (scene ? 0.215 : 0.125);
  const bottom = h * (scene ? 0.843 : 0.875);
  const xAt = (x: number) => w * (0.5 + (scene ? 0.82 : 0.91) * (x - 0.5));
  const rising = (note: Note) => score.raw.page_list[note.page_index]!.scan_line_direction > 0;
  const colorFor = (note: Note) => isClickDrag(note.type)
    ? rising(note) ? "#70ffdd" : "#73dbfa"
    : colors[note.type] ?? colors[0]!;
  const yAt = (y: number) => top + (bottom - top) * y;
  const noteY = (note: Note) => yAt(opt.original ? note.y : note.plainY);
  const scan = yAt(pos.y);
  const strength = opt.effects ? (opt.strength / 100) * (opt.soft ? 0.62 : 1) : 0;
  const impacts: Impact[] = [];
  const followers: { note: Note; x: number; y: number; dx: number; dy: number }[] = [];
  const defaultRadius = Math.min(w * (scene ? 0.055 : 0.026), h * (scene ? 0.108 : 0.048));
  const radius = defaultRadius * opt.size / 100;
  // The full-height rail and its pad scale with the stage height on tablets.
  const longRadius = scene ? Math.min(w * 0.074, h * 0.108) * opt.size / 100 : radius;
  const lead = Math.max(0.001, opt.preview * opt.speed);
  const previewScale = lead / playback.preview;
  const leadFor = (note: Note) => scene
    ? previewScale * approachSeconds(note.approach, sprites.clips[noteClips[note.type] ?? "click"]?.duration)
    : lead;
  const clipAge = (duration: number, note: Note) => {
    const t = clamp(1 - (note.at - time) / leadFor(note));
    // Let linked notes reach full brightness earlier without moving the hit.
    return duration * (isClickDrag(note.type) ? t + 0.26 * t * (1 - t) : t);
  };
  const entrance = (note: Note) => {
    const duration = leadFor(note);
    return clamp((time + duration - note.at) / Math.min(duration, 0.24));
  };
  const shown = (note: Note) => !opt.hidden.includes(note.type);
  const first = score.first(time - impactTail);
  const previousPage = score.raw.page_list[pos.index - 1];
  const previousEnd = previousPage && height(previousPage, previousPage.end_tick, opt.original);
  const turn =
    previousPage && previousEnd !== undefined &&
    previousPage.scan_line_direction !== pos.page.scan_line_direction &&
    (previousEnd <= 0.015 || previousEnd >= 0.985)
      ? { side: previousEnd < 0.5 ? 0 : 1, age: Math.max(0, time - score.boundaries[pos.index]!) }
      : undefined;

  function line(x1: number, y1: number, x2: number, y2: number, color: string | CanvasGradient, width: number) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function ring(x: number, y: number, r: number, color: string, width: number) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function pill(x: number, y: number, width: number, height: number, color: string) {
    if (width <= 0 || height <= 0) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, Math.min(width, height) * 0.44);
    ctx.fill();
  }

  function gleam(x: number, y: number, size: number, color: string, amount: number) {
    if (amount <= 0) return;
    ctx.save();
    ctx.globalAlpha *= amount;
    ctx.globalCompositeOperation = "lighter";
    const light = ctx.createRadialGradient(x, y, 0, x, y, size);
    light.addColorStop(0, color + "88");
    light.addColorStop(0.32, color + "42");
    light.addColorStop(1, color + "00");
    ctx.fillStyle = light;
    ctx.fillRect(x - size, y - size, size * 2, size * 2);
    ctx.restore();
  }

  function sprite(key: string, age: number, x: number, y: number, scale: number, alternate = false, tapChain = false) {
    if (!opt.original) return false;
    const clip = sprites.clips[key];
    if (!clip) return false;
    const id = frameId(clip, age);
    if (id === null) return true;
    const image = id === undefined ? undefined : sprites.images.get(id);
    if (!image) return false;
    const linked = tapChain && image.tapChain;
    const source = linked ? (alternate ? linked.up : linked.down) : (alternate && image.alternate) || image.source;
    ctx.drawImage(
      source,
      x - image.x * scale,
      y - image.y * scale,
      image.width * scale,
      image.height * scale,
    );
    return true;
  }

  function drag(note: Note, x: number, y: number, color: string) {
    const next = score.byId.get(note.next_id);
    if (note.next_id <= 0 || !next || !shown(next) || next.at <= time) return;
    // The line advances one preview window ahead of the moving head.
    // A long segment can be partially drawn even after its start was hit.
    const interval = next.at - note.at;
    const reveal = dragReveal(time - note.at, interval, leadFor(note), leadFor(next));
    if (!reveal) return;
    const progress = clamp((time - note.at) / interval);
    const endX = x + (xAt(next.x) - x) * reveal, endY = y + (noteY(next) - y) * reveal;
    const headX = x + (xAt(next.x) - x) * progress, headY = y + (noteY(next) - y) * progress;
    const width = Math.max(1.45, radius * (scene ? 0.09 : 0.16));
    ctx.save();
    ctx.globalAlpha = opt.alpha / 100;
    const traveled = Math.hypot(headX - x, headY - y);
    const dash = scene && assets.dragTile;
    if (dash) {
      ctx.translate(headX, headY);
      ctx.rotate(Math.atan2(endY - headY, endX - headX) - Math.PI / 2);
      const span = width * 1.85;
      tileFrame(ctx, dash, [-span / 2, 0, span, Math.hypot(endX - headX, endY - headY)],
        span / dash.width, [0, -traveled]);
    } else {
      line(headX, headY, endX, endY, color + "20", width * 1.6);
      ctx.lineCap = "butt";
      ctx.setLineDash([width * 0.92, width * 0.84]);
      ctx.lineDashOffset = traveled;
      line(headX, headY, endX, endY, "#e6e2f7c4", width * 1.85);
    }
    if (progress > 0)
      followers.push({ note, x: headX, y: headY, dx: endX - x, dy: endY - y });
    ctx.restore();
  }

  // Render above unplayed nodes so a short segment cannot hide the arrow.
  function drawFollowers() {
    for (const { note, x, y, dx, dy } of followers) {
      ctx.save();
      ctx.globalAlpha = opt.alpha / 100;
      const color = colorFor(note);
      if (!scene || !sprites.clips.dragLight) gleam(x, y, radius * 1.4, color, strength * 0.35);
      ctx.translate(x, y);
      const direction = Math.atan2(dy, dx);
      const scale = radius * 1.94 / artScale.drag;
      if (strength > 0 && note.type !== 4 && note.type !== 7) {
        ctx.save();
        ctx.rotate(direction + Math.PI / 2);
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha *= strength * 0.43;
        sprite("dragLight", opt.soft ? 0 : time - note.at, 0, 0, scale);
        ctx.restore();
      }
      if (isClickDrag(note.type) && sprite("child", Infinity, 0, 0, radius * 0.96 / artScale.child, rising(note), true)) {
        ctx.restore();
        continue;
      }
      ctx.rotate(dragRotation(dx, dy));
      if (!sprite("drag", Infinity, 0, 0, scale, rising(note))) {
        ctx.rotate(-Math.PI / 4);
        pill(-radius * 0.63, -radius * 0.26, radius * 1.26, radius * 0.52, color);
        pill(-radius * 0.04, -radius * 0.11, radius * 0.51, radius * 0.22, "#f6f2ff");
      }
      ctx.restore();
    }
  }

  function holdGeometry(note: Note) {
    const active = time >= note.at;
    const released = time >= note.end;
    const tickAtEnd = note.tick + note.hold_tick;
    const lastPage = released
      ? score.position(Math.max(note.at, note.end - 0.00001), opt.original).page
      : pos.page;
    const page = active ? lastPage : score.raw.page_list[note.page_index]!;
    const start = Math.max(note.tick, page.start_tick);
    const end = Math.min(tickAtEnd, page.end_tick);
    const at = released ? end : active ? Math.min(end, Math.max(start, pos.tick)) : start;
    const project = (tick: number) => yAt(height(page, tick, opt.original));
    return {
      start: project(start),
      end: project(end),
      contact: project(at),
      progress: clamp((time - note.at) / Math.max(0.001, note.end - note.at)),
      active,
      released,
    };
  }

  function railFrame(key: string, time: number) {
    const clip = sprites.clips[key];
    const id = clip && frameId(clip, time);
    return typeof id === "number" ? sprites.images.get(id) : undefined;
  }

  function litTrack(x: number, anchor: number, contact: number, end: number, width: number, idle: Frame) {
    const length = Math.abs(contact - anchor);
    if (length < 0.5) return;
    const y = Math.min(anchor, contact);
    const light = railFrame("holdTrackLight", 0);
    const scale = width / idle.width;
    const pitch = idle.height * scale;
    // Pin both patterns to the far end. Only the clipping edge should travel.
    const offset = holdTileOffset(end, y, pitch);
    const litWidth = light ? light.width * scale : width * 2;
    ctx.save();
    ctx.globalAlpha *= strength;
    ctx.globalCompositeOperation = "lighter";
    if (light) {
      const area: [number, number, number, number] = [x - litWidth / 2, y, litWidth, length];
      tileFrame(ctx, light, area, scale, [0, offset]);
      // Add the rail light over the same cells without introducing a solid bar.
      ctx.globalAlpha *= 0.8;
      tileFrame(ctx, light, area, scale, [0, offset]);
    } else {
      ctx.fillStyle = "#ffa928d0";
      ctx.fillRect(x - width * 0.32, y, width * 0.64, length);
    }
    ctx.restore();
  }

  function holdRail(note: Note, x: number) {
    const hold = holdGeometry(note);
    const cross = note.type === 2;
    const kind = cross ? "longTrack" : "holdTrack";
    const age = Math.max(0, time - note.at);
    const entryLength = sprites.clips[kind + "Enter"]?.duration ?? 0;
    const entry = cross && scene && !hold.active && !opt.soft ? clipAge(1, note) : 1;
    const entryAge = cross ? entryLength * clamp((entry - 0.44) / 0.56) : clipAge(entryLength, note);
    const idle = railFrame(kind + "Idle", 0);
    const art = opt.soft ? idle : railFrame(kind + "Enter", entryAge) ?? idle;
    const clip = cross && hold.active && scene && strength > 0 && !opt.soft && sprites.clips.longTrackHold;
    const animated = clip && (note.end - time > clip.duration && sprites.clips.longTrackRepeat
      ? railFrame("longTrackRepeat", age)
      : railFrame("longTrackHold", longRailTime(age, note.end - note.at, clip.duration)));
    const rail = !animated && cross && hold.active
      ? longRailMotion(age, note.end - note.at, opt.soft || strength <= 0)
      : undefined;
    const width = Math.max(7, cross ? longRadius * 1.76 : radius * 1.25) * (rail?.width ?? 1);
    const fill = !cross && hold.active && strength > 0 && opt.original && idle;
    const railStart = fill ? hold.start : hold.contact;
    const reach = clamp((entry - 0.28) / 0.22);
    const from = cross ? h * (1 - reach) / 2 : Math.min(railStart, hold.end);
    const to = cross ? h - from : Math.max(railStart, hold.end);
    const span = to - from;
    ctx.save();
    function tile(art: NonNullable<typeof idle>, opacity: number) {
      if (opacity <= 0) return;
      const scale = width / art.width;
      const period = art.height * scale;
      const phase = cross ? 0 : holdTileOffset(hold.end, from, period);
      ctx.save();
      ctx.globalAlpha *= opacity;
      tileFrame(ctx, art, [x - width / 2, from, width, span], scale, [0, phase]);
      ctx.restore();
    }

    if (hold.active && strength > 0) {
      const anchor = noteY(note);
      const separation = Math.abs(hold.contact - anchor);
      if (separation > 1) {
        // The scan line opens a wide fan from the fixed button, including
        // when the scan direction changes during a multi-page hold.
        const spread = Math.max(radius * 1.25, w * 0.53);
        const near = radius * 0.80;
        ctx.save();
        ctx.globalAlpha *= strength * (cross ? 0.12 : 0.16);
        const step = Math.max(5, radius * 0.25);
        if (ctx instanceof WebGLStage) {
          ctx.fan(assets.fanTile?.source, w, anchor, hold.contact, x, near, spread, step);
        } else {
          ctx.beginPath();
          ctx.moveTo(x - near, anchor);
          ctx.lineTo(x + near, anchor);
          ctx.lineTo(Math.min(w, x + spread), hold.contact);
          ctx.lineTo(Math.max(0, x - spread), hold.contact);
          ctx.closePath();
          ctx.clip();
          const low = Math.min(anchor, hold.contact), high = Math.max(anchor, hold.contact);
          if (assets.fanTile) {
            tileFrame(ctx, assets.fanTile, [0, low, w, separation], step / assets.fanTile.width);
          } else {
            ctx.lineWidth = step * 0.37;
            ctx.strokeStyle = "#f8f6ff";
            ctx.beginPath();
            for (let p = -separation; p < w; p += step) {
              ctx.moveTo(p, high);
              ctx.lineTo(p + separation, low);
            }
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    const stripes = rail && railFrame("longTrackStripe", 0);
    const edges = rail && railFrame("longTrackEdge", 0);
    if (animated) {
      tile(animated, 1);
    } else if (rail && stripes && edges && opt.original) {
      ctx.globalCompositeOperation = "screen";
      tile(stripes, rail.stripes);
      tile(edges, rail.edges * 0.86);
      ctx.globalCompositeOperation = "source-over";
    } else if (art && opt.original) {
      tile(hold.active && idle ? idle : art, rail?.stripes ?? (0.22 + 0.78 * clamp((entry - 0.70) / 0.16)));
      if (fill) litTrack(x, hold.start, hold.contact, hold.end, width, fill);
    } else if (cross) {
      ctx.save();
      ctx.globalAlpha *= rail?.stripes ?? 1;
      for (const side of [-1, 1])
        line(x + side * width / 2, from, x + side * width / 2, to, "#c7cde38e", 1);
      ctx.restore();
    } else {
      const step = Math.max(3, width * 0.22);
      const direction = hold.end === to ? -1 : 1;
      for (let offset = step * 0.5; offset <= span; offset += step) {
        const y = hold.end + direction * offset;
        line(x - width * 0.28, y, x + width * 0.28, y, "#edefecba", 1.6);
      }
    }

    if (rail && rail.width < 0.16 && opt.original) {
      ctx.save();
      ctx.globalAlpha *= 0.58;
      ctx.setLineDash([2, 2]);
      line(x, from, x, to, "#efe7de", Math.max(0.65, radius * 0.021));
      ctx.restore();
    }
    if (rail && rail.flash > 0) {
      ctx.save();
      ctx.globalAlpha *= rail.flash * strength;
      const flashWidth = Math.max(1, width * rail.flash * 0.27);
      line(x, from, x, to, "#f5f7ff", flashWidth);
      ctx.restore();
    }

    ctx.restore();
  }

  function holdFlame(note: Note, x: number) {
    const hold = holdGeometry(note);
    const age = time - note.at;
    const cross = note.type === 2;
    if (hold.active && !hold.released && strength > 0) {
      ctx.save();
      const behind = Math.sign(pos.page.scan_line_direction);
      const padding = Math.min(radius * (cross ? 0.74 : 0.53), Math.abs(hold.contact - noteY(note)) * 0.49);
      const contactY = hold.contact + behind * padding + (cross ? radius * 0.27 : 0);
      const contactColor = cross ? "#ffcf73" : "#ffbc75";
      if (!scene) gleam(x, contactY, radius * 1.35, contactColor, strength * 0.87);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha *= strength;
      const key = cross ? "longFire" : "fire";
      if (cross) ctx.globalAlpha *= clamp((note.end - time) / 0.18);
      const duration = sprites.clips.longTrackHold?.duration || 38 / 30;
      const closing = cross ? longRailTime(age, note.end - note.at, duration) / duration : 0;
      const flameScale = radius * (cross ? 3.25 * (1 - closing * 0.62) : 2.72) / artScale.hold;
      if (!sprite(key, opt.soft ? 0.11 : age, x, contactY, flameScale))
        gleam(x, contactY, radius * 1.1, "#fff0bc", 0.7);
      else if (!opt.soft && age > 0.08) {
        ctx.globalAlpha *= 0.96;
        sprite(key, age - 0.08, x, contactY + behind * padding * 0.48, flameScale);
      }
      ctx.restore();
    }
  }

  function judgment({ kind, at, x, y, size }: Impact) {
    const { frameTime, opacity } = judgmentMotion(kind, time - at);
    if (opacity <= 0) return;
    const center = y + (kind === "long" ? 0 : size * 0.27);
    ctx.save();
    ctx.globalAlpha = Math.min(1, strength * 1.21) * opt.alpha / 100 * opacity;
    ctx.globalCompositeOperation = "source-over";
    if (!sprite("goldJudgment", frameTime, x, center, size * 0.0112)) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.letterSpacing = "0.18em";
      ctx.font = "italic 700 " + Math.max(8, size * 0.41) + "px Segoe UI, sans-serif";
      ctx.fillStyle = "#ffe45e";
      ctx.shadowColor = "#ffd637";
      ctx.shadowBlur = size * 0.14;
      ctx.fillText("PERFECT", x, center);
    }
    ctx.restore();
  }

  const flickScale = (size: number) => size * 2.48 / artScale.flick;

  function release({ kind, id, at, x, y, size }: Impact) {
    const linked = scene && kind === "click" && isClickDrag(score.byId.get(id)?.type ?? -1);
    const motion = hitMotion(kind, time - at + (linked ? 1 / 60 : 0));
    const art = hitSequence[kind];
    const intensity = strength * opt.alpha / 100;
    const spread = Math.sqrt(motion.progress);
    ctx.save();
    ctx.globalAlpha = intensity;
    const clip = sprites.clips[art.burst];
    if (scene && clip) {
      // These frames already contain a coloured halo, broken rings and debris.
      // Composite the body normally so overlapping chains retain their hue.
      const age = time - at;
      const elapsed = Math.max(0, motion.elapsed);
      const sample = linked ? elapsed : kind === "click" ? Math.max(0, elapsed - 0.024) * 0.84 : elapsed * (kind === "drag" ? 0.82 : 1);
      const scale = size * (kind === "flick" ? 0.0118 : kind === "drag" ? 0.0117 : 0.0127);
      if (motion.elapsed < 0) {
        const note = score.byId.get(id);
        const key = note?.type === 7 || kind === "drag" ? "child" : kind === "click" ? "clickIdle" : kind;
        if (kind === "flick") {
          const alternate = note && !rising(note);
          if (opt.soft) sprite("flick", Infinity, x, y, flickScale(size), alternate);
          else if (!sprite("flickContact", age, x, y, flickScale(size), alternate))
            sprite(art.burst, 0, x, y, scale);
        } else sprite(key, Infinity, x, y, key === "child" ? scale * 0.42 : scale, note && rising(note), note?.type === 7);
      } else if (sample < clip.duration) {
        const chain = kind === "drag";
        const active = 1 - clamp((sample - clip.duration * 0.74) / (clip.duration * 0.26));
        ctx.globalAlpha = Math.min(1, intensity * (chain ? 0.98 : 1.17)) * active;
        const target = score.byId.get(id);
        sprite(art.burst, sample, x, kind === "click" ? y + size * 0.19 : y, scale, kind === "flick" && target && !rising(target));
        if (chain && elapsed < 0.15 && !opt.soft) {
          ctx.globalAlpha *= 0.22;
          ctx.globalCompositeOperation = "lighter";
          sprite("dragFlash", elapsed, x, y, size / 68);
        }
      }
      ctx.restore();
      return;
    }
    ctx.globalCompositeOperation = "lighter";
    if (motion.flash > 0 && !opt.soft) {
      gleam(x, y, size * 2.25, "#d8ffef", motion.flash * 0.77);
      ctx.save();
      ctx.globalAlpha *= motion.flash;
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      const core = size * (0.90 + motion.flash * 0.16);
      pill(-core, -core, core * 2, core * 2, "#f1fff5");
      ctx.restore();
    }

    gleam(x, y, size * (2.48 + spread * 0.71), art.color, motion.glow * 0.95);
    gleam(x, y, size * 1.13, "#effdf9", motion.contact * (opt.soft ? 0.28 : 0.73));

    const atlas = sprites.clips[art.burst];
    const sample = motion.elapsed;
    if (motion.atlas > 0 && atlas && sample < atlas.duration) {
      const start = opt.soft ? clamp(motion.elapsed / 0.055) : 1;
      ctx.globalAlpha = intensity * motion.atlas * start;
      sprite(art.burst, sample, x, y, size * art.scale / art.pixels);
    }

    if (motion.ripple > 0) {
      ctx.globalAlpha = intensity * motion.ripple * (opt.soft ? 0.44 : 0.76);
      const distance = size * (0.99 + spread * 1.28);
      ring(x, y, distance, art.color, Math.max(0.75, size * (0.084 - spread * 0.048)));
      if (!opt.soft) {
        ctx.globalAlpha *= 0.61;
        ring(x, y, distance * 0.87, "#ffe5a7", Math.max(0.7, size * 0.041));
      }
    }

    if (motion.streak > 0 && !opt.soft) {
      ctx.globalAlpha = intensity * motion.streak * 0.80;
      const span = size * (1.37 + spread * 1.09);
      const pitch = kind === "flick" ? -0.30 : 0.13;
      for (const side of [-1, 1]) {
        line(x + side * span * 0.57, y + side * size * pitch,
          x + side * span, y + side * size * (pitch - 0.08), "#e8fff5", size * 0.07);
        line(x + side * span * 0.48, y + side * size * (pitch + 0.18),
          x + side * span * 0.85, y + side * size * (pitch + 0.18), art.color, size * 0.065);
      }
    }

    if (motion.scatter > 0) {
      const count = opt.soft ? 7 : kind === "drag" ? 16 : 21;
      const seed = (id % 43) * 0.38;
      for (let i = 0; i < count; i++) {
        const angle = seed + i * 2.39996;
        const speed = 0.66 + ((i * 7) % 13) * 0.059;
        const travel = size * (0.43 + spread * 2.07) * speed;
        const part = Math.max(0.8, size * (i % 5 === 0 ? 0.16 : 0.093) * (1 - motion.progress * 0.55));
        ctx.globalAlpha = intensity * motion.scatter * (i % 4 === 0 ? 0.92 : 0.64);
        ctx.fillStyle = i % 4 === 0 ? "#effce6" : art.color;
        const horizontal = kind === "flick" ? 1.63 : 1.18;
        ctx.fillRect(x + Math.cos(angle) * travel * horizontal, y + Math.sin(angle) * travel, part * (i % 5 === 0 ? 2.7 : 1), part);
      }
    }

    if (!scene && motion.label > 0) {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = intensity * motion.label;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.letterSpacing = "0.07em";
      ctx.font = "700 " + Math.max(8, size * 0.60) + "px Segoe UI, sans-serif";
      ctx.fillStyle = "#ffe288";
      ctx.shadowColor = "#e8ac427d";
      ctx.shadowBlur = size * 0.20;
      ctx.fillText("PERFECT", x, y - size * (0.10 + motion.progress * 0.36));
    }
    ctx.restore();
  }

  function holdPad(note: Note, x: number, color: string) {
    const hold = holdGeometry(note);
    const kind = note.type === 2 ? "long" : "hold";
    const y = noteY(note);
    const padRadius = kind === "long" ? longRadius : radius;
    const spriteScale = padRadius * (kind === "hold" ? 3.04 : 2.90) / artScale[kind];
    if (hold.released) {
      if (strength > 0)
        impacts.push({ kind, id: note.id, at: note.end, x, y: kind === "long" ? y : hold.end, size: padRadius });
      return;
    }

    const age = Math.max(0, time - note.at);
    const press = hold.active && !opt.soft ? (1 - clamp(age / 0.16)) ** 2 : 0;
    const scale = 0.62 + 0.38 * entrance(note);
    const width = radius * (note.type === 2 ? 1.84 : 1.58) * scale * (1 + press * 0.19);
    const height = radius * scale * (0.92 - press * 0.23);
    if (hold.active) {
      if (age < 0.03 && !opt.soft && sprite(kind + "Idle", 0, x, y, spriteScale, rising(note))) return;
      if (opt.original && !sprites.clips[kind + "Button"]) {
        ctx.save();
        ctx.globalAlpha *= 0.84 * clamp((age - 0.04) / 0.16);
        ctx.beginPath();
        ctx.arc(x, y, radius * 1.69, 0, Math.PI * 2);
        ctx.fillStyle = "#0d1225";
        ctx.fill();
        ctx.restore();
      }
      const shimmer = opt.soft ? 0.65 : 0.68 + 0.15 * Math.sin(age * 14 + note.id);
      if (!scene || !sprites.clips[kind + "Back"])
        gleam(x, y, radius * 2.17, color, strength * (shimmer + press * 0.34) * 0.31);
      if (opt.original && strength > 0) {
        const back = kind + "Back";
        const initial = sprites.clips[back]?.duration ?? 0;
        ctx.save();
        ctx.globalAlpha *= strength;
        if (opt.soft || age < initial) sprite(back, opt.soft ? 0.10 : age, x, y, spriteScale);
        else sprite(back + "Loop", age - initial, x, y, spriteScale);
        if (press > 0 && kind === "hold") {
          ctx.globalAlpha *= press * 0.4;
          sprite("holdPress", age, x, y, spriteScale);
        }
        ctx.restore();
      }
      if (sprite(kind + "Button", opt.soft ? 0 : age, x, y, spriteScale, rising(note))) {
        if (hold.progress > 0) {
          const start = -Math.PI / 2;
          const { filled, visible } = ringAngles(hold.progress);
          const end = start + visible;
          const tip = start + filled;
          const rad = padRadius * 1.68;
          const fillColor = kind === "long" ? "#e4bb3e" : "#9d4b51";
          const mask = assets.ring;
          if (mask) {
            // The original ring is centred at radius 299 in a 1000 px mask.
            const side = rad / 0.299;
            if (ctx instanceof WebGLStage) {
              ctx.holdRing(mask.source, x, y, side, filled, visible, fillColor);
            } else {
              for (const [a, b, source] of [[start, tip, tint(mask, fillColor)], [tip, end, mask.source]] as const) {
                if (a >= b) continue;
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.arc(x, y, side / 2, a, b);
                ctx.clip();
                ctx.drawImage(source, x - side / 2, y - side / 2, side, side);
                ctx.restore();
              }
            }
            return;
          }
          ctx.lineCap = "butt";
          ctx.lineWidth = Math.max(1.6, radius * 0.18);
          ctx.beginPath();
          ctx.arc(x, y, rad, start, tip);
          ctx.strokeStyle = fillColor;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, rad, tip, end);
          ctx.strokeStyle = "#fffdfb";
          ctx.stroke();
          ctx.lineCap = "round";
        }
        return;
      }
    } else {
      const duration = sprites.clips[kind]?.duration ?? 0;
      const elapsed = clipAge(duration, note);
      if (elapsed >= duration && sprite(kind + "Idle", 0, x, y, spriteScale, rising(note))) return;
      if (sprite(kind, elapsed, x, y, spriteScale, rising(note))) return;
    }
    pill(x - width / 2, y - height / 2, width, height, color);
    pill(x - width / 2 + 2, y - height / 2 + 2, width - 4, height - 4, "#15152a");
    const bar = width * 0.64;
    const barHeight = Math.max(1.8, radius * 0.12);
    pill(x - bar / 2, y - barHeight / 2, bar, barHeight, color + "55");
    if (hold.active) {
      pill(x - bar / 2, y - barHeight / 2, bar * hold.progress, barHeight, "#fff5de");
    } else {
      pill(x - bar / 2, y - barHeight / 2, bar * 0.23, barHeight, color);
    }
  }

  function token(note: Note, x: number, y: number, color: string, size: number) {
    const next = note.next_id > 0 ? score.byId.get(note.next_id) : undefined;
    const kind = noteClips[note.type] ?? "click";
    const link = kind === "drag" || kind === "child";
    ctx.save();
    ctx.translate(x, y);
    if (next && kind === "drag") ctx.rotate(dragRotation(xAt(next.x) - x, noteY(next) - y));
    const duration = sprites.clips[kind]?.duration ?? 0;
    const magnification = note.type === 7 ? 1.60 : kind === "child" ? 1.42 : kind === "drag" ? 1.94 : 2.25;
    const scale = kind === "flick" ? flickScale(size) : size * magnification / artScale[kind];
    const elapsed = nodeAge(note.type, clipAge(duration, note));
    const up = kind === "flick" ? !rising(note) : rising(note);
    if (sprite(kind, elapsed, 0, 0, scale, up, note.type === 7)) {
      ctx.restore();
      return;
    }
    const wide = size * (link ? 1.1 : 1.48);
    const tall = size * (link ? 0.78 : 1.03);
    pill(-wide / 2, -tall / 2, wide, tall, color);
    pill(-wide / 2 + 2, -tall / 2 + 2, wide - 4, tall - 4, "#10172a");
    if (note.type === 5) {
      for (const offset of [-size * 0.19, size * 0.14]) {
        line(offset - size * 0.17, -size * 0.19, offset + size * 0.02, 0, color, 1.6);
        line(offset + size * 0.02, 0, offset - size * 0.17, size * 0.19, color, 1.6);
      }
    } else {
      pill(-size * 0.25, -size * 0.09, size * 0.5, size * 0.18, color);
    }
    if (note.has_sibling || note.type === 6 || note.type === 7)
      ring(0, 0, size * 0.99, color + "85", 1);
    ctx.restore();
  }

  ctx.save();
  if (!(ctx instanceof WebGLStage)) ctx.clearRect(0, 0, w, h);
  ctx.lineCap = "round";
  if (scene) drawBackdrop(ctx, w, h, info.mediaTime, info.duration, scene, opt, tuning.background, info.cover);
  drawBounds(
    ctx, w, top, bottom, time, scene?.layers.bounds, turn, opt.soft || !opt.effects,
    tuning.boundary, assets.boundary,
  );

  if (scene && strength > 0 && !opt.soft && pos.milestoneTime !== undefined)
    drawComboTrail(ctx, w, h, time - pos.milestoneTime, pos.completed, scene.layers.combo.alpha * strength, assets);

  if (opt.pages) {
    ctx.save();
    ctx.setLineDash([3, 6]);
    for (let i = 1; i < 8; i++) {
      const x = xAt(i / 8), y = yAt(i / 8);
      line(x, top, x, bottom, "#a5daff47", 1);
      line(w * 0.025, y, w * 0.975, y, "#a5daff47", 1);
    }
    ctx.font = "12px monospace";
    ctx.fillStyle = "#d9fbff";
    ctx.fillText("P" + (pos.index + 1) + "  " + pos.page.start_tick + " – " + pos.page.end_tick, w * 0.04, bottom + 17);
    ctx.restore();
  }

  // A later note can start entering before an earlier one with a shorter clip.
  let lookahead = lead;
  if (scene) for (const kind of noteClips)
    lookahead = Math.max(lookahead, (sprites.clips[kind]?.duration ?? 0) * previewScale);
  let last = first;
  while (last < score.notes.length && score.notes[last]!.at <= time + lookahead) last++;
  for (let i = first; i < last; i++) {
    const note = score.notes[i]!;
    if (!shown(note) || note.at > time + leadFor(note)) continue;
    const x = xAt(note.x), color = colorFor(note);
    ctx.globalAlpha = entrance(note) * opt.alpha / 100;
    drag(note, x, noteY(note), color);
    if (note.hold_tick > 0 && note.end > time)
      holdRail(note, x);
  }

  for (let i = last - 1; i >= first; i--) {
    const note = score.notes[i]!;
    if (!shown(note) || note.at > time + leadFor(note) || note.end + impactTail <= time) continue;
    const x = xAt(note.x), target = noteY(note);
    const color = colorFor(note);
    const size = radius * (note.type === 4 || note.type === 7 ? 0.60 : 1);
    const alpha = entrance(note);
    const drop = note.type === 8 || note.type === 9;
    const start = note.NoteDirection ? h : 0;
    const y = drop ? target + (start - target) * clamp((note.at - time) / leadFor(note)) : target;
    const tap = opt.original && (note.type === 0 || note.type === 6);
    const entry = tap && time < note.at ? tapEntrance(note.at - time, leadFor(note)) : undefined;
    ctx.globalAlpha = (entry?.opacity ?? alpha) * opt.alpha / 100;
    if (note.hold_tick > 0) {
      // A normal Hold masks the burning track under its fixed pad. On a
      // cross-page hold the spark is in front when it crosses that pad.
      const active = time >= note.at && time < note.end;
      if (active && note.type === 1) holdFlame(note, x);
      holdPad(note, x, color);
      if (active && note.type === 2) holdFlame(note, x);
    } else if (time < note.at) {
      if (drop) {
        line(x, y, x, target, color + "77", 1.5);
        ring(x, target, size * 0.57, color + "99", 1.5);
      }
      if (entry && !sprites.clips.click) gleam(x, y, size * 1.94, color, entry.focus * strength * 0.16);
      token(note, x, y, color, size * (scene ? 1 : 0.66 + 0.34 * alpha));
    } else if (strength > 0) {
      const kind = hitKind(note.type);
      const impactSize = kind === "drag" || note.type === 7 ? radius : size;
      impacts.push({ kind, id: note.id, at: note.at, x, y, size: impactSize });
    }

    if (opt.ids && time < note.end) {
      const labelY = Math.max(12, y - size - 7);
      ctx.font = "bold 12px monospace";
      ctx.textAlign = "center";
      pill(x - 20, labelY - 11, 40, 15, "#0a1221e0");
      ctx.fillStyle = "#f5f6ff";
      ctx.fillText("#" + note.id, x, labelY);
    }
  }
  drawFollowers();
  impacts.sort((a, b) => a.at - b.at || a.id - b.id);
  for (const impact of impacts) release(impact);

  // Keep the scan visible across pads, moving drag heads and hit sprites.
  const scanLayer = scene?.layers.line;
  const scanColor = (scene?.hint && !scene.hint.dense && !opt.soft)
    ? scene.hint.color.slice(0, 7)
    : opt.color;
  const span = w * (scanLayer?.reveal ?? 1);
  const left = (w - span) / 2;
  ctx.save();
  ctx.globalAlpha = scanLayer?.alpha ?? 1;
  const halo = scene ? h * 0.012 : 14;
  const band = ctx.createLinearGradient(0, scan - halo, 0, scan + halo);
  band.addColorStop(0, scanColor + "00");
  band.addColorStop(0.5, scanColor + (scene ? "19" : "66"));
  band.addColorStop(1, scanColor + "00");
  ctx.fillStyle = band;
  const lineAlpha = ctx.globalAlpha;
  ctx.globalAlpha = lineAlpha * opt.glow / 100;
  ctx.fillRect(left, scan - halo, span, halo * 2);
  ctx.globalAlpha = lineAlpha;
  ctx.fillStyle = scanColor;
  const lineWidth = scene ? Math.max(1, opt.width * h / 330) : opt.width;
  ctx.fillRect(left, scan - lineWidth / 2, span, lineWidth);
  if (!scene && span > 20) {
    const direction = -pos.page.scan_line_direction;
    for (const x of [left + 10, left + span - 10]) {
      line(x - 3, scan, x, scan + direction * 5, "#effaff", 1);
      line(x, scan + direction * 5, x + 3, scan, "#effaff", 1);
    }
  }
  ctx.restore();

  if (scene) for (const impact of impacts) judgment(impact);
  ctx.restore();
  if (scene) drawHud(ctx, w, h, info, score, time, pos, scene, opt.soft);
  if (ctx instanceof WebGLStage) ctx.flush();
}
