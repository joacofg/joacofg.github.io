import { describe, expect, test } from 'vitest';
import replay from '../../src/data/router-replay.json';
import type { RouterData, Tier } from '../../src/engine/router/cascade';
import { REPLAY, landedAt, nextStop, planReplay, progressAt } from '../../src/engine/router/replay';
import { routeAll } from '../../src/engine/router/view';

const data = replay as RouterData;
const view = routeAll(data, 0.95);
const plan = planReplay(view.dots);
const TIERS: Tier[] = ['local', 'economy', 'frontier'];

describe('planReplay', () => {
  test('the whole corpus lands in about four seconds at 1x', () => {
    expect(plan.endMs).toBeGreaterThan(3_500);
    expect(plan.endMs).toBeLessThanOrEqual(4_200);
    expect(landedAt(plan, plan.endMs)).toBe(1250);
    expect(landedAt(plan, 0)).toBe(0);
  });

  test('dots leave in row order, in batches', () => {
    const plain = plan.launch.filter((_, i) => !plan.featured.includes(i));
    for (let i = 1; i < plain.length; i++) expect(plain[i]).toBeGreaterThanOrEqual(plain[i - 1]);
    expect(new Set(plan.launch.slice(0, REPLAY.batch)).size).toBe(1);
    expect(plan.launch[REPLAY.batch]).toBeGreaterThan(plan.launch[0]);
  });

  test('a few short sample prompts ride one at a time', () => {
    expect(plan.featured.length).toBeGreaterThan(1);
    expect(plan.featured.length).toBeLessThanOrEqual(REPLAY.featured);
    for (const i of plan.featured) {
      expect(view.dots[i].text).toBeDefined();
      expect(view.dots[i].text!.length).toBeLessThanOrEqual(REPLAY.featuredMaxChars);
    }
    for (let k = 1; k < plan.featured.length; k++) {
      const before = plan.featured[k - 1];
      expect(plan.launch[plan.featured[k]]).toBeGreaterThanOrEqual(plan.launch[before] + plan.travel[before]);
    }
  });

  test('each lane fills its slots once, the answers that were good enough first', () => {
    for (const tier of TIERS) {
      const members = view.dots.map((d, i) => ({ d, i })).filter(({ d }) => d.tier === tier);
      const slots = members.map(({ i }) => plan.slot[i]);
      expect([...slots].sort((a, b) => a - b)).toEqual(members.map((_, k) => k));
      const good = members.filter(({ d }) => d.ok).map(({ i }) => plan.slot[i]);
      const bad = members.filter(({ d }) => !d.ok).map(({ i }) => plan.slot[i]);
      if (bad.length > 0) expect(Math.max(...good)).toBeLessThan(Math.min(...bad));
    }
  });
});

describe('progressAt', () => {
  test('runs from 0 at launch to 1 on landing', () => {
    const i = 300;
    expect(progressAt(plan, i, plan.launch[i] - 1)).toBe(0);
    expect(progressAt(plan, i, plan.launch[i] + plan.travel[i] / 2)).toBeCloseTo(0.5, 6);
    expect(progressAt(plan, i, plan.launch[i] + plan.travel[i])).toBe(1);
  });
});

describe('nextStop', () => {
  test('steps from one landed batch to the next and stops at the end', () => {
    const first = nextStop(plan, 0);
    expect(first).toBe(plan.launch[0] + REPLAY.travelMs);
    const second = nextStop(plan, first);
    expect(second).toBeGreaterThan(first);
    expect(landedAt(plan, second)).toBeGreaterThan(landedAt(plan, first));
    expect(nextStop(plan, plan.endMs)).toBe(plan.endMs);
    let t = 0;
    let steps = 0;
    while (t < plan.endMs && steps < 200) {
      t = nextStop(plan, t);
      steps++;
    }
    expect(t).toBe(plan.endMs);
    expect(steps).toBeGreaterThanOrEqual(1250 / REPLAY.batch);
  });
});
