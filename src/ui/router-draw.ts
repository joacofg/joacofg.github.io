import type { Tier } from '../engine/router/cascade';
import { progressAt, type ReplayPlan } from '../engine/router/replay';
import type { RouterRunView } from '../engine/router/view';
import { ORDER, slotAt, travelAt, type Geometry, type Point } from './router-geometry';

export type Inks = { tones: Record<Tier, string>; ink: string; dim: string };

/** One frame of the replay: the run on screen (none while idle) and the replay time. */
export type Scene = { view: RouterRunView; plan: ReplayPlan; phase: 'routing' | 'done'; t: number } | null;

/** What a frame showed, for the numbers and the riding label. */
export type Frame = {
  landed: number;
  filled: number;
  hollow: number;
  counts: Record<Tier, number>;
  cost: number;
  baseline: number;
  /** The sample prompt riding now, and where its dot is; none between them. */
  rider: { text: string; at: Point } | null;
};

type Square = { x: number; y: number; size: number };

/**
 * A landed dot of `size` CSS pixels at `slot`, and the hole a not-good-enough
 * answer has cut out of it, on whole device pixels at `ratio`, so neither edge
 * smears at a ratio of 1. The ring is about a quarter of the dot, at least one
 * device pixel, and leaves a hole of at least one.
 */
export function markBox(slot: { x: number; y: number }, size: number, ratio: number): { outer: Square; hole: Square } {
  const px = 1 / ratio;
  const snap = (v: number) => Math.round(v * ratio) / ratio;
  const outer = { x: snap(slot.x), y: snap(slot.y), size: Math.max(px, snap(size)) };
  let ring = Math.max(px, snap(size / 4));
  if (outer.size - 2 * ring < px) ring = Math.max(px, Math.floor(((outer.size - px) / 2) * ratio) / ratio);
  const hole = { x: outer.x + ring, y: outer.y + ring, size: Math.max(0, outer.size - 2 * ring) };
  return { outer, hole };
}

/**
 * Draws one frame on `ctx`, already scaled to CSS pixels: the three routes
 * (solid for the path taken, dimmed for the rest), then every dot that has
 * left, travelling or landed in its slot. A prompt whose answer was not good
 * enough lands hollow, so that state never rests on colour.
 */
export function drawFrame(ctx: CanvasRenderingContext2D, geo: Geometry, scene: Scene, inks: Inks): Frame {
  const frame: Frame = {
    landed: 0,
    filled: 0,
    hollow: 0,
    counts: { local: 0, economy: 0, frontier: 0 },
    cost: 0,
    baseline: 0,
    rider: null,
  };

  // Which path is solid: the sample prompt riding now (or the last one), or every lane that took prompts once the run is over.
  let rider = -1;
  if (scene?.phase === 'routing') {
    for (const i of scene.plan.featured) if (progressAt(scene.plan, i, scene.t) > 0) rider = i;
  }
  const taken = new Set<Tier>();
  if (scene?.phase === 'done') for (const tier of ORDER) if (scene.view.share[tier] > 0) taken.add(tier);
  if (scene && rider >= 0) taken.add(scene.view.dots[rider].tier);

  ctx.lineWidth = 2;
  ctx.lineJoin = 'miter';
  for (const solid of [false, true]) {
    for (const tier of ORDER) {
      if (solid !== taken.has(tier)) continue;
      ctx.strokeStyle = solid ? inks.ink : inks.dim;
      ctx.beginPath();
      geo.routes[tier].forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    }
  }
  if (!scene) return frame;

  const { view, plan, t } = scene;
  const size = geo.pitch - 1;
  // The canvas is scaled to CSS pixels; landed dots are snapped to the device's own.
  const ratio = ctx.getTransform().a || 1;
  view.dots.forEach((dot, i) => {
    const p = progressAt(plan, i, t);
    if (p === 0) return;
    const slot = slotAt(geo, dot.tier, plan.slot[i]);
    ctx.fillStyle = inks.tones[dot.tier];
    if (p === 1) {
      frame.landed++;
      frame.counts[dot.tier]++;
      frame.cost += dot.cost;
      frame.baseline += dot.baseline;
      const { outer, hole } = markBox(slot, size, ratio);
      ctx.fillRect(outer.x, outer.y, outer.size, outer.size);
      if (dot.ok) {
        frame.filled++;
      } else {
        frame.hollow++;
        ctx.clearRect(hole.x, hole.y, hole.size, hole.size);
      }
      return;
    }
    const at = travelAt(geo, dot.tier, slot, p);
    ctx.fillRect(at.x - size / 2, at.y - size / 2, size, size);
    if (i === rider && dot.text !== undefined) frame.rider = { text: dot.text, at };
  });
  return frame;
}
