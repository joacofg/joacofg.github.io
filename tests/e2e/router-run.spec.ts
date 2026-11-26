import { expect, test, type Page } from '@playwright/test';
import { NAME, inOrder, open, pick, seen } from './helpers';

test.setTimeout(60_000);

const DATA = /router-replay/;
const statement = (page: Page) => page.getByTestId('statement');
const section = (page: Page) => page.locator('section[data-state]');
// The first screen's figure; the Projects section has a second one with the same test ids.
const top = (page: Page) => page.locator('#top');
const figure = (page: Page) => top(page).getByTestId('router-figure');
const lane = (page: Page, tier: string) => figure(page).locator(`[data-tier="${tier}"] [data-count]`);
const landed = async (page: Page) => Number(await figure(page).getAttribute('data-landed'));
const pixels = (page: Page) => figure(page).locator('canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL());
const percent = (text: string) => Number(/([\d.]+)%/.exec(text)![1]);

async function chooseRouter(page: Page) {
  await pick(page, 'system-switch', 'LLM router');
}

/** Chooses the router and presses "Route the prompts". */
async function route(page: Page) {
  await chooseRouter(page);
  await page.getByTestId('run-button').click();
}

/** Waits for the run's result, then for the statement to settle back on the name with the router's after-line. */
async function waitForRest(page: Page) {
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 15_000 });
  await expect(statement(page)).toHaveText(NAME, { timeout: 5_000 });
  await expect(page.getByTestId('after-line')).toContainText('thesis');
}

/** Waits until dots are travelling: some have landed, not all. */
async function midRun(page: Page) {
  await expect(figure(page)).toHaveAttribute('data-phase', 'routing');
  await expect.poll(() => landed(page), { timeout: 5_000 }).toBeGreaterThan(50);
  expect(await landed(page)).toBeLessThan(1250);
}

test('choosing "LLM router" swaps in the figure; Route the prompts shows the saving and returns to the name', async ({ page }) => {
  await open(page);
  const run = page.getByTestId('run-button');
  await expect(run).toHaveText('Run the workflow');
  await chooseRouter(page);
  await expect(run).toHaveText('Route the prompts');
  await expect(top(page).getByTestId('quality-target')).toBeVisible();
  await expect(page.getByTestId('scenario-switch')).toBeHidden();
  await expect(page.getByTestId('try-timeout')).toBeHidden();
  await expect(page.locator('.run-label')).toHaveText("Replaying Nebula's router on its own evaluation data.");
  await expect(figure(page)).toBeVisible();
  await expect(top(page).getByRole('figure', { name: /router/i })).toBeVisible();
  // At rest the figure shows no saving: nothing has been routed.
  await expect(figure(page).getByTestId('router-saving')).toBeHidden();
  await expect(figure(page).getByTestId('router-quality')).toBeHidden();
  await expect(figure(page)).toContainText('Not routed yet.');
  for (const [tier, name, model] of [
    ['local', 'Local', 'qwen2.5:7b'],
    ['economy', 'Economy', 'claude-haiku-4.5'],
    ['frontier', 'Frontier', 'gpt-4.1'],
  ]) {
    await expect(figure(page).locator(`[data-tier="${tier}"]`)).toContainText(name);
    await expect(figure(page).locator(`[data-tier="${tier}"]`)).toContainText(model);
  }

  await run.click();
  await expect(figure(page).getByTestId('router-saving')).toBeVisible();
  await waitForRest(page);

  const { statements, states, live, filed } = await seen(page);
  expect(inOrder(statements, ['JOAQUIN / GAMBOA.', 'ROUTING / 1,250 PROMPTS.', '31% / CHEAPER.', 'JOAQUIN / GAMBOA.'])).toBe(true);
  expect(statements.at(-1)).toBe('JOAQUIN / GAMBOA.');
  expect(inOrder(states, ['idle', 'ok', 'idle'])).toBe(true);
  expect(Math.abs(percent(await figure(page).getByTestId('router-saving').innerText()) - 31)).toBeLessThanOrEqual(1);
  expect(percent(await figure(page).getByTestId('router-quality').innerText())).toBeGreaterThanOrEqual(95);
  await expect(lane(page, 'local')).toHaveText('335');
  await expect(lane(page, 'economy')).toHaveText('77');
  await expect(lane(page, 'frontier')).toHaveText('838');
  await expect(figure(page)).toContainText('1,196 answered well, 54 not');
  expect(live.some((t) => /^Routing 1,250 prompts at a 0\.95 quality target\.$/.test(t))).toBe(true);
  expect(live).toContain('31% cheaper, 95.7% answered well at a 0.95 target.');
  // Router runs are not filed in the run history.
  expect(filed).toEqual([]);
  await expect(section(page)).toHaveAttribute('data-state', 'idle');
});

