// Measures used by the Russian source and their renderings in each target language. A
// measure is never converted: it keeps its physical meaning in every language. The table
// instructs the translator, and the checks compare quantities written as a number
// followed by one of these measures.
//
// Patterns are regular-expression sources matched right after a number. A target
// language without a rendering is simply not checked for that measure.

import { GLASS_MILLILITRES } from '../shared/measures.ts';

export interface Measure {
  readonly name: string;
  /** The size this cookbook gives a measure that has no standard one; readers are told it. */
  readonly size?: string;
  /** How the measure appears in the Russian source after a number (any grammatical form). */
  readonly source: string;
  /** Its required rendering per target language. */
  readonly target: Readonly<Record<string, { readonly pattern: string; readonly term: string }>>;
  /**
   * Whether the word is only ever a unit, so a number before it is always a quantity of
   * that measure. Words that also name an object (a glass, a spoon, a cup) are not exact:
   * a mismatch is only a question for the verifier.
   */
  readonly exact: boolean;
}

const measure = (
  name: string,
  source: string,
  en: string,
  term: string,
  exact: boolean,
): Measure => ({ name, source, target: { en: { pattern: en, term } }, exact });

export const MEASURES: readonly Measure[] = [
  measure('gram', 'г', 'g', 'g', true),
  measure('kilogram', 'кг', 'kg', 'kg', true),
  measure('millilitre', 'мл', 'ml', 'ml', true),
  measure('litre', 'л', 'litres?', 'litre(s)', true),
  measure('centimetre', 'см', 'cm', 'cm', true),
  measure('millimetre', 'мм', 'mm', 'mm', true),
  measure('degree Celsius', '°\\s?[CС]', '°C', '°C', true),
  measure('second', 'секунд\\p{L}*', 'seconds?', 'second(s)', true),
  measure('minute', 'минут\\p{L}*', 'minutes?', 'minute(s)', true),
  measure('hour', 'час(?:а|ов|у)?', 'hours?', 'hour(s)', true),
  measure('day', 'день|дня|дней', 'days?', 'day(s)', true),
  measure('week', 'недел\\p{L}*', 'weeks?', 'week(s)', true),
  measure('month', 'месяц\\p{L}*', 'months?', 'month(s)', true),
  measure(
    'tablespoon',
    'столов\\p{L}*\\s+лож(?:к\\p{L}*|ек)',
    'tablespoons?',
    'tablespoon(s)',
    false,
  ),
  measure('teaspoon', 'чайн\\p{L}*\\s+лож(?:к\\p{L}*|ек)', 'teaspoons?', 'teaspoon(s)', false),
  {
    ...measure('стакан', 'стакан\\p{L}*', 'cups?', 'cup(s)', false),
    size: `${GLASS_MILLILITRES} ml`,
  },
];
