import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cookbookSchema } from '../src/shared/schema.ts';

function recipe(id: string): Record<string, unknown> {
  return {
    id,
    title: 'Тестовое блюдо',
    servings: '4',
    duration: '30–40 минут',
    ingredients: ['Мука — 200 г', 'Сахар — ¼ чайной ложки'],
    steps: ['Смешайте.', 'Подавайте.'],
    storage: 'Храните до 1 дня.',
  };
}

/** A valid cookbook plus direct handles on its parts, so tests can break one thing. */
function fixture() {
  const one: Record<string, unknown> = { ...recipe('/alpha/one'), equipment: 'венчик.' };
  const two = recipe('/alpha/two');
  const three = recipe('/beta/three');
  const alpha: Record<string, unknown> = { title: 'Раздел', recipes: [one, two] };
  const beta: Record<string, unknown> = { title: 'Другой раздел', recipes: [three] };
  return { book: [alpha, beta], alpha, beta, one, two, three };
}

function issues(value: unknown): string[] {
  const result = cookbookSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

test('accepts a valid cookbook with optional equipment', () => {
  const [alpha] = cookbookSchema.parse(fixture().book);
  assert.equal(alpha?.recipes[0]?.equipment, 'венчик.');
  assert.ok(alpha?.recipes[1] && !('equipment' in alpha.recipes[1]));
});

test('requires a bare array of sections', () => {
  const { book } = fixture();
  assert.notDeepEqual(issues({ sections: book }), []);
  assert.notDeepEqual(issues({ ru: book }), []);
  assert.notDeepEqual(issues([]), []);
});

test('rejects unknown, missing and mistyped fields', () => {
  const cases: [string, (parts: ReturnType<typeof fixture>) => void][] = [
    ['unknown recipe field', ({ one }) => Object.assign(one, { section: 'alpha' })],
    ['unknown section field', ({ alpha }) => Object.assign(alpha, { id: 'alpha' })],
    ['missing storage', ({ one }) => delete one.storage],
    ['numeric servings', ({ one }) => Object.assign(one, { servings: 4 })],
    ['empty ingredients', ({ one }) => Object.assign(one, { ingredients: [] })],
    ['empty step', ({ one }) => Object.assign(one, { steps: ['Шаг.', ''] })],
    ['padded title', ({ one }) => Object.assign(one, { title: ' Блюдо' })],
    ['empty equipment', ({ two }) => Object.assign(two, { equipment: '' })],
    ['null equipment', ({ two }) => Object.assign(two, { equipment: null })],
    ['empty section', ({ beta }) => Object.assign(beta, { recipes: [] })],
    ['malformed ID', ({ one }) => Object.assign(one, { id: 'alpha/one' })],
  ];
  for (const [name, breakIt] of cases) {
    const parts = fixture();
    breakIt(parts);
    assert.notDeepEqual(issues(parts.book), [], name);
  }
});

test('reports malformed IDs without breaking the cross-checks', () => {
  const { book, one, three } = fixture();
  one.id = 'alpha/one';
  three.id = '/alpha/two';
  assert.deepEqual(issues(book), [
    '0.recipes.0.id: Expected an ID such as /section/recipe',
    '1.recipes.0.id: Duplicate recipe ID /alpha/two',
    '1: Section alpha appears more than once',
  ]);
});

test('rejects duplicate recipe IDs', () => {
  const { book, two } = fixture();
  two.id = '/alpha/one';
  assert.deepEqual(issues(book), ['0.recipes.1.id: Duplicate recipe ID /alpha/one']);
});

test('requires all recipes of a section to share its ID segment', () => {
  const { book, two } = fixture();
  two.id = '/beta/two';
  assert.deepEqual(issues(book), [
    '0.recipes.1.id: Recipe /beta/two does not belong to section alpha',
  ]);
});

test('rejects a section ID used by two sections', () => {
  const { book, three } = fixture();
  three.id = '/alpha/three';
  assert.deepEqual(issues(book), ['1: Section alpha appears more than once']);
});
