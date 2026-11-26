import { expect, test, type Page } from '@playwright/test';
import replay from '../../src/data/router-replay.json' with { type: 'json' };
import { site } from '../../src/content/site';
import type { RouterData } from '../../src/engine/router/cascade';
import { NAME, open, seen } from './helpers';

test.setTimeout(60_000);

const DATA = /router-replay/;
const nested = (replay as unknown as RouterData).nested;
const pct = (x: number) => Math.round(x * 100);

const section = (page: Page) => page.locator('#projects');
const figure = (page: Page) => section(page).getByTestId('router-figure');
const run = (page: Page) => section(page).getByTestId('projects-run');
const target = (page: Page) => section(page).getByTestId('quality-target');
const live = (page: Page) => section(page).locator('[aria-live="polite"]');
const percent = (text: string) => Number(/([\d.]+)%/.exec(text)![1]);
const saving = async (page: Page) => percent(await figure(page).getByTestId('router-saving').innerText());
const quality = async (page: Page) => percent(await figure(page).getByTestId('router-quality').innerText());

/** Opens the page and brings the Projects section into view. */
async function openProjects(page: Page) {
  await open(page);
  await section(page).scrollIntoViewIfNeeded();
  await expect(section(page).locator('projects-router[data-ready]')).toHaveCount(1);
}

test('the section says what Nebula is, links its repository and states its limits', async ({ page }) => {
  await openProjects(page);
  await expect(section(page).getByRole('heading', { level: 2 })).toHaveText('THE GATEWAY I BUILT.');
  await expect(section(page)).toContainText(
    'Nebula is the LLM gateway I built for my thesis. Its router sends each prompt to the cheapest model that can answer it: a local model, an economy model or a frontier model.',
  );
  const link = section(page).getByRole('link', { name: 'github.com/joacofg/nebula.ai' });
  await expect(link).toHaveAttribute('href', site.nebulaRepo);
  await expect(section(page).getByText('1,000 Spanish and 250 English prompts. No production users.')).toBeVisible();
  // How the numbers were measured is folded under the thesis line, one button away.
  const toggle = section(page).getByRole('button', { name: 'How it was measured' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(section(page).getByTestId('projects-method')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(section(page).getByTestId('projects-method')).toBeVisible();
  await expect(section(page)).toContainText('Cosine similarity did not track answer quality, so I replaced it with two LLM judges.');
  await expect(section(page)).toContainText(
    'The figure above replays the whole corpus with thresholds fitted on it. The thesis numbers are cross-validated instead, so they can come out a little lower than the figure\'s.',
  );
});

test('the thesis line is the cross-validated result from the data, compared with sending every prompt to gpt-4.1', async ({ page }) => {
  await openProjects(page);
  const [lo95, hi95] = nested['0.95'].vs_all_frontier_ci95.map(pct);
  const [lo90, hi90] = nested['0.9'].vs_all_frontier_ci95.map(pct);
  const generated = `${pct(nested['0.95'].vs_all_frontier)}% cheaper (95% CI ${lo95} to ${hi95}) at a 0.95 target, ${pct(nested['0.9'].vs_all_frontier)}% (${lo90} to ${hi90}) at 0.90`;
  expect(generated).toBe('31% cheaper (95% CI 28 to 35) at a 0.95 target, 57% (54 to 61) at 0.90');
  const line = section(page).getByTestId('thesis-line');
  await expect(line).toContainText(generated);
  await expect(line).toContainText('sending every prompt to gpt-4.1');
});

test('two captures of the console, each with alt text and a caption', async ({ page }) => {
  await openProjects(page);
  const shots = section(page).locator('figure.projects-shot');
  await expect(shots).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    const img = shots.nth(i).locator('img');
    await img.scrollIntoViewIfNeeded();
    expect((await img.getAttribute('alt'))!.length).toBeGreaterThan(40);
    expect(await img.getAttribute('width')).not.toBeNull();
    expect(await img.getAttribute('height')).not.toBeNull();
    await expect(img).toHaveAttribute('loading', 'lazy');
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    // A responsive, modern-format image, never the 2880 px PNG.
    const current = await img.evaluate((el: HTMLImageElement) => el.currentSrc);
    expect(current).not.toMatch(/\.png(\?|$)/);
    // The fallback a browser without srcset loads is capped at 1440 wide, not the 2880 original.
    const fallback = await img.evaluate(async (el: HTMLImageElement) => {
      const probe = new Image();
      probe.src = el.getAttribute('src')!;
      await probe.decode();
      return probe.naturalWidth;
    });
    expect(fallback).toBeLessThanOrEqual(1440);
  }
  await expect(shots.nth(0).locator('figcaption')).toContainText('built in Spanish');
  await expect(shots.nth(1).locator('figcaption')).toContainText('economy model');
});

test('the dataset credits are in the footer', async ({ page }) => {
  await open(page);
  const credits = page.locator('footer.site-footer').getByTestId('dataset-credits');
  for (const part of ['Dolly', 'CC BY-SA 3.0', 'GSM8K', 'MIT', 'MBPP', 'CC BY 4.0', 'with Spanish machine translations']) {
    await expect(credits).toContainText(part);
  }
});

test('the full figure plays when its Run control is pressed, and ends on the first screen\'s result', async ({ page }) => {
  await openProjects(page);
  await expect(figure(page)).toHaveAttribute('data-size', 'full');
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  await expect(figure(page)).toContainText('Not routed yet.');
  await expect(run(page)).toHaveText('Route the prompts');
  await expect(run(page)).toBeEnabled();
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'routing');
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 15_000 });
  expect(await saving(page)).toBe(31);
  expect(await quality(page)).toBe(95.7);
  await expect(figure(page).locator('[data-tier="frontier"] [data-count]')).toHaveText('838');
  await expect(live(page)).toHaveText('31% cheaper, 95.7% answered well at a 0.95 target.');
});

