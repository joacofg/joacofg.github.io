import { describe, expect, test } from 'vitest';
import { playToEnd } from '../../src/engine/workflow/play';
import { LEADS } from '../../src/engine/workflow/scenario';

const send = (r: ReturnType<typeof playToEnd>) => r.view.steps.find((s) => s.id === 'send-template')!;

describe('playToEnd', () => {
  test('returns the record it was asked for, with the run id and lead carried into the view', () => {
    const r = playToEnd({ runId: 'b0b0', scenario: 'none', lead: LEADS[2] });
    expect(r.runId).toBe('b0b0');
    expect(r.scenario).toBe('none');
    expect(r.lead).toEqual(LEADS[2]);
    expect(r.view.runId).toBe('b0b0');
    expect(r.view.lead).toEqual(LEADS[2]);
  });

  test('none: every step succeeds first time and the one fact is delivered', () => {
    const { view } = playToEnd({ runId: 'r', scenario: 'none', lead: LEADS[0] });
    expect(view.status).toBe('succeeded');
    expect(view.steps.map((s) => s.attempts.length)).toEqual([1, 1, 1, 1, 1]);
    expect(view.engineMs).toBe(2_382);
    expect(view.outbox.map((o) => [o.fact.kind, o.delivered])).toEqual([['run.succeeded', true]]);
  });

  test('rate_limit: plays through the micro-retries and the replay until every fact is delivered', () => {
    const r = playToEnd({ runId: 'r', scenario: 'rate_limit', lead: LEADS[0] });
    expect(r.view.status).toBe('succeeded');
    expect(send(r).attempts.map((a) => a.phase)).toEqual(['first', 'micro', 'micro', 'micro', 'replay']);
    expect(r.view.engineMs).toBe(86_182);
    expect(r.view.outbox).toHaveLength(5);
    expect(r.view.outbox.every((o) => o.delivered)).toBe(true);
    expect(r.view.health).toBe('healthy');
  });

  test('write_timeout: fails without a retry and the delivered terminal failure marks the workflow failing', () => {
    const r = playToEnd({ runId: 'r', scenario: 'write_timeout', lead: LEADS[0] });
    expect(r.view.status).toBe('failed');
    expect(send(r).attempts).toHaveLength(1);
    expect(r.view.steps.at(-1)!.status).toBe('not_run');
    expect(r.view.outbox.map((o) => [o.fact.kind, o.delivered])).toEqual([['run.failed', true]]);
    expect(r.view.health).toBe('failing');
  });

  test('is deterministic: the same request records the same run', () => {
    const request = { runId: 'r', scenario: 'rate_limit', lead: LEADS[1] } as const;
    expect(playToEnd(request)).toEqual(playToEnd(request));
  });
});
