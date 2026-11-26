import { describe, expect, test } from 'vitest';
import replay from '../../src/data/router-replay.json';
import {
  evaluate,
  operatingPoint,
  routeRow,
  saving,
  tierOutcome,
  type ReplayOperatingPoint,
  type ReplayRow,
  type RouterData,
} from '../../src/engine/router/cascade';

const data = replay as RouterData;

const row = (over: Partial<ReplayRow> = {}): ReplayRow => ({
  key: 'en:test-0000',
  lang: 'en',
  p_local: 0.5,
  p_economy: 0.5,
  local_ok: true,
  economy_ok: false,
  cost_economy: 0.002,
  cost_frontier: 0.003,
  ...over,
});

const point = (tau_local: number, tau_economy: number, quality = 0.9, cost_per_prompt = 0.001): ReplayOperatingPoint => ({
  tau_local,
  tau_economy,
  quality,
  cost_per_prompt,
});

describe('the replay data', () => {
  test('corpus is 1,250 rows', () => expect(data.rows).toHaveLength(1250));

  test('reproduces every recorded operating point', () => {
    for (const p of data.operating_points) {
      const e = evaluate(data.rows, p);
      expect(e.quality).toBeCloseTo(p.quality, 4);
      expect(e.costPerPrompt).toBeCloseTo(p.cost_per_prompt, 9);
    }
  });

  test('thesis figures are carried', () => {
    expect(data.nested['0.95'].vs_all_frontier).toBeCloseTo(0.31, 2);
    expect(data.nested['0.9'].vs_all_frontier).toBeCloseTo(0.57, 2);
  });

  test('names its source repository and commit', () => {
    expect(data.source.repo).toBe('https://github.com/joacofg/nebula.ai');
    expect(data.source.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  test('keeps text for at most 12 short English prompts without code', () => {
    const withText = data.rows.filter((r) => r.text !== undefined);
    expect(withText.length).toBeGreaterThan(0);
    expect(withText.length).toBeLessThanOrEqual(12);
    for (const r of withText) {
      expect(r.lang).toBe('en');
      expect(r.text!.length).toBeLessThan(120);
      expect(r.text).not.toContain('```');
    }
  });
});

describe('operatingPoint', () => {
  const points = [point(0.2, 0.2, 0.8, 0.0005), point(0.5, 0.5, 0.95, 0.002), point(0.4, 0.4, 0.95, 0.001)];

  test('picks the cheapest point that reaches the target', () => {
    expect(operatingPoint(points, 0.9)).toEqual(points[2]);
    expect(operatingPoint(points, 0.5)).toEqual(points[0]);
  });

  test('sends everything to frontier when the target is 1 or out of reach', () => {
    for (const p of [operatingPoint(points, 1), operatingPoint(points, 0.99)]) {
      expect(routeRow(row({ p_local: 1, p_economy: 1 }), p)).toBe('frontier');
    }
  });
});

describe('routeRow', () => {
  test('tries local, then economy, then falls back to frontier', () => {
    expect(routeRow(row({ p_local: 0.7 }), point(0.6, 0.6))).toBe('local');
    expect(routeRow(row({ p_local: 0.5, p_economy: 0.6 }), point(0.6, 0.6))).toBe('economy');
    expect(routeRow(row({ p_local: 0.5, p_economy: 0.5 }), point(0.6, 0.6))).toBe('frontier');
  });
});

describe('tierOutcome', () => {
  test('local is free, economy and frontier cost their price, frontier always counts as good', () => {
    const r = row({ local_ok: false, economy_ok: false });
    expect(tierOutcome(r, 'local')).toEqual({ cost: 0, ok: false });
    expect(tierOutcome(r, 'economy')).toEqual({ cost: 0.002, ok: false });
    expect(tierOutcome(r, 'frontier')).toEqual({ cost: 0.003, ok: true });
  });
});

describe('evaluate', () => {
  test('averages cost and quality and gives each tier its share', () => {
    const rows = [row({ p_local: 0.9 }), row({ p_local: 0, p_economy: 0.9 }), row({ p_local: 0, p_economy: 0 })];
    const e = evaluate(rows, point(0.6, 0.6));
    expect(e.costPerPrompt).toBeCloseTo((0 + 0.002 + 0.003) / 3, 12);
    expect(e.quality).toBeCloseTo(2 / 3, 12);
    expect(e.share).toEqual({ local: 1 / 3, economy: 1 / 3, frontier: 1 / 3 });
  });

  test('an empty corpus costs nothing', () => {
    expect(evaluate([], point(0.5, 0.5))).toEqual({ costPerPrompt: 0, quality: 0, share: { local: 0, economy: 0, frontier: 0 } });
  });
});

describe('saving', () => {
  test('is the share of the all-frontier cost avoided', () => {
    expect(saving(0.75, 1)).toBeCloseTo(0.25, 12);
    expect(saving(1, 1)).toBe(0);
  });
});
