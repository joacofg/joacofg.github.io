import { describe, expect, test } from 'vitest';
import { VirtualClock } from '../../src/engine/clock';
import { startRun } from '../../src/engine/workflow/executor';
import { Outbox, wireOutbox, type OutboxEvent } from '../../src/engine/workflow/outbox';
import { LEADS, SCENARIOS, buildWorkflow, type ScenarioId } from '../../src/engine/workflow/scenario';
import type { ErrorCode, RunEvent } from '../../src/engine/workflow/types';
import {
  ALL_STATEMENTS,
  afterLine,
  formatEngineTime,
  initialView,
  plainError,
  reduce,
  statementFor,
  type RunView,
} from '../../src/engine/workflow/view';

/** Plays one run of `scenario` with a real outbox and returns every event, run and outbox, in emission order. */
function eventsOf(scenario: ScenarioId): (RunEvent | OutboxEvent)[] {
  const clock = new VirtualClock();
  const events: (RunEvent | OutboxEvent)[] = [];
  const outbox = new Outbox({ clock, emit: (e) => events.push(e) });
  outbox.start();
  const record = wireOutbox(outbox);
  startRun({
    workflow: buildWorkflow(scenario),
    lead: LEADS[0],
    runId: 'run-1',
    clock,
    emit: (e) => {
      events.push(e);
      record(e);
    },
  });
  while (clock.next());
  return events;
}

/** Every view the page can show for `scenario`: the initial one, then one after each event. */
function viewsOf(scenario: ScenarioId): RunView[] {
  const views = [initialView(buildWorkflow(scenario))];
  for (const e of eventsOf(scenario)) views.push(reduce(views.at(-1)!, e));
  return views;
}

const finalView = (scenario: ScenarioId) => viewsOf(scenario).at(-1)!;

const isRunEvent = (e: RunEvent | OutboxEvent): e is RunEvent =>
  ['run.', 'step.', 'attempt.', 'retry.'].some((prefix) => e.type.startsWith(prefix));

const step = (view: RunView, id: string) => view.steps.find((s) => s.id === id)!;

/** The statement lines shown over a run, with consecutive repeats collapsed. */
function statementSequence(scenario: ScenarioId): string[] {
  const seq: string[] = [];
  for (const view of viewsOf(scenario)) {
    const line = statementFor(view).lines.join(' ');
    if (seq.at(-1) !== line) seq.push(line);
  }
  return seq;
}

describe('initialView', () => {
  test('lists every step waiting, with nothing run yet', () => {
    const view = initialView(buildWorkflow('none'));
    expect(view.runId).toBeNull();
    expect(view.lead).toBeNull();
    expect(view.status).toBe('idle');
    expect(view.steps.map((s) => [s.id, s.name, s.app, s.status, s.attempts.length])).toEqual([
      ['new-lead', 'New lead', 'Facebook Lead Ads', 'waiting', 0],
      ['look-up-dealer', 'Look up dealer', 'HTTP request', 'waiting', 0],
      ['create-contact', 'Create contact', 'HubSpot', 'waiting', 0],
      ['send-template', 'Send template', 'WhatsApp', 'waiting', 0],
      ['update-lead-status', 'Update lead status', 'Postgres', 'waiting', 0],
    ]);
    expect(view.log).toEqual([]);
    expect(view.outbox).toEqual([]);
    expect(view.health).toBe('healthy');
    expect(view.engineMs).toBe(0);
  });
});

