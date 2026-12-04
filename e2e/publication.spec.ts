// A new publication while a page is open, against a server of its own whose store the
// test can change. Data from different publications must never be mixed on one page.

import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentFile, FIXTURE_CONTENT_DIR, publish } from '../test/helpers.ts';
import { expect, isSameDocument, markDocument, test } from './fixtures.ts';

const PORT = 8789;
const ORIGIN = `http://127.0.0.1:${PORT}`;
let store: string;
let server: ChildProcess;

const fixture = (code: string) => readFileSync(currentFile(FIXTURE_CONTENT_DIR, code), 'utf8');
const version = async () =>
  (await fetch(`${ORIGIN}/en/recipes.json`)).headers.get('content-version');

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browserName }) => {
  test.skip(browserName !== 'chromium', 'One browser is enough for a server-side change');
  store = mkdtempSync(join(tmpdir(), 'canteen-live-'));
  publish(store, { ru: fixture('ru'), en: fixture('en') });
  // The main test server has built the assets already.
  server = spawn(process.execPath, ['src/server/main.ts', '--content', store], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await expect.poll(() => version().catch(() => null), { timeout: 15_000 }).toBeTruthy();
});

test.afterAll(() => {
  server?.kill();
  if (store) rmSync(store, { recursive: true, force: true });
});

test('a new publication during a session reaches the page as a whole', async ({ page }) => {
  await page.goto(`${ORIGIN}/en/soups/tomato-basil-soup`);
  await page.locator('[data-ingredient="0"]').check();
  await markDocument(page);
  const before = await version();

  // A new publication renames a recipe in both languages.
  const rename = (json: string, from: string, to: string) => json.replace(`"${from}"`, `"${to}"`);
  publish(store, {
    ru: rename(fixture('ru'), 'Куриный суп с лапшой', 'Куриный суп с домашней лапшой'),
    en: rename(fixture('en'), 'Chicken noodle soup', 'Chicken soup with home-made noodles'),
  });
  await expect.poll(version).not.toBe(before);

  // The other language's data is from the new publication, so the page is not rendered
  // in the browser from it: the server renders the destination from the new publication.
  await page.locator('.langs a', { hasText: 'RU' }).click();
  await expect(page).toHaveURL(`${ORIGIN}/ru/soups/tomato-basil-soup`);
  await expect(page.locator('.sidebar')).toContainText('Куриный суп с домашней лапшой');
  expect(await isSameDocument(page)).toBe(false);
  // Checks belonged to the previous publication.
  await expect(page.locator('[data-ingredient]:checked')).toHaveCount(0);

  // From here, navigation within the new publication is client-side again.
  await markDocument(page);
  await page.locator('.langs a', { hasText: 'EN' }).click();
  await expect(page.locator('.sidebar')).toContainText('Chicken soup with home-made noodles');
  expect(await isSameDocument(page)).toBe(true);
});
