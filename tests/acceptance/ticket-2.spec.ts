import { expect, test } from '@playwright/test';

test('AC1: the banner background displays yellow (#facc15)', async ({ page }) => {
  await page.goto('/');
  const banner = page.getByTestId('banner');
  await expect(banner).toHaveCSS('background-color', 'rgb(250, 204, 21)');
});

test('AC2: the banner text displays dark color (#111827)', async ({ page }) => {
  await page.goto('/');
  const banner = page.getByTestId('banner');
  await expect(banner).toHaveCSS('color', 'rgb(17, 24, 39)');
});

test('AC3: the banner still shows the text "Free delivery on orders over $30"', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('banner')).toHaveText('Free delivery on orders over $30');
});
