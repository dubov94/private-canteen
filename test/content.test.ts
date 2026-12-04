import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { directoryStore } from '../src/publication/directory.ts';
import {
  buildSnapshot,
  type ContentSource,
  ContentStore,
  storeSource,
} from '../src/server/content.ts';
import { POINTER_FILE } from '../src/shared/publication.ts';
import { currentFile, FIXTURE_CONTENT_DIR, publish, temporaryContent } from './helpers.ts';

const fixtureFiles = () =>
  new Map(
    ['ru', 'en'].map((code) => [
      code,
      readFileSync(currentFile(FIXTURE_CONTENT_DIR, code)) as Uint8Array,
    ]),
  );

const bytes = (text: string) => new TextEncoder().encode(text);

test('a snapshot indexes every published language', () => {
  const snapshot = buildSnapshot('v1', fixtureFiles());
  assert.deepEqual(
    snapshot.languages.map((language) => language.code),
    ['ru', 'en'],
  );
  assert.equal(snapshot.languagesJson.body.toString(), '["ru","en"]');
  const ru = snapshot.editions.get('ru');
  assert.ok(ru);
  assert.deepEqual(ru.json.body, Buffer.from(fixtureFiles().get('ru') ?? []));
  assert.match(ru.json.etag, /^"[A-Za-z0-9_-]{43}"$/);
  assert.equal(ru.cookbook[0]?.title, 'Выпечка');
});

test('a snapshot requires the source language', () => {
  const files = fixtureFiles();
  files.delete('ru');
  assert.throws(() => buildSnapshot('v1', files), /recipes_ru\.json is not published/);
});

test('a snapshot rejects invalid files without quoting their content', () => {
  const cases: [string, Uint8Array, RegExp][] = [
    [
      'broken JSON',
      bytes('[{"title": "Секретный рецепт", '),
      /recipes_en\.json is not valid UTF-8 JSON/,
    ],
    [
      'invalid UTF-8',
      new Uint8Array([0x5b, 0xff, 0x5d]),
      /recipes_en\.json is not valid UTF-8 JSON/,
    ],
    [
      'schema violation',
      bytes('[{"title": "Секретный рецепт", "recipes": []}]'),
      /does not match the schema/,
    ],
  ];
  for (const [name, content, message] of cases) {
    const files = fixtureFiles();
    files.set('en', content);
    assert.throws(
      () => buildSnapshot('v1', files),
      (error: Error) => message.test(error.message) && !error.message.includes('Секретный'),
      name,
    );
  }
});

test('the store source reads the publication named by the pointer', async (t) => {
  const dir = temporaryContent(t);
  const source = storeSource(directoryStore(dir));
  const first = await source.version();
  const loaded = await source.load();
  assert.equal(loaded.version, first);
  assert.deepEqual([...loaded.files.keys()], ['ru', 'en']);
  assert.equal(await source.version(), first);
  // A new publication is a new version, with exactly its own languages.
  const id = publish(dir, { ru: readFileSync(currentFile(dir, 'ru')) });
  assert.equal(await source.version(), id);
  assert.deepEqual(await source.load(), {
    version: id,
    files: new Map([['ru', new Uint8Array(readFileSync(currentFile(dir, 'ru')))]]),
  });
});

test('an existing store without a pointer is empty; a missing store is an error', async (t) => {
  const empty = storeSource(directoryStore(temporaryContent(t, { withFixtures: false })));
  assert.equal(await empty.version(), '');
  assert.equal((await empty.load()).files.size, 0);
  const missing = storeSource(directoryStore(join(FIXTURE_CONTENT_DIR, 'missing')));
  await assert.rejects(missing.version(), /does not exist/);
});

test('an invalid pointer or a publication that stays missing is rejected', async (t) => {
  const dir = temporaryContent(t);
  writeFileSync(join(dir, POINTER_FILE), '{"publication": "../../etc", "languages": ["ru"]}');
  await assert.rejects(
    storeSource(directoryStore(dir)).load(),
    /current\.json does not match the schema/,
  );
  writeFileSync(
    join(dir, POINTER_FILE),
    JSON.stringify({ publication: '20990101T000000Z-00000000', languages: ['ru'] }),
  );
  await assert.rejects(storeSource(directoryStore(dir)).load(), /is incomplete/);
});

