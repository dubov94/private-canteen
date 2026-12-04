import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ArchiveLimits, readArchive } from '../src/ingest/archive.ts';
import { MAIN_SENTINEL, sectionMarkdown } from './ingest-fixtures.ts';
import { zip } from './zip.ts';

const section = sectionMarkdown('Раздел', [{ title: 'Блюдо' }]);
const small: ArchiveLimits = {
  archiveBytes: 20_000,
  totalBytes: 5_000,
  entryBytes: 2_000,
  entries: 6,
};

test('sections are read from the root or from a single wrapper directory of any name', async () => {
  for (const prefix of ['', 'recipes/', 'Мои рецепты 2026/']) {
    const archive = await readArchive(
      zip([
        ...(prefix ? [{ name: prefix }] : []),
        { name: `${prefix}fish.md`, data: section },
        { name: `${prefix}soups.md`, data: section, stored: true },
      ]),
    );
    assert.deepEqual([...archive.sections.keys()], ['fish.md', 'soups.md'], prefix);
    assert.equal(archive.sections.get('fish.md'), section);
  }
});

test('main.md is excluded without being read, whatever its case', async () => {
  for (const name of ['main.md', 'MAIN.md', 'recipes/Main.md']) {
    const prefix = name.includes('/') ? 'recipes/' : '';
    // Invalid UTF-8 and a sentinel: reading it at all would fail or leak.
    const content = Buffer.concat([Buffer.from(MAIN_SENTINEL), Buffer.from([0xff, 0xfe])]);
    const archive = await readArchive(
      zip([
        { name, data: content },
        { name: `${prefix}fish.md`, data: section },
      ]),
    );
    assert.deepEqual([...archive.sections.keys()], ['fish.md'], name);
    assert.ok(!JSON.stringify([...archive.sections, ...archive.ignored]).includes(MAIN_SENTINEL));
    assert.ok(!archive.ignored.some((entry) => /main\.md/i.test(entry)));
  }
});

test('system files, nested directories and other files are not sections', async () => {
  const archive = await readArchive(
    zip([
      { name: 'recipes/fish.md', data: section },
      { name: 'recipes/.DS_Store', data: 'x' },
      { name: '__MACOSX/recipes/._fish.md', data: 'x' },
      { name: 'recipes/notes.txt', data: 'x' },
      { name: 'recipes/drafts/soups.md', data: section },
    ]),
  );
  assert.deepEqual([...archive.sections.keys()], ['fish.md']);
  assert.deepEqual(archive.ignored, ['recipes/notes.txt', 'recipes/drafts/soups.md']);
});

test('unsafe or malformed archives are rejected', async () => {
  const cases: [string, Buffer, RegExp][] = [
    [
      'parent path',
      zip([{ name: '../fish.md', data: section }]),
      /cannot be read|invalid relative path/,
    ],
    ['absolute path', zip([{ name: '/fish.md', data: section }]), /cannot be read|absolute path/],
    [
      'backslash',
      zip([{ name: 'recipes\\fish.md', data: section }]),
      /cannot be read|invalid characters/,
    ],
    [
      'duplicate',
      zip([
        { name: 'fish.md', data: section },
        { name: 'fish.md', data: section },
      ]),
      /Duplicate entry/,
    ],
    ['encrypted', zip([{ name: 'fish.md', data: section, encrypted: true }]), /Encrypted entry/],
    [
      'symbolic link',
      zip([{ name: 'fish.md', data: '/etc/passwd', symlink: true }]),
      /Symbolic link/,
    ],
    ['bad section name', zip([{ name: 'Fish Dishes.md', data: section }]), /lower-kebab-case/],
    [
      'invalid UTF-8',
      zip([{ name: 'fish.md', data: Buffer.from([0x23, 0xff]) }]),
      /not valid UTF-8/,
    ],
    [
      'no sections',
      zip([
        { name: 'main.md', data: section },
        { name: 'a.txt', data: 'x' },
      ]),
      /no section files/,
    ],
    ['not a zip', Buffer.from('plain text'), /cannot be read/],
  ];
  for (const [name, archive, message] of cases) {
    await assert.rejects(readArchive(archive), message, name);
  }
});

test('size and count limits are enforced before and during decompression', async () => {
  const cases: [string, Buffer, RegExp][] = [
    [
      'archive size',
      zip([{ name: 'fish.md', data: 'x'.repeat(30_000), stored: true }]),
      /archive is larger/,
    ],
    [
      'entry count',
      zip(Array.from({ length: 7 }, (_, i) => ({ name: `s${i}.md`, data: section }))),
      /more than 6 entries/,
    ],
    [
      'declared entry size',
      zip([{ name: 'fish.md', data: 'x'.repeat(3_000) }]),
      /larger than 2000 bytes/,
    ],
    [
      'declared total size',
      zip(['a', 'b', 'c'].map((n) => ({ name: `${n}.md`, data: 'x'.repeat(1_900) }))),
      /expands to more than 5000 bytes/,
    ],
    [
      'decompression bomb',
      zip([{ name: 'fish.md', data: '#'.repeat(1_000_000), declaredSize: 100 }]),
      /too many bytes|expands beyond/,
    ],
  ];
  for (const [name, archive, message] of cases) {
    await assert.rejects(readArchive(archive, small), message, name);
  }
});
