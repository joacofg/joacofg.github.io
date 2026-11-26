import { describe, expect, test } from 'vitest';
import { VirtualClock } from '../../src/engine/clock';
import { startRun } from '../../src/engine/workflow/executor';
import { Outbox, wireOutbox, type OutboxEvent } from '../../src/engine/workflow/outbox';
import { LEADS, SCENARIOS, buildWorkflow, type ScenarioId } from '../../src/engine/workflow/scenario';
import type { RunEvent } from '../../src/engine/workflow/types';

/** Plays one run of `scenario` on a fresh clock and outbox until nothing is left to do. */
function play(scenario: ScenarioId) {
  const clock = new VirtualClock();
  const runEvents: RunEvent[] = [];
  const outboxEvents: OutboxEvent[] = [];
  const outbox = new Outbox({ clock, emit: (e) => outboxEvents.push(e) });
  outbox.start();
  const record = wireOutbox(outbox);
  startRun({
    workflow: buildWorkflow(scenario),
    lead: LEADS[0],
    runId: 'run-1',
    clock,
    emit: (e) => {
      runEvents.push(e);
      record(e);
    },
  });
  while (clock.next());
  return { runEvents, outboxEvents, outbox };
}

const attemptsOn = (events: RunEvent[], stepId: string) =>
  events.filter((e) => e.type === 'step.started' && e.stepId === stepId).length;

const wentFailing = (events: OutboxEvent[]) =>
  events.some((e) => e.type === 'health.changed' && e.health === 'failing');

const STEP_IDS = ['new-lead', 'look-up-dealer', 'create-contact', 'send-template', 'update-lead-status'];

describe('buildWorkflow', () => {
  test('is the New lead to WhatsApp workflow with its five steps in order', () => {
    const wf = buildWorkflow('none');
    expect(wf.id).toBe('new-lead-to-whatsapp');
    expect(wf.name).toBe('New lead to WhatsApp');
    expect(wf.steps.map((s) => [s.id, s.kind, s.app])).toEqual([
      ['new-lead', 'trigger', 'Facebook Lead Ads'],
      ['look-up-dealer', 'read', 'HTTP request'],
      ['create-contact', 'write', 'HubSpot'],
      ['send-template', 'write', 'WhatsApp'],
      ['update-lead-status', 'write', 'Postgres'],
    ]);
  });

  test('steps succeed with their scripted outputs and durations', () => {
    const lead = LEADS[0];
    const results = buildWorkflow('none').steps.map((s) => s.handler({ attempt: 1, lead }));
    expect(results.map((r) => r.durationMs)).toEqual([400, 182, 600, 700, 500]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.slice(1).map((r) => (r.ok ? r.output : null))).toEqual([
      '200 OK in 182 ms',
      'Contact created',
      'Template sent',
      '1 row updated',
    ]);
  });

  test('rate_limit fails send-template with 429 on attempts 1 to 4 and succeeds on 5', () => {
    const send = buildWorkflow('rate_limit').steps.find((s) => s.id === 'send-template')!;
    for (const attempt of [1, 2, 3, 4]) {
      expect(send.handler({ attempt, lead: LEADS[0] })).toEqual({
        ok: false,
        code: 'rate_limit',
        message: '429 rate limited',
        durationMs: 700,
      });
    }
    expect(send.handler({ attempt: 5, lead: LEADS[0] })).toEqual({ ok: true, output: 'Template sent', durationMs: 700 });
  });

  test('write_timeout fails send-template with a 30 s timeout', () => {
    const send = buildWorkflow('write_timeout').steps.find((s) => s.id === 'send-template')!;
    expect(send.handler({ attempt: 1, lead: LEADS[0] })).toEqual({
      ok: false,
      code: 'timeout',
      message: 'timed out after 30 s',
      durationMs: 30_000,
    });
  });
});

describe('scenarios end to end', () => {
  test('SCENARIOS lists the three scenarios with their labels', () => {
    expect(SCENARIOS).toEqual([
      { id: 'rate_limit', label: 'rate limit' },
      { id: 'write_timeout', label: 'timeout on a write' },
      { id: 'none', label: 'none' },
    ]);
  });

  test('rate_limit succeeds after five attempts on send-template and stays healthy', () => {
    const { runEvents, outboxEvents, outbox } = play('rate_limit');
    expect(runEvents.at(-1)?.type).toBe('run.succeeded');
    expect(attemptsOn(runEvents, 'send-template')).toBe(5);
    expect(wentFailing(outboxEvents)).toBe(false);
    expect(outbox.health()).toBe('healthy');
    const delivered = outboxEvents.filter((e) => e.type === 'fact.delivered').map((e) => e.fact.kind);
    expect(delivered).toEqual([
      'run.failed_retrying',
      'run.failed_retrying',
      'run.failed_retrying',
      'run.failed_retrying',
      'run.succeeded',
    ]);
  });

  test('write_timeout fails at send-template after one attempt and marks the workflow failing', () => {
    const { runEvents, outboxEvents, outbox } = play('write_timeout');
    const last = runEvents.at(-1);
    expect(last?.type).toBe('run.failed');
    expect(last?.type === 'run.failed' && last.stepId).toBe('send-template');
    expect(attemptsOn(runEvents, 'send-template')).toBe(1);
    expect(attemptsOn(runEvents, 'update-lead-status')).toBe(0);
    expect(outbox.health()).toBe('failing');
    expect(wentFailing(outboxEvents)).toBe(true);
  });

  test('none succeeds with one attempt per step', () => {
    const { runEvents, outbox } = play('none');
    expect(runEvents.at(-1)?.type).toBe('run.succeeded');
    expect(STEP_IDS.map((id) => attemptsOn(runEvents, id))).toEqual([1, 1, 1, 1, 1]);
    expect(outbox.health()).toBe('healthy');
  });

  test('LEADS has six invented leads with no digits', () => {
    expect(LEADS).toHaveLength(6);
    for (const lead of LEADS) {
      expect(lead.name).toMatch(/^\p{L}+ \p{Lu}\.$/u);
      expect(lead.form.length).toBeGreaterThan(0);
      expect(`${lead.name} ${lead.form}`).not.toMatch(/\d/);
    }
  });
});
