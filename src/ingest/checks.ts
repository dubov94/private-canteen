// Deterministic checks of a translation against its source, field by field, limited to
// what can be decided without understanding the text. They return two kinds of finding:
//
// errors: objective violations, repaired before the verifier sees the translation.
//   - structure: the same fields and list lengths, no empty or padded text;
//   - numbers: every number in the source is in the translation with its value and
//     sign, each side read with its own language's number format;
//   - quantities: every number written before an exact unit in the source (see
//     `units.ts`) is written before that unit's rendering in the translation;
//   - script: the translation contains only letters of its edition's writing systems.
// questions: matches that may or may not be problems, passed to the verifier to judge.
//   - numbers the translation has and the source does not (an added equivalent, or a
//     number word the source spelt out);
//   - quantities that cannot be matched with certainty, because the measure is not
//     exact (a glass, a spoon, a cup may be a vessel) or is only in the translation.
//
// The checks cannot establish which quantity belongs to which ingredient or step, nor
// anything about meaning, wording or typography; that is the verifier's job.

import { type Language, SOURCE_LANGUAGE } from '../shared/languages.ts';
import { MEASURES } from './units.ts';

/** A translation unit: string fields and string-list fields, e.g. a recipe without its ID. */
export type Fields = Readonly<Record<string, string | readonly string[]>>;

export interface Finding {
  /** Field path such as `title` or `steps[2]`. */
  readonly path: string;
  readonly problem: string;
}

export interface CheckResult {
  readonly errors: readonly Finding[];
  readonly questions: readonly Finding[];
}

/** `[path, text]` for every string in the unit, lists flattened to `name[index]`. */
export function leaves(fields: Fields): [string, string][] {
  return Object.entries(fields).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[key, value] as [string, string]]
      : value.map((item, i): [string, string] => [`${key}[${i}]`, item]),
  );
}

const FRACTIONS: Record<string, number> = {
  '½': 1 / 2,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
};
const FRACTION = `[${Object.keys(FRACTIONS).join('')}]`;
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** How numbers are written in a locale, from the platform's locale data. */
function numberSyntax(locale: string) {
  const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
  const decimal = parts.find((part) => part.type === 'decimal')?.value ?? '.';
  const group = parts.find((part) => part.type === 'group')?.value ?? ',';
  // Locales that group digits with a space accept any space there.
  const groupPattern = /\s/u.test(group) ? '\\p{Zs}' : escapeRegExp(group);
  const integer = `\\d{1,3}(?:${groupPattern}\\d{3})+(?!\\d)|\\d+`;
  // A minus is a sign unless it follows a number, where it joins a range ("20-25", "¾-1").
  const sign = `(?<![\\d${FRACTION.slice(1, -1)}]\\s*)[-−]`;
  const number = `(?:${sign})?(?:(?:${integer})(?:${escapeRegExp(decimal)}\\d+)?${FRACTION}?|${FRACTION})`;
  const value = (token: string) => {
    const negative = /^[-−]/u.test(token);
    const body = token.replace(/^[-−]/u, '');
    const fraction = FRACTIONS[body.at(-1) ?? ''] ?? 0;
    const digits = (fraction ? body.slice(0, -1) : body)
      .replace(new RegExp(groupPattern, 'gu'), '')
      .replace(decimal, '.');
    const magnitude = (digits ? Number(digits) : 0) + fraction;
    return negative ? -magnitude : magnitude;
  };
  return { number, value };
}

/** The numbers in `text` written with digits or fraction characters, in order. */
export function numbers(text: string, locale: string): number[] {
  const { number, value } = numberSyntax(locale);
  return [...text.matchAll(new RegExp(number, 'gu'))].map(([token]) => value(token));
}

/**
 * Quantities of a measure: numbers written right before it, separated by nothing, a
 * space or a hyphen (as in compounds such as "4-litre"), both ends of a range included.
 * `unit` is the measure's pattern in the text's language.
 */
function quantities(text: string, locale: string, unit: string): number[] {
  const { number, value } = numberSyntax(locale);
  const pattern = new RegExp(
    `(${number})(?:\\s?[-–—]\\s?(${number}))?[\\s-]?(?:${unit})(?!\\p{L})`,
    'gu',
  );
  return [...text.matchAll(pattern)].flatMap(([, first = '', second]) =>
    second === undefined ? [value(first)] : [value(first), value(second)],
  );
}

