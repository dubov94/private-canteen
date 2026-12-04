import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTranslation, type Fields, numbers } from '../src/ingest/checks.ts';
import {
  editorialGuide,
  translatorInstructions,
  verifierInstructions,
} from '../src/ingest/prompts.ts';
import { findLanguage, type Language } from '../src/shared/languages.ts';
import { GLASS_MILLILITRES } from '../src/shared/measures.ts';

const en = findLanguage('en') as Language;
// A Cyrillic-script target with no measure renderings or conventions configured: only
// the generic checks apply.
const uk: Language = { ...en, code: 'uk', locale: 'uk', name: 'Ukrainian', scripts: ['Cyrillic'] };

const check = (from: string, to: string, language = en) =>
  checkTranslation({ x: from } as Fields, { x: to } as Fields, language);
const errors = (from: string, to: string, language = en) =>
  check(from, to, language).errors.map((finding) => finding.problem);
const questions = (from: string, to: string, language = en) =>
  check(from, to, language).questions.map((finding) => finding.problem);

test('numbers are read in order with each locale’s format, fractions, signs and ranges', () => {
  assert.deepEqual(
    numbers('1½ стакана, 0,5 л, 20-25 минут, ¾-1, -18 °C, 1 200 г', 'ru'),
    [1.5, 0.5, 20, 25, 0.75, 1, -18, 1200],
  );
  assert.deepEqual(
    numbers('1.5 litres, 1,200 g, −18 °C, 20–25 minutes', 'en-GB'),
    [1.5, 1200, -18, 20, 25],
  );
  assert.deepEqual(numbers('0,5 л', 'uk'), [0.5]);
  assert.deepEqual(numbers('no numbers', 'en-GB'), []);
});

test('a faithful translation has neither errors nor questions', () => {
  assert.deepEqual(
    checkTranslation(
      {
        title: 'Сырный суп',
        ingredients: ['Сыр — 200 г, натереть', 'Соль — ½ чайной ложки'],
        steps: ['Варите 1 час 20-25 минут.', 'Охладите до -2 °C.'],
      },
      {
        title: 'Cheese soup',
        ingredients: ['Cheese — 200 g, grated', 'Salt — ½ teaspoon'],
        steps: ['Simmer for 1 hour 20–25 minutes.', 'Chill to −2 °C.'],
      },
      en,
    ),
    { errors: [], questions: [] },
  );
});

test('structure differences are errors reported before anything else', () => {
  const result = checkTranslation(
    { title: 'А', steps: ['Б.', 'В.'] },
    { title: 'A', steps: ['B.'], extra: 'x' },
    en,
  );
  assert.deepEqual(
    result.errors.map((finding) => `${finding.path}: ${finding.problem}`),
    [
      'steps: The source has 2 items and the translation 1; translate each item into exactly one item.',
      'extra: This field is not in the source.',
    ],
  );
  assert.deepEqual(errors('Суп', ' Soup'), ['Empty or padded with spaces.']);
});

test('a lost, changed or sign-flipped number is an error', () => {
  assert.match(errors('Выпекайте при 175 °C.', 'Bake at 180 °C.').join(), /175 are missing/);
  assert.match(errors('Заморозьте при -18 °C.', 'Freeze at 18 °C.').join(), /-18 are missing/);
  assert.match(errors('Яйца — 2', 'Eggs — two').join(), /2 are missing/);
});