test('a prompt not answered well ends hollow, and the hollow count matches 1 - quality', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the drawing');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await chooseRouter(page);
  for (const [target, notWell, quality] of [
    ['0.95', 54, 95.7],
    ['0.90', 125, 90.0],
  ] as const) {
    await pick(top(page), 'quality-target', target);
    await page.getByTestId('run-button').click();
    await expect(figure(page)).toHaveAttribute('data-phase', 'done');
    expect(percent(await figure(page).getByTestId('router-quality').innerText())).toBe(quality);
    expect(Math.round(1250 * (1 - quality / 100))).toBe(notWell);
    await expect(figure(page)).toHaveAttribute('data-hollow', String(notWell));
    await expect(figure(page)).toHaveAttribute('data-filled', String(1250 - notWell));
    await expect(figure(page)).toContainText(`${(1250 - notWell).toLocaleString('en-US')} answered well, ${notWell} not`);
  }
});

test('the replay data is not requested until the router is chosen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'network behaviour');
  const requested: string[] = [];
  page.on('request', (r) => {
    if (DATA.test(r.url())) requested.push(r.url());
  });
  await open(page);
  await page.waitForTimeout(1_000);
  await page.getByTestId('run-button').click();
  await page.waitForTimeout(500);
  expect(requested).toEqual([]);
  await chooseRouter(page);
  await expect.poll(() => requested.length).toBe(1);
});

test('pressed while the data loads, the button says so and is disabled; the run starts when the data arrives', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(DATA, async (route) => {
    await held;
    await route.continue();
  });
  await open(page);
  await chooseRouter(page);
  const run = page.getByTestId('run-button');
  // Choosing the router only loads; the button still waits for the visitor.
  await expect(run).toHaveText('Route the prompts');
  await expect(run).toBeEnabled();
  await run.click();
  await expect(run).toHaveText('Loading 1,250 prompts…');
  await expect(run).toBeDisabled();
  await page.waitForTimeout(800);
  await expect(statement(page)).toHaveText(NAME);
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  release();
  await expect(run).toHaveText('Route the prompts');
  await expect(run).toBeEnabled();
  await waitForRest(page);
  expect(inOrder((await seen(page)).statements, ['ROUTING / 1,250 PROMPTS.', '31% / CHEAPER.', 'JOAQUIN / GAMBOA.'])).toBe(true);
});

test.describe('a change mid-run', () => {
  test('choosing 0.90 while dots travel shows the final 0.90 distribution at once and nothing moves after', async ({ page }) => {
    await open(page);
    await route(page);
    await midRun(page);
    await pick(top(page), 'quality-target', '0.90');
    await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 500 });
    await expect(lane(page, 'local')).toHaveText('694');
    await expect(lane(page, 'economy')).toHaveText('54');
    await expect(lane(page, 'frontier')).toHaveText('502');
    expect(await landed(page)).toBe(1250);
    const before = await pixels(page);
    await page.waitForTimeout(700);
    expect(await pixels(page)).toBe(before);
    await expect(statement(page)).not.toHaveText(/ROUTING/);
    expect(Math.abs(percent(await figure(page).getByTestId('router-saving').innerText()) - 59)).toBeLessThanOrEqual(1);
    await expect(statement(page)).toHaveText(NAME, { timeout: 5_000 });
    const { statements, live } = await seen(page);
    expect(inOrder(statements, ['ROUTING / 1,250 PROMPTS.', '59% / CHEAPER.', 'JOAQUIN / GAMBOA.'])).toBe(true);
    expect(live.some((t) => t.includes('0.90') && t.includes('59% cheaper') && t.includes('90.0% answered well'))).toBe(true);
  });

  test('switching to "Workflow engine" while dots travel stops them and the statement returns to the name', async ({ page }) => {
    await open(page);
    await route(page);
    await midRun(page);
    await pick(page, 'system-switch', 'Workflow engine');
    await expect(statement(page)).toHaveText(NAME, { timeout: 500 });
    await expect(figure(page)).toHaveAttribute('data-phase', 'done');
    await expect(figure(page)).toBeHidden();
    await expect(page.getByTestId('step-strip')).toBeVisible();
    await expect(page.getByTestId('run-button')).toHaveText('Run the workflow');
    const before = await pixels(page);
    await page.waitForTimeout(700);
    expect(await pixels(page)).toBe(before);
    await page.waitForTimeout(2_500);
    const { statements } = await seen(page);
    expect(statements.at(-1)).toBe('JOAQUIN / GAMBOA.');
    expect(statements).not.toContain('31% / CHEAPER.');
  });
});

