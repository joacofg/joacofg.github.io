import { expect, test } from '@playwright/test';

test('first screen names him and has one h1', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toHaveCount(1);
  // On screen the h1 is the statement; its name, for assistive technology, is the stable one.
  await expect(page.locator('h1')).toHaveAccessibleName('Joaquin Gamboa, Software Engineer');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('h1 [data-testid="statement"]')).toHaveText('JOAQUIN GAMBOA.');
  await expect(page.getByText('Buenos Aires. EU citizen, no visa needed.')).toBeVisible();
});

test('no horizontal overflow', async ({ page }) => {
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
