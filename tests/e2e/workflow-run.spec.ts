import { expect, test, type Locator, type Page } from '@playwright/test';
import { LOAD_VIEWPORTS, NAME, inOrder, load, open, pick, seen, spread } from './helpers';

// A rate_limit run takes about half a minute of screen time at 1x.
test.setTimeout(120_000);

const statement = (page: Page) => page.getByTestId('statement');
const section = (page: Page) => page.locator('section[data-state]');

/** Waits for the run to reach its result, then for the statement to settle back on the name. */
async function waitForRest(page: Page, result: 'ok' | 'fail') {
  await expect(section(page)).toHaveAttribute('data-state', result, { timeout: 90_000 });
  await expect.poll(async () => (await seen(page)).statements.at(-1), { timeout: 90_000 }).toMatch(/DONE\.|FAILED\./);
  await expect(statement(page)).toHaveText(NAME, { timeout: 3_000 });
}

function scenario(page: Page, label: string): Locator {
  return page.getByTestId('scenario-switch').getByLabel(label, { exact: true });
}

/** Picks a scenario the way a visitor does: by its text option (the radio itself is visually hidden). */
async function choose(page: Page, label: string) {
  await page.getByTestId('scenario-switch').locator('label').filter({ hasText: new RegExp(`^${label}$`) }).click();
  await expect(scenario(page, label)).toBeChecked();
}

function engineSeconds(text: string): number {
  const m = /^(?:(\d+) min)?\s*(?:([\d.]+) s)?$/.exec(text.trim());
  if (!m) throw new Error(`not an engine time: ${text}`);
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

test.describe('nav', () => {
  test('desktop shows the name, the four sections and the CV; phone shows the name and the CV', async ({
    page,
  }, info) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Joaquin Gamboa' })).toBeVisible();
    const sections = ['Work', 'Projects', 'About', 'Contact'];
    if (info.project.name === 'desktop') {
      for (const name of sections) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Download CV (PDF)' })).toBeVisible();
    } else {
      for (const name of sections) await expect(nav.getByRole('link', { name, exact: true })).toBeHidden();
      const cv = nav.getByRole('link', { name: /Download CV/ });
      await expect(cv).toBeVisible();
      expect((await cv.innerText()).trim()).toBe('Download CV');
      // The footer is the Contact section: it links the other three.
      const footer = page.getByRole('contentinfo');
      for (const name of sections.slice(0, 3)) await expect(footer.getByRole('link', { name, exact: true })).toBeVisible();
    }
  });
});

