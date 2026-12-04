import { expect, test } from './fixtures.ts';

test('ingredient checks are kept for the session and shared between languages', async ({
  page,
}) => {
  await page.goto('/ru/soups/tomato-basil-soup');
  const progress = page.locator('[data-progress]');
  const reset = page.locator('[data-reset]');
  await expect(progress).toHaveText('0 из 8');
  await expect(reset).toBeDisabled();

  await page.locator('[data-ingredient="0"]').check();
  await page.getByText('Чеснок — 2 зубчика').click();
  await expect(progress).toHaveText('2 из 8');
  await expect(reset).toBeEnabled();

  await page.locator('.langs a', { hasText: 'EN' }).click();
  await expect(page.locator('.article h1')).toHaveText('Tomato and basil soup');
  await expect(page.locator('[data-ingredient="0"]')).toBeChecked();
  await expect(page.locator('[data-ingredient="2"]')).toBeChecked();
  await expect(progress).toHaveText('2 of 8');

  await page.reload();
  await expect(progress).toHaveText('2 of 8');

  await reset.click();
  await expect(progress).toHaveText('0 of 8');
  await expect(page.locator('[data-ingredient]:checked')).toHaveCount(0);
  await expect(page.locator('[data-ingredient="0"]')).toBeFocused();
  await page.reload();
  await expect(progress).toHaveText('0 of 8');
});

test('checks saved for another publication are not applied', async ({ page }) => {
  await page.goto('/en/soups/tomato-basil-soup');
  await page.locator('[data-ingredient="0"]').check();
  await page.reload();
  await expect(page.locator('[data-ingredient="0"]')).toBeChecked();
  // The same checks, recorded against a different publication's content version.
  await page.evaluate(() => {
    const key = 'canteen:checks';
    const stored = JSON.parse(sessionStorage.getItem(key) ?? '{}');
    sessionStorage.setItem(key, JSON.stringify({ ...stored, version: 'another-publication' }));
  });
  await page.reload();
  await expect(page.locator('[data-ingredient]:checked')).toHaveCount(0);
});

test('checks belong to one recipe', async ({ page }) => {
  await page.goto('/en/soups/tomato-basil-soup');
  await page.locator('[data-ingredient="1"]').check();
  await page.locator('.adjacent a[rel="prev"]').click();
  await expect(page.locator('.article h1')).toHaveText('Chicken noodle soup');
  await expect(page.locator('[data-ingredient]:checked')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('[data-ingredient="1"]')).toBeChecked();
});

test('equipment and storage are shown, with no closing full stop on equipment', async ({
  page,
}) => {
  await page.goto('/en/baking/lemon-loaf-cake');
  await expect(page.locator('.ingredients .extra p')).toHaveText(
    '22 × 10 cm loaf tin, wooden skewer',
  );
  await expect(page.locator('.method .extra p')).toHaveText(
    'Store covered at room temperature for up to 3 days.',
  );
  await page.goto('/en/baking/chocolate-biscuits');
  await expect(page.locator('.ingredients .extra')).toHaveCount(0);
});

test('the print button prints and the print layout keeps only the recipe', async ({ page }) => {
  await page.goto('/en/baking/lemon-loaf-cake');
  await page.evaluate(() => {
    window.print = () => {
      document.documentElement.dataset.printed = 'yes';
    };
  });
  await page.locator('.print').click();
  await expect(page.locator('html')).toHaveAttribute('data-printed', 'yes');

  await page.emulateMedia({ media: 'print' });
  for (const selector of ['.top', '.sidebar', '.foot', '.print', '.progress', '.adjacent']) {
    await expect(page.locator(selector)).toBeHidden();
  }
  await expect(page.locator('.article h1')).toBeVisible();
  await expect(page.locator('.steps li').first()).toBeVisible();
});

test('sidebar sections expand and collapse smoothly and can be reversed mid-way', async ({
  page,
}) => {
  await page.goto('/en/baking/lemon-loaf-cake');
  const section = page.locator('.sidegroup[data-section="sauces"]');
  const heights = await section.evaluate(async (element) => {
    const sample = async (count: number) => {
      const out: number[] = [];
      for (let i = 0; i < count; i++) {
        out.push(element.getBoundingClientRect().height);
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      return out;
    };
    element.querySelector('summary')?.click();
    return sample(12);
  });
  const settled = heights.at(-1) ?? 0;
  // Several distinct intermediate heights mean it grew gradually rather than jumping.
  expect(new Set(heights.filter((height) => height < settled)).size).toBeGreaterThan(2);
  await expect(section).toHaveAttribute('open', '');

  // Collapsing keeps the section open until the animation ends; a second click reverses it.
  const midway = await section.evaluate(async (element) => {
    const summary = element.querySelector('summary');
    summary?.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const closing = 'closing' in (element as HTMLElement).dataset;
    summary?.click();
    return { closing, reopened: !('closing' in (element as HTMLElement).dataset) };
  });
  expect(midway).toEqual({ closing: true, reopened: true });
  await expect(section).not.toHaveAttribute('data-moving', '');
  await expect(section).toHaveAttribute('open', '');
  expect((await section.boundingBox())?.height).toBeCloseTo(settled, 0);

  await section.locator('summary').click();
  await expect(section).not.toHaveAttribute('open', '');
  await expect(section.locator('.recipe-link').first()).toBeHidden();
});

test('the sidebar sections expand and collapse from the keyboard', async ({ page }) => {
  await page.goto('/en/baking/lemon-loaf-cake');
  const drinks = page.locator('.sidegroup[data-section="drinks"]');
  await expect(drinks).not.toHaveAttribute('open', '');
  await drinks.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(drinks).toHaveAttribute('open', '');
  await expect(drinks.locator('.recipe-link')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(drinks).not.toHaveAttribute('open', '');
});

test('the catalogue can be used from the keyboard alone', async ({ page, browserName }) => {
  test.skip(
    browserName === 'webkit',
    'Playwright WebKit (like Safari by default) never moves Tab focus to links',
  );
  const tab = 'Tab';
  await page.goto('/en');
  await page.keyboard.press(tab);
  await expect(page.locator('.github')).toBeFocused();
  await page.keyboard.press(tab);
  await expect(page.locator('.langs a', { hasText: 'RU' })).toBeFocused();
  await page.keyboard.press(tab);
  await page.keyboard.press(tab);
  await expect(page.locator('.subtitle a')).toBeFocused();
  await page.keyboard.press(tab);
  const first = page.locator('.index .recipe-link').first();
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/en/baking/chocolate-biscuits');
  await expect(page.locator('.article h1')).toHaveText('Chocolate biscuits');
});

test('external links open in a new tab without access to this page', async ({ page }) => {
  await page.goto('/ru');
  for (const selector of ['.github', '.subtitle a']) {
    const link = page.locator(selector);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
  await expect(page.locator('.subtitle a')).toHaveText('Личная');
  await expect(page.locator('.subtitle a')).toHaveAttribute('href', 'https://paveldubov.io');
  await expect(page.locator('.github')).toHaveAttribute(
    'href',
    'https://github.com/dubov94/private-canteen',
  );
});
