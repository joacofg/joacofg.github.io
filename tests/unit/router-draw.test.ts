import { describe, expect, test } from 'vitest';
import { markBox } from '../../src/ui/router-draw';

const devicePx = (v: number, ratio: number) => v * ratio;

describe('markBox', () => {
  test('a landed dot sits on whole device pixels, at any ratio', () => {
    for (const ratio of [1, 1.5, 2]) {
      const { outer, hole } = markBox({ x: 10.37, y: 4.61 }, 5, ratio);
      for (const v of [outer.x, outer.y, outer.size, hole.x, hole.y, hole.size]) {
        expect(Math.abs(devicePx(v, ratio) - Math.round(devicePx(v, ratio))), `${v} at ${ratio}`).toBeLessThan(1e-9);
      }
    }
  });

  test('a hollow dot keeps a ring of at least one device pixel and a hole of at least one, centred', () => {
    for (const [size, ratio] of [
      [5, 1],
      [5, 2],
      [9, 1],
      [3, 1],
    ]) {
      const { outer, hole } = markBox({ x: 0, y: 0 }, size, ratio);
      const ring = hole.x - outer.x;
      expect(devicePx(ring, ratio), `ring at ${size}/${ratio}`).toBeGreaterThanOrEqual(1);
      expect(devicePx(hole.size, ratio), `hole at ${size}/${ratio}`).toBeGreaterThanOrEqual(1);
      expect(outer.x + outer.size - (hole.x + hole.size)).toBeCloseTo(ring, 9);
    }
  });

  test('the larger dots of the full figure get a thicker ring, so the hole reads at a glance', () => {
    const { outer, hole } = markBox({ x: 0, y: 0 }, 9, 1);
    expect(hole.x - outer.x).toBe(2);
    expect(hole.size).toBe(5);
  });
});