/** Values of `a` not matched by a value of `b`, counting repeats. */
function missing(a: readonly number[], b: readonly number[]): number[] {
  const left = [...b];
  return a.filter((x) => {
    const i = left.findIndex((y) => Math.abs(x - y) < 1e-9);
    if (i === -1) return true;
    left.splice(i, 1);
    return false;
  });
}

const list = (values: readonly number[]) => values.join(', ');

function compareStructure(source: Fields, target: Fields): Finding[] {
  const findings: Finding[] = [];
  for (const key of new Set([...Object.keys(source), ...Object.keys(target)])) {
    const from = source[key];
    const to = target[key];
    if (from === undefined) {
      findings.push({ path: key, problem: 'This field is not in the source.' });
    } else if (to === undefined) {
      findings.push({ path: key, problem: 'This field is missing.' });
    } else if (typeof from === 'string' && typeof to !== 'string') {
      findings.push({ path: key, problem: 'Expected a single text, not a list.' });
    } else if (typeof from !== 'string' && typeof to === 'string') {
      findings.push({ path: key, problem: 'Expected a list.' });
    } else if (typeof from !== 'string' && typeof to !== 'string' && from.length !== to.length) {
      findings.push({
        path: key,
        problem: `The source has ${from.length} items and the translation ${to.length}; translate each item into exactly one item.`,
      });
    }
  }
  return findings;
}

function checkField(path: string, from: string, to: string, language: Language): CheckResult {
  const errors: string[] = [];
  const questions: string[] = [];
  const source = SOURCE_LANGUAGE.locale;
  const target = language.locale;

  if (to.trim() === '' || to.trim() !== to) errors.push('Empty or padded with spaces.');

  const [a, b] = [numbers(from, source), numbers(to, target)];
  const lost = missing(a, b);
  const added = missing(b, a);
  if (lost.length > 0) {
    errors.push(
      `The source's number(s) ${list(lost)} are missing or changed. Keep every number as given, in digits.`,
    );
  }
  if (added.length > 0) {
    questions.push(
      `The translation has number(s) the source does not: ${list(added)}. Is anything added, such as an equivalent in other units, or is a number the source spells out in words written in digits?`,
    );
  }

  for (const measure of MEASURES) {
    const rendering = measure.target[language.code];
    if (!rendering) continue;
    const inSource = quantities(from, source, measure.source);
    const inTarget = quantities(to, target, rendering.pattern);
    const unmatched = missing(inSource, inTarget);
    const extra = missing(inTarget, inSource);
    if (unmatched.length > 0 && measure.exact) {
      errors.push(
        `The source has ${list(unmatched)} with the unit “${measure.name}”; write each as a number followed by “${rendering.term}”.`,
      );
    } else if (unmatched.length > 0) {
      questions.push(
        `The source gives ${list(unmatched)} before “${measure.name}”, which is not matched by “${rendering.term}” in the translation. If it is the measure, render it as “${rendering.term}”; if it is an object such as a vessel, it may be translated as one.`,
      );
    }
    if (extra.length > 0) {
      questions.push(
        `The translation gives ${list(extra)} “${rendering.term}” that the source does not give as ${measure.name}. Is it an added or converted measure, or the same word in another sense?`,
      );
    }
  }

  const scripts = language.scripts.map((script) => `\\p{scx=${script}}`).join('|');
  const foreign = [...new Set(to.match(new RegExp(`(?!${scripts})\\p{L}`, 'gu')) ?? [])];
  if (foreign.length > 0) {
    errors.push(
      `Contains letters outside the writing systems of ${language.name} (${language.scripts.join(', ')}): ${foreign.slice(0, 5).join(' ')}.`,
    );
  }

  return {
    errors: errors.map((problem) => ({ path, problem })),
    questions: questions.map((problem) => ({ path, problem })),
  };
}

export function checkTranslation(source: Fields, target: Fields, language: Language): CheckResult {
  const structural = compareStructure(source, target);
  if (structural.length > 0) return { errors: structural, questions: [] };
  const translated = new Map(leaves(target));
  const results = leaves(source).map(([path, from]) =>
    checkField(path, from, translated.get(path) ?? '', language),
  );
  return {
    errors: results.flatMap((result) => result.errors),
    questions: results.flatMap((result) => result.questions),
  };
}
