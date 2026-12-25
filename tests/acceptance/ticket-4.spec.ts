import { expect, test, type Page } from '@playwright/test';

async function colors(page: Page) {
  await page.goto('/');
  return page.getByTestId('banner').evaluate((el) => {
    const style = getComputedStyle(el);
    return { background: style.backgroundColor, text: style.color };
  });
}

function luminance(color: string) {
  const [r, g, b] = color.match(/\d+/g)!.slice(0, 3).map((part) => {
    const c = Number(part) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('AC1: the banner background is the brand yellow', async ({ page }) => {
  expect((await colors(page)).background).toBe('rgb(250, 204, 21)');
});

test('AC2: the banner text is readable', async ({ page }) => {
  const { background, text } = await colors(page);
  const [light, dark] = [luminance(background), luminance(text)].sort((a, b) => b - a);
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
});

test('AC3: the banner wording is unchanged', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('banner')).toHaveText('Free delivery on orders over $30');
});
