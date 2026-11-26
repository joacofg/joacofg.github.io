import { expect, test, type Page } from '@playwright/test';

const SECTIONS = ['top', 'run-history', 'work', 'projects', 'about', 'stack', 'contact'];
/** Every part that enters on its own (src/ui/reveal.ts). */
const PARTS = '[data-reveal], [data-reveal-items] > *';

/**
 * Text in `#id` held out of sight by an entrance: rendered elements with text
 * of their own whose opacity, with their ancestors', is under 1. (Text kept
 * unseen on purpose to reserve room uses `visibility`, which this leaves alone.)
 */
function unreadable(page: Page, id: string) {
  return page.locator(`#${id}`).evaluate((section) => {
    const out: string[] = [];
    for (const el of section.querySelectorAll<HTMLElement>('*')) {
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '');
      if (!own || el.closest('.visually-hidden') || el.getClientRects().length === 0) continue;
      let opacity = 1;
      for (let a: HTMLElement | null = el; a; a = a.parentElement) opacity *= Number(getComputedStyle(a).opacity);
      if (opacity < 0.99) out.push(el.textContent!.trim().slice(0, 40));
    }
    return out;
  });
}

const opacityOf = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => Number(getComputedStyle(el).opacity));

test.describe('with script off', () => {
  test.use({ javaScriptEnabled: false });

  test('every section shows all of its text at once, with nothing waiting to enter', async ({ page }) => {
    await page.goto('/');
    for (const id of SECTIONS) expect(await unreadable(page, id), id).toEqual([]);
  });
});

test('a part below the fold waits, then enters once when it comes into view', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html[data-reveal-ready]')).toHaveCount(1);
  const figure = '#about .about-figure';
  // Dimmed, never hidden: still readable if the observer never fires.
  expect(await opacityOf(page, figure)).toBeCloseTo(0.4, 2);

  await page.locator(figure).scrollIntoViewIfNeeded();
  await expect(page.locator(figure)).toHaveClass(/\bis-in\b/);
  await expect.poll(() => opacityOf(page, figure)).toBe(1);

  // Once: back to the top and down again, it is still there.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator(figure).scrollIntoViewIfNeeded();
  expect(await opacityOf(page, figure)).toBe(1);
});

test('printed, every part is in place, entered or not', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html[data-reveal-ready]')).toHaveCount(1);
  await page.emulateMedia({ media: 'print' });
  for (const id of SECTIONS) expect(await unreadable(page, id), id).toEqual([]);
});

test('parts that enter together are staggered 70 ms apart, four steps at most', async ({ page }) => {
  await page.goto('/');
  await page.locator('#about').scrollIntoViewIfNeeded();
  await expect(page.locator('#about [data-testid="titles"] > li').last()).toHaveClass(/\bis-in\b/);
  const delays = await page.locator(PARTS).evaluateAll((parts) =>
    parts.filter((p) => p.classList.contains('is-in')).map((p) => (p as HTMLElement).style.getPropertyValue('--reveal-delay')),
  );
  expect(new Set(delays)).toEqual(new Set(['0ms', '70ms', '140ms', '210ms'].filter((d) => delays.includes(d))));
  expect(delays.some((d) => d !== '0ms')).toBe(true);
});

test('the first screen is there from the first paint: nothing in it waits to enter', async ({ page }) => {
  await page.goto('/');
  expect(await page.locator(`#top :is(${PARTS})`).count()).toBe(0);
  expect(await unreadable(page, 'top')).toEqual([]);
});

test('the name rises once, on load, and not again on a return to the top', async ({ page }) => {
  await page.addInitScript(() => {
    const rises: string[] = [];
    (window as unknown as { __rises: string[] }).__rises = rises;
    document.addEventListener('animationstart', (e) => {
      const el = e.target as HTMLElement;
      if (el.matches('.statement-line')) rises.push(`${e.animationName}:${el.textContent}`);
    });
  });
  await page.goto('/');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __rises: string[] }).__rises)).toEqual([
    'statement-rise:JOAQUIN',
    'statement-rise:GAMBOA.',
  ]);
  await page.locator('#contact').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __rises: string[] }).__rises)).toHaveLength(2);
});

test('if the entrance script never starts, every part shows within 3 s', async ({ page }) => {
  // The page as it would arrive with the entrance module missing: the head's inline script still runs.
  await page.route('/', async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/<script type="module">[^<]*data-reveal-ready[^<]*<\/script>/, '');
    await route.fulfill({ response, body: html });
  });
  await page.goto('/');
  expect(await page.locator('html').getAttribute('class')).toContain('js');
  await expect(page.locator('html.js')).toHaveCount(0, { timeout: 4_000 });
  for (const id of SECTIONS) expect(await unreadable(page, id), id).toEqual([]);
});

test.describe('with reduced motion', () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });

  test('every part is in place without scrolling, and the name does not rise', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html[data-reveal-ready]')).toHaveCount(1);
    for (const id of SECTIONS) expect(await unreadable(page, id), id).toEqual([]);
    const moved = await page.locator(PARTS).evaluateAll((parts) => parts.filter((p) => getComputedStyle(p).transform !== 'none').length);
    expect(moved).toBe(0);
    const running = await page.locator('.statement-line').evaluateAll((lines) => lines.flatMap((l) => l.getAnimations()).length);
    expect(running).toBe(0);
  });

  test('nothing waits unseen: no animation or transition keeps a delay', async ({ page }) => {
    await page.goto('/');
    // The two delayed moves of the page: the statement's second line and the run history's shutter.
    await page.evaluate(() => {
      document.querySelectorAll('.statement-line').forEach((l) => l.classList.add('rise'));
      document.querySelector<HTMLElement>('#run-history [data-testid="run-row"]')!.dataset.exposing = 'playing';
    });
    const delays = await page.evaluate(() => {
      const line = document.querySelectorAll('.statement-line')[1];
      const frame = document.querySelector('#run-history [data-exposing] .frame:nth-child(3)')!;
      return [getComputedStyle(line).animationDelay, getComputedStyle(frame, '::after').animationDelay, getComputedStyle(frame).transitionDelay];
    });
    expect(delays).toEqual(['0s', '0s', '0s']);
  });
});
