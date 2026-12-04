// The invented fixtures double as local development content, so they must satisfy
// the same contract as published data: valid schema, identical IDs and section
// membership in every language, and the deterministic per-locale order.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sortByTitle } from '../src/ingest/sort.ts';
import { sectionId } from '../src/shared/ids.ts';
import { LANGUAGES, SOURCE_LANGUAGE } from '../src/shared/languages.ts';
import {
  type Cookbook,
  checkEditions,
  cookbookSchema,
  type Section,
} from '../src/shared/schema.ts';
import { readFixtureCookbook } from './helpers.ts';

const load = (code: string): Cookbook => cookbookSchema.parse(readFixtureCookbook(code));
const recipes = (book: Cookbook) => book.flatMap((section) => section.recipes);

const source = load(SOURCE_LANGUAGE.code);
const sourceTitles = new Map([
  ...source.map((section) => [sectionId(section), section.title] as const),
  ...recipes(source).map((recipe) => [recipe.id, recipe.title] as const),
]);

function sourceTitle(id: string): string {
  const title = sourceTitles.get(id);
  if (title === undefined) throw new Error(`No source title for ${id}`);
  return title;
}

for (const { code, locale } of LANGUAGES) {
  const book = load(code);

  test(`${code} fixture matches the source structure`, () => {
    checkEditions(source, new Map([[code, book]]));
  });

  test(`${code} fixture is sorted for ${locale}`, () => {
    const bySection = (section: Section) => {
      const id = sectionId(section);
      return { title: section.title, sourceTitle: sourceTitle(id), id };
    };
    assert.deepEqual(sortByTitle(book, locale, bySection), book);
    for (const section of book) {
      const sorted = sortByTitle(section.recipes, locale, (recipe) => ({
        title: recipe.title,
        sourceTitle: sourceTitle(recipe.id),
        id: recipe.id,
      }));
      assert.deepEqual(sorted, section.recipes);
    }
  });
}