test('when the data cannot load the figure says so with the measured result, and the workflow still runs', async ({ page }) => {
  await page.route(DATA, (route) => route.abort());
  await open(page);
  await chooseRouter(page);
  await expect(figure(page).getByTestId('router-error')).toHaveText(
    'The replay data could not load. The measured result is 31% cheaper at a 0.95 quality target.',
  );
  await expect(page.getByTestId('run-button')).toBeDisabled();
  await expect(statement(page)).toHaveText(NAME);
  expect((await seen(page)).live).toContain(
    'The replay data could not load. The measured result is 31% cheaper at a 0.95 quality target.',
  );
  await pick(page, 'system-switch', 'Workflow engine');
  const run = page.getByTestId('run-button');
  await expect(run).toBeEnabled();
  await run.click();
  await expect(section(page)).toHaveAttribute('data-state', 'fail', { timeout: 30_000 });
  expect((await seen(page)).statements).toContain('429. / RATE LIMITED.');
});

test('Pause holds the dots, Step advances one batch, Reset returns to the idle figure and the name', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the transport');
  await open(page);
  await route(page);
  await midRun(page);
  const pause = page.getByTestId('pause');
  await pause.click();
  await expect(pause).toHaveText('Resume');
  const held = await landed(page);
  const frame = await pixels(page);
  await page.waitForTimeout(600);
  expect(await landed(page)).toBe(held);
  expect(await pixels(page)).toBe(frame);
  await page.getByTestId('step').click();
  await expect.poll(() => landed(page)).toBeGreaterThan(held);
  const stepped = await landed(page);
  await page.waitForTimeout(400);
  expect(await landed(page)).toBe(stepped);
  await expect(statement(page)).toHaveText('ROUTING 1,250 PROMPTS.');

  await page.getByTestId('reset').click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  expect(await landed(page)).toBe(0);
  await expect(statement(page)).toHaveText(NAME);
  await expect(page.getByTestId('after-line')).toBeHidden();
  await expect(pause).toHaveText('Pause');

  // Step from idle starts a run held on its first batch.
  await page.getByTestId('step').click();
  await expect(pause).toHaveText('Resume');
  await expect.poll(() => landed(page)).toBeGreaterThan(0);
  await pause.click();
  await waitForRest(page);
});

test('after 3 s without animation frames, as in a hidden tab, the replay goes on from where it was', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the replay');
  // A background tab gets no animation frames; this holds them back, then lets them run again.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    let held: FrameRequestCallback[] | null = null;
    const w = window as unknown as { __hold(): void; __release(): void };
    w.__hold = () => {
      held = [];
    };
    w.__release = () => {
      const queue = held ?? [];
      held = null;
      for (const cb of queue) raf(cb);
    };
    window.requestAnimationFrame = (cb) => {
      if (held) {
        held.push(cb);
        return 0;
      }
      return raf(cb);
    };
  });
  await open(page);
  await route(page);
  await midRun(page);
  await page.evaluate(() => (window as unknown as { __hold(): void }).__hold());
  // The frame already requested still runs; from the next one on, none does.
  await page.waitForTimeout(100);
  const before = await landed(page);
  await page.waitForTimeout(3_000);
  expect(await landed(page)).toBe(before);
  await page.evaluate(() => (window as unknown as { __release(): void }).__release());
  await page.waitForTimeout(100);
  // A few frames later it has moved on by a few frames' worth, not jumped to the end.
  expect(await figure(page).getAttribute('data-phase')).toBe('routing');
  expect(await landed(page)).toBeLessThan(before + 150);
  await waitForRest(page);
});

test('at 0.5x the replay takes about twice as long', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'timing');
  await open(page);
  await chooseRouter(page);
  await expect(page.getByTestId('run-button')).toBeEnabled();
  await pick(page, 'speed', '0.5x');
  const started = Date.now();
  await page.getByTestId('run-button').click();
  await page.waitForTimeout(4_500);
  await expect(figure(page)).toHaveAttribute('data-phase', 'routing');
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 10_000 });
  expect(Date.now() - started).toBeGreaterThan(6_500);
});

