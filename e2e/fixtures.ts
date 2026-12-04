import { test as base, expect, type Page } from '@playwright/test';

interface ConsoleErrors {
  /** Accepts console errors matching the pattern, e.g. for a deliberate 404 page. */
  allow(pattern: RegExp): void;
}

/** Every test fails on uncaught exceptions or console errors, such as CSP violations. */
export const test = base.extend<{ consoleErrors: ConsoleErrors }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      const allowed: RegExp[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await use({ allow: (pattern) => allowed.push(pattern) });
      expect(errors.filter((error) => !allowed.some((pattern) => pattern.test(error)))).toEqual([]);
    },
    { auto: true },
  ],
});

export const NOT_FOUND = /status of 404/;

export { expect };

export function hasNavigationApi(page: Page): Promise<boolean> {
  return page.evaluate(() => 'navigation' in window && Boolean(window.navigation));
}

/** Marks the current document; the mark survives only client-side navigation. */
export async function markDocument(page: Page) {
  await page.evaluate(() => {
    document.documentElement.dataset.testMark = 'kept';
  });
}

export function isSameDocument(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.dataset.testMark === 'kept');
}

export const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