test('on a phone every button, link and switch in the first screen is at least 44 px, in both systems', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone composition');
  await open(page);
  for (const system of ['Workflow engine', 'LLM router']) {
    await pick(page, 'system-switch', system);
    const targets = section(page).locator('button, a, label:has(input)');
    const count = await targets.count();
    expect(count).toBeGreaterThan(8);
    for (let i = 0; i < count; i++) {
      const target = targets.nth(i);
      if (!(await target.isVisible())) continue;
      const box = (await target.boundingBox())!;
      const name = `${system}: ${await target.innerText()}`;
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.width, name).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('the rate_limit run plays to completion and returns to the name', async ({ page }) => {
  await open(page);
  await page.getByTestId('run-button').click();
  await waitForRest(page, 'ok');

  const { statements, states } = await seen(page);
  expect(statements).toContain('429. / RATE LIMITED.');
  expect(inOrder(statements, ['JOAQUIN / GAMBOA.', '429. / RATE LIMITED.', 'REPLAYING / ONE STEP.'])).toBe(true);
  expect(statements.at(-1)).toBe('JOAQUIN / GAMBOA.');
  expect(inOrder(states, ['idle', 'fail', 'retry', 'ok', 'idle'])).toBe(true);

  const send = page.getByTestId('step-strip').locator('[data-step="send-template"]');
  await expect(send.locator('[data-mark]')).toHaveCount(5);
  await expect(send.locator('[data-mark]').last()).toHaveAttribute('data-mark', 'ok');
  await expect(
    page.getByTestId('outbox-lane').locator('li[data-delivered="true"]', { hasText: 'failed, retrying' }),
  ).toHaveCount(4, { timeout: 30_000 });
  expect(engineSeconds(await page.getByTestId('engine-time').innerText())).toBeGreaterThan(60);
  await expect(page.getByTestId('after-line')).toContainText('my design');
  await expect(section(page)).toHaveAttribute('data-state', 'idle');
});

test('a write_timeout run fails without a retry', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await open(page);
  await choose(page, 'timeout on a write');
  await page.getByTestId('run-button').click();
  await waitForRest(page, 'fail');

  const { statements } = await seen(page);
  expect(inOrder(statements, ['TIMED OUT. / NOT RETRIED.', 'RUN / FAILED.', 'JOAQUIN / GAMBOA.'])).toBe(true);
  expect(statements).not.toContain('429. / RATE LIMITED.');
  await expect(page.getByTestId('step-strip').locator('[data-step="update-lead-status"]')).toContainText('Not run');
  await expect(page.getByTestId('outbox-lane')).toContainText('Workflow failing', { timeout: 30_000 });
  await expect(page.getByTestId('try-timeout')).toBeHidden();
});

test('after a rate_limit run, "Now make it time out" runs the timeout; it never follows a timeout or a clean run', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await open(page);
  await expect(page.getByTestId('try-timeout')).toBeHidden();
  await page.getByTestId('run-button').click();
  await waitForRest(page, 'ok');

  const tryTimeout = page.getByTestId('try-timeout');
  await expect(tryTimeout).toBeVisible();
  await expect(tryTimeout).toHaveText('Now make it time out');
  await expect(page.getByTestId('after-line')).toBeVisible();
  // By keyboard: the button hides once its run starts, so focus must move to Run, not drop to the page.
  await tryTimeout.focus();
  await page.keyboard.press('Enter');
  await expect(scenario(page, 'timeout on a write')).toBeChecked();
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.testid)).toBe('run-button');
  await expect(tryTimeout).toBeHidden();
  await expect(page.getByTestId('after-line')).toBeHidden();
  await waitForRest(page, 'fail');
  expect((await seen(page)).statements).toContain('TIMED OUT. / NOT RETRIED.');
  await expect(page.getByTestId('after-line')).toContainText('does not retry a write');
  await expect(tryTimeout).toBeHidden();

  await choose(page, 'none');
  await page.getByTestId('run-button').click();
  await waitForRest(page, 'ok');
  await expect(page.getByTestId('after-line')).toContainText('Nothing failed');
  await expect(tryTimeout).toBeHidden();
});

test('the transport works by keyboard alone, in order, with a visible focus ring', async ({ page }) => {
  await open(page);

  /** The control that has focus: the test id of its group or button, and whether its ring shows. */
  const focused = () =>
    page.evaluate(() => {
      const active = document.activeElement as HTMLElement;
      const ringed = active.closest('label') ?? active;
      const style = getComputedStyle(ringed);
      return {
        id: active.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? active.tagName,
        ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
      };
    });

  for (let i = 0; i < 30 && (await focused()).id !== 'system-switch'; i++) await page.keyboard.press('Tab');
  const order = ['system-switch', 'scenario-switch', 'run-button', 'pause', 'step', 'reset', 'speed'];
  for (const [i, id] of order.entries()) {
    if (i > 0) await page.keyboard.press('Tab');
    expect(await focused()).toEqual({ id, ring: true });
  }

  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+Tab');
  expect((await focused()).id).toBe('run-button');
  await page.keyboard.press('Enter');
  await expect(statement(page)).not.toHaveText(NAME);

  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  expect((await focused()).id).toBe('step');
  const stage = page.locator('run-stage');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('pause')).toHaveText('Resume');
  const before = Number(await stage.getAttribute('data-events'));
  await page.waitForTimeout(1_500);
  expect(Number(await stage.getAttribute('data-events'))).toBe(before);
  await page.keyboard.press('Space');
  await expect(stage).toHaveAttribute('data-events', String(before + 1));
});

