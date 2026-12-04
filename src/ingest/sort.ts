// Deterministic ordering of sections and recipes by their localised titles.
// Comparison is case-insensitive and, with base strength, treats Russian е/ё alike.
// Ties fall back to the Russian source title, then to the ID, so the result never
// depends on input order or on the system locale.

import { SOURCE_LANGUAGE } from '../shared/languages.ts';

export interface SortKey {
  readonly title: string;
  readonly sourceTitle: string;
  readonly id: string;
}

export function sortByTitle<T>(
  items: readonly T[],
  locale: string,
  key: (item: T) => SortKey,
): T[] {
  const titles = new Intl.Collator(locale, { sensitivity: 'base' });
  const sourceTitles = new Intl.Collator(SOURCE_LANGUAGE.locale, { sensitivity: 'base' });
  const keyed = items.map((item) => ({ item, key: key(item) }));
  keyed.sort(
    (a, b) =>
      titles.compare(a.key.title, b.key.title) ||
      sourceTitles.compare(a.key.sourceTitle, b.key.sourceTitle) ||
      (a.key.id < b.key.id ? -1 : a.key.id > b.key.id ? 1 : 0),
  );
  return keyed.map(({ item }) => item);
}