describe('reduce', () => {
  test('rate_limit: succeeds after five send-template attempts, with every fact delivered and health kept', () => {
    const events = eventsOf('rate_limit');
    const view = finalView('rate_limit');
    expect(view.status).toBe('succeeded');
    expect(view.runId).toBe('run-1');
    expect(view.lead).toEqual(LEADS[0]);
    const send = step(view, 'send-template');
    expect(send.status).toBe('succeeded');
    expect(send.attempts.map((a) => a.phase)).toEqual(['first', 'micro', 'micro', 'micro', 'replay']);
    expect(send.attempts.map((a) => a.ok)).toEqual([false, false, false, false, true]);
    // Each attempt keeps the engine time it ended at.
    expect(send.attempts.map((a) => a.at)).toEqual([1_882, 3_582, 8_282, 24_982, 85_682]);
    expect(send.output).toBe('Template sent');
    expect(send.durationMs).toBe(700);
    expect(view.steps.every((s) => s.status === 'succeeded')).toBe(true);
    expect(view.outbox.map((o) => [o.fact.kind, o.delivered])).toEqual([
      ['run.failed_retrying', true],
      ['run.failed_retrying', true],
      ['run.failed_retrying', true],
      ['run.failed_retrying', true],
      ['run.succeeded', true],
    ]);
    expect(view.health).toBe('healthy');
    expect(view.engineMs).toBe(events.filter(isRunEvent).at(-1)!.at);
  });

  test('write_timeout: fails at send-template, leaves the last step not run and marks the workflow failing', () => {
    const view = finalView('write_timeout');
    expect(view.status).toBe('failed');
    expect(step(view, 'send-template').status).toBe('failed');
    expect(step(view, 'send-template').attempts).toEqual([
      { ok: false, phase: 'first', note: 'timed out after 30 s', code: 'timeout', at: 31_182 },
    ]);
    expect(step(view, 'update-lead-status').status).toBe('not_run');
    expect(view.health).toBe('failing');
    expect(view.outbox.map((o) => [o.fact.kind, o.delivered])).toEqual([['run.failed', true]]);
  });

  test('none: every step succeeds on its first attempt', () => {
    const view = finalView('none');
    expect(view.status).toBe('succeeded');
    expect(view.steps.map((s) => s.attempts.map((a) => a.phase))).toEqual([['first'], ['first'], ['first'], ['first'], ['first']]);
    expect(view.steps.map((s) => s.output)).toEqual([
      'Lucía M., Test drive',
      '200 OK in 182 ms',
      'Contact created',
      'Template sent',
      '1 row updated',
    ]);
  });

  test('walks the run statuses in order, showing each failed attempt before its retry', () => {
    const statuses: string[] = [];
    for (const view of viewsOf('rate_limit')) if (statuses.at(-1) !== view.status) statuses.push(view.status);
    const retry = ['failed_attempt', 'waiting_retry', 'running'];
    expect(statuses).toEqual([
      'idle',
      'running',
      ...retry,
      ...retry,
      ...retry,
      'failed_attempt',
      'waiting_retry',
      'replaying',
      'running',
      'succeeded',
    ]);
  });

  test('outbox facts are queued undelivered and marked delivered on the dispatcher tick', () => {
    const views = viewsOf('rate_limit');
    const queued = views.find((v) => v.outbox.length === 1)!;
    expect(queued.outbox[0].delivered).toBe(false);
    expect(queued.outbox[0].deliveredAt).toBeUndefined();
    expect(queued.outbox[0].fact.kind).toBe('run.failed_retrying');
    // Delivered on the tick: the next engine minute, which the view keeps.
    const delivered = views.find((v) => v.outbox[0]?.delivered)!;
    expect(delivered.outbox[0].deliveredAt).toBe(60_000);
  });

  test('outbox events never change the status or the engine time', () => {
    const events = eventsOf('write_timeout');
    let view = initialView(buildWorkflow('write_timeout'));
    for (const e of events) {
      const next = reduce(view, e);
      if (!isRunEvent(e)) {
        expect(next.status).toBe(view.status);
        expect(next.engineMs).toBe(view.engineMs);
      }
      view = next;
    }
  });

  test('does not mutate the view it is given', () => {
    const before = initialView(buildWorkflow('rate_limit'));
    const snapshot = structuredClone(before);
    let view = before;
    for (const e of eventsOf('rate_limit')) view = reduce(view, e);
    expect(before).toEqual(snapshot);
  });

  test('the rate_limit log reads in plain English with failure and success tones', () => {
    const { log } = finalView('rate_limit');
    expect(log.map((l) => l.text)).toEqual([
      'Run started for Lucía M., Test drive.',
      'New lead: Lucía M., Test drive.',
      'Look up dealer: 200 OK in 182 ms.',
      'Create contact: Contact created.',
      'Send template failed (rate limited): 429 rate limited.',
      'Micro-retry of Send template in 1 s.',
      'Send template, attempt 2 (micro-retry).',
      'Send template failed (rate limited): 429 rate limited.',
      'Micro-retry of Send template in 4 s.',
      'Send template, attempt 3 (micro-retry).',
      'Send template failed (rate limited): 429 rate limited.',
      'Micro-retry of Send template in 16 s.',
      'Send template, attempt 4 (micro-retry).',
      'Send template failed (rate limited): 429 rate limited.',
      'Replay of Send template in 1 min.',
      'Send template, attempt 5 (replay).',
      'Send template succeeded on attempt 5: Template sent.',
      'Update lead status: 1 row updated.',
      'Run succeeded in 1 min 26 s.',
    ]);
    expect(log.filter((l) => l.tone === 'fail')).toHaveLength(4);
    expect(log.filter((l) => l.tone === 'ok').map((l) => l.text)).toEqual([
      'Send template succeeded on attempt 5: Template sent.',
      'Run succeeded in 1 min 26 s.',
    ]);
  });

  test('the write_timeout log ends with the failure and the failed run', () => {
    const { log } = finalView('write_timeout');
    expect(log.slice(-2)).toEqual([
      { at: 31_182, text: 'Send template failed (timed out): timed out after 30 s.', tone: 'fail' },
      { at: 31_182, text: 'Run failed at Send template after 31 s.', tone: 'fail' },
    ]);
  });
});

