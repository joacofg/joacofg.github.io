import { describe, expect, test } from 'vitest';
import { MAX_STEPS, STAGGER_MS, staggerDelay } from '../../src/ui/reveal';

describe('staggerDelay', () => {
  test('parts entering together are 60 to 90 ms apart, in reading order', () => {
    expect(STAGGER_MS).toBeGreaterThanOrEqual(60);
    expect(STAGGER_MS).toBeLessThanOrEqual(90);
    expect([0, 1, 2].map(staggerDelay)).toEqual([0, STAGGER_MS, 2 * STAGGER_MS]);
  });

  test('a sequence has four steps at most: later parts enter with the last step', () => {
    expect(MAX_STEPS).toBe(4);
    const last = staggerDelay(MAX_STEPS - 1);
    expect(staggerDelay(MAX_STEPS)).toBe(last);
    expect(staggerDelay(20)).toBe(last);
  });

  test('nothing waits before its own turn', () => {
    expect(staggerDelay(-1)).toBe(0);
  });
});