test('quantities swapped between measures are errors', () => {
  const unit = (value: number, name: string) => `${value} with the unit “${name}”`;
  assert.deepEqual(
    errors('Тушите 1 час 30 минут.', 'Braise for 30 hours 1 minute.').map((e) => e.split(';')[0]),
    [`The source has ${unit(30, 'minute')}`, `The source has ${unit(1, 'hour')}`],
  );
  assert.deepEqual(
    errors('Мука — 200 г, вода — 100 мл', 'Flour — 100 g, water — 200 ml').map(
      (e) => e.split(';')[0],
    ),
    [`The source has ${unit(200, 'gram')}`, `The source has ${unit(100, 'millilitre')}`],
  );
  // Compounds join number and unit with a hyphen.
  assert.deepEqual(check('кастрюля объёмом 4 л', 'a 4-litre saucepan'), {
    errors: [],
    questions: [],
  });
  // The same number with another unit is caught even though every number is present.
  assert.match(errors('Масло — 200 г', 'Butter — 200 ml').join(), /200 with the unit “gram”/);
});

test('which quantity belongs to which ingredient is not claimed: that is the verifier’s', () => {
  // Both quantities are grams; only the meaning tells them apart.
  assert.deepEqual(check('Мука — 200 г, сахар — 100 г', 'Flour — 100 g, sugar — 200 g'), {
    errors: [],
    questions: [],
  });
});

test('words that are measures or vessels raise questions, never errors', () => {
  // Cups as serving vessels, with or without a number, when the source has no measure.
  assert.deepEqual(check('Подавайте в чашках.', 'Serve in cups.'), { errors: [], questions: [] });
  assert.deepEqual(errors('Разлейте по 4 чашкам.', 'Divide between 4 cups.'), []);
  assert.match(questions('Разлейте по 4 чашкам.', 'Divide between 4 cups.').join(), /4 “cup\(s\)”/);
  // A стакан that is a drinking glass, not the measure.
  assert.deepEqual(errors('Налейте в 2 стакана.', 'Pour into 2 glasses.'), []);
  assert.match(questions('Налейте в 2 стакана.', 'Pour into 2 glasses.').join(), /vessel/);
  // The measure rendered as configured.
  assert.deepEqual(check('Молоко — 1½ стакана', 'Milk — 1½ cups'), { errors: [], questions: [] });
});

test('additions are questions: an equivalent may be added, or a number word written in digits', () => {
  const added = check('Молоко — 250 мл', 'Milk — 250 ml (1 cup)');
  assert.deepEqual(added.errors, []);
  assert.equal(added.questions.length, 2);
  assert.deepEqual(errors('Тушите полтора часа.', 'Braise for 1½ hours.'), []);
  assert.match(questions('Тушите полтора часа.', 'Braise for 1½ hours.').join(), /1\.5/);
});

test('a Cyrillic-script target needs no changes to the checks', () => {
  assert.deepEqual(
    checkTranslation(
      { title: 'Борщ', steps: ['Варите 20-25 минут.'], storage: 'До 0,5 л.' },
      { title: 'Борщ', steps: ['Варіть 20–25 хвилин.'], storage: 'До 0,5 л.' },
      uk,
    ),
    { errors: [], questions: [] },
  );
  assert.match(errors('Варите 20 минут.', 'Варіть 25 хвилин.', uk).join(), /20 are missing/);
  assert.match(errors('Суп', 'Soup', uk).join(), /outside the writing systems of Ukrainian/);
});

test('letters outside the edition’s writing systems are errors', () => {
  assert.match(
    errors('Борщ', 'Борщ').join(),
    /outside the writing systems of British English \(Latin\): Б о р щ/,
  );
  assert.deepEqual(errors('Крем-брюле', 'Crème brûlée'), []);
});

test('translator and verifier share the language’s capitalisation convention', () => {
  const convention = /culinary names derived from a recognisable personal name/;
  assert.match(translatorInstructions(en), convention);
  assert.match(verifierInstructions(en), convention);
});

test('the guide gives the glass its size from the one shared definition', () => {
  assert.match(
    editorialGuide(en),
    new RegExp(
      `- стакан \\(exactly ${GLASS_MILLILITRES} ml throughout this cookbook\\): cup\\(s\\)`,
    ),
  );
  assert.doesNotMatch(editorialGuide(en).replace(`${GLASS_MILLILITRES} ml`, ''), /\b250\b/);
});
