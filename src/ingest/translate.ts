// Translates the Russian cookbook into one language, from scratch, unit by unit. First
// all section and recipe titles together, so that they read as the contents of one
// cookbook; then every recipe in parallel, with its settled title as context. Each unit
// is translated, checked deterministically, reviewed by a separate verifier for fidelity
// and editorial quality, and repaired with the problems found, a bounded number of
// times. After a repair the verifier confirms the outstanding problems are resolved and
// reviews what changed, rather than starting again. Nothing is cached or reused.

import { z } from 'zod';
import { sectionId } from '../shared/ids.ts';
import type { Language } from '../shared/languages.ts';
import { type Cookbook, cookbookSchema } from '../shared/schema.ts';
import { checkTranslation, type Fields, type Finding, leaves } from './checks.ts';
import { type CallModel, callCounted, type Effort, errorMessage, type Usage } from './model.ts';
import {
  collectionContext,
  recipeContext,
  repairPrompt,
  reverificationPrompt,
  translationPrompt,
  translatorInstructions,
  verificationPrompt,
  verifierInstructions,
} from './prompts.ts';
import { sortByTitle } from './sort.ts';

export interface TranslationSettings {
  readonly model: string;
  readonly verifierModel: string;
  readonly effort: Effort;
  /** Translations per unit, the first included, before the unit counts as failed. */
  readonly attempts: number;
  readonly concurrency: number;
}

const verifierFinding = z.strictObject({
  path: z.string(),
  category: z.enum(['meaning', 'unit', 'editorial']),
  severity: z.enum(['error', 'note']),
  problem: z.string(),
  suggestion: z.string(),
});
const verdictSchema = z.strictObject({ findings: z.array(verifierFinding) });
export type VerifierFinding = z.infer<typeof verifierFinding>;

export interface UnitReport {
  /** A recipe ID, or `collection` for the section and recipe titles. */
  readonly id: string;
  readonly ok: boolean;
  readonly attempts: number;
  readonly rounds: readonly {
    /** Objective errors from the deterministic checks. */
    readonly checks: readonly Finding[];
    /** Ambiguous matches the verifier was asked to judge. */
    readonly questions: readonly Finding[];
    /** Fields reviewed after a repair; absent when the whole unit was reviewed. */
    readonly changed?: readonly string[];
    readonly verifier: readonly VerifierFinding[];
  }[];
  /** The verifier's optional suggestions on the final translation. */
  readonly notes: readonly VerifierFinding[];
}

/** A validated translation, or why there is none. */
export type LanguageResult =
  | {
      readonly ok: true;
      readonly language: Language;
      readonly cookbook: Cookbook;
      readonly units: readonly UnitReport[];
    }
  | {
      readonly ok: false;
      readonly language: Language;
      /** Reports of the units completed, in source order. */
      readonly units: readonly UnitReport[];
      readonly problem: string;
      /** The rejected translation as assembled, for inspection only; absent after a failed request. */
      readonly candidate?: unknown;
    };

interface Unit {
  readonly id: string;
  readonly context: string;
  readonly fields: Fields;
}

/** All section and recipe titles together, with the whole source for reference. */
function collectionUnit(source: Cookbook): Unit {
  return {
    id: 'collection',
    context: collectionContext(
      source.map(({ title, recipes }) => ({ title, recipes: recipes.map(({ id, ...r }) => r) })),
    ),
    fields: {
      sections: source.map((section) => section.title),
      recipes: source.flatMap((section) => section.recipes.map((recipe) => recipe.title)),
    },
  };
}

/** Each recipe without its ID and title, with its settled title as context. */
function recipeUnits(source: Cookbook, titles: ReadonlyMap<string, string>): Unit[] {
  return source.flatMap((section) =>
    section.recipes.map(({ id, title: _title, ...recipe }) => ({
      id,
      context: recipeContext(section.title, titles.get(id) ?? ''),
      fields: recipe as Fields,
    })),
  );
}

