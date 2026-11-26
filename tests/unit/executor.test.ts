import { expect, test } from 'vitest';
import { VirtualClock } from '../../src/engine/clock';
import { startRun } from '../../src/engine/workflow/executor';
import type {
  AttemptResult,
  ErrorCode,
  Lead,
  RetryPolicy,
  RunEvent,
  StepDef,
  StepKind,
} from '../../src/engine/workflow/types';

const lead: Lead = { name: 'Sample Lead', form: 'Contact form' };
const LONG_ENOUGH = 24 * 60 * 60 * 1_000;

const ok = (durationMs: number, output = 'done'): AttemptResult => ({ ok: true, output, durationMs });
const fail = (code: ErrorCode, durationMs = 100): AttemptResult => ({
  ok: false,
  code,
  message: `${code} on attempt`,
  durationMs,
});

/** A step whose result depends on the attempt number; records every attempt it is called with. */
function step(id: string, kind: StepKind, result: (attempt: number) => AttemptResult) {
  const calls: number[] = [];
  const def: StepDef = {
    id,
    name: `Step ${id}`,
    app: 'Sample App',
    kind,
    handler: ({ attempt, lead: got }) => {
      expect(got).toEqual(lead);
      calls.push(attempt);
      return result(attempt);
    },
  };
  return { def, calls };
}

function start(steps: StepDef[], policy?: RetryPolicy) {
  const clock = new VirtualClock();
  const events: RunEvent[] = [];
  const handle = startRun({
    workflow: { id: 'wf-1', name: 'Sample workflow', steps },
    lead,
    runId: 'run-1',
    clock,
    policy,
    emit: (e) => events.push(e),
  });
  return { clock, events, handle };
}

const ofType = <T extends RunEvent['type']>(events: RunEvent[], type: T, stepId?: string) =>
  events.filter(
    (e): e is Extract<RunEvent, { type: T }> =>
      e.type === type && (stepId === undefined || ('stepId' in e && e.stepId === stepId)),
  );

test('all steps succeed: events in order, timed by the sum of earlier durations', () => {
  const trigger = step('trigger', 'trigger', () => ok(100, 'lead received'));
  const read = step('read', 'read', () => ok(200, 'contact found'));
  const write = step('write', 'write', () => ok(300, 'deal created'));
  const { clock, events } = start([trigger.def, read.def, write.def]);
  clock.advance(LONG_ENOUGH);

  const base = { runId: 'run-1' };
  expect(events).toEqual([
    { ...base, type: 'run.started', at: 0, workflowId: 'wf-1', lead },
    { ...base, type: 'step.started', at: 0, stepId: 'trigger', attempt: 1, phase: 'first' },
    { ...base, type: 'step.succeeded', at: 100, stepId: 'trigger', attempt: 1, output: 'lead received', durationMs: 100 },
    { ...base, type: 'step.started', at: 100, stepId: 'read', attempt: 1, phase: 'first' },
    { ...base, type: 'step.succeeded', at: 300, stepId: 'read', attempt: 1, output: 'contact found', durationMs: 200 },
    { ...base, type: 'step.started', at: 300, stepId: 'write', attempt: 1, phase: 'first' },
    { ...base, type: 'step.succeeded', at: 600, stepId: 'write', attempt: 1, output: 'deal created', durationMs: 300 },
    { ...base, type: 'run.succeeded', at: 600, durationMs: 600 },
  ]);
});

test('a write failing rate_limit four times micro-retries, then replays only that step, and succeeds', () => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const read = step('read', 'read', () => ok(100));
  const write = step('write', 'write', (n) => (n <= 4 ? fail('rate_limit', 200) : ok(200)));
  const { clock, events } = start([trigger.def, read.def, write.def]);
  clock.advance(LONG_ENOUGH);

  const failed = ofType(events, 'attempt.failed', 'write');
  expect(failed.map((e) => [e.attempt, e.code, e.retryable])).toEqual([
    [1, 'rate_limit', true],
    [2, 'rate_limit', true],
    [3, 'rate_limit', true],
    [4, 'rate_limit', true],
  ]);

  const retries = ofType(events, 'retry.scheduled', 'write');
  expect(retries.map((e) => [e.phase, e.delayMs])).toEqual([
    ['micro', 1_000],
    ['micro', 4_000],
    ['micro', 16_000],
    ['replay', 60_000],
  ]);
  retries.forEach((r, i) => {
    expect(r.at).toBe(failed[i].at);
    expect(r.dueAt).toBe(r.at + r.delayMs);
  });

  const started = ofType(events, 'step.started', 'write');
  expect(started.map((e) => [e.attempt, e.phase])).toEqual([
    [1, 'first'],
    [2, 'micro'],
    [3, 'micro'],
    [4, 'micro'],
    [5, 'replay'],
  ]);
  started.slice(1).forEach((s, i) => expect(s.at).toBe(retries[i].dueAt));

  // The replay re-runs only the failed step: earlier steps are not started again.
  expect(ofType(events, 'step.started', 'trigger')).toHaveLength(1);
  expect(ofType(events, 'step.started', 'read')).toHaveLength(1);
  expect(trigger.calls).toEqual([1]);
  expect(read.calls).toEqual([1]);
  expect(write.calls).toEqual([1, 2, 3, 4, 5]);

  expect(ofType(events, 'step.succeeded', 'write')).toMatchObject([{ attempt: 5 }]);
  const last = events.at(-1);
  expect(last).toEqual({ type: 'run.succeeded', at: last?.at, runId: 'run-1', durationMs: last?.at });
  expect(last?.at).toBe(50 + 100 + 5 * 200 + 1_000 + 4_000 + 16_000 + 60_000);
});

