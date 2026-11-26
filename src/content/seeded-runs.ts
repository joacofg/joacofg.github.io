import { playToEnd } from '../engine/workflow/play';
import { LEADS, type ScenarioId } from '../engine/workflow/scenario';
import type { Lead } from '../engine/workflow/types';
import type { RunRecord } from '../engine/workflow/view';

/**
 * The earlier runs in the run history, newest first. Their ids are invented
 * and each carries a letter, so none can ever equal a visitor's 0001, 0002, …
 */
const SEEDS: { runId: string; scenario: ScenarioId; lead: Lead }[] = [
  { runId: 'a91f', scenario: 'none', lead: LEADS[3] },
  { runId: '7c1e', scenario: 'rate_limit', lead: LEADS[4] },
  { runId: '52d0', scenario: 'none', lead: LEADS[5] },
  { runId: '1f60', scenario: 'write_timeout', lead: LEADS[1] },
  { runId: 'e3b7', scenario: 'none', lead: LEADS[2] },
];

/** Five earlier runs, played on the real engine: three clean, one recovered by the replay, one failed. */
export function seededRuns(): RunRecord[] {
  return SEEDS.map(playToEnd);
}
