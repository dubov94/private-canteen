import {
  expect,
  hasNavigationApi,
  isSameDocument,
  markDocument,
  NOT_FOUND,
  scrollY,
  test,
} from './fixtures.ts';

test('opening a recipe and going back restores the catalogue position and focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/ru');
  const client = await hasNavigationApi(page);
  await markDocument(page);
  await page.evaluate(() => window.scrollTo(0, 300));
  const link = page.locator('.index [data-id="/soups/tomato-basil-soup"]');
  await link.click();
  await expect(page).toHaveURL('/ru/soups/tomato-basil-soup');
  await expect(page).toHaveTitle('Томатный суп с базиликом — Частный общепит');
  await expect(page.locator('.article h1')).toHaveText('Томатный суп с базиликом');
  expect(await scrollY(page)).toBe(0);
  if (client) {
    expect(await isSameDocument(page)).toBe(true);
    await expect(page.locator('.article h1')).toBeFocused();
  }

  await page.goBack();
  await expect(page).toHaveURL('/ru');
  await expect(page.locator('.hero h1')).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(300);
  if (client) await expect(link).toBeFocused();

  await page.goForward();
  await expect(page.locator('.article h1')).toHaveText('Томатный суп с базиликом');
});

test('the return link brings back the catalogue where it was left', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/en');
  await page.evaluate(() => window.scrollTo(0, 250));
  const link = page.locator('.index [data-id="/sauces/garlic-yoghurt-sauce"]');
  await link.scrollIntoViewIfNeeded();
  const left = await scrollY(page);
  expect(left).toBeGreaterThan(200);
  await link.click();
  await expect(page.locator('.article h1')).toHaveText('Garlic yoghurt sauce');
  await page.locator('.sidebar .back').click();
  await expect(page).toHaveURL('/en');
  if (await hasNavigationApi(page)) await expect.poll(() => scrollY(page)).toBe(left);
});

test('a first visit shows the recipe title only once its font is ready', async ({ page }) => {
  // A fresh browser with slow font downloads: the catalogue never needed the upright serif.
  await page.route('**/*.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.goto('/ru', { waitUntil: 'domcontentloaded' });
  test.skip(!(await hasNavigationApi(page)), 'Full page loads are covered by font preloading');
  const title = page.locator('.article h1');
  await page.locator('.index [data-id="/breakfasts/curd-cheese-pancakes"]').click();
  await expect(title).toHaveText('Сырники со сметаной и ягодным соусом');
  const ready = await title.evaluate((heading) =>
    document.fonts.check('400 1em "Noto Serif Display"', heading.textContent ?? ''),
  );
  expect(ready).toBe(true);
});

test('direct recipe URLs and reloads render on the server', async ({ page }) => {
  await page.goto('/en/drinks/cranberry-drink');
  await expect(page.locator('.article h1')).toHaveText('Cranberry drink');
  await page.reload();
  await expect(page.locator('.article h1')).toHaveText('Cranberry drink');
  await expect(page.locator('.meta')).toContainText('6 servings (1.5 litres)');
});

test('moving between recipes keeps the sidebar anchored and its sections open', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/ru/breakfasts/curd-cheese-pancakes');
  const client = await hasNavigationApi(page);
  await page.locator('.sidegroup[data-section="sauces"] summary').click();
  await expect(page.locator('.sidegroup[data-section="sauces"]')).toHaveAttribute('open', '');
  await page.evaluate(() => window.scrollTo(0, 400));
  const sidebar = page.locator('.sideinner');
  const before = await sidebar.boundingBox();

  await page.locator('.sidegroup .recipe-link[data-id="/breakfasts/apple-porridge"]').click();
  await expect(page).toHaveURL('/ru/breakfasts/apple-porridge');
  await expect(page.locator('.article h1')).toHaveText('Овсяная каша с яблоком');
  await expect(page.locator('.sidegroup [aria-current="page"]')).toHaveAttribute(
    'data-id',
    '/breakfasts/apple-porridge',
  );
  if (client) {
    await expect(page.locator('.sidegroup[data-section="sauces"]')).toHaveAttribute('open', '');
    expect((await sidebar.boundingBox())?.y).toBeCloseTo(before?.y ?? Number.NaN, 0);
  }

  await page.locator('.adjacent a[rel="next"]').click();
  await expect(page.locator('.article h1')).toHaveText('Омлет с зелёным луком');
  await page.locator('.adjacent a[rel="prev"]').click();
  await expect(page.locator('.article h1')).toHaveText('Овсяная каша с яблоком');
});

