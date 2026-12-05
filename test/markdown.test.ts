import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSection } from '../src/ingest/markdown.ts';
import { sectionMarkdown } from './ingest-fixtures.ts';

test('a section is parsed with its text taken verbatim', () => {
  const markdown = sectionMarkdown('Тестовый раздел', [
    {
      title: 'Пирог с ягодами',
      meta: 'Порций: 6 (12-14 кусочков) | Время: 1 час 30 минут – 2 часа',
      ingredients: ['Мука — 1,2 кг', 'Молоко — ¾ стакана и 1 столовая ложка', 'Ягоды — 1-1,5 кг'],
      equipment: 'форма 22 × 10 см, термощуп.',
      steps: ['Разогрейте духовку до 180 °C.', 'Выпекайте 45-50 минут — до румяной корочки.'],
      storage: 'Храните под плёнкой до 3 дней.',
    },
    { title: 'Ёжики', meta: 'Порций: 4 | Время: 20 минут' },
  ]);
  assert.deepEqual(parseSection('pies.md', markdown), {
    id: 'pies',
    title: 'Тестовый раздел',
    recipes: [
      {
        title: 'Пирог с ягодами',
        servings: '6 (12-14 кусочков)',
        duration: '1 час 30 минут – 2 часа',
        ingredients: ['Мука — 1,2 кг', 'Молоко — ¾ стакана и 1 столовая ложка', 'Ягоды — 1-1,5 кг'],
        equipment: 'форма 22 × 10 см, термощуп.',
        steps: ['Разогрейте духовку до 180 °C.', 'Выпекайте 45-50 минут — до румяной корочки.'],
        storage: 'Храните под плёнкой до 3 дней.',
      },
      {
        title: 'Ёжики',
        servings: '4',
        duration: '20 минут',
        ingredients: ['Мука — 200 г', 'Соль — ½ чайной ложки'],
        steps: ['Смешайте.', 'Выпекайте 20-25 минут.'],
        storage: 'Храните до 2 дней.',
      },
    ],
  });
});

test('unexpected structure or markup is an error with its line', () => {
  const valid = sectionMarkdown('Раздел', [{ title: 'Блюдо', equipment: 'сито.' }]);
  const cases: [string, string, RegExp][] = [
    ['text before the section', `Вступление\n\n${valid}`, /a\.md:1: expected the section heading/],
    [
      'level-one heading',
      valid.replace('## Раздел', '# Раздел'),
      /a\.md:1: expected the section heading/,
    ],
    ['no recipes', '## Раздел\n', /expected at least one recipe/],
    ['second section heading', `${valid}\n## Ещё\n`, /expected a recipe heading/],
    [
      'missing metadata',
      valid.replace('*Порций: 4 | Время: 30–40 минут*\n\n', ''),
      /a\.md:5: expected \*Порций/,
    ],
    ['malformed metadata', valid.replace('| Время:', '/ Время:'), /a\.md:5: expected \*Порций/],
    ['missing label', valid.replace('**Ингредиенты:**\n\n', ''), /expected \*\*Ингредиенты:\*\*/],
    [
      'misspelt label',
      valid.replace('**Инструкция:**', '**Инструкции:**'),
      /expected \*\*Инструкция:\*\*/,
    ],
    [
      'numbered ingredients',
      valid.replace('- Мука', '1. Мука').replace('- Соль', '2. Соль'),
      /bulleted ingredient list/,
    ],
    [
      'bulleted steps',
      valid.replace('1. Смешайте.', '- Смешайте.').replace('2. Выпекайте', '- Выпекайте'),
      /numbered list of steps/,
    ],
    [
      'bold in an ingredient',
      valid.replace('- Мука — 200 г', '- **Мука** — 200 г'),
      /a\.md:9: expected plain text/,
    ],
    [
      'link in a step',
      valid.replace('Смешайте.', '[Смешайте](https://example.com).'),
      /plain text/,
    ],
    [
      'nested list',
      valid.replace('- Соль — ½ чайной ложки', '- Соль — ½ чайной ложки\n  - щепотка'),
      /single line of text/,
    ],
    [
      'extra paragraph',
      valid.replace('**Хранение:**', 'Примечание.\n\n**Хранение:**'),
      /expected \*\*Хранение:\*\*/,
    ],
    [
      'empty storage',
      valid.replace('**Хранение:** Храните до 2 дней.', '**Хранение:**'),
      /expected text after/,
    ],
    ['escape', valid.replace('Смешайте.', 'Смешайте\\.'), /escapes and character references/],
    [
      'character reference',
      valid.replace('Смешайте.', 'Смешайте &amp; подавайте.'),
      /escapes and character references/,
    ],
    ['wrapped line', valid.replace('- Мука — 200 г', '- Мука —\n  200 г'), /single line/],
    ['HTML', valid.replace('### Блюдо', '### Блюдо\n<div>x</div>'), /a\.md:4: expected \*Порций/],
    [
      'HTML comment',
      valid.replace('### Блюдо', '### Блюдо\n<!-- note -->'),
      /a\.md:4: expected \*Порций/,
    ],
    ['thematic break', `${valid}\n---\n`, /expected a recipe heading/],
    ['overlong text', valid.replace('Смешайте.', '1'.repeat(4001)), /at most 4000 characters/],
  ];
  for (const [name, markdown, message] of cases) {
    assert.throws(() => parseSection('a.md', markdown), message, name);
  }
});
