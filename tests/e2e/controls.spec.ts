import { expect, test, type Locator } from '@playwright/test';
import { open } from './helpers';

/** Whether `target` (or one of its parts, such as a range's track) is moving between two styles right now. */
const transitioning = (target: Locator) =>
  target.evaluate((el) => el.getAnimations({ subtree: true }).some((a) => a.playState === 'running'));

/**
 * Hover answers with a transition (180 ms), and the press with another (140 ms), so neither change is a jump.
 * The pointer leaves before it is released, so the press is not a click: nothing navigates or runs.
 */
async function answersHoverAndPress(target: Locator, name: string) {
  await target.scrollIntoViewIfNeeded();
  const page = target.page();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await target.hover();
  expect(await transitioning(target), `${name}: hover`).toBe(true);
  await page.waitForTimeout(300);
  await page.mouse.down();
  expect(await transitioning(target), `${name}: press`).toBe(true);
  await page.mouse.move(0, 0);
  await page.mouse.up();
}

test.describe('every control answers the pointer and the press', () => {
  test.skip(({ isMobile }) => isMobile, 'hover needs a pointer');

  test('nav links and the text switches', async ({ page }) => {
    await open(page);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await answersHoverAndPress(nav.getByRole('link', { name: 'Work', exact: true }), 'nav: Work');
    await answersHoverAndPress(nav.getByRole('link', { name: 'Download CV (PDF)' }), 'nav: CV');
    for (const [group, label] of [
      ['scenario-switch', 'none'],
      ['speed', '0.5x'],
      ['system-switch', 'LLM router'],
    ]) {
      const option = page.getByTestId(group).locator('label').filter({ hasText: new RegExp(`^${label.replace('.', '\\.')}$`) });
      await answersHoverAndPress(option, `${group}: ${label}`);
    }
  });

  test('transport buttons, the quality target, the run lines, the folds and every link', async ({ page }) => {
    await open(page);
    for (const id of ['run-button', 'step', 'reset']) await answersHoverAndPress(page.getByTestId(id), id);
    // The run history comes in with the first run.
    await page.getByTestId('scenario-switch').locator('label').filter({ hasText: /^none$/ }).click();
    await page.getByTestId('run-button').click();
    const history = page.locator('#run-history');
    await expect(history.locator('.run-line').first()).toBeVisible({ timeout: 20_000 });
    await answersHoverAndPress(history.locator('.run-line').first(), 'run history: line');
    await answersHoverAndPress(history.getByTestId('earlier-runs'), 'run history: earlier runs');
    await answersHoverAndPress(page.locator('#work').getByTestId('decision-toggle').first(), 'work: decision');
    const projects = page.locator('#projects');
    await answersHoverAndPress(projects.getByTestId('projects-run'), 'projects: run');
    await answersHoverAndPress(projects.getByTestId('projects-reset'), 'projects: reset');
    // The range answers the pointer on its track, a part script cannot read: compare its pixels instead.
    const range = projects.getByTestId('quality-target');
    await range.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    const resting = await range.screenshot();
    await range.hover({ position: { x: 4, y: 4 } });
    await page.waitForTimeout(300);
    expect((await range.screenshot()).equals(resting), 'projects: quality target: hover').toBe(false);
    await answersHoverAndPress(projects.getByRole('link', { name: 'github.com/joacofg/nebula.ai' }), 'projects: repository');
    await answersHoverAndPress(page.locator('#about').getByRole('link', { name: 'Nebula' }), 'about: Nebula');
    for (const link of await page.getByRole('contentinfo').getByRole('link').all()) {
      await answersHoverAndPress(link, `footer: ${await link.innerText()}`);
    }
  });
});
