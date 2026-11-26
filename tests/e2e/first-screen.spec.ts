import { expect, test, type Page } from '@playwright/test';
import { LOAD_VIEWPORTS, NAME, load, open, spread } from './helpers';

const top = (page: Page) => page.locator('#top');

/** Every part of the demo that waits for Run: the switches, the transport, the status and the run itself. */
const DEMO = ['system-switch', 'scenario-switch', 'pause', 'step', 'reset', 'speed', 'engine-time', 'step-strip', 'run-log', 'outbox-lane'];

test.describe('at rest', () => {
  test('the first screen is the name, one line and the Run button, and nothing else of the demo', async ({ page }) => {
    await open(page, { stage: 'rest' });
    await expect(top(page)).toHaveAttribute('data-stage', 'rest');
    await expect(page.getByTestId('statement')).toHaveText(NAME);
    await expect(top(page).getByTestId('role')).toHaveText('Software Engineer');
    await expect(page.getByTestId('run-button')).toBeVisible();
    await expect(page.getByTestId('run-button')).toHaveText('Run the workflow');
    for (const id of DEMO) await expect(top(page).getByTestId(id), id).toBeHidden();
    // No paragraph about him, no role and location lines, no label: the words are the name and the line.
    const words = (await top(page).innerText()).replace(/\s+/g, ' ').trim();
    expect(words).not.toMatch(/Buenos Aires|backend engineer|running in your browser/);
  });

  test('the name, the line and the button share one centre line, inside the first viewport', async ({ page }, info) => {
    await open(page, { stage: 'rest' });
    await page.evaluate(() => document.fonts.ready);
    const viewport = page.viewportSize()!;
    const centre = async (id: string) => {
      const box = (await page.getByTestId(id).boundingBox())!;
      return box.x + box.width / 2;
    };
    const mid = viewport.width / 2;
    for (const id of ['role', 'run-button']) expect(Math.abs((await centre(id)) - mid), id).toBeLessThan(2);
    const button = (await page.getByTestId('run-button').boundingBox())!;
    expect(button.y + button.height, info.project.name).toBeLessThanOrEqual(viewport.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  for (const viewport of LOAD_VIEWPORTS) {
    test(`at ${viewport.width}x${viewport.height} the Run button lies inside the first viewport`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop viewports');
      await page.setViewportSize(viewport);
      await open(page, { stage: 'rest' });
      await page.evaluate(() => document.fonts.ready);
      const box = (await page.getByTestId('run-button').boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    });
  }
});

test.describe('pressing Run', () => {
  test('opens the whole demo and starts the run, with focus still on Run', async ({ page }) => {
    await open(page, { stage: 'rest' });
    await page.getByTestId('run-button').click();
    await expect(top(page)).toHaveAttribute('data-stage', 'live');
    for (const id of DEMO) await expect(top(page).getByTestId(id), id).toBeVisible();
    await expect(page.getByTestId('statement')).not.toHaveText(NAME);
    await expect(page.getByTestId('run-button')).toBeFocused();
    // The line under the name goes; the demo says what is happening instead.
    await expect(top(page).getByTestId('role')).toBeHidden();
    // The demo is labelled for what it is, once it is on screen.
    await expect(top(page).getByText('A small engine running in your browser, modelled on Darwin Workflows.')).toBeVisible();
  });

  test('by keyboard: Tab reaches Run, Enter opens the demo and runs it', async ({ page }, info) => {
    await open(page, { stage: 'rest' });
    const run = page.getByTestId('run-button');
    for (let i = 0; i < 12 && !(await run.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(run).toBeFocused();
    expect(await run.evaluate((el) => getComputedStyle(el).outlineStyle), info.project.name).toBe('solid');
    await page.keyboard.press('Enter');
    await expect(top(page)).toHaveAttribute('data-stage', 'live');
    await expect(page.getByTestId('statement')).not.toHaveText(NAME);
    // Next in the keyboard order is Pause, beside Run.
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('pause')).toBeFocused();
  });

  test('Pause and Resume hold one width once the demo opens from rest, fonts already in', async ({ page }) => {
    await open(page, { stage: 'rest' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    await page.getByTestId('run-button').click();
    const pause = page.getByTestId('pause');
    await expect(pause).toHaveText('Pause');
    const measure = async () => ({ pause: (await pause.boundingBox())!.width, reset: (await page.getByTestId('reset').boundingBox())!.x });
    const playing = await measure();
    await pause.click();
    await expect(pause).toHaveText('Resume');
    expect(await measure()).toEqual(playing);
  });

  test('the demo stays open after the run, after Reset and across systems', async ({ page }) => {
    await open(page, { stage: 'rest' });
    await page.getByTestId('run-button').click();
    await page.getByTestId('reset').click();
    await expect(page.getByTestId('statement')).toHaveText(NAME);
    await expect(top(page)).toHaveAttribute('data-stage', 'live');
    await expect(page.getByTestId('system-switch')).toBeVisible();
  });
});

for (const viewport of [
  { width: 375, height: 667 },
  { width: 320, height: 568 },
  { width: 820, height: 1180 },
]) {
  for (const held of ['script', 'fonts'] as const) {
    test(`at rest at ${viewport.width}x${viewport.height}, with the ${held} held back, the line and Run do not move`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'the viewports are set explicitly');
      const { buttonTops, roleTops, cls } = await load(page, viewport, held);
      expect(buttonTops.length).toBeGreaterThan(5);
      expect(spread(buttonTops), 'Run').toBeLessThan(4);
      expect(spread(roleTops), 'the line').toBeLessThan(4);
      expect(cls).toBeLessThan(0.05);
    });
  }
}

test('outside an automated test the ?stage= hook does nothing', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await page.goto('/?stage=live');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  await expect(top(page)).toHaveAttribute('data-stage', 'rest');
});

test.describe('with script disabled', () => {
  test.use({ javaScriptEnabled: false });

  test('the name and the line, then the finished run, labelled', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('statement')).toHaveText(NAME);
    await expect(top(page).getByTestId('role')).toHaveText('Software Engineer');
    await expect(page.getByTestId('static-strip')).toBeVisible();
    await expect(page.getByTestId('run-button')).toBeHidden();
  });
});