/** A schema with the unit's own shape: the same keys, texts and lists of texts. */
function schemaFor(fields: Fields) {
  return z.strictObject(
    Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        typeof value === 'string' ? z.string() : z.array(z.string()),
      ]),
    ),
  );
}

/** Paths of the texts that differ between two translations of the same unit. */
function changedPaths(before: Fields, after: Fields): string[] {
  const previous = new Map(leaves(before));
  return leaves(after)
    .filter(([path, text]) => previous.get(path) !== text)
    .map(([path]) => path);
}

const asProblem = (finding: VerifierFinding): Finding => ({
  path: finding.path,
  problem: finding.suggestion
    ? `${finding.problem} Suggested: ${finding.suggestion}`
    : finding.problem,
});

/**
 * Runs tasks with limited concurrency. After the first failure no new task starts; tasks
 * already running finish. Returns the completed results in item order and the failure.
 */
async function inPool<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>) {
  const results: (R | undefined)[] = [];
  let next = 0;
  let failure: { item: T; error: unknown } | undefined;
  const worker = async () => {
    while (failure === undefined && next < items.length) {
      const index = next++;
      const item = items[index] as T;
      try {
        results[index] = await run(item);
      } catch (error) {
        failure ??= { item, error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return { results: results.filter((result) => result !== undefined), failure };
}

/**
 * The translations put together in the source's structure and sorted for the language.
 * Plain data, not yet a `Cookbook`: the caller validates it.
 */
function assemble(
  source: Cookbook,
  sectionTitles: readonly string[],
  recipeTitles: ReadonlyMap<string, string>,
  translations: ReadonlyMap<string, Fields>,
  language: Language,
): unknown {
  const sourceTitles = new Map(
    source.flatMap((section) => [
      [sectionId(section), section.title] as const,
      ...section.recipes.map((recipe) => [recipe.id, recipe.title] as const),
    ]),
  );
  const sections = source.map((section, i) => ({
    title: sectionTitles[i] ?? '',
    recipes: section.recipes.map((recipe) => {
      const { servings, ...rest }: Record<string, unknown> = translations.get(recipe.id) ?? {};
      // The schema's field order: ID and title first.
      return { id: recipe.id, title: recipeTitles.get(recipe.id) ?? '', servings, ...rest };
    }),
  }));
  return sortByTitle(sections, language.locale, (section) => {
    const id = sectionId(section);
    return { title: section.title, sourceTitle: sourceTitles.get(id) ?? '', id };
  }).map((section) => ({
    ...section,
    recipes: sortByTitle(section.recipes, language.locale, (recipe) => ({
      title: recipe.title,
      sourceTitle: sourceTitles.get(recipe.id) ?? '',
      id: recipe.id,
    })),
  }));
}

/**
 * Translates `source` into `language`: first all titles together, then every recipe in
 * parallel. Token usage of every billed request is added to `usage` as it happens, so it
 * is complete however the translation ends.
 */
export async function translateCookbook(
  source: Cookbook,
  language: Language,
  callModel: CallModel,
  settings: TranslationSettings,
  usage: Record<string, Usage>,
  onUnit: (report: UnitReport) => void = () => {},
): Promise<LanguageResult> {
  const translator = translatorInstructions(language);
  const verifier = verifierInstructions(language);

  const translateUnit = async (unit: Unit) => {
    const schema = schemaFor(unit.fields);
    const translate = (task: 'translate' | 'repair', prompt: string) =>
      callCounted(
        callModel,
        {
          task,
          model: settings.model,
          effort: settings.effort,
          system: translator,
          prompt,
          schema,
        },
        usage,
      );
    const rounds: UnitReport['rounds'][number][] = [];
    let notes: VerifierFinding[] = [];
    // The last translation the verifier reviewed, and the errors it left open.
    let reviewed: Fields | undefined;
    let open: Finding[] = [];
    let problems: Finding[] = [];
    let translation: Fields = await translate(
      'translate',
      translationPrompt(unit.fields, unit.context),
    );
    for (let attempt = 1; ; attempt++) {
      // Objective errors are repaired first; questions only inform the verifier.
      const { errors: checks, questions } = checkTranslation(unit.fields, translation, language);
      let round: UnitReport['rounds'][number] = { checks, questions: [], verifier: [] };
      if (checks.length === 0) {
        // The first review covers everything; later ones what changed since the last.
        const changed = reviewed ? changedPaths(reviewed, translation) : undefined;
        const asked = changed
          ? questions.filter((question) => changed.includes(question.path))
          : questions;
        const prompt = changed
          ? reverificationPrompt(unit.fields, unit.context, translation, asked, open, changed)
          : verificationPrompt(unit.fields, unit.context, translation, asked);
        const verdict = await callCounted(
          callModel,
          {
            task: 'verify',
            model: settings.verifierModel,
            effort: settings.effort,
            system: verifier,
            prompt,
            schema: verdictSchema,
          },
          usage,
        );
        const errors = verdict.findings.filter((finding) => finding.severity === 'error');
        // A re-review sees only the changed fields: notes on the others still stand.
        notes = [
          ...(changed ? notes.filter((note) => !changed.includes(note.path)) : []),
          ...verdict.findings.filter((finding) => finding.severity === 'note'),
        ];
        reviewed = translation;
        open = errors.map(asProblem);
        round = { checks, questions: asked, ...(changed ? { changed } : {}), verifier: errors };
      }
      rounds.push(round);
      // Errors the verifier left open stay to be repaired until a review clears them.
      problems = [...checks, ...open];
      if (problems.length === 0 || attempt >= settings.attempts) break;
      translation = await translate(
        'repair',
        repairPrompt(unit.fields, unit.context, translation, problems),
      );
    }
    const report: UnitReport = {
      id: unit.id,
      ok: problems.length === 0,
      attempts: rounds.length,
      rounds,
      notes,
    };
    onUnit(report);
    return { report, translation };
  };

  const collection = collectionUnit(source);
  let first: Awaited<ReturnType<typeof translateUnit>>;
  try {
    first = await translateUnit(collection);
  } catch (error) {
    const problem = `A request failed for ${collection.id}: ${errorMessage(error)}`;
    return { ok: false, language, units: [], problem };
  }
  if (!first.report.ok) {
    const problem = 'Unresolved problems in the titles';
    return { ok: false, language, units: [first.report], problem };
  }
  const list = (value: Fields[string] | undefined) => (Array.isArray(value) ? value : []);
  const recipeIds = source.flatMap((section) => section.recipes.map((recipe) => recipe.id));
  const translatedTitles = list(first.translation.recipes);
  const recipeTitles = new Map(recipeIds.map((id, i) => [id, translatedTitles[i] ?? '']));

  const { results, failure } = await inPool(
    recipeUnits(source, recipeTitles),
    settings.concurrency,
    translateUnit,
  );
  const units = [first.report, ...results.map((result) => result.report)];
  if (failure) {
    const problem = `A request failed for ${failure.item.id}: ${errorMessage(failure.error)}`;
    return { ok: false, language, units, problem };
  }
  const candidate = assemble(
    source,
    list(first.translation.sections),
    recipeTitles,
    new Map(results.map((result) => [result.report.id, result.translation])),
    language,
  );
  const unresolved = units.filter((unit) => !unit.ok).map((unit) => unit.id);
  if (unresolved.length > 0) {
    const problem = `Unresolved problems in ${unresolved.length} unit(s): ${unresolved.join(', ')}`;
    return { ok: false, language, units, problem, candidate };
  }
  const parsed = cookbookSchema.safeParse(candidate);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`);
    const problem = `The assembled translation is invalid: ${issues.join('; ')}`;
    return { ok: false, language, units, problem, candidate };
  }
  return { ok: true, language, cookbook: parsed.data, units };
}
