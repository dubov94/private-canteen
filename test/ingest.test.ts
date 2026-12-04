// The free source check and the command line. Full runs are tested in translate.test.ts.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { checkSource } from '../src/ingest/ingest.ts';
import { parseSection } from '../src/ingest/markdown.ts';
import type { Cookbook } from '../src/shared/schema.ts';
import { publish, temporaryContent } from './helpers.ts';
import { MAIN_SENTINEL, sectionMarkdown } from './ingest-fixtures.ts';
import { type ZipEntry, zip } from './zip.ts';

const SOUPS = sectionMarkdown('Супы', [
  { title: 'Щи' },
  { title: 'Борщ', equipment: 'кастрюля 5 л.' },
]);
// Sorting by code point would put Ё before every Е; Russian collation treats them alike.
const SALADS = sectionMarkdown('Салаты и закуски', [
  { title: 'Ёжики' },
  { title: 'Ежевичный салат' },
]);
const IDS = {
  soups: { Щи: 'shchi', Борщ: 'borscht' },
  salads: { Ёжики: 'yozhiki', 'Ежевичный салат': 'blackberry-salad' },
};

function workspace(t: TestContext, entries: ZipEntry[], ids: object = IDS) {
  const dir = temporaryContent(t, { withFixtures: false });
  const archive = join(dir, 'recipes.zip');
  writeFileSync(archive, zip(entries));
  mkdirSync(join(dir, '.ingestion'));
  const overridesFile = join(dir, '.ingestion', 'id-overrides.json');
  writeFileSync(overridesFile, JSON.stringify(ids));
  const check = (baseline?: Cookbook, acceptIdChanges = false) =>
    checkSource({ archive, baseline, overridesFile, acceptIdChanges });
  return { dir, archive, overridesFile, check };
}

const sources: ZipEntry[] = [
  { name: 'recipes/' },
  { name: 'recipes/soups.md', data: SOUPS },
  { name: 'recipes/salads.md', data: SALADS },
  { name: 'recipes/main.md', data: `# Оглавление\n\n${MAIN_SENTINEL}\n` },
];

test('the Russian cookbook is sorted, with IDs and without main.md', async (t) => {
  const { check } = workspace(t, sources);
  const { cookbook, changes } = await check();
  assert.deepEqual(
    cookbook.map((section) => [section.title, section.recipes.map((recipe) => recipe.id)]),
    [
      ['Салаты и закуски', ['/salads/blackberry-salad', '/salads/yozhiki']],
      ['Супы', ['/soups/borscht', '/soups/shchi']],
    ],
  );
  assert.equal(cookbook[1]?.recipes[0]?.equipment, 'кастрюля 5 л.');
  assert.ok(!('equipment' in (cookbook[1]?.recipes[1] ?? {})));
  assert.ok(!JSON.stringify(cookbook).includes(MAIN_SENTINEL));
  assert.deepEqual([changes.added.length, changes.removed, changes.retitled], [4, [], []]);
});

test('existing IDs come from the baseline, without overrides', async (t) => {
  const { check, overridesFile } = workspace(t, sources);
  const { cookbook: baseline } = await check();
  writeFileSync(overridesFile, '{}');
  const again = await check(baseline);
  assert.deepEqual(again.cookbook, baseline);
  assert.deepEqual(again.changes, { added: [], removed: [], retitled: [] });
});

test('the source check names nothing: new recipes need a full run or an override', async (t) => {
  const { check } = workspace(t, [
    ...sources,
    { name: 'recipes/drinks.md', data: sectionMarkdown('Напитки', [{ title: 'Морс' }]) },
  ]);
  await assert.rejects(check(), /1 new recipe\(s\) have no ID yet[\s\S]*drinks\.md "Морс"/);
});

test('a baseline ID that disappears or changes recipe needs to be accepted', async (t) => {
  const { archive, overridesFile, check } = workspace(t, sources);
  const { cookbook: baseline } = await check();
  writeFileSync(
    archive,
    zip([
      { name: 'soups.md', data: SOUPS.replace('### Щи', '### Щи с квашеной капустой') },
      { name: 'salads.md', data: SALADS },
    ]),
  );
  // An override for the new title that reuses the old ID is an explicit rename.
  const renamed = { soups: { 'Щи с квашеной капустой': 'shchi' } };
  writeFileSync(overridesFile, JSON.stringify(renamed));
  await assert.rejects(
    check(baseline),
    /\/soups\/shchi would move from "Щи" to "Щи с квашеной капустой"/,
  );
  const accepted = await check(baseline, true);
  assert.deepEqual(accepted.changes.retitled, [
    { id: '/soups/shchi', from: 'Щи', to: 'Щи с квашеной капустой' },
  ]);
  // A new ID for the new title leaves the old one to disappear.
  writeFileSync(
    overridesFile,
    JSON.stringify({ soups: { 'Щи с квашеной капустой': 'sour-shchi' } }),
  );
  await assert.rejects(check(baseline), /\/soups\/shchi \("Щи"\) would disappear/);
  assert.deepEqual((await check(baseline, true)).changes, {
    added: [{ id: '/soups/sour-shchi', title: 'Щи с квашеной капустой' }],
    removed: [{ id: '/soups/shchi', title: 'Щи' }],
    retitled: [],
  });
});

test('parse errors from every file are reported together', async (t) => {
  const broken = (text: string) => text.replace('**Инструкция:**', '**Шаги:**');
  const { check } = workspace(t, [
    { name: 'soups.md', data: broken(SOUPS) },
    { name: 'salads.md', data: broken(SALADS) },
  ]);
  await assert.rejects(check(), (error: Error) =>
    ['soups.md:', 'salads.md:'].every((file) => error.message.includes(file)),
  );
});

test('an invalid overrides file stops the check', async (t) => {
  const { check } = workspace(t, sources, { soups: { Щи: 'Not A Slug' } });
  await assert.rejects(check(), /id-overrides\.json is invalid/);
});

test('Windows line endings parse the same', () => {
  const unix = parseSection('soups.md', SOUPS);
  assert.deepEqual(parseSection('soups.md', SOUPS.replaceAll('\n', '\r\n')), unix);
});

// Only the free source check is run as a command: a translation run could use real
// credentials from the machine. Translation is tested with a mocked model instead.
test('the source-only command validates, reads a baseline store and writes nothing', async (t) => {
  const { dir, check, overridesFile } = workspace(t, sources);
  const cli = join(import.meta.dirname, '..', 'src', 'ingest', 'cli.ts');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  const usage = run();
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /Usage: npm run ingest/);

  const store = join(dir, 'published');
  publish(store, { ru: JSON.stringify((await check()).cookbook), en: '[]' });
  writeFileSync(overridesFile, '{}');
  const before = readdirSync(dir).sort();
  const done = run('recipes.zip', '--source-only', '--baseline', 'published');
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /Russian source: 2 sections, 4 recipes/);
  assert.match(done.stdout, /0 added, 0 removed, 0 retitled/);
  assert.match(done.stdout, /nothing was written/);
  assert.ok(!done.stdout.includes(MAIN_SENTINEL));
  assert.deepEqual(readdirSync(dir).sort(), before);
  assert.equal(existsSync(join(dir, 'output')), false);

  const missing = run('recipes.zip', '--source-only', '--baseline', 'nowhere');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /baseline in nowhere cannot be read[\s\S]*nowhere does not exist/);
});
