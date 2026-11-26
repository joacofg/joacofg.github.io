import { describe, expect, test } from 'vitest';
import { VirtualClock } from '../../src/engine/clock';
import { Outbox, wireOutbox, type Fact, type OutboxEvent } from '../../src/engine/workflow/outbox';
import type { RunEvent } from '../../src/engine/workflow/types';

const TICK = 60_000;

function setup(start = true) {
  const clock = new VirtualClock();
  const events: OutboxEvent[] = [];
  const outbox = new Outbox({ clock, emit: (e) => events.push(e) });
  if (start) outbox.start();
  return { clock, events, outbox };
}

const ofType = <T extends OutboxEvent['type']>(events: OutboxEvent[], type: T) =>
  events.filter((e): e is Extract<OutboxEvent, { type: T }> => e.type === type);

const fact = (kind: Fact['kind'], at: number, extra: Partial<Fact> = {}): Omit<Fact, 'seq'> => ({
  at,
  runId: 'run-1',
  kind,
  ...extra,
});

describe('wireOutbox', () => {
  function wired() {
    const recorded: Omit<Fact, 'seq'>[] = [];
    const outbox = { record: (f: Omit<Fact, 'seq'>) => recorded.push(f) } as unknown as Outbox;
    return { recorded, onEvent: wireOutbox(outbox) };
  }

  test('a retryable failed attempt records run.failed_retrying with its step, code and attempt', () => {
    const { recorded, onEvent } = wired();
    onEvent({
      type: 'attempt.failed',
      at: 1_500,
      runId: 'run-7',
      stepId: 'send-template',
      attempt: 2,
      code: 'rate_limit',
      message: '429 rate limited',
      retryable: true,
    });
    expect(recorded).toEqual([
      { at: 1_500, runId: 'run-7', kind: 'run.failed_retrying', stepId: 'send-template', code: 'rate_limit', attempt: 2 },
    ]);
  });

  test('run.failed records run.failed with its step and code', () => {
    const { recorded, onEvent } = wired();
    onEvent({ type: 'run.failed', at: 9_000, runId: 'run-7', stepId: 'send-template', code: 'timeout', durationMs: 9_000 });
    expect(recorded).toEqual([{ at: 9_000, runId: 'run-7', kind: 'run.failed', stepId: 'send-template', code: 'timeout' }]);
  });

  test('run.succeeded records run.succeeded', () => {
    const { recorded, onEvent } = wired();
    onEvent({ type: 'run.succeeded', at: 4_000, runId: 'run-7', durationMs: 4_000 });
    expect(recorded).toEqual([{ at: 4_000, runId: 'run-7', kind: 'run.succeeded' }]);
  });

  test('no other event records a fact', () => {
    const { recorded, onEvent } = wired();
    const lead = { name: 'Ana P.', form: 'Test drive' };
    const others: RunEvent[] = [
      { type: 'run.started', at: 0, runId: 'run-7', workflowId: 'wf', lead },
      { type: 'step.started', at: 0, runId: 'run-7', stepId: 's', attempt: 1, phase: 'first' },
      {
        type: 'attempt.failed',
        at: 1,
        runId: 'run-7',
        stepId: 's',
        attempt: 1,
        code: 'timeout',
        message: 'timed out',
        retryable: false,
      },
      { type: 'retry.scheduled', at: 1, runId: 'run-7', stepId: 's', phase: 'micro', delayMs: 1_000, dueAt: 1_001 },
      { type: 'step.succeeded', at: 2, runId: 'run-7', stepId: 's', attempt: 1, output: 'ok', durationMs: 2 },
    ];
    others.forEach(onEvent);
    expect(recorded).toEqual([]);
  });
});

