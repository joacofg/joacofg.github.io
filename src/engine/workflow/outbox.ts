import type { Cancel, Clock } from '../clock';
import type { ErrorCode, RunEvent } from './types';

export type FactKind = 'run.failed_retrying' | 'run.failed' | 'run.succeeded';

export type Fact = {
  seq: number;
  at: number;
  runId: string;
  kind: FactKind;
  stepId?: string;
  code?: ErrorCode;
  attempt?: number;
};

export type Health = 'healthy' | 'failing';

export type OutboxEvent =
  | { type: 'fact.queued'; at: number; fact: Fact }
  | { type: 'fact.delivered'; at: number; fact: Fact }
  | { type: 'health.changed'; at: number; health: Health };

/**
 * Records run facts and delivers them on a dispatcher tick, in order. A tick
 * falls on a multiple of `tickMs` and is scheduled only while a fact is waiting,
 * so the clock goes idle once everything is delivered. Health follows delivered
 * facts only: a terminal failure marks the workflow failing, a later success
 * clears it, and a failure that will be retried changes nothing.
 */
export class Outbox {
  readonly #clock: Clock;
  readonly #tickMs: number;
  readonly #emit: (e: OutboxEvent) => void;
  #seq = 0;
  #queue: Fact[] = [];
  #health: Health = 'healthy';
  #started = false;
  #tick: Cancel | null = null;

  constructor(opts: { clock: Clock; tickMs?: number; emit: (e: OutboxEvent) => void }) {
    this.#clock = opts.clock;
    this.#tickMs = opts.tickMs ?? 60_000;
    this.#emit = opts.emit;
  }

  record(fact: Omit<Fact, 'seq'>): void {
    const queued: Fact = { ...fact, seq: ++this.#seq };
    this.#queue.push(queued);
    this.#emit({ type: 'fact.queued', at: this.#clock.now(), fact: queued });
    this.#scheduleTick();
  }

  start(): void {
    this.#started = true;
    this.#scheduleTick();
  }

  stop(): void {
    this.#started = false;
    this.#tick?.();
    this.#tick = null;
  }

  health(): Health {
    return this.#health;
  }

  #scheduleTick(): void {
    if (!this.#started || this.#tick || this.#queue.length === 0) return;
    const now = this.#clock.now();
    const due = (Math.floor(now / this.#tickMs) + 1) * this.#tickMs;
    this.#tick = this.#clock.schedule(due - now, () => {
      this.#tick = null;
      this.#deliverPending();
    });
  }

  #deliverPending(): void {
    const at = this.#clock.now();
    // Facts recorded while these are delivered wait for the next tick.
    for (const fact of this.#queue.splice(0)) {
      this.#emit({ type: 'fact.delivered', at, fact });
      const health = fact.kind === 'run.failed' ? 'failing' : fact.kind === 'run.succeeded' ? 'healthy' : this.#health;
      if (health !== this.#health) {
        this.#health = health;
        this.#emit({ type: 'health.changed', at, health });
      }
    }
    this.#scheduleTick();
  }
}

/** Turns the run events that are facts into outbox records; returns the listener to pass the run's events to. */
export function wireOutbox(outbox: Outbox): (e: RunEvent) => void {
  return (e) => {
    const { at, runId } = e;
    if (e.type === 'attempt.failed' && e.retryable) {
      outbox.record({ at, runId, kind: 'run.failed_retrying', stepId: e.stepId, code: e.code, attempt: e.attempt });
    } else if (e.type === 'run.failed') {
      outbox.record({ at, runId, kind: 'run.failed', stepId: e.stepId, code: e.code });
    } else if (e.type === 'run.succeeded') {
      outbox.record({ at, runId, kind: 'run.succeeded' });
    }
  };
}
