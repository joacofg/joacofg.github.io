import { expect, test, type Page } from '@playwright/test';

/**
 * The phone pass (phone-composition.md), measured: no sideways scroll, 44 px
 * targets, nothing under 13 px, headings on two lines at most. Reduced motion,
 * so every part is in its final place.
 */

const WIDTHS = [320, 375, 768];

async function at(page: Page, width: number) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height: 812 });
  // The demo open, as after Run, so its controls are measured too (?stage=live, a test hook).
  await page.goto('/?stage=live');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
}

test.describe('the phone pass', () => {
  test.skip(({ isMobile }) => isMobile, 'the widths are set explicitly');

  for (const width of WIDTHS) {
    test(`at ${width} px nothing scrolls sideways, nothing is under 13 px and every heading holds two lines`, async ({ page }) => {
      await at(page, width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

      const small = await page.evaluate(() =>
        [...document.body.querySelectorAll<HTMLElement>('*')]
          .filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== ''))
          .filter((el) => !el.closest('.visually-hidden') && el.getClientRects().length > 0)
          .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12.99)
          .map((el) => `${el.tagName} ${parseFloat(getComputedStyle(el).fontSize)}px: ${el.textContent!.trim().slice(0, 30)}`),
      );
      expect(small).toEqual([]);

      const tall = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('h2, h3')]
          .filter((h) => !h.closest('.visually-hidden') && h.getClientRects().length > 0)
          .map((h) => {
            const range = document.createRange();
            range.selectNodeContents(h);
            const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
            return { text: h.textContent!.trim().slice(0, 40), lines: tops.size };
          })
          .filter((h) => h.lines > 2),
      );
      expect(tall).toEqual([]);
    });
  }

  for (const width of [320, 375]) {
    test(`at ${width} px every control is at least 44 px each way, links in running text aside`, async ({ page }) => {
      await at(page, width);
      // Both systems of the first screen, then the rest of the page.
      for (const system of ['Workflow engine', 'LLM router']) {
        await page.getByTestId('system-switch').locator('label').filter({ hasText: new RegExp(`^${system}$`) }).click();
        const small = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('a, button, summary, label:has(input), input[type="range"]')]
            .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
            // A link inside a sentence is exempt (WCAG 2.2, 2.5.8): its paragraph has text of its own around it.
            .filter((el) => {
              if (el.tagName !== 'A') return true;
              const p = el.parentElement!;
              return ![...p.childNodes].some((n) => n !== el && n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '');
            })
            .map((el) => ({ name: (el.textContent ?? '').trim().slice(0, 30) || el.tagName, box: el.getBoundingClientRect() }))
            .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
            .map(({ name, box }) => `${name}: ${Math.round(box.width)}x${Math.round(box.height)}`),
        );
        expect(small, system).toEqual([]);
      }
    });
  }
});
