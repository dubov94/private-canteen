import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idOverridesSchema, nameRecipes, resolveIds } from '../src/ingest/ids.ts';
import { parseSection } from '../src/ingest/markdown.ts';
import type { CallModel, ModelRequest } from '../src/ingest/model.ts';
import { identityChanges } from '../src/shared/ids.ts';
import type { Cookbook } from '../src/shared/schema.ts';
import { sectionMarkdown } from './ingest-fixtures.ts';

const section = (id: string, titles: string[]) =>
  parseSection(
    `${id}.md`,
    sectionMarkdown(
      'Раздел',
      titles.map((title) => ({ title })),
    ),
  );

const previous = (ids: Record<string, string>): Cookbook => [
  {
    title: 'Раздел',
    recipes: Object.entries(ids).map(([title, id]) => ({
      id,
      title,
      servings: '4',
      duration: '30 минут',
      ingredients: ['Мука — 200 г'],
      steps: ['Смешайте.'],
      storage: 'Храните до 2 дней.',
    })),
  },
];

test('IDs come from overrides, then the baseline; the rest are unnamed', () => {
  const { ids, unnamed } = resolveIds(
    [section('soups', ['Борщ', 'Щи', 'Уха']), section('meat', ['Борщ'])],
    { soups: { Борщ: 'from-override' } },
    previous({ Борщ: '/soups/old', Щи: '/soups/shchi' }),
  );
  assert.deepEqual(Object.fromEntries(ids.get('soups') ?? []), {
    Борщ: '/soups/from-override',
    Щи: '/soups/shchi',
  });
  // Baseline IDs match by section and exact title only.
  assert.deepEqual(unnamed, [
    { section: 'soups', title: 'Уха' },
    { section: 'meat', title: 'Борщ' },
  ]);
});

test('collisions and duplicate titles are errors', () => {
  assert.throws(
    () =>
      resolveIds([section('a', ['Один', 'Два'])], { a: { Один: 'same', Два: 'same' } }, undefined),
    /\/a\/same is claimed by "Один" and "Два"/,
  );
  assert.throws(
    () => resolveIds([section('a', ['Один', 'Один'])], {}, undefined),
    /a\.md "Один" appears twice/,
  );
});

test('overrides that match nothing are reported', () => {
  const { unusedOverrides } = resolveIds(
    [section('a', ['Один'])],
    { a: { Один: 'one', 'Старое название': 'old' }, gone: { Х: 'x' } },
    undefined,
  );
  assert.deepEqual(unusedOverrides, ['a: "Старое название"', 'gone: "Х"']);
});

test('overrides must use slugs', () => {
  assert.equal(idOverridesSchema.safeParse({ a: { Один: 'One Dish' } }).success, false);
  assert.equal(idOverridesSchema.safeParse({ 'A B': { Один: 'one' } }).success, false);
  assert.equal(idOverridesSchema.safeParse({ a: { Один: 'one-dish' } }).success, true);
});

function namer(slugs: string[]) {
  const requests: ModelRequest<unknown>[] = [];
  const callModel: CallModel = async <T>(request: ModelRequest<T>) => {
    requests.push(request as ModelRequest<unknown>);
    return { value: { slugs } as T, usage: { inputTokens: 10, outputTokens: 5 } };
  };
  return { callModel, requests };
}

const MODEL = { model: 'm', effort: 'high' } as const;

test('new recipes are named in one request that knows every reserved slug', async () => {
  const { callModel, requests } = namer(['two', 'three']);
  const usage = {};
  const named = await nameRecipes(
    [
      { section: 'a', title: 'Два' },
      { section: 'a', title: 'Три' },
    ],
    new Set(['/a/one', '/a/gone', '/b/other']),
    callModel,
    MODEL,
    usage,
  );
  assert.deepEqual(named, { a: { Два: 'two', Три: 'three' } });
  assert.equal(requests.length, 1);
  assert.match(requests[0]?.prompt ?? '', /"a": \[\s*"one",\s*"gone"\s*\]/);
  assert.deepEqual(usage, { m: { inputTokens: 10, outputTokens: 5 } });
});

test('a generated slug never reuses a reserved ID, and unusable names stop the run', async () => {
  const recipes = [{ section: 'a', title: 'Два' }];
  // `/a/gone` belongs to a baseline recipe that is disappearing from the source.
  const reserved = new Set(['/a/one', '/a/gone']);
  for (const slugs of [['one'], ['gone'], ['Two Words'], [], ['two', 'extra']]) {
    await assert.rejects(
      nameRecipes(recipes, reserved, namer(slugs).callModel, MODEL, {}),
      /cannot be used[\s\S]*overrides file:\s+a\.md "Два"/,
      JSON.stringify(slugs),
    );
  }
  await assert.rejects(
    nameRecipes(
      [...recipes, { section: 'a', title: 'Три' }],
      reserved,
      namer(['same', 'same']).callModel,
      MODEL,
      {},
    ),
    /\/a\/same is already taken/,
  );
});

test('identity changes are found per ID, not only as set differences', () => {
  const before = previous({ Один: '/a/one', Два: '/a/two' });
  const after = previous({ 'Один новый': '/a/one', Три: '/a/three' });
  assert.deepEqual(identityChanges(before, after), {
    added: [{ id: '/a/three', title: 'Три' }],
    removed: [{ id: '/a/two', title: 'Два' }],
    retitled: [{ id: '/a/one', from: 'Один', to: 'Один новый' }],
  });
  assert.deepEqual(identityChanges(undefined, after).added.length, 2);
});
