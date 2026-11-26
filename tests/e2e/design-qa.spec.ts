import { expect, test } from '@playwright/test';
import { LOAD_VIEWPORTS, load } from './helpers';

/**
 * Regressions found in the live design QA (Task 14), one test per finding
 * whose fix changed what a visitor gets.
 */

// FINDING-002 and final review I1: the lede reflowed when its face arrived after the first paint (0.45 at
// 1024x768), and the script settled the first screen after it (0.107 at 1280x800). The first paint now has the
// scripted layout at every common laptop size, with the script or the fonts late.
test.describe('loading shifts the layout by less than 0.05', () => {
  for (const viewport of LOAD_VIEWPORTS) {
    for (const held of ['script', 'fonts'] as const) {
      test(`at ${viewport.width}x${viewport.height}, with the ${held} held back`, async ({ page, isMobile }) => {
        test.skip(isMobile, 'a desktop viewport');
        const { cls } = await load(page, viewport, held);
        expect(cls).toBeLessThan(0.05);
      });
    }
  }
});

// FINDING-003: at 320 px an opened run's attempts table was 9 px wider than the page, its time column cut.
test('at 320 px an opened run with retries still fits the width', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the width is set explicitly');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  // Every fold open, as when the page's script never starts (the head script takes the `js` class away).
  await page.evaluate(() => document.documentElement.classList.remove('js'));
  const row = page.locator('#run-history [data-run-id="7c1e"]');
  await expect(row.locator('.key-attempts')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  // Inside its frame's padding, not only inside the page.
  const [tableRight, frameInnerRight] = await row.locator('.key-attempts').evaluate((t) => {
    const frame = t.closest('.key-frame')!;
    return [t.getBoundingClientRect().right, frame.getBoundingClientRect().right - parseFloat(getComputedStyle(frame).paddingRight)];
  });
  expect(tableRight).toBeLessThanOrEqual(frameInnerRight + 0.5);
  // And it fits by wrapping between words, never inside one ("Engin / e").
  const broken = await row.locator('.key-attempts').evaluate((t) => {
    const out: string[] = [];
    const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      for (const m of n.textContent!.matchAll(/[^\s-]+-?/g)) {
        const range = document.createRange();
        range.setStart(n, m.index!);
        range.setEnd(n, m.index! + m[0].length);
        if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) out.push(m[0]);
      }
    }
    return out;
  });
  expect(broken).toEqual([]);
});

// FINDING-003, fix round 1: the headings wrap only under 360 px; from 360 up they hold one line, as before,
// and the table still fits its frame.
for (const width of [360, 375, 1440]) {
  test(`at ${width} px the attempts table's headings hold one line and the table fits its frame`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'the width is set explicitly');
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
    await page.evaluate(() => document.documentElement.classList.remove('js'));
    const row = page.locator('#run-history [data-run-id="7c1e"]');
    const table = row.locator('.key-attempts').filter({ visible: true }).first();
    await expect(table).toBeVisible();
    const m = await table.evaluate((t) => {
      const frame = t.closest('.key-frame')!;
      const lines = [...t.querySelectorAll('th')].map((th) => {
        const range = document.createRange();
        range.selectNodeContents(th);
        return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
      });
      return {
        lines,
        right: t.getBoundingClientRect().right,
        inner: frame.getBoundingClientRect().right - parseFloat(getComputedStyle(frame).paddingRight),
      };
    });
    expect(m.lines.every((n) => n === 1), `heading lines ${m.lines}`).toBe(true);
    expect(m.right).toBeLessThanOrEqual(m.inner + 0.5);
  });
}

// FINDING-004: on a touch screen a tapped chip kept its hover tone, the selected option's tone, and read as chosen.
test('a tapped transport chip keeps its resting tone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a touch screen');
  await page.goto('/?stage=live');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  const step = page.getByTestId('step');
  const resting = await step.evaluate((el) => getComputedStyle(el).backgroundColor);
  await step.tap();
  // Past the 180 ms colour transition, read once: a poll would pass on the transition's first frame.
  await page.waitForTimeout(400);
  expect(await step.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(resting);
});

// FINDING-007 (carried reviewer finding 4): with focus in the run history, filing a run forced a style
// pass before reveal.ts marked the new row, so it faded in from 40% and rose.
test('a run filed while focus sits in the run history is at full opacity from its first frame', async ({ page, isMobile }) => {
  test.skip(isMobile, 'one viewport is enough');
  await page.goto('/?stage=live');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  await page.getByTestId('scenario-switch').locator('label').filter({ hasText: /^none$/ }).click();
  // A first run brings the section in; the visitor's focus goes to its row.
  await page.getByTestId('run-button').click();
  const first = page.locator('#run-history [data-run-id="0001"] .run-line');
  await expect(first).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => {
    const w = window as unknown as { __first: { opacity: string; transform: string } | null };
    w.__first = null;
    new MutationObserver((records) => {
      for (const r of records)
        for (const node of r.addedNodes)
          if (node instanceof HTMLElement)
            requestAnimationFrame(() => {
              const s = getComputedStyle(node);
              w.__first = { opacity: s.opacity, transform: s.transform };
            });
    }).observe(document.querySelector('#run-history [data-mine]')!, { childList: true });
  });
  await page.getByTestId('run-button').click();
  await first.focus();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __first: unknown }).__first), { timeout: 20000 }).not.toBeNull();
  expect(await page.evaluate(() => (window as unknown as { __first: unknown }).__first)).toEqual({ opacity: '1', transform: 'none' });
});

test.describe('with script disabled', () => {
  test.use({ javaScriptEnabled: false });

  // FINDING-001: the finished run sat in one grid column, 93 px wide, its words stacked letter by letter.
  test('the finished run spans the content width, its strip legible', async ({ page }) => {
    await page.goto('/');
    const width = await page.evaluate(() => document.querySelector('#top .nav')!.getBoundingClientRect().width);
    const strip = page.getByTestId('static-strip');
    const box = (await strip.boundingBox())!;
    expect(box.width).toBeGreaterThan(width - 2);
    for (const cell of await strip.locator('[data-step]').all()) expect((await cell.boundingBox())!.width).toBeGreaterThan(150);
  });
});
