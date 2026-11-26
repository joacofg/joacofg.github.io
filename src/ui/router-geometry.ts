import type { Tier } from '../engine/router/cascade';

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

/** The tiers in cascade order. */
export const ORDER: readonly Tier[] = ['local', 'economy', 'frontier'];

/** The largest distance between two dots in a lane, per figure size; the pitch shrinks from there until every lane fits. */
export const MAX_PITCH = { strip: 6, full: 10 } as const;
/** Below this pitch a dot is too small to read, so the lanes stop shrinking. */
const MIN_PITCH = 3;

/** What the figure's laid-out text measures, relative to the body that holds the canvas. */
export type Measured = {
  /** The body's own size. */
  width: number;
  height: number;
  entry: Box;
  gates: Record<'local' | 'economy', Box>;
  bins: Record<Tier, Box>;
  /** The figure's own text (entry, gates, lane labels, numbers), which the riding label must never cover. */
  text: Box[];
  /** The figure's padding around the body, where the riding label may also go. */
  pad: number;
};

export type Geometry = {
  /** The body's width in CSS pixels: the canvas is drawn at its device pixel ratio against it. */
  width: number;
  /** Each tier's path from the entry point to the mouth of its lane. */
  routes: Record<Tier, Point[]>;
  /** Each route's length. */
  lengths: Record<Tier, number>;
  bins: Record<Tier, Box>;
  /** Distance between two dots in a lane, and how many rows a lane holds. */
  pitch: number;
  rows: Record<Tier, number>;
  /** How many of each lane's prompts were answered well: the slots before the gap. */
  good: Record<Tier, number>;
  text: Box[];
  /** Where the riding label may go: the body plus the figure's padding around it. */
  room: Box;
};

export const ease = (p: number) => 1 - (1 - p) ** 3;
export const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
export const pathLength = (points: Point[]) => points.slice(1).reduce((sum, p, i) => sum + dist(points[i], p), 0);
const mid = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const byTier = <T>(f: (t: Tier) => T) => Object.fromEntries(ORDER.map((t) => [t, f(t)])) as Record<Tier, T>;

/** The point `s` along `points`, measured from the first. */
export function along(points: Point[], s: number): Point {
  for (let i = 1; i < points.length; i++) {
    const seg = dist(points[i - 1], points[i]);
    if (s <= seg) {
      const k = seg === 0 ? 0 : s / seg;
      return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * k, y: points[i - 1].y + (points[i].y - points[i - 1].y) * k };
    }
    s -= seg;
  }
  return points.at(-1)!;
}

/**
 * Each tier's path. Wide: Nebula's drawing, a stair (pass the local gate and
 * go right; fail it and drop to the economy gate; fail that and drop to
 * frontier). Narrow: a trunk down the left edge through both gates, with each
 * lane branching off it.
 */
export function routesFor(m: Pick<Measured, 'entry' | 'gates' | 'bins'>, wide: boolean): Record<Tier, Point[]> {
  const entry = mid(m.entry);
  const mouth = (t: Tier, y: number): Point => ({ x: m.bins[t].x, y });
  if (wide) {
    const y1 = mid(m.gates.local).y;
    const y2 = mid(m.gates.economy).y;
    const y3 = mid(m.bins.frontier).y;
    const x1 = mid(m.gates.local).x;
    const x2 = mid(m.gates.economy).x;
    const start = { x: entry.x, y: y1 };
    return {
      local: [start, mouth('local', y1)],
      economy: [start, { x: x1, y: y1 }, { x: x1, y: y2 }, mouth('economy', y2)],
      frontier: [start, { x: x1, y: y1 }, { x: x1, y: y2 }, { x: x2, y: y2 }, { x: x2, y: y3 }, mouth('frontier', y3)],
    };
  }
  const x = entry.x;
  const branch = (t: Tier): Point[] => [entry, { x, y: mid(m.bins[t]).y }, mouth(t, mid(m.bins[t]).y)];
  return byTier(branch);
}

