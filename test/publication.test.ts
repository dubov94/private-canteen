import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeOutput } from '../src/ingest/output.ts';
import { directoryStore } from '../src/publication/directory.ts';
import {
  baseOf,
  MANIFEST_FILE,
  newPublicationId,
  publish,
  readBaseline,
  readPointer,
  readPublication,
} from '../src/publication/publication.ts';
import { readRelease } from '../src/publication/release.ts';
import { ABSENT, type ObjectStore } from '../src/publication/store.ts';
import { POINTER_FILE, publicationPath } from '../src/shared/publication.ts';
import { type Cookbook, cookbookSchema } from '../src/shared/schema.ts';
import {
  currentFile,
  FIXTURE_CONTENT_DIR,
  publish as publishFiles,
  temporaryContent,
} from './helpers.ts';
import { memoryStore } from './memory-store.ts';

const fixture = (code: string) =>
  new Uint8Array(readFileSync(currentFile(FIXTURE_CONTENT_DIR, code)));
const FILES = new Map([
  ['recipes_ru.json', fixture('ru')],
  ['recipes_en.json', fixture('en')],
]);
const LANGUAGES = ['ru', 'en'];
const prefix = (id: string) => publicationPath(id, '');

/** Publishes against whatever is current, as a caller that has just read it would. */
async function publishNow(store: ObjectStore, id: string) {
  return publish(store, id, FILES, LANGUAGES, baseOf(await readPointer(store)));
}

async function published(store = memoryStore()) {
  const first = newPublicationId();
  await publishNow(store.store, first);
  return { ...store, first };
}

const staged = (names: () => string[], id: string) =>
  names().some((name) => name.startsWith(prefix(id)));

test('an initial publication is staged in full, then made current', async () => {
  const { store, names } = memoryStore();
  const id = newPublicationId();
  assert.deepEqual(await publishNow(store, id), { publication: id });
  assert.deepEqual(names(), [
    POINTER_FILE,
    `${prefix(id)}recipes_en.json`,
    `${prefix(id)}recipes_ru.json`,
  ]);
  const current = await readPublication(store);
  assert.deepEqual(current?.pointer, { publication: id, languages: LANGUAGES });
  assert.deepEqual(current?.files, FILES);
});

test('a new publication replaces the current one and removes only that one', async () => {
  const { store, names, first } = await published();
  // Another run's unfinished staging must survive.
  const other = newPublicationId();
  await store.write(`${prefix(other)}recipes_ru.json`, fixture('ru'), ABSENT);
  const second = newPublicationId();
  assert.deepEqual(await publishNow(store, second), { publication: second, replaced: first });
  assert.equal((await readPointer(store))?.pointer.publication, second);
  assert.ok(!staged(names, first));
  assert.ok(staged(names, other));
});

test('a publication based on a pointer that has since changed is refused', async () => {
  const { store, names, first } = await published();
  // The loser read (and checked) the current publication; then the winner activated.
  const base = baseOf(await readPointer(store));
  const winner = newPublicationId();
  await publishNow(store, winner);
  const loser = newPublicationId();
  await assert.rejects(
    publish(store, loser, FILES, LANGUAGES, base),
    /another publication became current since it was read; nothing was changed/,
  );
  assert.equal((await readPointer(store))?.pointer.publication, winner);
  assert.ok(!staged(names, loser));
  assert.ok(!staged(names, first));
  assert.equal((await readPublication(store))?.files.size, 2);
});

test('a failed or corrupted upload leaves the current publication and removes its staging', async () => {
  for (const fault of ['write', 'corrupt'] as const) {
    const { store, names, hooks, first } = await published();
    const before = names();
    const id = newPublicationId();
    if (fault === 'write') {
      hooks.beforeWrite = (name) => {
        if (name.endsWith('recipes_en.json')) throw new Error('connection reset');
      };
    } else {
      // The stored bytes differ from what was sent.
      const original = store.read.bind(store);
      store.read = async (name) => {
        const object = await original(name);
        return name.startsWith(prefix(id)) && object
          ? { ...object, bytes: new Uint8Array([...object.bytes, 32]) }
          : object;
      };
    }
    await assert.rejects(
      publishNow(store, id),
      fault === 'write' ? /connection reset/ : /did not upload intact/,
    );
    assert.deepEqual(names(), before, fault);
    assert.equal((await readPointer(store))?.pointer.publication, first);
  }
});

test('an activation with a lost response succeeds if the pointer names it', async () => {
  const { store, hooks, first } = await published();
  const id = newPublicationId();
  hooks.afterWrite = (name) => {
    if (name === POINTER_FILE) throw new Error('response lost');
  };
  assert.deepEqual(await publishNow(store, id), { publication: id, replaced: first });
});