test('Pause and Resume hold one width, so nothing in the transport row moves when the label changes', async ({ page }) => {
  await open(page);
  await page.evaluate(() => document.fonts.ready);
  const pause = page.getByTestId('pause');
  const after = async () => ({ pause: (await pause.boundingBox())!.width, reset: (await page.getByTestId('reset').boundingBox())!.x });
  await expect(pause).toHaveText('Pause');
  const before = await after();
  await page.getByTestId('step').click();
  await expect(pause).toHaveText('Resume');
  expect(await after()).toEqual(before);
});

test('Pause is unavailable while nothing plays, and stays in the keyboard order', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the transport');
  await open(page);
  const pause = page.getByTestId('pause');
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('run-button').click();
  await expect(pause).toHaveAttribute('aria-disabled', 'false');
  await page.getByTestId('reset').click();
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
  // Walk a whole run with Step: once it is over, Pause has nothing to hold.
  for (let i = 0; i < 80; i++) {
    await page.getByTestId('step').click();
    if ((await pause.innerText()) === 'Pause') break;
  }
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
  // Still reachable and pressable by keyboard; pressed, it does nothing.
  await pause.focus();
  await page.keyboard.press('Space');
  await expect(pause).toBeFocused();
  await expect(pause).toHaveText('Pause');
  await expect(pause).toHaveAttribute('aria-disabled', 'true');

  // The router: available only while the dots travel.
  await pick(page, 'system-switch', 'LLM router');
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('run-button').click();
  await expect(pause).toHaveAttribute('aria-disabled', 'false');
  await expect(page.locator('#top').getByTestId('router-figure')).toHaveAttribute('data-phase', 'done', { timeout: 15_000 });
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
});

test('the primary button shows its focus ring on every field', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard path');
  await open(page);
  const run = page.getByTestId('run-button');
  const ring = () =>
    run.evaluate((el) => {
      const s = getComputedStyle(el);
      const field = getComputedStyle(el.closest('section')!).backgroundColor;
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor, field, fill: s.backgroundColor };
    });
  await page.getByTestId('scenario-switch').getByLabel('rate limit', { exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(run).toBeFocused();
  const fields = new Set<string>();
  // Idle, then walk the run with Step and check the ring on each field it reaches.
  for (let i = 0; i < 40 && fields.size < 4; i++) {
    const state = (await section(page).getAttribute('data-state'))!;
    if (!fields.has(state)) {
      fields.add(state);
      await run.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      const r = await ring();
      expect(r.style, state).toBe('solid');
      expect(r.width, state).toBeGreaterThanOrEqual(2);
      expect(r.color, state).not.toBe(r.field);
      expect(r.color, state).not.toBe(r.fill);
    }
    await page.getByTestId('step').click();
  }
  expect([...fields].sort()).toEqual(['fail', 'idle', 'ok', 'retry']);
});

test('pressing Run mid-run cancels the first run; exactly one run completes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await open(page);
  const run = page.getByTestId('run-button');
  await run.click();
  await expect(page.getByTestId('run-log').locator('li[data-run]')).toHaveCount(3, { timeout: 10_000 });
  const first = await page.getByTestId('run-log').locator('li[data-run]').first().getAttribute('data-run');
  await run.click();
  await waitForRest(page, 'ok');
  await expect.poll(async () => (await seen(page)).filed.length, { timeout: 60_000 }).toBe(1);
  await page.waitForTimeout(1_000);
  const { filed } = await seen(page);
  expect(filed).toHaveLength(1);
  expect(filed[0].runId).not.toBe(first);
  const runs = await page.getByTestId('run-log').locator('li').evaluateAll((lis) => lis.map((li) => li.getAttribute('data-run')));
  expect(new Set(runs)).toEqual(new Set([filed[0].runId]));
  await expect(statement(page)).toHaveText(NAME);
});

