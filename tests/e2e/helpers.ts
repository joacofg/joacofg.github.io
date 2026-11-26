import { expect, type Locator, type Page } from '@playwright/test';

export type Seen = { statements: string[]; states: string[]; live: string[]; filed: { runId: string }[]; travel: string[] };

/** Records, from the first paint, every statement, field state, live announcement, filed run and travelling animation. */
export function recorder() {
  const seen: Seen = { statements: [], states: [], live: [], filed: [], travel: [] };
  (window as unknown as { __seen: Seen }).__seen = seen;
  document.addEventListener('run:filed', (e) => seen.filed.push((e as CustomEvent).detail));
  const push = (list: string[], value: string) => {
    if (list.at(-1) !== value) list.push(value);
  };
  document.addEventListener('DOMContentLoaded', () => {
    const statement = document.querySelector<HTMLElement>('[data-testid="statement"]')!;
    const section = statement.closest('section')!;
    const live = document.querySelector<HTMLElement>('[aria-live="polite"]')!;
    const readStatement = () => push(seen.statements, statement.innerText.trim().split(/\s*\n\s*/).join(' / '));
    readStatement();
    push(seen.states, section.dataset.state ?? '');
    new MutationObserver(readStatement).observe(statement, { subtree: true, childList: true, characterData: true });
    new MutationObserver(() => push(seen.states, section.dataset.state ?? '')).observe(section, {
      attributes: true,
      attributeFilter: ['data-state'],
    });
    new MutationObserver(() => {
      const text = live.textContent?.trim() ?? '';
      if (text) push(seen.live, text);
    }).observe(live, { subtree: true, childList: true, characterData: true });
    const travels = (k: Keyframe) => ['transform', 'translate', 'top', 'left', 'bottom', 'right'].some((p) => p in k);
    const sample = () => {
      for (const a of document.getAnimations()) {
        if (a.playState !== 'running' || !(a.effect instanceof KeyframeEffect)) continue;
        if (a.effect.getKeyframes().some(travels)) seen.travel.push((a.effect.target as Element)?.textContent ?? '?');
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

export const seen = (page: Page) => page.evaluate(() => (window as unknown as { __seen: Seen }).__seen);

/** Whether `items` appear in `list` in this order (not necessarily next to each other). */
export function inOrder(list: string[], items: string[]): boolean {
  let at = 0;
  for (const value of list) if (value === items[at]) at++;
  return at === items.length;
}

export const NAME = /^\s*JOAQUIN\s+GAMBOA\.\s*$/;

/**
 * Opens the page with the recorder and waits for the stage to upgrade. By default the demo is already open
 * (`?stage=live`, a hook that answers only under automation), as it is once a visitor has pressed Run;
 * `stage: 'rest'` opens the page as a visitor first sees it.
 */
export async function open(page: Page, { stage = 'live' }: { stage?: 'rest' | 'live' } = {}) {
  await page.addInitScript(recorder);
  await page.goto(stage === 'live' ? '/?stage=live' : '/');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
}

/**
 * Picks an option of a text switch the way a visitor does: by its label (the
 * radio itself is visually hidden). `scope` is the page, or the section whose
 * switch it is when another section repeats the test id.
 */
export async function pick(scope: Page | Locator, switchId: string, label: string) {
  const group = scope.getByTestId(switchId);
  await group.locator('label').filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).click();
  await expect(group.getByLabel(label, { exact: true })).toBeChecked();
}

/** The desktop viewports the first screen must load at without a jump. */
export const LOAD_VIEWPORTS = [
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1180, height: 820 },
  { width: 1440, height: 900 },
  { width: 1536, height: 864 },
] as const;

export type Held = 'script' | 'fonts';

export type Load = {
  /** Cumulative layout shift from the first paint until the page settles. */
  cls: number;
  /** The Run button's top, in page coordinates, at every frame from the first one that had it. */
  buttonTops: number[];
  /** The line under the name, likewise. */
  roleTops: number[];
};

/**
 * Loads the page at `viewport` with the page's scripts or its fonts held back
 * 500 ms, so the first frames paint without them, and records the layout
 * shift and where the Run button and the line under the name sit in every
 * frame until it settles.
 */
export async function load(page: Page, viewport: { width: number; height: number }, held: Held): Promise<Load> {
  await page.setViewportSize(viewport);
  await page.route(held === 'script' ? '**/_astro/*.js' : '**/*.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __load: Load };
    w.__load = { cls: 0, buttonTops: [], roleTops: [] };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) w.__load.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
    const sample = () => {
      const button = document.querySelector('[data-testid="run-button"]');
      const role = document.querySelector('[data-testid="role"]');
      if (button) w.__load.buttonTops.push(button.getBoundingClientRect().top + window.scrollY);
      if (role) w.__load.roleTops.push(role.getBoundingClientRect().top + window.scrollY);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.goto('/');
  await expect(page.locator('run-stage[data-ready]')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('800 16px "Big Shoulders"'))).toBe(true);
  await page.waitForTimeout(500);
  return page.evaluate(() => (window as unknown as { __load: Load }).__load);
}

/** How far a series of positions ranges, in px. */
export const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