/** The largest pitch up to `max` at which every lane fits its prompts, with one empty column before its hollow dots. */
export function fitPitch(bins: Record<Tier, Box>, good: Record<Tier, number>, share: Record<Tier, number>, max: number): number {
  const fits = (p: number) =>
    ORDER.every((t) => {
      const r = Math.floor(bins[t].h / p);
      const columns = Math.ceil(good[t] / r) + (share[t] > good[t] ? 1 + Math.ceil((share[t] - good[t]) / r) : 0);
      return r > 0 && columns <= Math.floor(bins[t].w / p);
    });
  let pitch = max;
  while (pitch > MIN_PITCH && !fits(pitch)) pitch--;
  return pitch;
}

/** The figure's geometry for one layout and one run: `dots` are the run's prompts (none before any data). */
export function buildGeometry(
  m: Measured,
  dots: readonly { tier: Tier; ok: boolean }[],
  { wide, maxPitch }: { wide: boolean; maxPitch: number },
): Geometry {
  const routes = routesFor(m, wide);
  const lengths = byTier((t) => pathLength(routes[t]));
  const good = byTier(() => 0);
  const share = byTier(() => 0);
  for (const d of dots) {
    share[d.tier]++;
    if (d.ok) good[d.tier]++;
  }
  const pitch = fitPitch(m.bins, good, share, maxPitch);
  const rows = byTier((t) => Math.max(1, Math.floor(m.bins[t].h / pitch)));
  const room = { x: -m.pad, y: -m.pad, w: m.width + 2 * m.pad, h: m.height + 2 * m.pad };
  return { width: m.width, routes, lengths, bins: m.bins, pitch, rows, good, text: m.text, room };
}

/**
 * Where slot `slot` of lane `tier` is: lanes fill column by column, left to
 * right; the answers that were not good enough start a column of their own,
 * one column after the rest.
 */
export function slotAt(geo: Pick<Geometry, 'bins' | 'pitch' | 'rows' | 'good'>, tier: Tier, slot: number): Point {
  const { bins, pitch, rows, good } = geo;
  const b = bins[tier];
  const r = rows[tier];
  const used = r * pitch;
  const column = slot < good[tier] ? Math.floor(slot / r) : Math.ceil(good[tier] / r) + 1 + Math.floor((slot - good[tier]) / r);
  const row = slot < good[tier] ? slot % r : (slot - good[tier]) % r;
  return { x: b.x + column * pitch, y: b.y + (b.h - used) / 2 + row * pitch };
}

/** Where a dot is `p` of the way (eased) from the entry point to its slot: along its route, then into the lane. */
export function travelAt(geo: Pick<Geometry, 'routes' | 'lengths'>, tier: Tier, slot: Point, p: number): Point {
  const route = geo.routes[tier];
  const mouth = route.at(-1)!;
  const s = ease(p) * (geo.lengths[tier] + dist(mouth, slot));
  return s <= geo.lengths[tier] ? along(route, s) : along([mouth, slot], s - geo.lengths[tier]);
}

const GAP = 6;

/**
 * Where the riding label of size `size` goes for a dot at `at`: above or
 * below the line the dot rides, to its right or left, one or two label
 * heights away; the side it took last (`side`) first while that stays clear.
 * Null when every side would cover the figure's text or leave its room.
 */
export function placeRide(
  geo: Pick<Geometry, 'text' | 'room'>,
  at: Point,
  size: { w: number; h: number },
  side: number,
): { x: number; y: number; side: number } | null {
  const { w, h } = size;
  const { text, room } = geo;
  const sides: Point[] = [];
  for (const dy of [-h - GAP, GAP, -2 * h - GAP, h + 2 * GAP]) for (const dx of [GAP, -w - GAP]) sides.push({ x: at.x + dx, y: at.y + dy });
  const clear = (p: Point) => {
    const b = { x: Math.max(room.x, Math.min(p.x, room.x + room.w - w)), y: p.y };
    const inside = b.y >= room.y && b.y + h <= room.y + room.h;
    const free = text.every((t) => b.x >= t.x + t.w || b.x + w <= t.x || b.y >= t.y + t.h || b.y + h <= t.y);
    return inside && free ? b : null;
  };
  for (const k of [side, ...sides.keys()]) {
    const b = sides[k] && clear(sides[k]);
    if (b) return { ...b, side: k };
  }
  return null;
}
