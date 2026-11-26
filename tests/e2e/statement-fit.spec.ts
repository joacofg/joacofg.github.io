import { expect, test } from '@playwright/test';
import { ALL_STATEMENTS } from '../../src/engine/workflow/view';

const WIDTHS = [320, 375, 768, 1440, 2560];
/** Below this width each pair is fitted up to 26vw; from it up, 9 to 14vw. */
const PHONE_BELOW = 768;

test.describe('the statement fits its width', () => {
  for (const [i, pair] of ALL_STATEMENTS.entries()) {
    test(`${pair.join(' / ')}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'the widths are set explicitly');
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/?stage=live&statement=${i}`);
        const statement = page.getByTestId('statement');
        await page.evaluate(() => document.fonts.ready);
        await expect(statement).toHaveAttribute('data-fitted', 'true');
        await expect(statement).toHaveText(pair.join(' '));

        const result = await statement.evaluate((el) => {
          const section = el.closest('section')!;
          const box = section.getBoundingClientRect();
          const pad = getComputedStyle(section);
          const left = box.left + parseFloat(pad.paddingLeft);
          const right = box.right - parseFloat(pad.paddingRight);
          const lines = [...el.querySelectorAll<HTMLElement>('[data-line]')].map((line) => {
            const range = document.createRange();
            range.selectNodeContents(line);
            const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
            const r = line.getBoundingClientRect();
            return {
              text: line.textContent,
              visualLines: tops.size,
              inside: r.left >= left - 1 && r.right <= right + 1 && line.scrollWidth <= line.clientWidth + 1,
            };
          });
          const vw = window.innerWidth / 100;
          const size = parseFloat(getComputedStyle(el).fontSize);
          return {
            size,
            phoneMax: 26 * vw + 0.5,
            lines,
            sectionOverflow: section.scrollWidth > section.clientWidth,
            pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
            sizeInBounds: size >= 9 * vw - 0.5 && size <= 14 * vw + 0.5,
          };
        });

        for (const line of result.lines) {
          expect(line.visualLines, `${line.text} at ${width}`).toBe(1);
          expect(line.inside, `${line.text} at ${width}`).toBe(true);
        }
        expect(result.lines.map((l) => l.text)).toEqual(pair);
        expect(result.sectionOverflow, `section at ${width}`).toBe(false);
        expect(result.pageOverflow, `page at ${width}`).toBe(false);
        if (width < PHONE_BELOW) {
          expect(result.size, `font size at ${width}`).toBeLessThanOrEqual(result.phoneMax);
        } else {
          expect(result.sizeInBounds, `font size at ${width}`).toBe(true);
        }
      }
    });
  }
});

/** The statement at `/?statement=<i>` once fitted: its font size and where the text below it starts. */
async function shown(page: import('@playwright/test').Page, i: number) {
  await page.goto(`/?stage=live&statement=${i}`);
  await page.evaluate(() => document.fonts.ready);
  const statement = page.getByTestId('statement');
  await expect(statement).toHaveAttribute('data-fitted', 'true');
  return statement.evaluate((el) => ({
    size: parseFloat(getComputedStyle(el).fontSize),
    top: el.getBoundingClientRect().top,
    below: document.querySelector('.first-screen .controls')!.getBoundingClientRect().top,
  }));
}

test.describe('on a phone the statement is fitted per pair', () => {
  test('the resting name is larger than the widest pair at 375 px', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the widths are set explicitly');
    await page.setViewportSize({ width: 375, height: 812 });
    const widest = ALL_STATEMENTS.findIndex(([a, b]) => a === 'ROUTING' && b === '1,250 PROMPTS.');
    const name = await shown(page, 0);
    const wide = await shown(page, widest);
    expect(name.size).toBeGreaterThan(wide.size * 1.5);
  });

  for (const width of [320, 375]) {
    test(`at ${width} px a size change never moves the statement or what follows`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'the widths are set explicitly');
      await page.setViewportSize({ width, height: 812 });
      const seen = [];
      for (const i of ALL_STATEMENTS.keys()) seen.push(await shown(page, i));
      expect(new Set(seen.map((s) => Math.round(s.top))).size).toBe(1);
      expect(new Set(seen.map((s) => Math.round(s.below))).size).toBe(1);
      expect(new Set(seen.map((s) => Math.round(s.size))).size).toBeGreaterThan(3);
    });
  }
});

test('outside an automated test the ?statement= hook does nothing', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  // A visitor's browser: not driven by automation.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await page.goto(`/?statement=${ALL_STATEMENTS.length - 1}`);
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  await expect(page.getByTestId('statement')).toHaveText(ALL_STATEMENTS[0].join(' '));
});
