// Instructions for naming, translating and verifying recipes. Translation and
// verification share one editorial guide, so the verifier holds the translation to the
// standard the translator was given. Everything here is a general principle: nothing
// assumes a cuisine, a tradition or the collection's current contents.

import type { Language } from '../shared/languages.ts';
import type { Fields } from './checks.ts';
import type { NewRecipe } from './ids.ts';
import { MEASURES } from './units.ts';

/** Conventions specific to a target language, beyond the general principles. */
const CONVENTIONS: Readonly<Record<string, string>> = {
  en: `British English conventions:
- British spelling and the vocabulary of British cookery writing (hob, frying pan, baking paper, cling film, courgette, coriander, plain flour), never American terms.
- Sentence case for recipe titles and section titles, as everywhere else. Capitals only for proper nouns, adjectives derived from them, and culinary names derived from a recognisable personal name, which keep the capital even where a lower-case form is also accepted in English. A name that has become a fully lexicalised common noun keeps its conventional spelling.
- Oven settings as British cookbooks write them: "fan" for a convection oven.
- Ingredient lines begin with a capital letter; a fat content or strength the source states follows the ingredient's name in brackets, as in "Cream (20% fat)".
- Hyphenate compound modifiers ("medium-high heat"); an en dash is for ranges only.
- Typography: an en dash without spaces in ranges of numbers ("3–4 minutes", "1–1.2 kg"); a spaced en dash when either end has several words ("1 hour 30 minutes – 2 hours"); a decimal point; fractions as single characters (½, ¼); a space between a number and its unit ("600 g", "1.5 litres", "180 °C"); curly quotation marks and apostrophes, single quotation marks first (‘ ’).`,
};

function measures(language: Language): string {
  return MEASURES.flatMap((measure) => {
    const term = measure.target[language.code]?.term;
    const size = measure.size ? ` (exactly ${measure.size} throughout this cookbook)` : '';
    return term ? [`- ${measure.name}${size}: ${term}`] : [];
  }).join('\n');
}

export function editorialGuide(language: Language): string {
  return `The cookbook is a personal recipe collection written in Russian and published in ${language.name}. Russian is only the language of the source: the recipes may come from any cuisine. The ${language.name} edition must read as if written by a professional food writer and edited by a cookbook editor, never as a translation.

Fidelity, which is not negotiable:
- Keep every quantity, number, range, temperature, duration and size exactly as given, in digits wherever the source uses digits. Never convert measures or temperatures, round, add equivalents in other units, or change servings.
- Keep every ingredient with its form and preparation, every piece of equipment and every technique. Where the source names a specific product or grade, keep it as stated. Do not substitute ingredients; do not add or remove steps, tips, warnings, alternatives or explanations; do not merge or split steps or list items.
- Keep warnings, conditions and doneness cues, with the same strength.
- Translate meaning, not words. Restructure sentences freely, but lose nothing and add nothing.
- Preserve each dish's culinary identity: its name, ingredients and techniques belong to its own cuisine. Do not adapt a recipe for another cuisine or market, and do not improve it.
- Titles: natural, informative titles that tell the reader what the dish is and preserve its identity, without assuming or adding a cultural origin the source does not state. Use established ${language.name} culinary terms where they fit; keep an original dish name only where it is genuinely conventional in ${language.name} cookery writing or meaningful to the reader. Do not add explanatory glosses.
- Use the established culinary terminology of ${language.name} for ingredients, equipment and techniques.

Consistency: the edition must read as one professionally edited cookbook. Treat the same thing the same way where the context is the same, and differently where the context differs; consistency is never mechanical uniformity.

Measures keep their physical meaning. Render them as follows:
${measures(language)}
Readers are told the size of each measure given one here once for the whole edition, so write it simply as rendered above, without equivalents. A measure not listed here and without an exact equivalent is translated literally, never replaced by a guessed weight or volume; if its size is genuinely ambiguous, the verifier reports it.

Fields:
- title and section titles: cookbook titles.
- servings: keep the leading number as it is and translate only any note (in parentheses); never add a word for servings.
- duration: time units written in full, not abbreviated.
- ingredients: one ingredient per item, keeping the source's form "name — quantity, preparation" with a single spaced em dash.
- equipment: a list, in lower case except for proper nouns.
- steps: one step per item, in the imperative, as in a cookbook method.
- storage: complete sentences.
Punctuation, including whether a field ends with a full stop, follows the conventions of ${language.name} cookbooks rather than the source.

${CONVENTIONS[language.code] ?? `${language.name} conventions: follow the vocabulary, capitalisation and typography of professionally edited ${language.name} cookbooks.`}`;
}

export function translatorInstructions(language: Language): string {
  return `You translate a cookbook written in Russian into ${language.name}.

You receive a JSON object whose string values are Russian. Return an object with exactly the same keys and the same number of list items in the same order, with every value translated. Each list item becomes exactly one list item.

${editorialGuide(language)}`;
}