test('editions that do not match the source language are rejected as a whole', () => {
  const en = JSON.parse(readFileSync(currentFile(FIXTURE_CONTENT_DIR, 'en'), 'utf8'));
  const cases: [string, (book: { recipes: { ingredients: string[] }[] }[]) => void, RegExp][] = [
    ['a missing recipe', (book) => book[0]?.recipes.pop(), /is missing/],
    [
      'a shorter ingredient list',
      (book) => book[0]?.recipes[0]?.ingredients.pop(),
      /has a different structure/,
    ],
  ];
  for (const [name, change, message] of cases) {
    const book = structuredClone(en);
    change(book);
    const files = fixtureFiles();
    files.set('en', bytes(JSON.stringify(book)));
    assert.throws(() => buildSnapshot('v1', files), message, name);
  }
});

test('the content version is shared by all languages and follows the bytes', () => {
  const one = buildSnapshot('v1', fixtureFiles());
  assert.match(one.contentVersion, /^[A-Za-z0-9_-]{16}$/);
  // The same bytes give the same version, whatever the internal publication ID.
  assert.equal(buildSnapshot('v2', fixtureFiles()).contentVersion, one.contentVersion);
  const files = fixtureFiles();
  files.set('en', bytes(`${new TextDecoder().decode(files.get('en'))} `));
  assert.notEqual(buildSnapshot('v3', files).contentVersion, one.contentVersion);
});

function fakeSource() {
  const state = { version: 'v1', files: fixtureFiles(), offline: false, versions: 0, loads: 0 };
  const source: ContentSource = {
    async version() {
      state.versions++;
      if (state.offline) throw new Error('offline');
      return state.version;
    },
    async load() {
      state.loads++;
      return { version: state.version, files: state.files };
    },
  };
  return { state, source };
}

function store(source: ContentSource, clock = { now: 0 }, waitMs = 2_000) {
  const errors: unknown[] = [];
  const instance = new ContentStore(source, {
    refreshMs: 60_000,
    waitMs,
    now: () => clock.now,
    onError: (error) => errors.push(error),
  });
  return { store: instance, errors, clock };
}

test('concurrent requests share one load', async () => {
  const { state, source } = fakeSource();
  const { store: content } = store(source);
  const snapshots = await Promise.all(Array.from({ length: 5 }, () => content.current()));
  assert.equal(state.versions, 1);
  assert.equal(state.loads, 1);
  assert.ok(snapshots.every((snapshot) => snapshot && snapshot === snapshots[0]));
});

test('content is re-checked within the request after the interval, reloaded only when changed', async () => {
  const { state, source } = fakeSource();
  const { store: content, clock } = store(source);
  const first = await content.current();
  clock.now = 59_999;
  await content.current();
  assert.equal(state.versions, 1);
  clock.now = 60_000;
  assert.equal(await content.current(), first);
  // The check finished before the request was answered, not after.
  assert.deepEqual([state.versions, state.loads], [2, 1]);
  state.version = 'v2';
  state.files.set('en', readFileSync(currentFile(FIXTURE_CONTENT_DIR, 'ru')));
  clock.now = 120_000;
  // The request that notices the interval already gets the new snapshot.
  const second = await content.current();
  assert.notEqual(second, first);
  assert.equal(second?.version, 'v2');
});

test('a slow check delays responses only up to the bound and is shared', async () => {
  const { state, source } = fakeSource();
  const { store: content, clock } = store(source, { now: 0 }, 20);
  const first = await content.current();
  let release = () => {};
  source.version = () =>
    new Promise((resolve) => {
      release = () => resolve('v2');
    });
  clock.now = 60_000;
  const started = performance.now();
  const answers = await Promise.all([content.current(), content.current()]);
  assert.ok(performance.now() - started < 1_000);
  assert.ok(answers.every((snapshot) => snapshot === first));
  state.version = 'v2';
  release();
  // A later request waits for the same check rather than starting another.
  const next = await content.current();
  assert.equal(next?.version, 'v2');
  assert.equal(state.loads, 2);
});

test('a failed refresh keeps serving the previous snapshot until the next interval', async () => {
  const { state, source } = fakeSource();
  const { store: content, errors, clock } = store(source);
  const first = await content.current();
  state.version = 'v2';
  state.files.set('ru', bytes('not json'));
  clock.now = 60_000;
  assert.equal(await content.current(), first);
  state.offline = true;
  clock.now = 120_000;
  assert.equal(await content.current(), first);
  assert.equal(errors.length, 2);
  clock.now = 150_000;
  await content.current();
  assert.equal(state.versions, 3);
});

test('without a snapshot every request retries', async () => {
  const { state, source } = fakeSource();
  state.offline = true;
  const { store: content, errors } = store(source);
  assert.equal(await content.current(), undefined);
  state.offline = false;
  assert.equal((await content.current())?.version, 'v1');
  assert.equal(errors.length, 1);
});
