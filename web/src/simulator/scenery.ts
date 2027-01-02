import type { StageContext } from "./gpu";
import { tileFrame, type Frame } from "./animation";
import { backdropOpening } from "./effectTiming";
import type { Scene } from "./performance";
import { clamp, type Options } from "./score";
import type { LayerTuning } from "./uiLayers";

export function drawBackdrop(
  ctx: StageContext,
  w: number,
  h: number,
  time: number,
  duration: number,
  scene: Scene,
  opt: Options,
  design: LayerTuning["background"],
  cover: boolean,
) {
  const brightness = opt.light / 100;
  const tint = Math.min(0.65, 0.26 + design.gain * 0.64) * brightness;
  ctx.save();
  if (!cover) {
    ctx.fillStyle = "#10151e";
    ctx.fillRect(0, 0, w, h);
    const matte = ctx.createLinearGradient(0, 0, w, h);
    matte.addColorStop(0, "#182432");
    matte.addColorStop(0.53, "#31313b");
    matte.addColorStop(1, "#18202d");
    ctx.globalAlpha = tint;
    ctx.fillStyle = matte;
    ctx.fillRect(0, 0, w, h);
  }
  if (scene.hint && !scene.hint.dense && opt.effects) {
    const envelope = clamp(scene.age / 0.18) * (1 - clamp(scene.age / 1.333));
    const light = ctx.createRadialGradient(w * 0.83, h * 0.61, 0, w * 0.83, h * 0.61, w * 0.58);
    light.addColorStop(0, scene.hint.color.slice(0, 7));
    light.addColorStop(1, "#00000000");
    ctx.globalAlpha = tint * envelope * (opt.soft ? 0.12 : 0.26);
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
  }

  const veil = ctx.createLinearGradient(0, 0, 0, h);
  const header = clamp(design.headerHeight / 780, 0.25);
  veil.addColorStop(0, "#090e18cb");
  veil.addColorStop(header, "#090e1822");
  veil.addColorStop(0.80, "#090e1804");
  veil.addColorStop(1, "#090e189c");
  ctx.globalAlpha = 1;
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, w, h);

  const open = opt.soft || !opt.effects ? 1 : backdropOpening(time, duration);
  if (open < 1) {
    const reach = open * 0.64;
    const feather = 0.08 + open * 0.06;
    const shadow = ctx.createLinearGradient(0, 0, 0, h);
    shadow.addColorStop(clamp(0.5 - reach - feather), "#090e18");
    shadow.addColorStop(clamp(0.5 - reach), "#090e1800");
    shadow.addColorStop(clamp(0.5 + reach), "#090e1800");
    shadow.addColorStop(clamp(0.5 + reach + feather), "#090e18");
    ctx.globalAlpha = 1 - open ** 2;
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

export function drawBounds(
  ctx: StageContext,
  w: number,
  top: number,
  bottom: number,
  time: number,
  layer: Scene["layers"]["bounds"] | undefined,
  turn: { side: number; age: number } | undefined,
  calm: boolean,
  design: LayerTuning["boundary"],
  texture?: Frame,
) {
  const alpha = layer ? layer.alpha * Math.min(1, design.opacity * 1.7) : 1;
  const reveal = layer?.reveal ?? 1;
  if (alpha <= 0 || reveal <= 0) return;
  const width = w * (layer ? 1 : 0.95) * reveal;
  const left = (w - width) / 2;
  const spacing = Math.max(23, w * 0.09);
  const drift = calm ? 0 : time * design.cycles * spacing;
  const thickness = Math.max(2, design.thickness * (bottom - top) / 320);

  for (const [side, y] of [top, bottom].entries()) {
    const pulse =
      !calm && turn?.side === side
        ? (1 - clamp(turn.age / design.reboundDuration)) ** 2
        : 0;
    ctx.save();
    ctx.globalAlpha = alpha;
    const line = ctx.createLinearGradient(left, y, left + width, y);
    line.addColorStop(0, "#779bdb36");
    line.addColorStop(0.5, side === 0 ? "#a3bdfb66" : "#bd9eed66");
    line.addColorStop(1, "#779bdb36");
    ctx.fillStyle = line;
    if (!layer) ctx.fillRect(left, y - 0.5, width, 1);
    if (layer) {
      const outward = side === 0 ? -1 : 1;
      const travel = outward * drift + spacing * 0.4;
      const offset = ((travel % spacing) + spacing) % spacing;
      const length = thickness * (1 + (design.reboundScale - 1) * pulse);
      ctx.beginPath();
      ctx.rect(left, y - length - 2, width, length * 2 + 4);
      ctx.clip();
      ctx.globalAlpha = alpha * (0.59 + 0.34 * pulse);
      if (texture) {
        // The opaque tick is at the start of the exported repeating cell.
        tileFrame(ctx, texture, [left, y - length / 2, width, length],
          spacing / texture.width, [offset, 0], length / texture.height);
      } else {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(1, thickness * 0.43) + pulse * 0.75;
        ctx.beginPath();
        for (let x = left + offset - spacing; x < left + width + spacing; x += spacing) {
          ctx.moveTo(x, y - length / 2);
          ctx.lineTo(x, y + length / 2);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
