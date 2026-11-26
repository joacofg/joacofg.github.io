import type { VirtualClock } from './clock';

export type Speed = 1 | 0.5;

/** Screen time for an engine gap: 0.6 of it, held between 250 and 900 ms, slowed by `speed`. */
export function screenDelay(gapMs: number, speed: Speed): number {
  return Math.min(900, Math.max(250, gapMs * 0.6)) / speed;
}

/**
 * Turns engine time into screen time. The engines push their events into a
 * queue; the player hands them to `onEvent` one per timer, so two events from
 * the same clock callback are still painted one after the other. It runs the
 * clock one callback at a time and only when its queue is empty, never jumps
 * the clock, and never counts wall-clock time: a throttled timer only delays
 * the next event, it never delivers a burst.
 */
export class Player<E extends { at: number }> {
  readonly #clock: VirtualClock;
  readonly #setTimer: (ms: number, fn: () => void) => () => void;
  readonly #onEvent: (e: E) => void;
  readonly #onIdle: (() => void) | undefined;
  readonly #dwell: (e: E) => number;
  #queue: E[] = [];
  #state: 'idle' | 'playing' | 'paused' = 'idle';
  #speed: Speed = 1;
  /** The event delivered last in this play; `null` before the first one. */
  #last: E | null = null;
  #cancelTimer: (() => void) | null = null;
  /** Whether `onIdle` already ran for what has been delivered so far. */
  #idleReported = true;

  constructor(opts: {
    clock: VirtualClock;
    setTimer: (ms: number, fn: () => void) => () => void;
    onEvent: (e: E) => void;
    onIdle?: () => void;
    dwell?: (e: E) => number;
  }) {
    this.#clock = opts.clock;
    this.#setTimer = opts.setTimer;
    this.#onEvent = opts.onEvent;
    this.#onIdle = opts.onIdle;
    this.#dwell = opts.dwell ?? (() => 0);
  }

  /** Queues an event for delivery; pass it as the engines' `emit`. */
  readonly push = (e: E): void => {
    this.#queue.push(e);
  };

  get state(): 'idle' | 'playing' | 'paused' {
    return this.#state;
  }

  play(): void {
    if (this.#state === 'playing') return;
    this.#state = 'playing';
    this.#armNext();
  }

  pause(): void {
    if (this.#state !== 'playing') return;
    this.#cancel();
    this.#state = 'paused';
  }

  step(): void {
    this.#cancel();
    try {
      if (this.#fill()) {
        this.#state = 'paused';
        this.#deliver();
      }
    } finally {
      if (this.#queue.length === 0 && this.#clock.pending() === 0) this.#goIdle();
    }
  }

  setSpeed(s: Speed): void {
    this.#speed = s;
  }

  /** Runs clock callbacks one at a time until an event is queued; returns whether one is. */
  #fill(): boolean {
    while (this.#queue.length === 0 && this.#clock.next());
    return this.#queue.length > 0;
  }

  #armNext(): void {
    if (this.#state !== 'playing' || this.#cancelTimer) return;
    if (!this.#fill()) {
      this.#goIdle();
      return;
    }
    const next = this.#queue[0];
    const last = this.#last;
    const delay = last
      ? Math.max(screenDelay(next.at - last.at, this.#speed), this.#dwell(last) / this.#speed)
      : 0;
    this.#cancelTimer = this.#setTimer(delay, () => {
      this.#cancelTimer = null;
      // An exception from onEvent still propagates, but the next event stays armed.
      try {
        this.#deliver();
      } finally {
        this.#armNext();
      }
    });
  }

  #deliver(): void {
    const e = this.#queue.shift()!;
    this.#last = e;
    this.#idleReported = false;
    this.#onEvent(e);
  }

  #cancel(): void {
    this.#cancelTimer?.();
    this.#cancelTimer = null;
  }

  #goIdle(): void {
    this.#state = 'idle';
    // A later play() starts a new play, whose first event shows at once.
    this.#last = null;
    if (this.#idleReported) return;
    this.#idleReported = true;
    this.#onIdle?.();
  }
}