describe('Outbox', () => {
  test('facts get increasing seq and fact.queued is emitted on record', () => {
    const { events, outbox } = setup();
    outbox.record(fact('run.failed_retrying', 0));
    outbox.record(fact('run.succeeded', 0));
    const queued = ofType(events, 'fact.queued');
    expect(queued.map((e) => e.fact.seq)).toEqual([1, 2]);
    expect(queued.map((e) => e.fact.kind)).toEqual(['run.failed_retrying', 'run.succeeded']);
  });

  test('the first tick falls on the next multiple of tickMs after the fact', () => {
    const { clock, events, outbox } = setup();
    clock.advance(12_345);
    outbox.record(fact('run.succeeded', 12_345));
    expect(clock.peek()).toBe(TICK);

    const exact = setup();
    exact.clock.advance(TICK);
    exact.outbox.record(fact('run.succeeded', TICK));
    expect(exact.clock.peek()).toBe(2 * TICK);

    clock.advance(TICK);
    expect(ofType(events, 'fact.delivered').map((e) => e.at)).toEqual([TICK]);
  });

  test('honours a custom tickMs', () => {
    const clock = new VirtualClock();
    const outbox = new Outbox({ clock, tickMs: 1_000, emit: () => {} });
    outbox.start();
    clock.advance(2_500);
    outbox.record(fact('run.succeeded', 2_500));
    expect(clock.peek()).toBe(3_000);
  });

  test('a tick is scheduled only while a fact is undelivered, so the clock goes idle', () => {
    const { clock, outbox } = setup();
    expect(clock.pending()).toBe(0);
    outbox.record(fact('run.failed_retrying', 0));
    outbox.record(fact('run.failed_retrying', 0));
    expect(clock.pending()).toBe(1);
    clock.advance(TICK);
    expect(clock.pending()).toBe(0);

    clock.advance(TICK / 2);
    outbox.record(fact('run.succeeded', clock.now()));
    expect(clock.pending()).toBe(1);
    clock.advance(TICK);
    expect(clock.pending()).toBe(0);
  });

  test('a tick delivers every pending fact one at a time, oldest first, at the tick time', () => {
    const { clock, events, outbox } = setup();
    outbox.record(fact('run.failed_retrying', 0, { attempt: 1 }));
    clock.advance(1_000);
    outbox.record(fact('run.failed_retrying', 1_000, { attempt: 2 }));
    clock.advance(4_000);
    outbox.record(fact('run.succeeded', 5_000));
    expect(ofType(events, 'fact.delivered')).toEqual([]);

    clock.advance(TICK);
    const delivered = ofType(events, 'fact.delivered');
    expect(delivered.map((e) => e.fact.seq)).toEqual([1, 2, 3]);
    expect(delivered.every((e) => e.at === TICK)).toBe(true);
  });

  test('health changes when the fact is delivered, not when it is recorded', () => {
    const { clock, events, outbox } = setup();
    expect(outbox.health()).toBe('healthy');

    outbox.record(fact('run.failed', 0, { stepId: 'send-template', code: 'timeout' }));
    expect(outbox.health()).toBe('healthy');
    expect(ofType(events, 'health.changed')).toEqual([]);

    clock.advance(TICK);
    expect(outbox.health()).toBe('failing');
    const deliveredAt = events.findIndex((e) => e.type === 'fact.delivered');
    const changedAt = events.findIndex((e) => e.type === 'health.changed');
    expect(changedAt).toBe(deliveredAt + 1);
    expect(events[changedAt]).toEqual({ type: 'health.changed', at: TICK, health: 'failing' });

    outbox.record(fact('run.succeeded', TICK));
    expect(outbox.health()).toBe('failing');
    clock.advance(TICK);
    expect(outbox.health()).toBe('healthy');
    expect(ofType(events, 'health.changed').map((e) => e.health)).toEqual(['failing', 'healthy']);
  });

  test('a run.failed_retrying fact never changes health', () => {
    const { clock, events, outbox } = setup();
    outbox.record(fact('run.failed_retrying', 0));
    clock.advance(TICK);
    expect(outbox.health()).toBe('healthy');

    outbox.record(fact('run.failed', TICK));
    clock.advance(TICK);
    outbox.record(fact('run.failed_retrying', 2 * TICK));
    clock.advance(TICK);
    expect(outbox.health()).toBe('failing');
    expect(ofType(events, 'health.changed').map((e) => e.health)).toEqual(['failing']);
  });

  test('a delivered run.succeeded while healthy emits no health change', () => {
    const { clock, events, outbox } = setup();
    outbox.record(fact('run.succeeded', 0));
    clock.advance(TICK);
    expect(ofType(events, 'health.changed')).toEqual([]);
  });

  test('record before start queues the fact but schedules nothing until start', () => {
    const { clock, events, outbox } = setup(false);
    outbox.record(fact('run.succeeded', 0));
    expect(ofType(events, 'fact.queued')).toHaveLength(1);
    expect(clock.pending()).toBe(0);

    outbox.start();
    expect(clock.peek()).toBe(TICK);
    clock.advance(TICK);
    expect(ofType(events, 'fact.delivered')).toHaveLength(1);
  });

  test('stop cancels a scheduled tick', () => {
    const { clock, events, outbox } = setup();
    outbox.record(fact('run.succeeded', 0));
    expect(clock.pending()).toBe(1);
    outbox.stop();
    expect(clock.pending()).toBe(0);
    clock.advance(10 * TICK);
    expect(ofType(events, 'fact.delivered')).toEqual([]);

    outbox.record(fact('run.succeeded', clock.now()));
    expect(clock.pending()).toBe(0);
  });
});
