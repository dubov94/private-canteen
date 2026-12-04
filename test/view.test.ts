import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, html } from '../src/shared/html.ts';
import { findLanguage, plural, SOURCE_LANGUAGE } from '../src/shared/languages.ts';
import { cookbookSchema } from '../src/shared/schema.ts';
import {
  displayEquipment,
  displayServings,
  findRecipe,
  renderDocument,
  renderShell,
} from '../src/shared/view.ts';
import { readFixtureCookbook } from './helpers.ts';

const ru = SOURCE_LANGUAGE;
const en = findLanguage('en') ?? ru;

test('html escapes interpolated text but not nested templates', () => {
  assert.equal(
    escapeHtml(`<a href="x">'&'</a>`),
    '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
  );
  const inner = html`<b>${'<i>'}</b>`;
  assert.equal(
    html`<p>${inner}${[1, false, null, undefined, 'x']}</p>`.value,
    '<p><b>&lt;i&gt;</b>1x</p>',
  );
});

test('plural forms follow the language rules', () => {
  const forms = ru.ui.recipes;
  assert.deepEqual(
    [1, 2, 5, 11, 21, 22, 25, 111].map((n) => `${n} ${plural(ru, n, forms)}`),
    [
      '1 рецепт',
      '2 рецепта',
      '5 рецептов',
      '11 рецептов',
      '21 рецепт',
      '22 рецепта',
      '25 рецептов',
      '111 рецептов',
    ],
  );
  assert.equal(plural(en, 1, en.ui.recipes), 'recipe');
  assert.equal(plural(en, 33, en.ui.recipes), 'recipes');
});

test('servings get a pluralised unit after the leading number, keeping any note', () => {
  assert.equal(displayServings(ru, '4'), '4 порции');
  assert.equal(displayServings(ru, '6 (около 12 котлет)'), '6 порций (около 12 котлет)');
  assert.equal(displayServings(ru, '1'), '1 порция');
  assert.equal(displayServings(ru, '4–6'), '4–6 порций');
  assert.equal(displayServings(en, '1'), '1 serving');
  assert.equal(displayServings(en, '6 (12 pancakes)'), '6 servings (12 pancakes)');
  assert.equal(displayServings(en, 'a crowd'), 'Servings: a crowd');
});

test('equipment loses only a closing full stop', () => {
  assert.equal(displayEquipment('термощуп.'), 'термощуп');
  assert.equal(displayEquipment('сито, 22 × 10 см'), 'сито, 22 × 10 см');
});

test('findRecipe returns the neighbours across sections', () => {
  const cookbook = cookbookSchema.parse(readFixtureCookbook('ru'));
  const entry = findRecipe(cookbook, '/breakfasts/apple-porridge');
  assert.equal(entry?.section.title, 'Завтраки');
  assert.equal(entry?.previous?.id, '/baking/chocolate-biscuits');
  assert.equal(entry?.next?.id, '/breakfasts/spring-onion-omelette');
  assert.equal(findRecipe(cookbook, '/breakfasts/missing'), undefined);
});

test('the client and server render the same page shell', () => {
  const cookbook = cookbookSchema.parse(readFixtureCookbook('en'));
  const model = {
    kind: 'catalogue',
    version: 'v1',
    language: en,
    languages: [ru, en],
    cookbook,
  } as const;
  const document = renderDocument(model);
  assert.ok(document.includes(`<div class="shell">${renderShell(model).value}</div>`));
});

test('the language switcher appears only when another language is published', () => {
  const cookbook = cookbookSchema.parse(readFixtureCookbook('ru'));
  const alone = renderDocument({
    kind: 'catalogue',
    version: 'v1',
    language: ru,
    languages: [ru],
    cookbook,
  });
  assert.doesNotMatch(alone, /class="langs"/);
  assert.match(alone, /class="github"/);
  const both = renderDocument({
    kind: 'catalogue',
    version: 'v1',
    language: ru,
    languages: [ru, en],
    cookbook,
  });
  assert.match(both, /class="langs"/);
});

test('error pages have no language switcher or published-language list', () => {
  const page = renderDocument({ kind: 'not-found', language: ru });
  assert.doesNotMatch(page, /data-languages|class="langs"/);
  assert.match(page, /<a class="brand" href="\/ru">Частный общепит<\/a>/);
});

test('fonts for the page language are preloaded', () => {
  const cookbook = cookbookSchema.parse(readFixtureCookbook('en'));
  const fonts = {
    'inter-latin': '/assets/il.woff2',
    'inter-cyrillic': '/assets/ic.woff2',
    'serif-italic-latin': '/assets/sil.woff2',
    'serif-latin': '/assets/sl.woff2',
  };
  const icons = { svg: '/assets/i.svg', ico: '/assets/i.ico', appleTouch: '/assets/t.png' };
  const assets = { styles: '/assets/s.css', script: '/assets/a.js', fonts, icons };
  const page = renderDocument(
    { kind: 'catalogue', version: 'v1', language: en, languages: [ru, en], cookbook },
    assets,
  );
  const preloads = [...page.matchAll(/<link rel="preload" href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(preloads, ['/assets/il.woff2', '/assets/sil.woff2']);
});

test('every page links the SVG favicon, the ICO fallback and the touch icon', () => {
  const cookbook = cookbookSchema.parse(readFixtureCookbook('ru'));
  const icons = { svg: '/assets/f.svg', ico: '/assets/f.ico', appleTouch: '/assets/t.png' };
  const assets = { styles: '/assets/s.css', script: '/assets/a.js', fonts: {}, icons };
  const expected =
    '<link rel="icon" href="/assets/f.ico" sizes="32x32"><link rel="icon" href="/assets/f.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/t.png">';
  const entry = findRecipe(cookbook, '/soups/tomato-basil-soup');
  assert.ok(entry);
  const pages = [
    renderDocument(
      { kind: 'catalogue', version: 'v1', language: ru, languages: [ru, en], cookbook },
      assets,
    ),
    renderDocument(
      { kind: 'recipe', version: 'v1', language: en, languages: [ru, en], cookbook, entry },
      assets,
    ),
    renderDocument({ kind: 'not-found', language: en }, assets),
    renderDocument({ kind: 'unavailable', language: ru }, assets),
  ];
  for (const page of pages) assert.ok(page.includes(expected));
});