test('the router transport works by keyboard alone, in visual order', async ({ page }) => {
  await open(page);
  await chooseRouter(page);
  const focused = () =>
    page.evaluate(() => {
      const active = document.activeElement as HTMLElement;
      return {
        id: active.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? active.tagName,
        // Page coordinates: moving focus may scroll the page.
        top: Math.round(active.closest('label, button')!.getBoundingClientRect().top + window.scrollY),
        left: Math.round(active.closest('label, button')!.getBoundingClientRect().left + window.scrollX),
      };
    });
  await expect(page.getByTestId('run-button')).toBeEnabled();
  await page.getByTestId('system-switch').getByLabel('LLM router', { exact: true }).focus();
  const order = ['system-switch', 'quality-target', 'run-button', 'pause', 'step', 'reset', 'speed'];
  const seenOrder = [];
  for (const [i, id] of order.entries()) {
    if (i > 0) await page.keyboard.press('Tab');
    const f = await focused();
    expect(f.id).toBe(id);
    seenOrder.push(f);
  }
  // Focus order is visual order: each control sits after the previous one, reading left to right, top to bottom.
  for (let i = 1; i < seenOrder.length; i++) {
    const [a, b] = [seenOrder[i - 1], seenOrder[i]];
    expect(b.top > a.top + 4 || (Math.abs(b.top - a.top) <= 4 && b.left > a.left), `${a.id} -> ${b.id}`).toBe(true);
  }
  // Arrow keys move the quality target like any radio group.
  await top(page).getByTestId('quality-target').getByLabel('0.95', { exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(top(page).getByTestId('quality-target').getByLabel('0.90', { exact: true })).toBeChecked();
});

test('with reduced motion nothing travels and the result appears at once', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await route(page);
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 1_000 });
  expect(await landed(page)).toBe(1250);
  await expect(figure(page).getByTestId('router-saving')).toHaveText('31%');
  await expect(statement(page)).toHaveText('31% CHEAPER.');
  await expect(statement(page)).toHaveText(NAME, { timeout: 5_000 });
  const { statements, travel } = await seen(page);
  expect(statements).not.toContain('ROUTING / 1,250 PROMPTS.');
  expect(inOrder(statements, ['JOAQUIN / GAMBOA.', '31% / CHEAPER.', 'JOAQUIN / GAMBOA.'])).toBe(true);
  expect(travel).toEqual([]);
});

test('on a phone the lanes are rows at full width and the quality target sits before the primary button', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await open(page);
  await chooseRouter(page);
  const body = (await figure(page).boundingBox())!;
  const lanes = figure(page).locator('[data-tier]');
  await expect(lanes).toHaveCount(3);
  let previous = -Infinity;
  for (let i = 0; i < 3; i++) {
    const box = (await lanes.nth(i).boundingBox())!;
    // Full width but for the trunk the dots come down.
    expect(box.width).toBeGreaterThan(body.width * 0.8);
    expect(box.y).toBeGreaterThan(previous);
    previous = box.y + box.height - 1;
  }
  const target = (await top(page).getByTestId('quality-target').boundingBox())!;
  const system = (await page.getByTestId('system-switch').boundingBox())!;
  const run = (await page.getByTestId('run-button').boundingBox())!;
  expect(target.y).toBeGreaterThanOrEqual(system.y + system.height - 1);
  expect(run.y).toBeGreaterThanOrEqual(target.y + target.height - 1);
  expect(run.width).toBeGreaterThan(body.width * 0.9);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('choosing the router never starts a run; coming back after a run shows the idle figure and the name', async ({ page }) => {
  await open(page);
  await chooseRouter(page);
  await expect(page.getByTestId('run-button')).toBeEnabled();
  await page.waitForTimeout(1_000);
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  expect(await landed(page)).toBe(0);
  await expect(statement(page)).toHaveText(NAME);
  expect((await seen(page)).statements).not.toContain('ROUTING / 1,250 PROMPTS.');

  await page.getByTestId('run-button').click();
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 10_000 });
  await expect(statement(page)).toHaveText('31% CHEAPER.');
  // Leave during the result, then come back: the router starts over at rest.
  await pick(page, 'system-switch', 'Workflow engine');
  await chooseRouter(page);
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  expect(await landed(page)).toBe(0);
  await expect(statement(page)).toHaveText(NAME);
  await expect(section(page)).toHaveAttribute('data-state', 'idle');
  await page.waitForTimeout(2_500);
  await expect(statement(page)).toHaveText(NAME);
  await expect(page.getByTestId('after-line')).toBeHidden();
});