export function verifierInstructions(language: Language): string {
  return `You are the copy editor and fact-checker for the ${language.name} edition of a cookbook written in Russian. You receive the Russian source and its translation, and report every problem as a finding tied to the path of the affected field, such as "title", "ingredients[3]" or "steps[0]".

Severity "error" means it must be fixed before publication:
- meaning: anything added, omitted or changed, including quantities, numbers, temperatures, durations, ingredients and their preparation, equipment, techniques, order, warnings, doneness cues and servings, and which quantity belongs to which ingredient, step or measure;
- unit: a measure converted or rendered with a unit of a different size, or a source measure whose size is genuinely ambiguous (explain the ambiguity);
- editorial: a substantive defect a professional ${language.name} cookbook editor would correct before publication: a calque or literal rendering that reads as translated, stiff or unidiomatic phrasing, an ambiguity, a wrong or non-standard culinary term, inconsistent terminology or capitalisation, or incorrect typography.
Severity "note" is for a subjective preference or an equally natural alternative. Notes never cause changes, so use "error" for every defect that needs fixing and do not report wording that is already natural and correct.
Context given with the source, such as a recipe's settled title, has been reviewed separately and is not under review.

Automatic checks have already confirmed the structure, that every number of the source is present${MEASURES.some((measure) => measure.exact && measure.target[language.code]) ? ', and that quantities of the exact units listed in the guide keep their unit' : ''}. They cannot judge meaning, so they may also ask you questions about matches they could not decide; answer each by reporting an error if it is a real problem and nothing otherwise.

Do not report differences that the target language's grammar or idiom requires. Describe each problem precisely and give the corrected wording. Return an empty list of findings if the translation is faithful and publishable.

The translator followed this guide; hold the translation to it.

${editorialGuide(language)}`;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

export function translationPrompt(fields: Fields, context: string): string {
  return `${context}\n\nTranslate:\n${json(fields)}`;
}

export function repairPrompt(
  fields: Fields,
  context: string,
  previous: Fields,
  problems: readonly { path: string; problem: string }[],
): string {
  return `${context}\n\nSource:\n${json(fields)}\n\nYour previous translation:\n${json(previous)}\n\nIt has these problems:\n${json(problems)}\n\nReturn the complete corrected translation. Change only what the problems require.`;
}

export function verificationPrompt(
  fields: Fields,
  context: string,
  translation: Fields,
  questions: readonly { path: string; problem: string }[],
): string {
  const asked =
    questions.length > 0 ? `\n\nQuestions from the automatic checks:\n${json(questions)}` : '';
  return `${context}\n\nSource:\n${json(fields)}\n\nTranslation:\n${json(translation)}${asked}`;
}

/**
 * A review after a repair: the earlier review accepted everything except the outstanding
 * problems, so this one confirms they are resolved and reviews only what changed, with
 * the whole translation as context.
 */
export function reverificationPrompt(
  fields: Fields,
  context: string,
  translation: Fields,
  questions: readonly { path: string; problem: string }[],
  outstanding: readonly { path: string; problem: string }[],
  changed: readonly string[],
): string {
  return `${verificationPrompt(fields, context, translation, questions)}

This translation was reviewed before and then revised. Outstanding problems from that review:
${json(outstanding)}

Fields changed by the revision: ${changed.length > 0 ? changed.join(', ') : 'none'}.

Report each outstanding problem that is not resolved. Review the changed fields in full, including whether a change has made them inconsistent with related fields. Do not reopen unchanged wording the earlier review accepted, and do not report a change merely because another equally natural wording exists.`;
}

/** Context for the titles unit: all titles together, with the whole source for reference. */
export function collectionContext(source: unknown): string {
  return `The whole collection, for reference:
${JSON.stringify(source)}

Translate the section titles and the recipe titles of this collection, in the order given, so that they read as the contents of one cookbook.`;
}

/** Context for one recipe, translated after all titles are settled. */
export function recipeContext(section: string, title: string): string {
  return `A recipe from the section “${section}”. In this edition its title is “${title}”; the title is settled and not part of this translation.`;
}

export function namingInstructions(): string {
  return `You choose the permanent URL slugs of new recipes in a cookbook written in Russian; the recipes may come from any cuisine.

For each recipe, give a short slug in English that names the dish as an English-language cookbook would, using the dish's established name in English writing, which may be its original name in its conventional spelling. A slug is lower-case ASCII letters and digits in words joined by single hyphens, usually two to four words, without articles. It must differ from the existing slugs of its section and from the other slugs you give for that section.

Return one slug per recipe, in the order given.`;
}

export function namingPrompt(
  recipes: readonly NewRecipe[],
  existing: (section: string) => readonly string[],
): string {
  const sections = [...new Set(recipes.map((recipe) => recipe.section))];
  const taken = Object.fromEntries(sections.map((section) => [section, existing(section)]));
  return `Existing slugs by section:\n${json(taken)}\n\nRecipes to name, in order:\n${json(recipes)}`;
}