test('a retried activation that fails its precondition after succeeding still succeeds', async () => {
  const { store, names, first } = await published();
  // The client sends the conditional write twice; the first attempt took effect.
  const write = store.write.bind(store);
  store.write = async (name, bytes, ifGeneration) => {
    if (name !== POINTER_FILE) return write(name, bytes, ifGeneration);
    await write(name, bytes, ifGeneration);
    return write(name, bytes, ifGeneration);
  };
  const id = newPublicationId();
  assert.deepEqual(await publishNow(store, id), { publication: id, replaced: first });
  assert.equal((await readPublication(store))?.pointer.publication, id);
  assert.ok(staged(names, id));
});

test('an activation with an unknown outcome keeps its staging and the current publication', async () => {
  for (const fault of ['write fails', 'pointer unreadable'] as const) {
    const { store, names, hooks, first } = await published();
    const id = newPublicationId();
    // The write may still take effect later, so its staging must survive.
    hooks.beforeWrite = (name) => {
      if (name === POINTER_FILE) throw new Error('unavailable');
    };
    if (fault === 'pointer unreadable') {
      hooks.beforeRead = (name) => {
        if (name === POINTER_FILE && staged(names, id)) throw new Error('still unavailable');
      };
    }
    await assert.rejects(publishNow(store, id), /outcome is unknown\. \S+ was kept/);
    assert.ok(staged(names, id), fault);
    assert.ok(staged(names, first), fault);
  }

  // A failed precondition that cannot be confirmed keeps the staging too.
  const { store, names, hooks } = await published();
  const base = baseOf(await readPointer(store));
  await publishNow(store, newPublicationId());
  const id = newPublicationId();
  hooks.beforeRead = (name) => {
    if (name === POINTER_FILE && staged(names, id)) throw new Error('unavailable');
  };
  await assert.rejects(
    publish(store, id, FILES, LANGUAGES, base),
    /could not be confirmed\. \S+ was kept/,
  );
  assert.ok(staged(names, id));
});

test('a publication ID that already exists is never removed', async () => {
  const { store, names, first } = await published();
  // Another publication with the same ID and different files.
  const id = newPublicationId();
  const theirs = new Map([['recipes_ru.json', fixture('en')]]);
  await store.write(publicationPath(id, 'recipes_ru.json'), fixture('en'), ABSENT);
  await assert.rejects(publishNow(store, id), /already exists; nothing was changed/);
  assert.deepEqual(
    (await store.read(publicationPath(id, 'recipes_ru.json')))?.bytes,
    theirs.get('recipes_ru.json'),
  );
  assert.equal((await readPointer(store))?.pointer.publication, first);

  // Identical files (a retried upload) are accepted, but then nothing staged is ever
  // removed, since it cannot be told apart from someone else's.
  const retried = newPublicationId();
  await store.write(publicationPath(retried, 'recipes_ru.json'), fixture('ru'), ABSENT);
  const base = baseOf(await readPointer(store));
  await publishNow(store, newPublicationId());
  await assert.rejects(publish(store, retried, FILES, LANGUAGES, base), /another publication/);
  assert.ok(staged(names, retried));
});

test('a failure to remove the replaced publication is reported, not fatal', async () => {
  const { store, hooks, first } = await published();
  hooks.beforeRemove = () => {
    throw new Error('permission denied');
  };
  const id = newPublicationId();
  assert.deepEqual(await publishNow(store, id), {
    publication: id,
    replaced: first,
    leftover: prefix(first),
  });
});

test('a reader that loses a replaced publication reads the new one', async () => {
  const { store, hooks } = await published();
  const next = newPublicationId();
  // Between the reader's pointer read and its file reads, a publisher replaces it.
  hooks.beforeRead = async (name) => {
    if (name === POINTER_FILE || hooks.beforeRead === undefined) return;
    hooks.beforeRead = undefined;
    await publishNow(store, next);
  };
  const current = await readPublication(store);
  assert.equal(current?.pointer.publication, next);
  assert.deepEqual(current?.files, FILES);
});

test('the directory store writes only under its preconditions and safe names', async (t) => {
  const store = directoryStore(temporaryContent(t, { withFixtures: false }));
  const bytes = new TextEncoder().encode('{}');
  const generation = await store.write('a/b.json', bytes, ABSENT);
  assert.ok(generation);
  assert.equal(await store.write('a/b.json', bytes, ABSENT), undefined);
  assert.equal(await store.write('a/b.json', bytes, 'stale'), undefined);
  assert.ok(await store.write('a/b.json', bytes, generation));
  await assert.rejects(store.read('../escape.json'), /Invalid object name/);
  await assert.rejects(store.write('a/../../x', bytes, ABSENT), /Invalid object name/);
});

