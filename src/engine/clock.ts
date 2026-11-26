export type Cancel = () => void;

export interface Clock {
  now(): number;
  schedule(delayMs: number, fn: () => void): Cancel;
}

interface Entry {
  time: number;
  seq: number;
  fn: () => void;
}

/**
 * A clock whose time only moves when told to. Callbacks run in time order;
 * callbacks due at the same time run in the order they were scheduled.
 */
export class VirtualClock implements Clock {
  #now = 0;
  #seq = 0;
  // Sorted by time, then by seq.
  #queue: Entry[] = [];

  now(): number {
    return this.#now;
  }

  schedule(delayMs: number, fn: () => void): Cancel {
    const entry: Entry = { time: this.#now + Math.max(0, delayMs), seq: this.#seq++, fn };
    // A new entry has the highest seq, so it goes after every entry due at or before its time.
    let i = this.#queue.length;
    while (i > 0 && this.#queue[i - 1].time > entry.time) i--;
    this.#queue.splice(i, 0, entry);
    return () => {
      const at = this.#queue.indexOf(entry);
      if (at !== -1) this.#queue.splice(at, 1);
    };
  }

  peek(): number | null {
    return this.#queue.length > 0 ? this.#queue[0].time : null;
  }

  next(): boolean {
    const entry = this.#queue.shift();
    if (!entry) return false;
    this.#now = entry.time;
    entry.fn();
    return true;
  }

  advance(ms: number): void {
    const target = this.#now + Math.max(0, ms);
    for (let due = this.peek(); due !== null && due <= target; due = this.peek()) this.next();
    this.#now = target;
  }

  pending(): number {
    return this.#queue.length;
  }
}