test("the riding prompt never covers the figure's gate or lane labels", async ({ page }) => {
  await open(page);
  await chooseRouter(page);
  await expect(page.getByTestId('run-button')).toBeEnabled();
  await page.getByTestId('run-button').click();
  const result = await figure(page).evaluate(
    (f) =>
      new Promise<{ shown: number; overlaps: string[] }>((resolve) => {
        const ride = f.querySelector<HTMLElement>('[data-ride]')!;
        const labels = [...f.querySelectorAll<HTMLElement>('.router-gate, .router-lane-label')];
        let shown = 0;
        const overlaps: string[] = [];
        const sample = () => {
          if (!ride.hidden) {
            shown++;
            const r = ride.getBoundingClientRect();
            for (const label of labels) {
              const b = label.getBoundingClientRect();
              if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) overlaps.push(`${ride.textContent} over ${label.textContent?.trim()}`);
            }
          }
          if (f.dataset.phase === 'done') resolve({ shown, overlaps });
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }),
  );
  expect(result.shown).toBeGreaterThan(20);
  expect(result.overlaps).toEqual([]);
});

test.describe('the system switch stays put when the system changes', () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
  ]) {
    test(`at ${viewport.width}x${viewport.height}`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop viewports');
      await page.setViewportSize(viewport);
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      const box = async () => {
        const b = (await page.getByTestId('system-switch').boundingBox())!;
        return [b.x, b.y, b.width, b.height].map(Math.round);
      };
      // Within 2 px: the checked option is set in 600, so the switch's own width changes by a hair.
      const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) <= 2);
      const before = await box();
      await chooseRouter(page);
      expect(near(await box(), before), `${await box()} vs ${before}`).toBe(true);
      await pick(page, 'system-switch', 'Workflow engine');
      expect(near(await box(), before), `${await box()} vs ${before}`).toBe(true);
    });
  }
});

test('Reset while the data loads drops the queued "Route the prompts" press', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(DATA, async (route) => {
    await held;
    await route.continue();
  });
  await open(page);
  await chooseRouter(page);
  const run = page.getByTestId('run-button');
  await run.click();
  await expect(run).toHaveText('Loading 1,250 prompts…');
  await page.getByTestId('reset').click();
  await expect(run).toHaveText('Route the prompts');
  release();
  await expect.poll(() => figure(page).evaluate((f) => (f as unknown as { loaded: boolean }).loaded)).toBe(true);
  await page.waitForTimeout(600);
  await expect(figure(page)).toHaveAttribute('data-phase', 'idle');
  await expect(statement(page)).toHaveText(NAME);
  expect((await seen(page)).statements).not.toContain('ROUTING / 1,250 PROMPTS.');
});

test('coming back to the router after a failed load announces the error again', async ({ page }) => {
  await page.route(DATA, (route) => route.abort());
  await open(page);
  await chooseRouter(page);
  const error = 'The replay data could not load. The measured result is 31% cheaper at a 0.95 quality target.';
  const live = top(page).locator('[aria-live="polite"]');
  await expect(live).toHaveText(error);
  await pick(page, 'system-switch', 'Workflow engine');
  await expect(live).toHaveText('');
  await chooseRouter(page);
  await expect(live).toHaveText(error);
});

test('on a phone the numbers block keeps its height when the first prompt lands', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await open(page);
  await chooseRouter(page);
  await expect(page.getByTestId('run-button')).toBeEnabled();
  const block = figure(page).locator('.router-numbers');
  const height = async () => Math.round((await block.boundingBox())!.height);
  const idle = await height();
  await page.getByTestId('run-button').click();
  await expect.poll(() => landed(page)).toBeGreaterThan(0);
  expect(await height()).toBe(idle);
  await expect(figure(page)).toHaveAttribute('data-phase', 'done', { timeout: 15_000 });
  expect(await height()).toBe(idle);
});

test('the disabled "Loading…" button keeps 4.5:1 contrast', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await page.route(DATA, () => {
    // Never answers: the button stays in its loading state.
  });
  await open(page);
  await chooseRouter(page);
  const run = page.getByTestId('run-button');
  await run.click();
  await expect(run).toBeDisabled();
  // Past the 180 ms colour transition.
  await page.waitForTimeout(400);
  const ratio = await run.evaluate((el) => {
    const rgb = (c: string) => c.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const s = getComputedStyle(el);
    const [a, b] = [lum(rgb(s.color)), lum(rgb(s.backgroundColor))].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
});