test('the baseline distinguishes no configuration, nothing published and unreadable', async (t) => {
  assert.match((await readBaseline(undefined, 'ru')).note, /No published baseline configured/);
  const dir = temporaryContent(t, { withFixtures: false });
  const empty = await readBaseline(dir, 'ru');
  assert.equal(empty.cookbook, undefined);
  assert.match(empty.note, /Nothing is published in .* yet: this will be the initial publication/);
  const present = await readBaseline(FIXTURE_CONTENT_DIR, 'ru');
  assert.deepEqual(
    present.cookbook,
    cookbookSchema.parse(JSON.parse(new TextDecoder().decode(fixture('ru')))),
  );
  await assert.rejects(readBaseline(join(dir, 'missing'), 'ru'), /cannot be read/);
  writeFileSync(join(dir, POINTER_FILE), '{');
  await assert.rejects(readBaseline(dir, 'ru'), /cannot be read/);
  // A publication without the source language cannot serve as the baseline either.
  publishFiles(dir, { en: new TextDecoder().decode(fixture('en')) });
  await assert.rejects(
    readBaseline(dir, 'ru'),
    (error: Error) =>
      /cannot be read/.test(error.message) && /has no ru edition/.test(String(error.cause)),
  );
});

async function localOutput(dir: string, books?: ReadonlyMap<string, Cookbook>) {
  const parse = (code: string) =>
    cookbookSchema.parse(JSON.parse(new TextDecoder().decode(fixture(code))));
  const { manifest } = await writeOutput(
    dir,
    books ??
      new Map([
        ['ru', parse('ru')],
        ['en', parse('en')],
      ]),
    { createdAt: '2026-01-01T00:00:00.000Z', archive: 'archive', settings: {} },
  );
  return manifest;
}

test('a release is validated local output, checked against its manifest', async (t) => {
  const dir = temporaryContent(t, { withFixtures: false });
  const manifest = await localOutput(dir);
  const release = await readRelease(directoryStore(dir), 'ru');
  assert.equal(release.publication, manifest.publication);
  assert.deepEqual([...release.files.keys()], ['recipes_ru.json', 'recipes_en.json']);
  assert.ok(!release.files.has(MANIFEST_FILE));

  // A file changed after validation no longer matches the manifest.
  const en = join(dir, publicationPath(manifest.publication, 'recipes_en.json'));
  writeFileSync(en, `${readFileSync(en, 'utf8')} `);
  await assert.rejects(
    readRelease(directoryStore(dir), 'ru'),
    /recipes_en\.json does not match its manifest/,
  );
  // Nothing validated yet.
  const none = join(dir, 'none');
  mkdirSync(none);
  await assert.rejects(readRelease(directoryStore(none), 'ru'), /has no validated output/);
});

test('a release whose editions disagree is rejected even with a matching manifest', async (t) => {
  const dir = temporaryContent(t, { withFixtures: false });
  const parse = (code: string) =>
    cookbookSchema.parse(JSON.parse(new TextDecoder().decode(fixture(code))));
  const en = parse('en');
  en[0]?.recipes[0]?.steps.pop();
  await localOutput(
    dir,
    new Map([
      ['ru', parse('ru')],
      ['en', en],
    ]),
  );
  await assert.rejects(readRelease(directoryStore(dir), 'ru'), /has a different structure/);
});

test('the publish command publishes validated output and guards published IDs', async (t) => {
  const dir = temporaryContent(t, { withFixtures: false });
  const output = join(dir, 'output');
  const bucket = join(dir, 'bucket');
  mkdirSync(bucket);
  await localOutput(output);
  const cli = join(import.meta.dirname, '..', 'src', 'publication', 'cli.ts');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [cli, '--from', 'output', '--to', 'bucket', ...args], {
      cwd: dir,
      encoding: 'utf8',
    });

  const initial = run();
  assert.equal(initial.status, 0, initial.stderr);
  assert.match(initial.stdout, /this is the initial publication[\s\S]*Published \S+ to /);
  const first = await readPublication(directoryStore(bucket));
  assert.deepEqual([...(first?.files.keys() ?? [])], ['recipes_ru.json', 'recipes_en.json']);

  // New output without one recipe, in every language.
  const parse = (code: string) =>
    cookbookSchema.parse(JSON.parse(new TextDecoder().decode(fixture(code))));
  const books = new Map(['ru', 'en'].map((code) => [code, parse(code)]));
  const removed = books.get('ru')?.[0]?.recipes[0]?.id;
  for (const book of books.values()) {
    const section = book.find((s) => s.recipes.some((r) => r.id === removed));
    if (section) section.recipes = section.recipes.filter((r) => r.id !== removed);
  }
  await localOutput(output, books);

  const refused = run();
  assert.equal(refused.status, 1);
  assert.match(
    refused.stderr,
    new RegExp(`${removed} \\("[^"]+"\\) would disappear[\\s\\S]*nothing was published`),
  );
  assert.equal(
    (await readPointer(directoryStore(bucket)))?.pointer.publication,
    first?.pointer.publication,
  );

  const accepted = run('--accept-id-changes');
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, new RegExp(`Replaced ${first?.pointer.publication}`));
});
