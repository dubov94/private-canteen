import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type SortKey, sortByTitle } from '../src/ingest/sort.ts';

const byTitle = (titles: string[], locale: string) =>
  sortByTitle(titles, locale, (title) => ({ title, sourceTitle: title, id: title }));

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

test('treats Russian е and ё alike instead of sorting by code point', () => {
  assert.deepEqual(byTitle(['Ель', 'Ёлка', 'Ежевика'], 'ru'), ['Ежевика', 'Ёлка', 'Ель']);
  assert.deepEqual(byTitle(['ящик', 'ёж', 'еда'], 'ru'), ['еда', 'ёж', 'ящик']);
});

test('keeps и and й as distinct Russian letters', () => {
  assert.deepEqual(byTitle(['йод', 'ива'], 'ru'), ['ива', 'йод']);
  assert.deepEqual(byTitle(['йа', 'иб'], 'ru'), ['иб', 'йа']);
});

test('ignores case', () => {
  assert.deepEqual(byTitle(['cherry', 'Banana', 'apple'], 'en-GB'), ['apple', 'Banana', 'cherry']);
});

test('uses the given locale rather than the system default', () => {
  assert.deepEqual(byTitle(['zebra', 'äpple'], 'sv'), ['zebra', 'äpple']);
  assert.deepEqual(byTitle(['zebra', 'äpple'], 'de'), ['äpple', 'zebra']);
});

test('breaks ties by source title, then by ID', () => {
  const items: SortKey[] = [
    { title: 'Salad', sourceTitle: 'Салат Б', id: '/a/x' },
    { title: 'salad', sourceTitle: 'Салат А', id: '/a/z' },
    { title: 'Salad', sourceTitle: 'Салат А', id: '/a/y' },
  ];
  assert.deepEqual(
    sortByTitle(items, 'en-GB', (item) => item).map((item) => item.id),
    ['/a/y', '/a/z', '/a/x'],
  );
});

test('does not depend on input order', () => {
  const items: SortKey[] = [
    { title: 'Ёлка', sourceTitle: 'Ёлка', id: '/a/c' },
    { title: 'Елка', sourceTitle: 'Елка', id: '/a/b' },
    { title: 'елка', sourceTitle: 'Елка', id: '/a/a' },
    { title: 'Ежевика', sourceTitle: 'Ежевика', id: '/a/d' },
  ];
  const expected = sortByTitle(items, 'ru', (item) => item).map((item) => item.id);
  for (const order of permutations(items)) {
    assert.deepEqual(
      sortByTitle(order, 'ru', (item) => item).map((item) => item.id),
      expected,
    );
  }
  assert.equal(expected[0], '/a/d');
});
