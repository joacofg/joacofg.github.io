// Ported from Nebula's console/src/lib/router-replay.ts
// (https://github.com/joacofg/nebula.ai, console/src/lib/router-replay.ts).
//
// A TypeScript port of the learned router's selection rule, run over the
// out-of-fold replay exported by `scripts.router.train`. It must agree with
// `src/nebula/services/learned_router.py` and `scripts/router/frontier.py`:
// the golden test checks it against every operating point of the real file.

export type Tier = 'local' | 'economy' | 'frontier';

/** One prompt of the replay; `text` is kept only for a few short samples. */
export type ReplayRow = {
  key: string;
  lang: string;
  text?: string;
  p_local: number;
  p_economy: number;
  local_ok: boolean;
  economy_ok: boolean;
  cost_economy: number;
  cost_frontier: number;
};

export type ReplayOperatingPoint = {
  tau_local: number;
  tau_economy: number;
  quality: number;
  cost_per_prompt: number;
};

/** The site's copy of Nebula's replay, built by `scripts/build-router-data.mjs`. */
export type RouterData = {
  source: { repo: string; commit: string };
  rows: ReplayRow[];
  operating_points: ReplayOperatingPoint[];
  all_frontier_cost: number;
  nested: Record<'0.9' | '0.95', { vs_all_frontier: number; vs_all_frontier_ci95: [number, number] }>;
};

// A target no measured point reaches: every prompt goes to the frontier model.
const ALL_FRONTIER: ReplayOperatingPoint = {
  tau_local: Number.POSITIVE_INFINITY,
  tau_economy: Number.POSITIVE_INFINITY,
  quality: 1,
  cost_per_prompt: Number.NaN,
};

export function operatingPoint(points: readonly ReplayOperatingPoint[], target: number): ReplayOperatingPoint {
  // A measured quality of 1.0 means no cheap pick failed out of fold, not that
  // none can: a target of perfection gets the reference model.
  if (target >= 1.0) {
    return ALL_FRONTIER;
  }
  const ordered = [...points].sort((a, b) => a.cost_per_prompt - b.cost_per_prompt || b.quality - a.quality);
  return ordered.find((p) => p.quality >= target) ?? ALL_FRONTIER;
}

export function routeRow(row: ReplayRow, point: ReplayOperatingPoint): Tier {
  if (row.p_local >= point.tau_local) {
    return 'local';
  }
  if (row.p_economy >= point.tau_economy) {
    return 'economy';
  }
  return 'frontier';
}

export function tierOutcome(row: ReplayRow, tier: Tier): { cost: number; ok: boolean } {
  if (tier === 'local') {
    return { cost: 0, ok: row.local_ok };
  }
  if (tier === 'economy') {
    return { cost: row.cost_economy, ok: row.economy_ok };
  }
  // The frontier tier is the reference, so it counts as sufficient by definition.
  return { cost: row.cost_frontier, ok: true };
}

/** Cost per prompt, share judged good enough, and the fraction of prompts each tier took. */
export function evaluate(
  rows: readonly ReplayRow[],
  point: ReplayOperatingPoint,
): { costPerPrompt: number; quality: number; share: Record<Tier, number> } {
  const counts: Record<Tier, number> = { local: 0, economy: 0, frontier: 0 };
  let cost = 0;
  let ok = 0;
  for (const r of rows) {
    const tier = routeRow(r, point);
    const outcome = tierOutcome(r, tier);
    counts[tier] += 1;
    cost += outcome.cost;
    ok += outcome.ok ? 1 : 0;
  }
  const n = rows.length;
  if (n === 0) {
    return { costPerPrompt: 0, quality: 0, share: counts };
  }
  return {
    costPerPrompt: cost / n,
    quality: ok / n,
    share: { local: counts.local / n, economy: counts.economy / n, frontier: counts.frontier / n },
  };
}

/** The fraction of the all-frontier cost a policy avoids. */
export function saving(costPerPrompt: number, allFrontierCost: number): number {
  return 1 - costPerPrompt / allFrontierCost;
}