test('switching the failure scenario mid-run cancels the run and leaves the workflow idle on the new scenario', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await open(page);
  const stage = page.locator('run-stage');
  const log = page.getByTestId('run-log').locator('li[data-run]');
  /** Checks the run is gone and stays gone: idle field, the name, an empty log, and no event arriving later. */
  async function idleAfterSwitch(label: string) {
    await expect(scenario(page, label)).toBeChecked();
    await expect(section(page)).toHaveAttribute('data-state', 'idle');
    await expect(statement(page)).toHaveText(NAME);
    await expect(log).toHaveCount(0);
    await expect(page.getByTestId('pause')).toHaveAttribute('aria-disabled', 'true');
    const events = await stage.getAttribute('data-events');
    const live = (await seen(page)).live.length;
    await page.waitForTimeout(2_500);
    expect(await stage.getAttribute('data-events')).toBe(events);
    expect((await seen(page)).live.length).toBe(live);
    await expect(log).toHaveCount(0);
  }

  // While it plays: a rate-limit run on the red field, then "none".
  await page.getByTestId('run-button').click();
  await expect(section(page)).toHaveAttribute('data-state', 'fail', { timeout: 15_000 });
  await choose(page, 'none');
  await idleAfterSwitch('none');

  // While it is held: Step starts a run held on its first event, then "timeout on a write".
  await page.getByTestId('step').click();
  await expect(log.first()).toBeVisible();
  await expect(page.getByTestId('pause')).toHaveText('Resume');
  await choose(page, 'timeout on a write');
  await idleAfterSwitch('timeout on a write');

  // Nothing was filed, and the next run is the scenario now chosen.
  expect((await seen(page)).filed).toEqual([]);
  const before = (await seen(page)).statements.length;
  await page.getByTestId('run-button').click();
  await waitForRest(page, 'fail');
  const next = (await seen(page)).statements.slice(before);
  expect(next).toContain('TIMED OUT. / NOT RETRIED.');
  expect(next).not.toContain('429. / RATE LIMITED.');
});

test('with reduced motion every state still appears and nothing travels', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.getByTestId('run-button').click();
  await waitForRest(page, 'ok');
  const { statements, states, travel } = await seen(page);
  expect(inOrder(statements, ['429. / RATE LIMITED.', 'REPLAYING / ONE STEP.', 'RECOVERED. / RUN DONE.', 'JOAQUIN / GAMBOA.'])).toBe(
    true,
  );
  expect(inOrder(states, ['fail', 'retry', 'ok', 'idle'])).toBe(true);
  expect(travel).toEqual([]);
});

test('the after-line, the link to the run history and the button beside it are announced when they appear, in both systems', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await open(page);
  // Walk a rate_limit run with Step, then let the statement come back to the name.
  for (let i = 0; i < 80; i++) {
    await page.getByTestId('step').click();
    if ((await page.getByTestId('pause').innerText()) === 'Pause') break;
  }
  await expect(page.getByTestId('after-line')).toBeVisible({ timeout: 5_000 });
  await expect.poll(async () => (await seen(page)).live.at(-1)).toContain('That retry and replay is my design.');
  expect((await seen(page)).live.at(-1)).toContain('Now make it time out');
  // The run was filed below: a link beside the after-line says where, and is announced with it.
  const link = page.getByRole('link', { name: 'See it in the run history' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '#run-history');
  expect((await seen(page)).live.at(-1)).toContain('See it in the run history.');
  await link.click();
  await expect(page.locator('#run-history [data-testid="run-row"]').first()).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));

  await pick(page, 'system-switch', 'LLM router');
  await page.getByTestId('run-button').click();
  await expect(page.getByTestId('after-line')).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await seen(page)).live.at(-1)).toBe("That is Nebula's router, replayed on its own evaluation data. I built it for my thesis.");
  // A router run is not filed, so there is no link to the run history.
  await expect(page.getByRole('link', { name: 'See it in the run history' })).toBeHidden();
});

