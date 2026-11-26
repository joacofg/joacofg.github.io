import { describe, expect, test } from 'vitest';
import replay from '../../src/data/router-replay.json';
import { evaluate, operatingPoint, saving, type RouterData } from '../../src/engine/router/cascade';
import { routeAll, routerResult, routerStatement, thesisLine } from '../../src/engine/router/view';
import { ALL_STATEMENTS } from '../../src/engine/workflow/view';

const data = replay as RouterData;

describe('routeAll', () => {
  test('live saving at the two targets', () => {
    expect(routeAll(data, 0.95).saving).toBeCloseTo(0.31, 2);
    expect(routeAll(data, 0.9).saving).toBeCloseTo(0.59, 2);
  });

  test('quality meets the target', () => {
    expect(routeAll(data, 0.95).quality).toBeGreaterThanOrEqual(0.95);
  });

  test('a target of 1 sends everything to frontier', () => {
    expect(routeAll(data, 1).share.frontier).toBe(1250);
  });

  test('gives one dot per row in data order, and tier counts that sum to the corpus', () => {
    const view = routeAll(data, 0.95);
    expect(view.target).toBe(0.95);
    expect(view.dots.map((d) => d.key)).toEqual(data.rows.map((r) => r.key));
    const { local, economy, frontier } = view.share;
    expect(local + economy + frontier).toBe(1250);
    for (const tier of ['local', 'economy', 'frontier'] as const) {
      expect(view.dots.filter((d) => d.tier === tier)).toHaveLength(view.share[tier]);
    }
    expect(view.quality).toBeCloseTo(view.dots.filter((d) => d.ok).length / 1250, 12);
  });

  test('carries the sample texts onto their dots', () => {
    const view = routeAll(data, 0.95);
    const texts = data.rows.filter((r) => r.text !== undefined).map((r) => [r.key, r.text]);
    expect(view.dots.filter((d) => d.text !== undefined).map((d) => [d.key, d.text])).toEqual(texts);
  });

  test('frontier dots always count as answered well', () => {
    for (const d of routeAll(data, 0.9).dots) if (d.tier === 'frontier') expect(d.ok).toBe(true);
  });

  test('a target from slider arithmetic picks the same operating point as the two-decimal target', () => {
    const exact = routeAll(data, 0.9);
    for (const drifted of [0.85 + 0.05, 0.95 - 0.05, 0.9000000000000001]) {
      expect(routeAll(data, drifted)).toEqual(exact);
      expect(routeAll(data, drifted).target).toBe(0.9);
    }
    expect(routeAll(data, 0.95 - 0.05).saving).toBe(exact.saving);
  });

  test('agrees with evaluate at 0.90 and 0.95', () => {
    for (const target of [0.9, 0.95]) {
      const view = routeAll(data, target);
      const point = operatingPoint(data.operating_points, target);
      const e = evaluate(data.rows, point);
      expect(view.point).toEqual(point);
      expect(view.quality).toBe(e.quality);
      expect(view.saving).toBe(saving(e.costPerPrompt, data.all_frontier_cost));
      for (const tier of ['local', 'economy', 'frontier'] as const) expect(view.share[tier] / 1250).toBeCloseTo(e.share[tier], 12);
    }
  });

  test('the verified figures: 31.4% and 95.7% at 0.95, 59.1% and 90.0% at 0.90', () => {
    const high = routeAll(data, 0.95);
    expect(high.saving * 100).toBeCloseTo(31.4, 1);
    expect(high.quality * 100).toBeCloseTo(95.7, 1);
    expect(high.share).toEqual({ local: 335, economy: 77, frontier: 838 });
    const low = routeAll(data, 0.9);
    expect(low.saving * 100).toBeCloseTo(59.1, 1);
    expect(low.quality * 100).toBeCloseTo(90.0, 1);
    expect(low.share).toEqual({ local: 694, economy: 54, frontier: 502 });
  });

  test('each dot carries its cost and the frontier cost, which add up to the saving', () => {
    const view = routeAll(data, 0.95);
    const cost = view.dots.reduce((sum, d) => sum + d.cost, 0);
    const baseline = view.dots.reduce((sum, d) => sum + d.baseline, 0);
    expect(1 - cost / baseline).toBeCloseTo(view.saving, 12);
  });
});

describe('routerResult', () => {
  test('says the saving, the share answered well and the target in words', () => {
    expect(routerResult(routeAll(data, 0.95))).toBe('31% cheaper, 95.7% answered well at a 0.95 target.');
    expect(routerResult(routeAll(data, 0.9))).toBe('59% cheaper, 90.0% answered well at a 0.90 target.');
  });
});

describe('routerStatement', () => {
  test('rests on the name while idle', () => {
    expect(routerStatement(null, 'idle')).toEqual({ lines: ['JOAQUIN', 'GAMBOA.'], field: 'idle', sub: '' });
    expect(routerStatement(routeAll(data, 0.95), 'idle')).toEqual({ lines: ['JOAQUIN', 'GAMBOA.'], field: 'idle', sub: '' });
  });

  test('says it is routing the corpus', () => {
    expect(routerStatement(null, 'routing')).toEqual({ lines: ['ROUTING', '1,250 PROMPTS.'], field: 'idle', sub: '' });
  });

  test('reports the saving and the quality at the target when done', () => {
    const view = routeAll(data, 0.95);
    const statement = routerStatement(view, 'done');
    expect(statement.lines).toEqual([`${Math.round(view.saving * 100)}%`, 'CHEAPER.']);
    expect(statement.lines[0]).toBe('31%');
    expect(statement.field).toBe('ok');
    expect(statement.sub).toBe(`${(view.quality * 100).toFixed(1)}% answered well at a 0.95 target.`);
    expect(routerStatement(routeAll(data, 0.9), 'done').sub).toMatch(/^\d{2,3}\.\d% answered well at a 0\.90 target\.$/);
  });

  test('a done phase with nothing routed rests on the name', () => {
    expect(routerStatement(null, 'done').lines).toEqual(['JOAQUIN', 'GAMBOA.']);
  });

  test('its routing pair and widest saving pair are in ALL_STATEMENTS', () => {
    const known = new Set(ALL_STATEMENTS.map((pair) => pair.join('|')));
    expect(known).toContain('ROUTING|1,250 PROMPTS.');
    expect(known).toContain('100%|CHEAPER.');
    for (const target of [0.9, 0.95, 1]) {
      const [first, second] = routerStatement(routeAll(data, target), 'done').lines;
      expect(first.length).toBeLessThanOrEqual('100%'.length);
      expect(second).toBe('CHEAPER.');
    }
  });
});

describe('thesisLine', () => {
  test("reads the cross-validated results from the data, against sending every prompt to gpt-4.1", () => {
    expect(thesisLine(data.nested)).toBe(
      'Against sending every prompt to gpt-4.1, my thesis measures the router 31% cheaper (95% CI 28 to 35) at a 0.95 target, 57% (54 to 61) at 0.90.',
    );
  });

  test('follows the data, never a typed number', () => {
    const nested = {
      '0.95': { vs_all_frontier: 0.204, vs_all_frontier_ci95: [0.151, 0.249] as [number, number] },
      '0.9': { vs_all_frontier: 0.4, vs_all_frontier_ci95: [0.362, 0.45] as [number, number] },
    };
    expect(thesisLine(nested)).toContain('20% cheaper (95% CI 15 to 25) at a 0.95 target, 40% (36 to 45) at 0.90');
  });
});