test('moving the quality target from 0.95 to 0.90 after a run raises the saving to about 59% and keeps quality at or above 90%', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openProjects(page);
  await expect(target(page)).toHaveAttribute('type', 'range');
  await expect(target(page)).toHaveAttribute('min', '0.90');
  await expect(target(page)).toHaveAttribute('max', '0.95');
  await expect(target(page)).toHaveAttribute('step', '0.01');
  await expect(section(page).getByLabel('Quality target')).toHaveValue('0.95');
  await expect(section(page).getByTestId('quality-target-value')).toHaveText('0.95');
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'done');
  expect(await saving(page)).toBe(31);

  // By keyboard, one step at a time, the way a visitor moves it: no replay needed.
  await target(page).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await expect(section(page).getByTestId('quality-target-value')).toHaveText('0.90');
  await expect(figure(page)).toHaveAttribute('data-phase', 'done');
  expect(Math.abs((await saving(page)) - 59)).toBeLessThanOrEqual(1);
  const q = await quality(page);
  expect(q).toBeLessThan(95);
  expect(q).toBeGreaterThanOrEqual(90);
  await expect(figure(page).locator('[data-tier="local"] [data-count]')).toHaveText('694');
  await expect(live(page)).toHaveText(/^Quality target 0\.90: 59% cheaper, 90\.\d% answered well at a 0\.90 target\.$/);
});

test('dragging the target updates the figure on input and announces only on change', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'event behaviour');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openProjects(page);
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'done');
  const announced = await live(page).textContent();
  await target(page).evaluate((el: HTMLInputElement) => {
    for (const v of ['0.94', '0.93', '0.92']) {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await expect(section(page).getByTestId('quality-target-value')).toHaveText('0.92');
  expect(await saving(page)).toBeGreaterThan(31);
  await expect(live(page)).toHaveText(announced!);
  await target(page).evaluate((el: HTMLInputElement) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await expect(live(page)).toHaveText(/^Quality target 0\.92: /);
});

test('while idle, moving the target changes the thresholds shown at the gates', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await openProjects(page);
  await expect(run(page)).toBeEnabled();
  await expect.poll(() => figure(page).evaluate((f) => (f as unknown as { loaded: boolean }).loaded)).toBe(true);
  const local = figure(page).locator('[data-threshold="local"]');
  const before = await local.textContent();
  await target(page).fill('0.90');
  await expect(local).not.toHaveText(before!);
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  expect(Number(await figure(page).getAttribute('data-landed'))).toBe(0);
  await expect(live(page)).toHaveText(/^Quality target 0\.90\./);
});

test('the replay data loads when the section comes near, never at page load', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'network behaviour');
  const requested: string[] = [];
  page.on('request', (r) => {
    if (DATA.test(r.url())) requested.push(r.url());
  });
  await open(page);
  await page.waitForTimeout(1_000);
  expect(requested).toEqual([]);
  await section(page).scrollIntoViewIfNeeded();
  await expect.poll(() => requested.length).toBe(1);
  await expect(run(page)).toBeEnabled();
});

