import type { Statement } from '../workflow/view';
import {
  evaluate,
  operatingPoint,
  routeRow,
  saving,
  tierOutcome,
  type ReplayOperatingPoint,
  type RouterData,
  type Tier,
} from './cascade';

/**
 * One prompt of the corpus after routing: the tier it went to, whether that
 * tier's answer was good enough, what it cost there and what the frontier
 * model would have cost.
 */
export type RoutedDot = { key: string; tier: Tier; ok: boolean; cost: number; baseline: number; text?: string };

export type RouterRunView = {
  /** The quality target, rounded to two decimals. */
  target: number;
  /** The operating point chosen for the target: its two gate thresholds. */
  point: ReplayOperatingPoint;
  /** One dot per row, in the data's row order. */
  dots: RoutedDot[];
  saving: number;
  quality: number;
  /** How many prompts each tier took; the counts sum to the corpus size. */
  share: Record<Tier, number>;
};

/** The three lanes in cascade order, with the model Nebula's evaluation used for each. */
export const TIERS: readonly { id: Tier; name: string; model: string }[] = [
  { id: 'local', name: 'Local', model: 'qwen2.5:7b' },
  { id: 'economy', name: 'Economy', model: 'claude-haiku-4.5' },
  { id: 'frontier', name: 'Frontier', model: 'gpt-4.1' },
];

/** Targets come from switches and sliders; two decimals keeps 0.95 - 0.05 on the 0.90 point. */
const roundTarget = (target: number) => Math.round(target * 100) / 100;

/** Replays the whole corpus through the cascade at the cheapest operating point that reaches `target`. */
export function routeAll(data: RouterData, target: number): RouterRunView {
  const rounded = roundTarget(target);
  const point = operatingPoint(data.operating_points, rounded);
  const result = evaluate(data.rows, point);
  const share: Record<Tier, number> = { local: 0, economy: 0, frontier: 0 };
  const dots = data.rows.map((row): RoutedDot => {
    const tier = routeRow(row, point);
    const { cost, ok } = tierOutcome(row, tier);
    share[tier] += 1;
    const dot: RoutedDot = { key: row.key, tier, ok, cost, baseline: row.cost_frontier };
    if (row.text !== undefined) dot.text = row.text;
    return dot;
  });
  return {
    target: rounded,
    point,
    dots,
    saving: saving(result.costPerPrompt, data.all_frontier_cost),
    quality: result.quality,
    share,
  };
}

const percent = (share: number) => `${Math.round(share * 100)}%`;
const percentTenths = (share: number) => `${(share * 100).toFixed(1)}%`;

/** The result in one sentence: "31% cheaper, 95.7% answered well at a 0.95 target." */
export function routerResult(view: RouterRunView): string {
  return `${percent(view.saving)} cheaper, ${percentTenths(view.quality)} answered well at a ${view.target.toFixed(2)} target.`;
}

/**
 * The thesis's cross-validated result in one line, read from the data:
 * "… 31% cheaper (95% CI 28 to 35) at a 0.95 target, 57% (54 to 61) at 0.90."
 */
export function thesisLine(nested: RouterData['nested']): string {
  const at95 = nested['0.95'];
  const at90 = nested['0.9'];
  const ci = ([lo, hi]: [number, number]) => `${Math.round(lo * 100)} to ${Math.round(hi * 100)}`;
  return `Against sending every prompt to gpt-4.1, my thesis measures the router ${percent(at95.vs_all_frontier)} cheaper (95% CI ${ci(at95.vs_all_frontier_ci95)}) at a 0.95 target, ${percent(at90.vs_all_frontier)} (${ci(at90.vs_all_frontier_ci95)}) at 0.90.`;
}

/** The line under the statement once a router run has come back to the name. */
export const ROUTER_AFTER_LINE = "That is Nebula's router, replayed on its own evaluation data. I built it for my thesis.";

const RESTING: [string, string] = ['JOAQUIN', 'GAMBOA.'];
const ROUTING: [string, string] = ['ROUTING', '1,250 PROMPTS.'];

/** The giant headline for the router section in `phase`. */
export function routerStatement(view: RouterRunView | null, phase: 'idle' | 'routing' | 'done'): Statement {
  if (phase === 'routing') {
    return { lines: ROUTING, field: 'idle', sub: '' };
  }
  if (phase === 'idle' || view === null) {
    return { lines: RESTING, field: 'idle', sub: '' };
  }
  return {
    lines: [percent(view.saving), 'CHEAPER.'],
    field: 'ok',
    sub: `${percentTenths(view.quality)} answered well at a ${view.target.toFixed(2)} target.`,
  };
}
