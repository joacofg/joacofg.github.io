import { describe, expect, test } from 'vitest';
import {
  MAX_PITCH,
  along,
  buildGeometry,
  fitPitch,
  pathLength,
  placeRide,
  routesFor,
  slotAt,
  travelAt,
  type Box,
  type Measured,
} from '../../src/ui/router-geometry';

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

/** A stair laid out like the desktop figure: entry, two gates, three lanes one under the other. */
const stair: Measured = {
  width: 800,
  height: 300,
  entry: box(0, 46, 8, 8),
  gates: { local: box(40, 40, 100, 20), economy: box(160, 140, 100, 20) },
  bins: { local: box(300, 0, 200, 100), economy: box(300, 100, 200, 100), frontier: box(300, 200, 200, 100) },
  text: [box(40, 40, 100, 20), box(160, 140, 100, 20), box(520, 0, 120, 300)],
  pad: 16,
};

const counts = (local: number, economy: number, frontier: number, hollow = { local: 0, economy: 0 }) => [
  ...Array.from({ length: local }, (_, i) => ({ tier: 'local' as const, ok: i >= hollow.local })),
  ...Array.from({ length: economy }, (_, i) => ({ tier: 'economy' as const, ok: i >= hollow.economy })),
  ...Array.from({ length: frontier }, () => ({ tier: 'frontier' as const, ok: true })),
];

describe('paths', () => {
  test('along walks a polyline by distance and stops at its end', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(pathLength(line)).toBe(20);
    expect(along(line, 5)).toEqual({ x: 5, y: 0 });
    expect(along(line, 15)).toEqual({ x: 10, y: 5 });
    expect(along(line, 99)).toEqual({ x: 10, y: 10 });
  });

  test('wide: a stair, each route ending at the left edge of its lane', () => {
    const routes = routesFor(stair, true);
    expect(routes.local).toEqual([
      { x: 4, y: 50 },
      { x: 300, y: 50 },
    ]);
    expect(routes.economy.at(-1)).toEqual({ x: 300, y: 150 });
    // Frontier drops at the economy gate's middle, then runs to its lane's middle.
    expect(routes.frontier.at(-2)).toEqual({ x: 210, y: 250 });
    expect(routes.frontier.at(-1)).toEqual({ x: 300, y: 250 });
  });

  test('narrow: a trunk down from the entry, each lane branching off it', () => {
    const routes = routesFor(stair, false);
    for (const [tier, y] of [
      ['local', 50],
      ['economy', 150],
      ['frontier', 250],
    ] as const) {
      expect(routes[tier]).toEqual([
        { x: 4, y: 50 },
        { x: 4, y },
        { x: 300, y },
      ]);
    }
  });

  test('a travelling dot starts at the entry and ends on its slot', () => {
    const geo = buildGeometry(stair, counts(10, 10, 10), { wide: true, maxPitch: MAX_PITCH.strip });
    const slot = slotAt(geo, 'economy', 3);
    expect(travelAt(geo, 'economy', slot, 0)).toEqual(geo.routes.economy[0]);
    const end = travelAt(geo, 'economy', slot, 1);
    expect(end.x).toBeCloseTo(slot.x, 9);
    expect(end.y).toBeCloseTo(slot.y, 9);
  });
});

describe('pitch', () => {
  test('takes the largest pitch at which every lane fits', () => {
    const geo = buildGeometry(stair, counts(100, 50, 400), { wide: true, maxPitch: MAX_PITCH.full });
    // 400 prompts in a 200x100 lane: pitch 10 holds 10 rows of 20 columns (200), pitch 7 holds 14 x 28 (392), pitch 6 holds 16 x 33.
    expect(geo.pitch).toBe(6);
    expect(geo.rows.frontier).toBe(16);
  });

  test('never exceeds the size cap, so the strip keeps its look', () => {
    expect(fitPitch(stair.bins, { local: 1, economy: 1, frontier: 1 }, { local: 1, economy: 1, frontier: 1 }, MAX_PITCH.strip)).toBe(6);
    expect(fitPitch(stair.bins, { local: 1, economy: 1, frontier: 1 }, { local: 1, economy: 1, frontier: 1 }, MAX_PITCH.full)).toBe(10);
  });

  test('leaves one empty column before the hollow dots', () => {
    const bins = { local: box(0, 0, 30, 10), economy: box(0, 0, 30, 10), frontier: box(0, 0, 30, 10) };
    // At pitch 10: one row, three columns. Two good and one hollow need four columns with the gap.
    expect(fitPitch(bins, { local: 2, economy: 0, frontier: 0 }, { local: 3, economy: 0, frontier: 0 }, 10)).toBeLessThan(10);
    expect(fitPitch(bins, { local: 3, economy: 0, frontier: 0 }, { local: 3, economy: 0, frontier: 0 }, 10)).toBe(10);
  });
});

describe('slots', () => {
  test('fill column by column, centred in the lane, the hollow ones a column after the rest', () => {
    const geo = buildGeometry(stair, counts(25, 0, 0, { local: 5, economy: 0 }), { wide: true, maxPitch: MAX_PITCH.full });
    expect(geo.pitch).toBe(10);
    expect(geo.good.local).toBe(20);
    expect(slotAt(geo, 'local', 0)).toEqual({ x: 300, y: 0 });
    expect(slotAt(geo, 'local', 9)).toEqual({ x: 300, y: 90 });
    expect(slotAt(geo, 'local', 10)).toEqual({ x: 310, y: 0 });
    // Good answers take columns 0-1; column 2 stays empty; the first hollow slot is column 3.
    expect(slotAt(geo, 'local', 20)).toEqual({ x: 330, y: 0 });
  });
});

describe('the riding label', () => {
  const geo = buildGeometry(stair, [], { wide: true, maxPitch: MAX_PITCH.strip });

  test('sits above and to the right of its dot when that is clear', () => {
    expect(placeRide(geo, { x: 300, y: 120 }, { w: 80, h: 20 }, 0)).toEqual({ x: 306, y: 94, side: 0 });
  });

  test('keeps the side it had while that side stays clear', () => {
    expect(placeRide(geo, { x: 300, y: 120 }, { w: 80, h: 20 }, 2)).toEqual({ x: 306, y: 126, side: 2 });
  });

  test('never covers the figure text, and gives up when nothing is clear', () => {
    const p = placeRide(geo, { x: 150, y: 50 }, { w: 80, h: 20 }, 0)!;
    for (const t of geo.text) {
      const overlaps = p.x < t.x + t.w && p.x + 80 > t.x && p.y < t.y + t.h && p.y + 20 > t.y;
      expect(overlaps).toBe(false);
    }
    const crowded = { ...geo, text: [box(-100, -100, 2000, 2000)] };
    expect(placeRide(crowded, { x: 150, y: 50 }, { w: 80, h: 20 }, 0)).toBeNull();
  });
});