describe('statementFor', () => {
  test('rate_limit shows the 429, each wait, the replay and the recovery', () => {
    expect(statementSequence('rate_limit')).toEqual([
      'JOAQUIN GAMBOA.',
      'RUNNING STEP 1 OF 5.',
      'RUNNING STEP 2 OF 5.',
      'RUNNING STEP 3 OF 5.',
      'RUNNING STEP 4 OF 5.',
      '429. RATE LIMITED.',
      'RETRYING IN 1 S.',
      'RUNNING STEP 4 OF 5.',
      '429. RATE LIMITED.',
      'RETRYING IN 4 S.',
      'RUNNING STEP 4 OF 5.',
      '429. RATE LIMITED.',
      'RETRYING IN 16 S.',
      'RUNNING STEP 4 OF 5.',
      '429. RATE LIMITED.',
      'REPLAY IN 1 MIN.',
      'REPLAYING ONE STEP.',
      'RUNNING STEP 5 OF 5.',
      'RECOVERED. RUN DONE.',
    ]);
  });

  test('write_timeout shows the timeout, then the failed run', () => {
    expect(statementSequence('write_timeout')).toEqual([
      'JOAQUIN GAMBOA.',
      'RUNNING STEP 1 OF 5.',
      'RUNNING STEP 2 OF 5.',
      'RUNNING STEP 3 OF 5.',
      'RUNNING STEP 4 OF 5.',
      'TIMED OUT. NOT RETRIED.',
      'RUN FAILED.',
    ]);
  });

  test('none runs the five steps and finishes clean', () => {
    expect(statementSequence('none')).toEqual([
      'JOAQUIN GAMBOA.',
      'RUNNING STEP 1 OF 5.',
      'RUNNING STEP 2 OF 5.',
      'RUNNING STEP 3 OF 5.',
      'RUNNING STEP 4 OF 5.',
      'RUNNING STEP 5 OF 5.',
      'FIVE STEPS. RUN DONE.',
    ]);
  });

  test('each status has its field, and idle has no sub', () => {
    const fields: Record<string, string> = {};
    for (const { id } of SCENARIOS) {
      for (const view of viewsOf(id)) fields[`${view.status}`] = statementFor(view).field;
    }
    expect(fields).toEqual({
      idle: 'idle',
      running: 'idle',
      failed_attempt: 'fail',
      waiting_retry: 'retry',
      replaying: 'retry',
      succeeded: 'ok',
      failed: 'fail',
    });
    expect(statementFor(initialView(buildWorkflow('none')))).toEqual({
      lines: ['JOAQUIN', 'GAMBOA.'],
      field: 'idle',
      sub: '',
    });
  });

  test('a failed attempt is told by its error code, not by the scenario', () => {
    const failed = viewsOf('rate_limit').find((v) => v.status === 'failed_attempt')!;
    const withCode = (code: ErrorCode): RunView => ({
      ...failed,
      steps: failed.steps.map((s) =>
        s.status === 'failed' ? { ...s, attempts: s.attempts.map((a) => (a.ok ? a : { ...a, code })) } : s,
      ),
    });
    expect(statementFor(withCode('rate_limit')).lines).toEqual(['429.', 'RATE LIMITED.']);
    expect(statementFor(withCode('timeout')).lines).toEqual(['TIMED OUT.', 'NOT RETRIED.']);
    for (const code of ['unreachable', 'server_error', 'permanent'] as const) {
      expect(statementFor(withCode(code)).lines).toEqual(['ATTEMPT', 'FAILED.']);
    }
  });

  test('a replay wait shows its delay in minutes', () => {
    const views = viewsOf('rate_limit');
    const waiting = views.find((v) => v.status === 'waiting_retry' && v.retry?.phase === 'replay')!;
    const later = (delayMs: number): RunView => ({ ...waiting, retry: { ...waiting.retry!, delayMs } });
    expect(statementFor(later(300_000)).lines).toEqual(['REPLAY', 'IN 5 MIN.']);
    expect(statementFor(later(900_000)).lines).toEqual(['REPLAY', 'IN 15 MIN.']);
  });

  test('every pair it returns is in ALL_STATEMENTS', () => {
    const known = new Set(ALL_STATEMENTS.map((pair) => pair.join('|')));
    for (const { id } of SCENARIOS) {
      for (const view of viewsOf(id)) expect(known).toContain(statementFor(view).lines.join('|'));
    }
  });

  test('every sub is one short sentence under 80 characters that names the engine time', () => {
    for (const { id } of SCENARIOS) {
      for (const view of viewsOf(id).slice(1)) {
        const { sub } = statementFor(view);
        expect(sub.length).toBeGreaterThan(0);
        expect(sub.length).toBeLessThan(80);
        expect(sub).toMatch(/\.$/);
        expect(sub).toContain(formatEngineTime(view.engineMs));
      }
    }
  });
});

