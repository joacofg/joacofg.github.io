import { describe, expect, test } from 'vitest';
import { seededRuns } from '../../src/content/seeded-runs';
import { LEADS, buildWorkflow } from '../../src/engine/workflow/scenario';
import { initialView, type RunRecord } from '../../src/engine/workflow/view';
import { MAX_ROWS, createRunsStore } from '../../src/ui/runs-store';

const record = (runId: string): RunRecord => ({
  runId,
  lead: LEADS[0],
  scenario: 'none',
  view: { ...initialView(buildWorkflow('none')), runId },
});

const visitor = (n: number) => record(String(n).padStart(4, '0'));
const ids = (records: RunRecord[]) => records.map((r) => r.runId);

describe('createRunsStore', () => {
  test('starts with the seeded runs in the order given', () => {
    const store = createRunsStore([record('a91f'), record('7c1e')]);
    expect(ids(store.all())).toEqual(['a91f', '7c1e']);
  });

  test("mine and seeded split the rows: the visitor's runs newest first, then the earlier ones", () => {
    const store = createRunsStore([record('a91f'), record('7c1e')]);
    expect(ids(store.mine())).toEqual([]);
    store.file(visitor(1));
    store.file(visitor(2));
    expect(ids(store.mine())).toEqual(['0002', '0001']);
    expect(ids(store.seeded())).toEqual(['a91f', '7c1e']);
  });

  test('file puts the newest run first, above the seeded runs', () => {
    const store = createRunsStore([record('a91f'), record('7c1e')]);
    store.file(visitor(1));
    store.file(visitor(2));
    expect(ids(store.all())).toEqual(['0002', '0001', 'a91f', '7c1e']);
  });

  test(`never holds more than ${MAX_ROWS} rows, keeps every seeded row and drops the oldest visitor rows`, () => {
    const seed = seededRuns();
    const store = createRunsStore(seed);
    for (let n = 1; n <= 30; n++) {
      store.file(visitor(n));
      expect(store.all().length).toBeLessThanOrEqual(MAX_ROWS);
      expect(ids(store.all()).slice(-seed.length)).toEqual(ids(seed));
    }
    expect(MAX_ROWS).toBe(12);
    expect(ids(store.all())).toEqual(['0030', '0029', '0028', '0027', '0026', '0025', '0024', ...ids(seed)]);
  });

  test('never drops a seeded row, even when the seed alone fills the store', () => {
    const seed = Array.from({ length: MAX_ROWS + 2 }, (_, i) => record(`a${String(i).padStart(3, '0')}`));
    const store = createRunsStore(seed);
    store.file(visitor(1));
    expect(ids(store.all())).toEqual(ids(seed));
  });

  test('all() is a copy: changing it does not change the store', () => {
    const store = createRunsStore([record('a91f')]);
    store.all().pop();
    expect(ids(store.all())).toEqual(['a91f']);
  });

  test('subscribers hear every filing until they unsubscribe', () => {
    const store = createRunsStore([]);
    let heard = 0;
    const unsubscribe = store.subscribe(() => heard++);
    store.file(visitor(1));
    store.file(visitor(2));
    unsubscribe();
    store.file(visitor(3));
    expect(heard).toBe(2);
  });
});

describe('seededRuns', () => {
  const runs = seededRuns();
  const send = (r: RunRecord) => r.view.steps.find((s) => s.id === 'send-template')!;

  test('returns five runs played on the real engine, newest first: clean, recovered, clean, failed, clean', () => {
    expect(runs).toHaveLength(5);
    expect(runs.map((r) => r.scenario)).toEqual(['none', 'rate_limit', 'none', 'write_timeout', 'none']);
    expect(runs.map((r) => r.view.status)).toEqual(['succeeded', 'succeeded', 'succeeded', 'failed', 'succeeded']);
  });

  test('three succeed with one attempt per step', () => {
    const clean = runs.filter((r) => r.scenario === 'none');
    expect(clean).toHaveLength(3);
    for (const r of clean) {
      expect(r.view.status).toBe('succeeded');
      expect(r.view.steps.map((s) => s.attempts.length)).toEqual([1, 1, 1, 1, 1]);
    }
  });

  test('one succeeds after five attempts on Send template, with every fact delivered and the workflow healthy', () => {
    const [recovered] = runs.filter((r) => r.scenario === 'rate_limit');
    expect(recovered.view.status).toBe('succeeded');
    expect(send(recovered).attempts.map((a) => a.ok)).toEqual([false, false, false, false, true]);
    expect(recovered.view.outbox.every((o) => o.delivered)).toBe(true);
    expect(recovered.view.health).toBe('healthy');
  });

  test('one fails at Send template, leaves the last step not run and marks the workflow failing', () => {
    const [failed] = runs.filter((r) => r.view.status === 'failed');
    expect(send(failed).status).toBe('failed');
    expect(send(failed).attempts).toHaveLength(1);
    expect(failed.view.steps.at(-1)!.status).toBe('not_run');
    expect(failed.view.health).toBe('failing');
  });

  test('every run has its own lead from LEADS and a fixed four-character id with a letter, unlike a visitor counter', () => {
    expect(new Set(runs.map((r) => r.lead.name)).size).toBe(5);
    for (const r of runs) {
      expect(LEADS).toContainEqual(r.lead);
      expect(r.view.lead).toEqual(r.lead);
      expect(r.view.runId).toBe(r.runId);
      expect(r.runId).toMatch(/^[0-9a-f]{4}$/);
      expect(r.runId).toMatch(/[a-f]/);
    }
    expect(new Set(runs.map((r) => r.runId)).size).toBe(5);
    expect(ids(seededRuns())).toEqual(ids(runs));
  });
});