test('the link to the run history shows only once the run is filed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await open(page);
  const rows = page.locator('#run-history [data-testid="run-row"]');
  const seeded = await rows.count();
  const link = page.getByRole('link', { name: 'See it in the run history' });
  // Step to the run's result and hold there: events are still queued, so the run is not filed yet.
  for (let i = 0; i < 80 && (await section(page).getAttribute('data-state')) !== 'ok'; i++) await page.getByTestId('step').click();
  await expect(section(page)).toHaveAttribute('data-state', 'ok');
  await expect(page.getByTestId('pause')).toHaveText('Resume');
  await expect(page.getByTestId('after-line')).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(500);
  await expect(link).toBeHidden();
  await expect(rows).toHaveCount(seeded);
  expect((await seen(page)).filed).toEqual([]);
  // Let the rest play: the run is filed, and the link appears with it.
  await page.getByTestId('pause').click();
  await expect.poll(async () => (await seen(page)).filed.length, { timeout: 30_000 }).toBe(1);
  await expect(rows).toHaveCount(seeded + 1);
  await expect(link).toBeVisible();
  await expect.poll(async () => (await seen(page)).live.at(-1)).toContain('See it in the run history.');
});

test('a polite live region announces the run while the h1 stays the same', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough for the engine path');
  await open(page);
  const h1 = page.locator('h1');
  await expect(h1).toHaveAccessibleName('Joaquin Gamboa, Software Engineer');
  await expect(statement(page)).toHaveAttribute('aria-hidden', 'true');
  await page.getByTestId('run-button').click();
  await waitForRest(page, 'ok');
  const { live } = await seen(page);
  expect(live[0]).toBe('Run started.');
  expect(live.some((t) => /failed: rate limited/.test(t))).toBe(true);
  expect(live.some((t) => /^Retrying Send template in 1 s\.$/.test(t))).toBe(true);
  expect(live.some((t) => /^Replaying Send template\.$/.test(t))).toBe(true);
  expect(live.some((t) => /^Run succeeded/.test(t))).toBe(true);
  await expect(h1).toHaveAccessibleName('Joaquin Gamboa, Software Engineer');
  await expect(h1).toHaveCount(1);
});

/** Asserts that `target` lies wholly inside the first viewport, with the page unscrolled. */
async function insideFold(page: Page, target: Locator, viewport: { width: number; height: number }, when: string) {
  const box = (await target.boundingBox())!;
  expect(await page.evaluate(() => window.scrollY), when).toBe(0);
  expect(box.y, when).toBeGreaterThanOrEqual(0);
  expect(box.x, when).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, when).toBeLessThanOrEqual(viewport.height);
  expect(box.x + box.width, when).toBeLessThanOrEqual(viewport.width);
}

test.describe('the step strip sits inside the first viewport', () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
  ]) {
    test(`at ${viewport.width}x${viewport.height}, idle and through a whole run`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop viewports');
      await page.setViewportSize(viewport);
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      const strip = page.getByTestId('step-strip');
      const inside = (when: string) => insideFold(page, strip, viewport, when);
      await inside('idle');
      // Walk every event of a run, then let the statement return to the name and show its after-line.
      const stage = page.locator('run-stage');
      for (const label of ['rate limit', 'timeout on a write']) {
        await choose(page, label);
        for (let i = 0; i < 80; i++) {
          await page.getByTestId('step').click();
          await inside(`${label}, after event ${await stage.getAttribute('data-events')}`);
          if ((await page.getByTestId('pause').innerText()) === 'Pause') break;
        }
        await expect(page.getByTestId('after-line')).toBeVisible({ timeout: 5_000 });
        await inside(`${label}, after the run`);
      }
    });

    test(`at ${viewport.width}x${viewport.height}, the router figure takes the strip's place, idle and through a run`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop viewports');
      await page.setViewportSize(viewport);
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      const regionTop = async () => (await page.getByTestId('step-strip').boundingBox())!.y;
      const below = async () => (await page.locator('#work').boundingBox())!.y;
      const before = { top: await regionTop(), below: await below() };
      const figure = page.locator('#top').getByTestId('router-figure');
      await pick(page, 'system-switch', 'LLM router');
      await expect(figure).toBeVisible();
      await expect(page.getByTestId('step-strip')).toBeHidden();
      // The region keeps its place and its height: nothing above or below moves.
      expect(Math.round((await figure.boundingBox())!.y)).toBe(Math.round(before.top));
      expect(Math.round(await below())).toBe(Math.round(before.below));
      // Choosing the router shows its idle figure; nothing runs until Route the prompts.
      await expect(figure).toHaveAttribute('data-phase', 'idle');
      await insideFold(page, figure, viewport, 'idle');
      await page.getByTestId('run-button').click();
      await expect.poll(async () => Number(await figure.getAttribute('data-landed'))).toBeGreaterThan(100);
      await insideFold(page, figure, viewport, 'mid-run');
      await expect(figure).toHaveAttribute('data-phase', 'done', { timeout: 10_000 });
      await insideFold(page, figure, viewport, 'done');
      await expect(page.getByTestId('after-line')).toBeVisible({ timeout: 5_000 });
      await insideFold(page, figure, viewport, 'after the run');
      await pick(page, 'system-switch', 'Workflow engine');
      expect(Math.round(await below())).toBe(Math.round(before.below));
      await insideFold(page, page.getByTestId('step-strip'), viewport, 'back on the workflow');
    });
  }
});