test('pressed while the data loads, the button says so; Reset drops the queued press', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(DATA, async (route) => {
    await held;
    await route.continue();
  });
  await openProjects(page);
  await run(page).click();
  await expect(run(page)).toHaveText('Loading 1,250 prompts…');
  await expect(run(page)).toBeDisabled();
  await section(page).getByTestId('projects-reset').click();
  await expect(run(page)).toHaveText('Route the prompts');
  release();
  await expect.poll(() => figure(page).evaluate((f) => (f as unknown as { loaded: boolean }).loaded)).toBe(true);
  await page.waitForTimeout(600);
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  expect(Number(await figure(page).getAttribute('data-landed'))).toBe(0);

  // Without Reset, the queued press routes as soon as the data is there.
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', /routing|done/);
});

test('Pause holds the dots and Resume carries on; Reset returns to the idle figure', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the transport');
  await openProjects(page);
  const pause = section(page).getByTestId('projects-pause');
  // Nothing to hold before the dots travel or after they land.
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'routing');
  await expect(pause).toHaveAttribute('aria-disabled', 'false');
  await expect.poll(async () => Number(await figure(page).getAttribute('data-landed')), { timeout: 5_000 }).toBeGreaterThan(50);
  await pause.click();
  await expect(pause).toHaveText('Resume');
  const held = await figure(page).getAttribute('data-landed');
  await page.waitForTimeout(500);
  await expect(figure(page)).toHaveAttribute('data-landed', held!);
  await pause.click();
  await expect(pause).toHaveText('Pause');
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 15_000 });
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
  await section(page).getByTestId('projects-reset').click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  await expect(figure(page)).toHaveAttribute('data-landed', '0');
  await expect(live(page)).toHaveText('');
});

test('the two figures never drive each other, and the first screen keeps its name and field', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openProjects(page);
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'done');
  await target(page).fill('0.90');
  const first = page.locator('#top').getByTestId('router-figure');
  await expect(first).toHaveAttribute('data-phase', 'idle');
  await expect(first).toHaveAttribute('data-landed', '0');
  await expect(page.locator('#top')).toHaveAttribute('data-state', 'idle');
  await expect(page.getByTestId('statement')).toHaveText(NAME);
  const recorded = await seen(page);
  expect(recorded.statements).toEqual(['JOAQUIN / GAMBOA.']);
  expect(recorded.live).toEqual([]);
  expect(recorded.filed).toEqual([]);

  // And the first screen's router leaves this figure alone.
  await page.locator('#top').getByTestId('system-switch').locator('label').filter({ hasText: /^LLM router$/ }).click();
  await page.getByTestId('run-button').click();
  await expect(first).toHaveAttribute('data-phase', 'done');
  await expect(figure(page)).toHaveAttribute('data-phase', 'done');
  await expect(section(page).getByTestId('quality-target-value')).toHaveText('0.90');
  expect(Math.abs((await saving(page)) - 59)).toBeLessThanOrEqual(1);
});

test('with reduced motion nothing travels and the final distribution shows at once', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openProjects(page);
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 1_000 });
  await expect(figure(page)).toHaveAttribute('data-landed', '1250');
  expect((await seen(page)).travel).toEqual([]);
});

test('when the data cannot load, this figure says so and announces it; the rest of the section stays', async ({ page }) => {
  await page.route(DATA, (route) => route.abort());
  await openProjects(page);
  const error = figure(page).getByTestId('router-error');
  await expect(error).toHaveText('The replay data could not load. The measured result is 31% cheaper at a 0.95 quality target.');
  await expect(live(page)).toHaveText('The replay data could not load. The measured result is 31% cheaper at a 0.95 quality target.');
  await expect(run(page)).toBeDisabled();
  // Nothing is left to steer: the target, Pause and Reset are off, and the live region keeps the error.
  for (const id of ['quality-target', 'projects-pause', 'projects-reset']) await expect(section(page).getByTestId(id), id).toBeDisabled();
  await target(page).evaluate((el: HTMLInputElement) => {
    el.value = '0.90';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(live(page)).toHaveText('The replay data could not load. The measured result is 31% cheaper at a 0.95 quality target.');
  await expect(section(page).getByTestId('thesis-line')).toBeVisible();
  await expect(section(page).locator('figure.projects-shot')).toHaveCount(2);
  await expect(page.locator('#top')).toHaveAttribute('data-state', 'idle');
});

test('the figure reads its layout on resize only, never every frame', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await page.addInitScript(() => {
    const reads = { n: 0 };
    (window as unknown as { __reads: typeof reads }).__reads = reads;
    const inFigure = (el: Element) => el.closest('router-figure') !== null;
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (inFigure(this)) reads.n++;
      return rect.call(this);
    };
    for (const prop of ['offsetWidth', 'offsetHeight'] as const) {
      const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop)!;
      Object.defineProperty(HTMLElement.prototype, prop, {
        get(this: HTMLElement) {
          if (inFigure(this)) reads.n++;
          return d.get!.call(this);
        },
      });
    }
  });
  await openProjects(page);
  await expect(run(page)).toBeEnabled();
  await page.waitForTimeout(300);
  const reads = () => page.evaluate(() => (window as unknown as { __reads: { n: number } }).__reads.n);
  const before = await reads();
  await run(page).click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 15_000 });
  // A replay is well over a hundred frames; a few reads come from the layout the new run needs, none from frames.
  expect((await reads()) - before).toBeLessThan(40);
});

