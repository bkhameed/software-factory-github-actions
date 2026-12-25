import { expect, test } from '@playwright/test';

test('the page shows the promotion banner and the heading', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('banner')).toHaveText('Free delivery on orders over $30');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sunny Side Coffee');
});
