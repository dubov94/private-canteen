// Ingestion has two entry points with clear boundaries:
//   - `checkSource`: archive → parsed sections → IDs → the Russian cookbook, validated.
//     Free and read-only: no model calls, nothing written.
//   - `ingest`: the same, then English slugs for new recipes and a complete new
//     translation into every other configured language, final validation, and a new
//     publication in the local output store. The previous publication stays current
//     unless every step succeeds. A report describes the run, however it ends.
// Existing recipe IDs come from the baseline, the Russian cookbook of the current
// publication, never implicitly from local output.

import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sha256 } from '../publication/publication.ts';
import {
  disruptiveChanges,
  type IdentityChanges,
  identityChanges,
  titlesById,
} from '../shared/ids.ts';
import { LANGUAGES, type Language, SOURCE_LANGUAGE } from '../shared/languages.ts';
import { recipesFile } from '../shared/publication.ts';
import { type Cookbook, checkEditions, cookbookSchema } from '../shared/schema.ts';
import { DEFAULT_LIMITS, readArchive } from './archive.ts';
import { type IdOverrides, idOverridesSchema, nameRecipes, resolveIds } from './ids.ts';
import { parseSection, type SourceSection } from './markdown.ts';
import { type CallModel, errorMessage, type Usage } from './model.ts';
import { writeOutput } from './output.ts';
import { sortByTitle } from './sort.ts';
import {
  type LanguageResult,
  type TranslationSettings,
  translateCookbook,
  type UnitReport,
} from './translate.ts';

export interface SourceOptions {
  readonly archive: string;
  /** The Russian cookbook of the current publication: the authority for existing IDs. */
  readonly baseline: Cookbook | undefined;
  readonly overridesFile: string;
  /** Allow baseline IDs to disappear or to change recipe. */
  readonly acceptIdChanges: boolean;
}

export interface IngestOptions extends SourceOptions {
  /** The local publication store for validated output. */
  readonly outputDir: string;
  /** Where the run's report is written; rejected candidates are written beside it. */
  readonly reportFile: string;
  readonly callModel: CallModel;
  readonly settings: TranslationSettings;
  /** Languages to produce; defaults to the configured ones. */
  readonly languages?: readonly Language[];
  readonly onUnit?: (language: Language, report: UnitReport) => void;
}

export interface SourceCheck {
  readonly cookbook: Cookbook;
  readonly changes: IdentityChanges;
  readonly ignoredEntries: readonly string[];
  readonly unusedOverrides: readonly string[];
}

export interface IngestResult extends SourceCheck {
  /** Slugs given to new recipes in this run. */
  readonly named: IdOverrides;
  readonly publication: string;
  /** The previous local publication's prefix, if it could not be removed. */
  readonly leftover?: string;
  /** Tokens per model for the whole run. */
  readonly usage: Readonly<Record<string, Usage>>;
}

/** The steps of a full run, as named in the report when one fails. */
type Stage = 'source' | 'naming' | 'translation' | 'validation' | 'writing';

async function readJsonIfPresent(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`${path} cannot be read: ${errorMessage(error)}`);
  }
}

/** Sections and recipes in Russian collation order (case-insensitive, е and ё alike). */
function buildCookbook(
  sections: readonly SourceSection[],
  ids: ReadonlyMap<string, ReadonlyMap<string, string>>,
): Cookbook {
  const { locale } = SOURCE_LANGUAGE;
  const sorted = sortByTitle(sections, locale, (section) => ({
    title: section.title,
    sourceTitle: section.title,
    id: section.id,
  }));
  return sorted.map((section) => {
    const recipes = section.recipes.map((recipe) => ({
      id: ids.get(section.id)?.get(recipe.title) ?? '',
      title: recipe.title,
      servings: recipe.servings,
      duration: recipe.duration,
      ingredients: [...recipe.ingredients],
      ...(recipe.equipment === undefined ? {} : { equipment: recipe.equipment }),
      steps: [...recipe.steps],
      storage: recipe.storage,
    }));
    return {
      title: section.title,
      recipes: sortByTitle(recipes, locale, (recipe) => ({
        title: recipe.title,
        sourceTitle: recipe.title,
        id: recipe.id,
      })),
    };
  });
}

async function readSource(options: SourceOptions) {
  if ((await stat(options.archive)).size > DEFAULT_LIMITS.archiveBytes) {
    throw new Error(`The archive is larger than ${DEFAULT_LIMITS.archiveBytes} bytes`);
  }
  const bytes = await readFile(options.archive);
  const archive = await readArchive(bytes, DEFAULT_LIMITS);

  const sections: SourceSection[] = [];
  const errors: string[] = [];
  for (const [name, markdown] of archive.sections) {
    try {
      sections.push(parseSection(name, markdown));
    } catch (error) {
      errors.push(errorMessage(error));
    }
  }
  if (errors.length > 0) throw new Error(errors.join('\n'));

  const overrides = idOverridesSchema.safeParse(
    (await readJsonIfPresent(options.overridesFile)) ?? {},
  );
  if (!overrides.success) {
    throw new Error(`${options.overridesFile} is invalid: ${overrides.error.issues[0]?.message}`);
  }
  return {
    sections,
    overrides: overrides.data,
    ignored: archive.ignored,
    archiveSha256: sha256(bytes),
  };
}