// The first paint, from CSS alone, has the scripted layout: the strip and the text under the statement
// stay put while the script or the fonts arrive (final review I1).
test.describe('the first screen does not move while it loads', () => {
  for (const viewport of LOAD_VIEWPORTS) {
    for (const held of ['script', 'fonts'] as const) {
      test(`at ${viewport.width}x${viewport.height}, with the ${held} held back`, async ({ page }, info) => {
        test.skip(info.project.name !== 'desktop', 'desktop viewports');
        const { stripTops, ledeTops } = await load(page, viewport, held);
        expect(stripTops.length).toBeGreaterThan(5);
        expect(spread(stripTops), 'the step strip').toBeLessThan(4);
        expect(spread(ledeTops), 'the lede').toBeLessThan(4);
      });
    }
  }
});

test.describe('with script disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('shows the person and a finished run, and hides nothing', async ({ page }, info) => {
    await page.goto('/');
    await expect(page.getByText('Software Engineer. Backend, AI and integrations.')).toBeVisible();
    await expect(page.getByText('Buenos Aires. EU citizen, no visa needed.')).toBeVisible();
    await expect(page.getByText(/^I'm a backend engineer\./)).toBeVisible();
    await expect(page.getByTestId('statement')).toHaveText(NAME);
    // Nothing runs without script: the label says what the finished run below is.
    expect(await page.locator('#top').innerText()).not.toContain('running in your browser');
    // (Through CSS: Playwright's text matching skips what sits in a noscript element.)
    const label = page.locator('#top .lede .run-label').filter({ visible: true });
    await expect(label).toHaveText('A finished run of a small engine modelled on Darwin Workflows, played when this page was built.');
    const links = info.project.name === 'desktop' ? page.getByRole('navigation', { name: 'Main' }) : page.getByRole('contentinfo');
    // On a phone the footer, which is the Contact section, links the other three.
    const names = info.project.name === 'desktop' ? ['Work', 'Projects', 'About', 'Contact'] : ['Work', 'Projects', 'About'];
    for (const name of names) await expect(links.getByRole('link', { name, exact: true })).toBeVisible();

    const strip = page.getByTestId('static-strip');
    await expect(strip).toBeVisible();
    await expect(strip.locator('[data-step="send-template"]')).toContainText('Succeeded');
    await expect(strip.locator('[data-step="send-template"] [data-mark]')).toHaveCount(5);
    await expect(page.getByTestId('step-strip')).toBeHidden();
    await expect(page.getByTestId('run-button')).toBeHidden();

    // Nothing rendered is hidden by visibility or opacity (the scripted parts are not rendered at all).
    const hidden = await page.evaluate(() =>
      [...document.body.querySelectorAll('*')]
        .filter((el) => {
          const s = getComputedStyle(el);
          return el.getClientRects().length > 0 && (s.visibility === 'hidden' || s.opacity === '0');
        })
        .map((el) => el.outerHTML.slice(0, 80)),
    );
    expect(hidden).toEqual([]);
    await expect(page.locator('#top').getByTestId('router-figure')).toBeHidden();
    await expect(page.locator('#top').getByText(/^Nebula's router, replayed on its own evaluation data: 31% cheaper/)).toBeVisible();
  });
});
