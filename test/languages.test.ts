import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findLanguage, LANGUAGES, SOURCE_LANGUAGE } from '../src/shared/languages.ts';

test('Russian is the source language and listed first', () => {
  assert.equal(SOURCE_LANGUAGE.code, 'ru');
  assert.equal(LANGUAGES[0], SOURCE_LANGUAGE);
});

test('language codes are unique and valid in a publication pointer', () => {
  const codes = LANGUAGES.map((language) => language.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const code of codes) assert.match(code, /^[a-z]{2,3}$/);
});

test('locales are canonical BCP 47 tags with collation support', () => {
  for (const { locale } of LANGUAGES) {
    assert.deepEqual(Intl.getCanonicalLocales(locale), [locale]);
    assert.deepEqual(Intl.Collator.supportedLocalesOf(locale), [locale]);
  }
});

test('findLanguage matches codes exactly', () => {
  assert.equal(findLanguage('en')?.locale, 'en-GB');
  assert.equal(findLanguage('EN'), undefined);
  assert.equal(findLanguage('en-GB'), undefined);
});