/** The Russian cookbook once every recipe has an ID; stops on unaccepted identity changes. */
function sourceCookbook(
  options: SourceOptions,
  sections: readonly SourceSection[],
  ids: ReadonlyMap<string, ReadonlyMap<string, string>>,
) {
  const cookbook = cookbookSchema.parse(buildCookbook(sections, ids));
  const changes = identityChanges(options.baseline, cookbook);
  const disruptive = disruptiveChanges(changes);
  if (disruptive.length > 0 && !options.acceptIdChanges) {
    throw new Error(
      [
        'Published recipe IDs would change:',
        ...disruptive,
        'Keep a renamed recipe’s ID with an override, or rerun with --accept-id-changes.',
      ].join('\n'),
    );
  }
  return { cookbook, changes };
}

const describeUnnamed = (recipes: readonly { section: string; title: string }[]) =>
  recipes.map((recipe) => `${recipe.section}.md "${recipe.title}"`).join('\n  ');

/** Validates the source and its IDs without calling a model or writing anything. */
export async function checkSource(options: SourceOptions): Promise<SourceCheck> {
  const source = await readSource(options);
  const resolved = resolveIds(source.sections, source.overrides, options.baseline);
  if (resolved.unnamed.length > 0) {
    throw new Error(
      `${resolved.unnamed.length} new recipe(s) have no ID yet; a full ingestion names them:\n  ${describeUnnamed(resolved.unnamed)}`,
    );
  }
  return {
    ...sourceCookbook(options, source.sections, resolved.ids),
    ignoredEntries: source.ignored,
    unusedOverrides: resolved.unusedOverrides,
  };
}

const merge = (a: IdOverrides, b: IdOverrides): IdOverrides =>
  Object.fromEntries(
    [...new Set([...Object.keys(a), ...Object.keys(b)])].map((section) => [
      section,
      { ...a[section], ...b[section] },
    ]),
  );

/**
 * A full run: names new recipes, translates everything from scratch, validates, and
 * writes a new local publication. The report is written however the run ends.
 */
export async function ingest(options: IngestOptions): Promise<IngestResult> {
  const createdAt = new Date().toISOString();
  const reportDir = dirname(options.reportFile);
  await mkdir(reportDir, { recursive: true });
  for (const name of await readdir(reportDir)) {
    if (/^candidate_.*\.json$/.test(name)) await rm(join(reportDir, name));
  }

  const usage: Record<string, Usage> = {};
  const results: LanguageResult[] = [];
  const candidates: string[] = [];
  let stage: Stage = 'source';
  let archive: string | undefined;
  let named: IdOverrides = {};
  let changes: IdentityChanges | undefined;
  let outcome: { ok: true; publication: string } | { ok: false; stage: Stage; problem: string } = {
    ok: false,
    stage,
    problem: 'unfinished',
  };
  try {
    const source = await readSource(options);
    archive = source.archiveSha256;
    let resolved = resolveIds(source.sections, source.overrides, options.baseline);
    const { unusedOverrides } = resolved;
    if (resolved.unnamed.length > 0) {
      stage = 'naming';
      const reserved = new Set([
        ...titlesById(options.baseline).keys(),
        ...[...resolved.ids.values()].flatMap((titles) => [...titles.values()]),
      ]);
      const { model, effort } = options.settings;
      named = await nameRecipes(
        resolved.unnamed,
        reserved,
        options.callModel,
        { model, effort },
        usage,
      );
      resolved = resolveIds(source.sections, merge(source.overrides, named), options.baseline);
      if (resolved.unnamed.length > 0) {
        throw new Error(`Recipes left without an ID:\n  ${describeUnnamed(resolved.unnamed)}`);
      }
      stage = 'source';
    }
    const prepared = sourceCookbook(options, source.sections, resolved.ids);
    changes = prepared.changes;

    stage = 'translation';
    const books = new Map<string, Cookbook>([[SOURCE_LANGUAGE.code, prepared.cookbook]]);
    const languages = (options.languages ?? LANGUAGES).filter(
      (language) => language.code !== SOURCE_LANGUAGE.code,
    );
    for (const language of languages) {
      const result = await translateCookbook(
        prepared.cookbook,
        language,
        options.callModel,
        options.settings,
        usage,
        (unit) => options.onUnit?.(language, unit),
      );
      results.push(result);
      if (!result.ok) {
        if (result.candidate !== undefined) {
          const file = join(reportDir, `candidate_${recipesFile(language.code)}`);
          await writeFile(file, `${JSON.stringify(result.candidate, null, 2)}\n`);
          candidates.push(file);
        }
        throw new Error(`${language.code}: ${result.problem}`);
      }
      books.set(language.code, result.cookbook);
    }

    stage = 'validation';
    checkEditions(
      prepared.cookbook,
      new Map([...books].map(([code, book]) => [recipesFile(code), book])),
    );

    stage = 'writing';
    const { manifest, leftover } = await writeOutput(options.outputDir, books, {
      createdAt,
      archive: source.archiveSha256,
      settings: options.settings,
    });
    outcome = { ok: true, publication: manifest.publication };
    return {
      cookbook: prepared.cookbook,
      changes,
      ignoredEntries: source.ignored,
      unusedOverrides,
      named,
      publication: manifest.publication,
      ...(leftover ? { leftover } : {}),
      usage,
    };
  } catch (error) {
    outcome = { ok: false, stage, problem: errorMessage(error) };
    throw error;
  } finally {
    const report = {
      createdAt,
      archive,
      baselineRecipes: options.baseline ? titlesById(options.baseline).size : null,
      settings: options.settings,
      outcome,
      usage,
      named,
      changes,
      candidates,
      languages: results.map((result) => ({
        code: result.language.code,
        ok: result.ok,
        ...(result.ok ? {} : { problem: result.problem }),
        units: result.units,
      })),
    };
    await writeFile(options.reportFile, `${JSON.stringify(report, null, 2)}\n`);
  }
}