test('a clicked sidebar link stays where hover put it while the next recipe appears', async ({
  page,
}) => {
  await page.goto('/ru/breakfasts/apple-porridge');
  test.skip(!(await hasNavigationApi(page)), 'Needs the Navigation API');
  await page.evaluate(() => {
    (document.querySelector('.sidebar') as HTMLElement).dataset.testMark = 'kept';
  });
  const link = page.locator('.sidegroup .recipe-link[data-id="/breakfasts/spring-onion-omelette"]');
  await link.hover();
  await expect
    .poll(() => link.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41))
    .toBe(4);
  // Browsers drop :hover during view transitions; sample the offset throughout.
  await page.evaluate(() => {
    const samples: number[] = [];
    (window as unknown as { samples: number[] }).samples = samples;
    const start = performance.now();
    const tick = () => {
      const el = document.querySelector(
        '.sidegroup .recipe-link[data-id="/breakfasts/spring-onion-omelette"]',
      );
      if (el) samples.push(new DOMMatrix(getComputedStyle(el).transform).m41);
      if (performance.now() - start < 700) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await link.click();
  await expect(page.locator('.article h1')).toHaveText('Омлет с зелёным луком');
  await page.waitForTimeout(800);
  const samples = await page.evaluate(() => (window as unknown as { samples: number[] }).samples);
  expect(Math.min(...samples)).toBeGreaterThan(3.9);
  expect(await page.locator('.sidebar').getAttribute('data-test-mark')).toBe('kept');
  await expect(link).toHaveAttribute('aria-current', 'page');
  await page.mouse.move(900, 500);
  await expect
    .poll(() => link.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41))
    .toBe(0);
});

test('switching language keeps the recipe and becomes the preference', async ({
  page,
  context,
  browserName,
}) => {
  await page.goto('/ru/soups/chicken-noodle-soup');
  await page.locator('.langs a', { hasText: 'EN' }).click();
  await expect(page).toHaveURL('/en/soups/chicken-noodle-soup');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB');
  await expect(page.locator('.article h1')).toHaveText('Chicken noodle soup');
  await expect(page.locator('.langs [aria-current="true"]')).toHaveText('EN');
  const cookie = (await context.cookies()).find((candidate) => candidate.name === 'lang');
  expect(cookie?.value).toBe('en');
  // Playwright's WebKit build on Windows reports every cookie as SameSite=None.
  if (browserName !== 'webkit') expect(cookie?.sameSite).toBe('Lax');

  await page.goto('/');
  await expect(page).toHaveURL('/en');
  // An explicit URL in another language neither redirects nor changes the preference.
  await page.goto('/ru');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await page.goto('/');
  await expect(page).toHaveURL('/en');

  await page.locator('.langs a', { hasText: 'RU' }).click();
  await expect(page).toHaveURL('/ru');
  await page.goto('/');
  await expect(page).toHaveURL('/ru');
});

test('the canonical and language links always describe the page shown', async ({ page }) => {
  const links = () =>
    page.evaluate(() =>
      [...document.head.querySelectorAll('link[rel="canonical"], link[rel="alternate"]')].map(
        (link) =>
          `${link.getAttribute('hreflang') ?? 'canonical'} ${new URL(link.getAttribute('href') ?? '').pathname}`,
      ),
    );
  await page.goto('/en/soups/tomato-basil-soup');
  await page.locator('.sidebar a', { hasText: 'Chicken noodle soup' }).click();
  await expect(page.locator('.article h1')).toHaveText('Chicken noodle soup');
  await expect
    .poll(links)
    .toEqual([
      'canonical /en/soups/chicken-noodle-soup',
      'ru /ru/soups/chicken-noodle-soup',
      'en-GB /en/soups/chicken-noodle-soup',
    ]);
  await page.locator('.langs a', { hasText: 'RU' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect
    .poll(links)
    .toEqual([
      'canonical /ru/soups/chicken-noodle-soup',
      'ru /ru/soups/chicken-noodle-soup',
      'en-GB /en/soups/chicken-noodle-soup',
    ]);
  await page.locator('.sidebar .back').click();
  await expect(page).toHaveURL('/ru');
  await expect.poll(links).toEqual(['canonical /ru', 'ru /ru', 'en-GB /en']);
});

test('rapid successive navigations end on the last destination', async ({ page }) => {
  await page.goto('/ru');
  test.skip(!(await hasNavigationApi(page)), 'Needs the Navigation API');
  await markDocument(page);
  await page.evaluate(async () => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    navigation.navigate('/ru/baking/lemon-loaf-cake');
    await wait(30);
    navigation.navigate('/ru/soups/chicken-noodle-soup');
    await wait(120);
    navigation.navigate('/en/soups/chicken-noodle-soup');
    await wait(10);
    navigation.navigate('/en/drinks/cranberry-drink');
  });
  await expect(page).toHaveURL('/en/drinks/cranberry-drink');
  await expect(page.locator('.article h1')).toHaveText('Cranberry drink');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB');
  expect(await isSameDocument(page)).toBe(true);
  await expect(page.locator('html')).not.toHaveAttribute('data-motion', /./);
  await expect(page.locator('.article h1 .recipe-name')).toHaveCount(1);
});

test('an unknown recipe falls back to the server and its 404 page', async ({
  page,
  consoleErrors,
}) => {
  consoleErrors.allow(NOT_FOUND);
  await page.goto('/en');
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/en/soups/missing';
    link.textContent = 'missing';
    link.id = 'missing';
    document.body.append(link);
  });
  await page.locator('#missing').click();
  await expect(page).toHaveURL('/en/soups/missing');
  await expect(page.locator('h1')).toHaveText('Page not found');
});

