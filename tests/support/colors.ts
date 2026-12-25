// For tests of color. Browsers report a computed color as rgb(r, g, b), never as hex.
import type { Locator } from '@playwright/test';

export const styleOf = (element: Locator) => element.evaluate((el) => {
  const { color, backgroundColor } = getComputedStyle(el);
  return { color, backgroundColor };
});

// '#facc15' becomes 'rgb(250, 204, 21)', to compare with a computed color.
export const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

function luminance(color: string) {
  const [r, g, b] = color.match(/[\d.]+/g)!.slice(0, 3).map((part) => {
    const c = Number(part) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// The WCAG contrast ratio of two computed colors, from 1 to 21.
export function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