test('from 64rem each lane label sits at its lane mouth, over where its dots start', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the stair from 64rem');
  await openProjects(page);
  for (const tier of ['local', 'economy', 'frontier']) {
    const lane = figure(page).locator(`[data-tier="${tier}"]`);
    const label = (await lane.locator('.router-lane-label').boundingBox())!;
    const bin = (await lane.locator('[data-bin]').boundingBox())!;
    expect(Math.abs(label.x - bin.x), `${tier}: label starts where the dots start`).toBeLessThanOrEqual(2);
    expect(label.y + label.height, `${tier}: label over its dots`).toBeLessThanOrEqual(bin.y + 1);
  }
});

test('the figure lays itself out again once the text face has arrived', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  // The fonts arrive late, so the first layout is read in the fallback face.
  await page.route('**/*.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await page.addInitScript(() => {
    const reads = { n: 0, atReady: -1 };
    (window as unknown as { __reads: typeof reads }).__reads = reads;
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      // The figure's own layout reads its body and the text in it (the first screen reads the figure's box from outside).
      if (this.closest('.router-body')) reads.n++;
      return rect.call(this);
    };
    // Registered before the figure connects, so it runs first: the reads after it are the figure's answer to the fonts.
    document.fonts.ready.then(() => {
      reads.atReady = reads.n;
    });
  });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const { n, atReady } = await page.evaluate(() => (window as unknown as { __reads: { n: number; atReady: number } }).__reads);
  expect(atReady).toBeGreaterThanOrEqual(0);
  expect(n).toBeGreaterThan(atReady);
});

test('on a phone: the figure at full width with its lanes as rows, a full-width target with a tall thumb, captures at full width', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await openProjects(page);
  const content = (await section(page).locator('h2').boundingBox())!;
  const body = (await figure(page).boundingBox())!;
  expect(body.width).toBeGreaterThan(375 - 2 * 28 - 2);
  const lanes = figure(page).locator('[data-tier]');
  let previous = -Infinity;
  for (let i = 0; i < 3; i++) {
    const box = (await lanes.nth(i).boundingBox())!;
    expect(box.width).toBeGreaterThan(body.width * 0.8);
    expect(box.y).toBeGreaterThan(previous);
    previous = box.y + box.height - 1;
  }
  const slider = (await target(page).boundingBox())!;
  expect(slider.width).toBeGreaterThan(body.width * 0.85);
  expect(slider.height).toBeGreaterThanOrEqual(44);
  expect(slider.y).toBeGreaterThan(body.y + body.height - 1);
  const runBox = (await run(page).boundingBox())!;
  expect(runBox.width).toBeGreaterThan(body.width * 0.9);
  for (const img of await section(page).locator('figure.projects-shot img').all()) {
    const b = (await img.boundingBox())!;
    expect(b.width).toBeGreaterThan(content.width * 0.95);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test.describe('without script', () => {
  test.use({ javaScriptEnabled: false });
  test('the section reads in full: the static sentence, the thesis line and all the copy', async ({ page }) => {
    await page.goto('/');
    await expect(section(page).getByTestId('router-figure')).toBeHidden();
    await expect(section(page).locator('.router-static')).toContainText('31% cheaper than sending every prompt to gpt-4.1');
    await expect(section(page).getByTestId('thesis-line')).toContainText('31% cheaper (95% CI 28 to 35) at a 0.95 target, 57% (54 to 61) at 0.90');
    await expect(section(page)).toContainText('No production users.');
    await expect(section(page).getByTestId('projects-method')).toBeVisible();
    await expect(section(page).getByTestId('projects-method-toggle')).toBeHidden();
    await expect(section(page).getByTestId('projects-run')).toBeHidden();
    await expect(section(page).locator('figure.projects-shot img')).toHaveCount(2);
  });
});