test('view transitions are used only when motion is welcome', async ({ browser }) => {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    const context = await browser.newContext({ reducedMotion });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const start = Document.prototype.startViewTransition;
      if (!start) return;
      Document.prototype.startViewTransition = function (this: Document, ...args) {
        const counter = window as unknown as { transitions?: number };
        counter.transitions = (counter.transitions ?? 0) + 1;
        return start.apply(this, args);
      };
    });
    await page.goto('/ru');
    const client = await hasNavigationApi(page);
    const supported = await page.evaluate(() => 'startViewTransition' in document);
    await page.locator('.index [data-id="/baking/lemon-loaf-cake"]').click();
    await expect(page.locator('.article h1')).toHaveText('Лимонный кекс');
    const count = await page.evaluate(
      () => (window as unknown as { transitions?: number }).transitions ?? 0,
    );
    expect(count).toBe(client && supported && reducedMotion === 'no-preference' ? 1 : 0);
    await context.close();
  }
});

test.describe('without view transitions', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // biome-ignore lint/suspicious/noExplicitAny: removing a built-in API for the test.
      delete (Document.prototype as any).startViewTransition;
    });
  });

  test('navigation still renders client-side', async ({ page }) => {
    await page.goto('/ru');
    await markDocument(page);
    await page.locator('.index [data-id="/drinks/cranberry-drink"]').click();
    await expect(page.locator('.article h1')).toHaveText('Клюквенный морс');
    if (await hasNavigationApi(page)) expect(await isSameDocument(page)).toBe(true);
  });
});

test.describe('without the Navigation API', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'navigation', { value: undefined, configurable: true });
    });
  });

  test('links are ordinary page loads', async ({ page }) => {
    await page.goto('/ru');
    await markDocument(page);
    await page.locator('.index [data-id="/drinks/cranberry-drink"]').click();
    await expect(page.locator('.article h1')).toHaveText('Клюквенный морс');
    expect(await isSameDocument(page)).toBe(false);
    await page.locator('.langs a', { hasText: 'EN' }).click();
    await expect(page).toHaveURL('/en/drinks/cranberry-drink');
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('pages, links and checkboxes work and script-only controls stay hidden', async ({
    page,
  }) => {
    await page.goto('/ru');
    await page.locator('.index [data-id="/soups/tomato-basil-soup"]').click();
    await expect(page).toHaveURL('/ru/soups/tomato-basil-soup');
    await expect(page.locator('.print')).toBeHidden();
    await expect(page.locator('.progress')).toBeHidden();
    const first = page.locator('[data-ingredient="0"]');
    await first.check();
    await expect(first).toBeChecked();
    await page.locator('.langs a', { hasText: 'EN' }).click();
    await expect(page.locator('.article h1')).toHaveText('Tomato and basil soup');
  });
});