test('a write failing timeout is not retried and fails the run with that step and code', () => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const write = step('write', 'write', () => fail('timeout', 300));
  const after = step('after', 'read', () => ok(100));
  const { clock, events } = start([trigger.def, write.def, after.def]);
  clock.advance(LONG_ENOUGH);

  expect(ofType(events, 'step.started', 'write')).toHaveLength(1);
  expect(ofType(events, 'attempt.failed', 'write')).toMatchObject([
    { at: 350, attempt: 1, code: 'timeout', retryable: false },
  ]);
  expect(ofType(events, 'retry.scheduled')).toHaveLength(0);
  expect(events.at(-1)).toEqual({
    type: 'run.failed',
    at: 350,
    runId: 'run-1',
    stepId: 'write',
    code: 'timeout',
    durationMs: 350,
  });
  expect(ofType(events, 'step.started', 'after')).toHaveLength(0);
  expect(after.calls).toEqual([]);
});

test('a read failing timeout once is retried and the run succeeds', () => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const read = step('read', 'read', (n) => (n === 1 ? fail('timeout') : ok(100)));
  const { clock, events } = start([trigger.def, read.def]);
  clock.advance(LONG_ENOUGH);

  expect(ofType(events, 'attempt.failed', 'read')).toMatchObject([{ attempt: 1, code: 'timeout', retryable: true }]);
  expect(ofType(events, 'retry.scheduled', 'read')).toMatchObject([{ phase: 'micro', delayMs: 1_000 }]);
  expect(read.calls).toEqual([1, 2]);
  expect(events.at(-1)?.type).toBe('run.succeeded');
});

test('a step failing rate_limit forever is started exactly 7 times, then the run fails', () => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const write = step('write', 'write', () => fail('rate_limit'));
  const { clock, events } = start([trigger.def, write.def]);
  clock.advance(LONG_ENOUGH);

  expect(ofType(events, 'step.started', 'write')).toHaveLength(7);
  expect(ofType(events, 'retry.scheduled', 'write')).toHaveLength(6);
  const lastFailure = ofType(events, 'attempt.failed', 'write').at(-1);
  expect(lastFailure).toMatchObject({ attempt: 7, retryable: true });
  expect(events.at(-1)).toEqual({
    type: 'run.failed',
    at: lastFailure?.at,
    runId: 'run-1',
    stepId: 'write',
    code: 'rate_limit',
    durationMs: lastFailure?.at,
  });
  expect(clock.pending()).toBe(0);
});

test('attempt counts are per step: the step after a retried one starts at attempt 1', () => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const read = step('read', 'read', (n) => (n <= 2 ? fail('unreachable') : ok(100)));
  const write = step('write', 'write', () => ok(100));
  const { clock, events } = start([trigger.def, read.def, write.def]);
  clock.advance(LONG_ENOUGH);

  expect(read.calls).toEqual([1, 2, 3]);
  expect(write.calls).toEqual([1]);
  expect(ofType(events, 'step.started', 'write')).toMatchObject([{ attempt: 1, phase: 'first' }]);
  expect(ofType(events, 'step.succeeded', 'write')).toMatchObject([{ attempt: 1 }]);
});

test('the run uses the policy it is given', () => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const write = step('write', 'write', () => fail('unreachable'));
  const { clock, events } = start([trigger.def, write.def], { microDelaysMs: [10], replayDelaysMs: [] });
  clock.advance(LONG_ENOUGH);

  expect(ofType(events, 'retry.scheduled')).toMatchObject([{ phase: 'micro', delayMs: 10 }]);
  expect(write.calls).toEqual([1, 2]);
  expect(events.at(-1)?.type).toBe('run.failed');
});

test.each([
  ['an attempt is in flight', 120],
  ['a retry is waiting', 1_000],
])('cancel() while %s: nothing is emitted or called afterwards', (_when, cancelAt) => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const write = step('write', 'write', (n) => (n === 1 ? fail('rate_limit') : ok(100)));
  const after = step('after', 'read', () => ok(100));
  const { clock, events, handle } = start([trigger.def, write.def, after.def]);
  clock.advance(cancelAt);
  expect(events.at(-1)?.type).not.toMatch(/^run\./);

  handle.cancel();
  const emitted = events.length;
  const calls = [trigger.calls.length, write.calls.length, after.calls.length];
  clock.advance(LONG_ENOUGH);

  expect(events).toHaveLength(emitted);
  expect([trigger.calls.length, write.calls.length, after.calls.length]).toEqual(calls);
  expect(clock.pending()).toBe(0);
});

test('cancel() from inside an event listener stops the run at once', () => {
  const trigger = step('trigger', 'trigger', () => ok(50));
  const write = step('write', 'write', () => ok(100));
  const clock = new VirtualClock();
  const events: RunEvent[] = [];
  const handle = startRun({
    workflow: { id: 'wf-1', name: 'Sample workflow', steps: [trigger.def, write.def] },
    lead,
    runId: 'run-1',
    clock,
    emit: (e) => {
      events.push(e);
      if (e.type === 'step.started' && e.stepId === 'write') handle.cancel();
    },
  });
  clock.advance(LONG_ENOUGH);

  expect(events.at(-1)).toMatchObject({ type: 'step.started', stepId: 'write' });
  expect(write.calls).toEqual([]);
  expect(clock.pending()).toBe(0);
});
