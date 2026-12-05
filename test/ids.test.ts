import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRecipeId, isSlug, sectionOf } from '../src/shared/ids.ts';

test('slugs are lower-kebab-case ASCII', () => {
  for (const slug of ['fish', 'fried-cod', 'a1', '2-in-1']) assert.ok(isSlug(slug), slug);
  for (const slug of ['', 'Fish', 'fried_cod', '-cod', 'cod-', 'fried--cod', 'треска', 'cod.md']) {
    assert.ok(!isSlug(slug), slug);
  }
});

test('slugs and ID segments are at most 80 characters, so every ID is a servable path', () => {
  const longest = 'a'.repeat(80);
  assert.ok(isSlug(longest));
  assert.ok(isRecipeId(`/${longest}/${longest}`));
  assert.ok(!isSlug(`${longest}a`));
  assert.ok(!isRecipeId(`/fish/${longest}a`));
  assert.ok(!isRecipeId(`/${longest}a/cod`));
});

test('recipe IDs are /section/recipe paths', () => {
  assert.ok(isRecipeId('/fish/fried-cod'));
  for (const id of [
    'fish/fried-cod',
    '/fish',
    '/fish/',
    '/fish/fried-cod/',
    '/a/b/c',
    '/Fish/cod',
  ]) {
    assert.ok(!isRecipeId(id), id);
  }
});

test('sectionOf returns the first segment of a valid ID', () => {
  assert.equal(sectionOf('/fish/fried-cod'), 'fish');
  assert.throws(() => sectionOf('fish/fried-cod'), /Invalid recipe ID/);
});
