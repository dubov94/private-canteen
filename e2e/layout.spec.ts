import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, NOT_FOUND, test } from './fixtures.ts';

const WIDTHS = [320, 360, 390, 540, 541, 600, 768, 800, 801, 1024, 1050, 1051, 1280, 1440, 1920];
const PAGES = [
  '/ru',
  '/en',
  '/ru/breakfasts/curd-cheese-pancakes',
  '/en/breakfasts/curd-cheese-pancakes',
  '/ru/sauces/honey-mustard-dressing',
  '/en/soups/missing',
];

for (const width of WIDTHS) {
  test(`no page scrolls horizontally at ${width}px`, async ({ page, consoleErrors }) => {
    consoleErrors.allow(NOT_FOUND);
    await page.setViewportSize({ width, height: 800 });
    for (const path of PAGES) {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });

  test(`the masthead fits and wraps correctly at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const lang of ['ru', 'en']) {
      await page.goto(`/${lang}`);
      await page.evaluate(() => document.fonts.ready);
      const { fits, lines } = await page.evaluate(() => {
        const heading = document.querySelector('.hero h1') as HTMLElement;
        const words = [...heading.querySelectorAll('span')].map((word) =>
          word.getBoundingClientRect(),
        );
        const right = Math.max(...words.map((word) => word.right));
        const lineHeight = Number.parseFloat(getComputedStyle(heading).lineHeight);
        return {
          fits: right <= heading.getBoundingClientRect().right + 1,
          lines: Math.round(heading.getBoundingClientRect().height / lineHeight),
        };
      });
      expect(fits, `/${lang}`).toBe(true);
      expect(lines, `/${lang}`).toBe(width <= 540 ? 2 : 1);
    }
  });
}

test('section counts stay attached to the last word of each heading', async ({ page }) => {
  for (const width of [320, 600, 1050, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/ru');
    const split = await page.evaluate(
      () =>
        [...document.querySelectorAll('.section-tail')].filter(
          (tail) => tail.getClientRects().length !== 1,
        ).length,
    );
    expect(split, `at ${width}px`).toBe(0);
  }
});

test('every page links the approved favicons, served unchanged', async ({
  page,
  consoleErrors,
}) => {
  consoleErrors.allow(NOT_FOUND);
  const sources: [selector: string, file: string, type: string][] = [
    ['link[rel="icon"][type="image/svg+xml"]', 'favicon.svg', 'image/svg+xml'],
    ['link[rel="icon"][sizes="32x32"]', 'favicon.ico', 'image/x-icon'],
    ['link[rel="apple-touch-icon"]', 'apple-touch-icon.png', 'image/png'],
  ];
  for (const path of ['/ru', '/en', '/ru/soups/tomato-basil-soup', '/en/soups/missing']) {
    await page.goto(path);
    for (const [selector, file, type] of sources) {
      const href = await page.locator(`head ${selector}`).getAttribute('href');
      expect(href, `${path} ${selector}`).toMatch(/^\/assets\//);
      const response = await page.request.get(href ?? '');
      expect(response.headers()['content-type']).toBe(type);
      const original = readFileSync(
        join(import.meta.dirname, '..', 'src', 'client', 'icons', file),
      );
      expect(Buffer.compare(await response.body(), original), file).toBe(0);
    }
  }
});

test('arrows sit on the middle of the lowercase letters beside them', async ({ page }) => {
  for (const [path, selector] of [
    ['/ru/breakfasts/apple-porridge', '.sidebar .back'],
    ['/ru/breakfasts/apple-porridge', '.adjacent-link:not(.adjacent-next) .adjacent-label'],
    ['/ru/breakfasts/apple-porridge', '.adjacent-next .adjacent-label'],
  ] as const) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const offset = await page.locator(selector).evaluate((label) => {
      // A zero-height probe marks the baseline; a 1ex probe above it marks the x-height.
      const probe = document.createElement('span');
      probe.style.cssText = 'display:inline-block;width:0;height:1ex;vertical-align:baseline';
      label.append(probe);
      const box = probe.getBoundingClientRect();
      probe.remove();
      const middle = (box.top + box.bottom) / 2;
      const arrow = label.querySelector('svg')?.getBoundingClientRect();
      return arrow ? (arrow.top + arrow.bottom) / 2 - middle : Number.NaN;
    });
    expect(Math.abs(offset), selector).toBeLessThanOrEqual(0.75);
  }
});

test('the self-hosted fonts load for both scripts', async ({ page }) => {
  for (const path of ['/ru', '/en/baking/lemon-loaf-cake']) {
    await page.goto(path);
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts]
        .filter((font) => font.status === 'loaded')
        .map((font) => `${font.family.replaceAll('"', '')} ${font.style}`);
    });
    expect(loaded).toContain('Inter normal');
    expect(loaded).toContain(
      path === '/ru' ? 'Noto Serif Display italic' : 'Noto Serif Display normal',
    );
  }
});

test('the sidebar scrolls only vertically', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 400 });
  await page.goto('/ru/breakfasts/curd-cheese-pancakes');
  const sidebar = page.locator('.sideinner');
  await sidebar.hover();
  await page.mouse.wheel(80, 0);
  await page.mouse.wheel(0, 80);
  await expect.poll(() => sidebar.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await sidebar.evaluate((element) => element.scrollLeft)).toBe(0);
});

test('a long sidebar scrolls to the viewport edges, with margins only at its ends', async ({
  page,
}) => {
  const height = 600;
  await page.setViewportSize({ width: 1280, height });
  await page.goto('/ru/breakfasts/apple-porridge');
  const resting = await page.locator('.sideinner .back').boundingBox();
  await page.evaluate(() => {
    for (const section of document.querySelectorAll<HTMLDetailsElement>('.sidegroup')) {
      section.open = true;
    }
  });
  // Before pinning (0–84px of page scroll), while pinning, and pinned.
  for (const scroll of [0, 30, 84, 200]) {
    const edges = await page.evaluate(async (scroll) => {
      window.scrollTo(0, scroll);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const sidebar = document.querySelector('.sideinner') as HTMLElement;
      const area = sidebar.getBoundingClientRect();
      sidebar.scrollTop = 0;
      const first = sidebar.querySelector('.back')?.getBoundingClientRect().top ?? Number.NaN;
      sidebar.scrollTop = sidebar.scrollHeight;
      const last = [...sidebar.querySelectorAll('.recipe-link')].at(-1)?.getBoundingClientRect();
      return { top: area.top, bottom: area.bottom, first, last: last?.bottom ?? Number.NaN };
    }, scroll);
    const where = `page scrolled ${scroll}px`;
    expect(edges.bottom, where).toBeCloseTo(height, 0);
    expect(edges.last, where).toBeLessThanOrEqual(height - 24);
    expect(edges.first, where).toBeGreaterThanOrEqual(24);
    if (scroll >= 84) expect(edges.top, where).toBeCloseTo(0, 0);
  }
  // The margins are inside the list, so the resting position is unchanged.
  expect(resting?.y).toBeCloseTo(113, 0);
});

test('small screens get a single column with a return link instead of the sidebar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ru/breakfasts/apple-porridge');
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.mobileback')).toBeVisible();
  await expect(page.locator('.adjacent a[rel="prev"]')).toBeVisible();
  await expect(page.locator('.adjacent a[rel="next"]')).toBeVisible();
  const ingredients = await page.locator('.ingredients').boundingBox();
  const method = await page.locator('.method').boundingBox();
  expect(method?.y ?? 0).toBeGreaterThan((ingredients?.y ?? 0) + (ingredients?.height ?? 0) - 1);
});

test('ingredients stay sticky only where they sit beside the method', async ({ page }) => {
  for (const [width, position] of [
    [1440, 'sticky'],
    [1051, 'sticky'],
    [1050, 'static'],
    [600, 'static'],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/ru/breakfasts/curd-cheese-pancakes');
    const actual = await page
      .locator('.ingredients')
      .evaluate((element) => getComputedStyle(element).position);
    expect(actual, `at ${width}px`).toBe(position);
  }
});
