import type { Tier } from './cascade';
import type { RoutedDot } from './view';

/** The replay's pacing at 1x, in screen milliseconds. */
export const REPLAY = {
  /** Dots leave the entry point in batches of this many, in row order. */
  batch: 25,
  /** Time between two batches leaving. */
  intervalMs: 60,
  /** Time a dot takes from the entry point to its lane. */
  travelMs: 900,
  /** A sample prompt rides slower, so its text can be read on the way. */
  featuredTravelMs: 1_150,
  /** Time between one sample prompt landing and the next one leaving. */
  featuredGapMs: 100,
  /** At most this many sample prompts ride, one at a time. */
  featured: 3,
  /** Only sample prompts this short ride with their text. */
  featuredMaxChars: 40,
} as const;

/** When each dot leaves and lands, and where in its lane it ends. All arrays are indexed like the dots. */
export type ReplayPlan = {
  launch: number[];
  travel: number[];
  /** The dots that ride with their prompt's text, in the order they ride. */
  featured: number[];
  /**
   * The dot's place in its lane: the answers that were good enough fill the
   * lane from the start in row order, the others fill it from the end.
   */
  slot: number[];
  /** The landing times of the batches, ascending: where Step stops. */
  stops: number[];
  endMs: number;
};

/** A few short sample prompts, evenly spread over the ones that carry text. */
function pickFeatured(dots: readonly RoutedDot[]): number[] {
  const short = dots.flatMap((d, i) => (d.text !== undefined && d.text.length <= REPLAY.featuredMaxChars ? [i] : []));
  const n = Math.min(REPLAY.featured, short.length);
  if (n <= 1) return short.slice(0, n);
  return Array.from({ length: n }, (_, k) => short[Math.round((k * (short.length - 1)) / (n - 1))]);
}

export function planReplay(dots: readonly RoutedDot[]): ReplayPlan {
  const launch = dots.map((_, i) => Math.floor(i / REPLAY.batch) * REPLAY.intervalMs);
  const travel: number[] = dots.map(() => REPLAY.travelMs);
  const featured = pickFeatured(dots);
  let free = 0;
  for (const i of featured) {
    launch[i] = Math.max(launch[i], free);
    travel[i] = REPLAY.featuredTravelMs;
    free = launch[i] + travel[i] + REPLAY.featuredGapMs;
  }

  const slot: number[] = new Array(dots.length);
  const counts: Record<Tier, number> = { local: 0, economy: 0, frontier: 0 };
  for (const d of dots) counts[d.tier] += 1;
  const good: Record<Tier, number> = { local: 0, economy: 0, frontier: 0 };
  const bad: Record<Tier, number> = { local: 0, economy: 0, frontier: 0 };
  dots.forEach((d, i) => {
    slot[i] = d.ok ? good[d.tier]++ : counts[d.tier] - 1 - bad[d.tier]++;
  });

  const batchEnds = new Map<number, number>();
  dots.forEach((_, i) => {
    const b = Math.floor(i / REPLAY.batch);
    batchEnds.set(b, Math.max(batchEnds.get(b) ?? 0, launch[i] + travel[i]));
  });
  const stops = [...new Set(batchEnds.values())].sort((a, b) => a - b);
  return { launch, travel, featured, slot, stops, endMs: stops.at(-1) ?? 0 };
}

/** How far dot `i` has travelled at time `t`: 0 before it leaves, 1 once it has landed. */
export function progressAt(plan: ReplayPlan, i: number, t: number): number {
  const p = (t - plan.launch[i]) / plan.travel[i];
  return p <= 0 ? 0 : p >= 1 ? 1 : p;
}

/** How many dots have landed by time `t`. */
export function landedAt(plan: ReplayPlan, t: number): number {
  let n = 0;
  for (let i = 0; i < plan.launch.length; i++) if (plan.launch[i] + plan.travel[i] <= t) n++;
  return n;
}

/** The first time after `t` at which another batch has landed; the end once everything has. */
export function nextStop(plan: ReplayPlan, t: number): number {
  return plan.stops.find((s) => s > t) ?? plan.endMs;
}
