import type { RunRecord } from '../engine/workflow/view';

/** The most rows the run history holds, seeded and filed together. */
export const MAX_ROWS = 12;

export type RunsStore = {
  /** Every row, newest first: the visitor's runs, then the seeded ones. */
  all(): RunRecord[];
  /** The visitor's runs, newest first. */
  mine(): RunRecord[];
  /** The earlier runs, in the order given. */
  seeded(): RunRecord[];
  /** Files a visitor's run at the top; beyond MAX_ROWS the oldest visitor run goes, never a seeded one. */
  file(r: RunRecord): void;
  subscribe(fn: () => void): () => void;
};

/** The run history's rows. `seed` is the earlier runs, newest first; they stay for the whole visit. */
export function createRunsStore(seed: RunRecord[]): RunsStore {
  const seeded = [...seed];
  const room = Math.max(0, MAX_ROWS - seeded.length);
  let filed: RunRecord[] = [];
  const listeners = new Set<() => void>();

  return {
    all: () => [...filed, ...seeded],
    mine: () => [...filed],
    seeded: () => [...seeded],
    file(r) {
      filed = [r, ...filed].slice(0, room);
      for (const fn of [...listeners]) fn();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