describe('ALL_STATEMENTS', () => {
  test('holds the resting name and every statement pair once, each line 14 characters or fewer', () => {
    expect(ALL_STATEMENTS[0]).toEqual(['JOAQUIN', 'GAMBOA.']);
    expect(ALL_STATEMENTS).toEqual(
      expect.arrayContaining([
        ['RUNNING', 'STEP 1 OF 5.'],
        ['RUNNING', 'STEP 5 OF 5.'],
        ['429.', 'RATE LIMITED.'],
        ['RETRYING', 'IN 1 S.'],
        ['RETRYING', 'IN 4 S.'],
        ['RETRYING', 'IN 16 S.'],
        ['REPLAY', 'IN 1 MIN.'],
        ['REPLAY', 'IN 5 MIN.'],
        ['REPLAY', 'IN 15 MIN.'],
        ['REPLAYING', 'ONE STEP.'],
        ['RECOVERED.', 'RUN DONE.'],
        ['FIVE STEPS.', 'RUN DONE.'],
        ['TIMED OUT.', 'NOT RETRIED.'],
        ['RUN', 'FAILED.'],
        ['ATTEMPT', 'FAILED.'],
        ['ROUTING', '1,250 PROMPTS.'],
        ['100%', 'CHEAPER.'],
      ]),
    );
    expect(ALL_STATEMENTS).toHaveLength(21);
    expect(new Set(ALL_STATEMENTS.map((pair) => pair.join('|'))).size).toBe(ALL_STATEMENTS.length);
    for (const line of ALL_STATEMENTS.flat()) expect(line.length).toBeLessThanOrEqual(14);
  });
});

describe('afterLine', () => {
  test('says what each scenario shows', () => {
    expect(afterLine('rate_limit')).toBe('That retry and replay is my design. I wrote the decision record and shipped it.');
    expect(afterLine('write_timeout')).toBe(
      'A timeout can arrive after the message was sent, so the engine does not retry a write. I chose a failed run over a duplicate message.',
    );
    expect(afterLine('none')).toBe('Nothing failed. Try it with a rate limit.');
  });
});

describe('plainError', () => {
  test('names every error code in plain words', () => {
    expect(plainError('rate_limit')).toBe('rate limited');
    expect(plainError('timeout')).toBe('timed out');
    expect(plainError('unreachable')).toBe('unreachable');
    expect(plainError('server_error')).toBe('server error');
    expect(plainError('permanent')).toBe('permanent error');
  });

  test('no log line shows a machine error code', () => {
    for (const { id } of SCENARIOS) {
      for (const { text } of finalView(id).log) expect(text).not.toMatch(/rate_limit|server_error|\btimeout\b/);
    }
  });
});

describe('formatEngineTime', () => {
  test('milliseconds under a second, so it agrees with "200 OK in 182 ms"', () => {
    expect(formatEngineTime(182)).toBe('182 ms');
    expect(formatEngineTime(400)).toBe('400 ms');
    expect(formatEngineTime(999.4)).toBe('999 ms');
    expect(formatEngineTime(0)).toBe('0 s');
  });

  test('rounds, never truncates: tenths under ten seconds, whole seconds under a minute, then minutes and seconds', () => {
    expect(formatEngineTime(999.6)).toBe('1 s');
    expect(formatEngineTime(1_999)).toBe('2 s');
    expect(formatEngineTime(2_380)).toBe('2.4 s');
    expect(formatEngineTime(4_000)).toBe('4 s');
    expect(formatEngineTime(9_960)).toBe('10 s');
    expect(formatEngineTime(21_000)).toBe('21 s');
    expect(formatEngineTime(31_182)).toBe('31 s');
    expect(formatEngineTime(59_600)).toBe('1 min');
    expect(formatEngineTime(60_000)).toBe('1 min');
    expect(formatEngineTime(82_000)).toBe('1 min 22 s');
    expect(formatEngineTime(85_700)).toBe('1 min 26 s');
  });
});
