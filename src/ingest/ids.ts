// Stable recipe IDs (`/<section file>/<english-slug>`), kept outside the source:
//   1. the optional local overrides file (section → Russian title → slug), an explicit
//      escape hatch, e.g. to keep a renamed recipe's ID;
//   2. the baseline: the Russian cookbook of the current publication, by section and
//      exact Russian title;
//   3. for new recipes, an English slug proposed by the model during a full ingestion.
//      It may not be any ID the baseline uses, so an existing or disappearing ID is never
//      silently given to another recipe.
// Collisions are errors; every change of identity against the baseline is reported.

import { z } from 'zod';
import { isSlug, sectionOf, titlesById } from '../shared/ids.ts';
import type { Cookbook } from '../shared/schema.ts';
import type { SourceSection } from './markdown.ts';
import { type CallModel, callCounted, type Effort, type Usage } from './model.ts';
import { namingInstructions, namingPrompt } from './prompts.ts';

const slug = z.string().refine(isSlug, 'Expected a lower-kebab-case slug');

/** Section ID → Russian recipe title → recipe slug. */
export const idOverridesSchema = z.record(slug, z.record(z.string(), slug));
export type IdOverrides = z.infer<typeof idOverridesSchema>;

export interface NewRecipe {
  readonly section: string;
  readonly title: string;
}

export interface ResolvedIds {
  /** Recipe IDs by section ID, then Russian title. */
  readonly ids: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Recipes with no ID yet, in source order. */
  readonly unnamed: readonly NewRecipe[];
  /** Override entries that matched no recipe, e.g. after a title changed. */
  readonly unusedOverrides: readonly string[];
}

const key = (section: string, title: string) => `${section}\n${title}`;

export function resolveIds(
  sections: readonly SourceSection[],
  overrides: IdOverrides,
  baseline: Cookbook | undefined,
): ResolvedIds {
  const fromBaseline = new Map(
    [...titlesById(baseline)].map(([id, title]) => [key(sectionOf(id), title), id] as const),
  );
  const used = new Set<string>();
  const unnamed: NewRecipe[] = [];
  const problems: string[] = [];
  const ids = new Map<string, Map<string, string>>();

  for (const section of sections) {
    const titles = new Map<string, string>();
    const owners = new Map<string, string>();
    const seen = new Set<string>();
    for (const recipe of section.recipes) {
      if (seen.has(recipe.title)) {
        problems.push(`${section.id}.md "${recipe.title}" appears twice`);
        continue;
      }
      seen.add(recipe.title);
      const override = overrides[section.id]?.[recipe.title];
      if (override) used.add(key(section.id, recipe.title));
      const id = override
        ? `/${section.id}/${override}`
        : fromBaseline.get(key(section.id, recipe.title));
      if (!id) {
        unnamed.push({ section: section.id, title: recipe.title });
        continue;
      }
      const owner = owners.get(id);
      if (owner) problems.push(`${id} is claimed by "${owner}" and "${recipe.title}"`);
      owners.set(id, recipe.title);
      titles.set(recipe.title, id);
    }
    ids.set(section.id, titles);
  }
  if (problems.length > 0) {
    throw new Error(`${problems.join('\n')}\nResolve it with an entry in the overrides file.`);
  }

  const unusedOverrides = Object.entries(overrides).flatMap(([section, titles]) =>
    Object.keys(titles)
      .filter((title) => !used.has(key(section, title)))
      .map((title) => `${section}: "${title}"`),
  );
  return { ids, unnamed, unusedOverrides };
}

const namingSchema = z.strictObject({ slugs: z.array(z.string()) });

/**
 * English slugs for new recipes from one model request, as override entries for this run.
 * `reserved` holds every recipe ID that must not be reused: those of the baseline and
 * those already resolved. Anything unusable stops the run.
 */
export async function nameRecipes(
  recipes: readonly NewRecipe[],
  reserved: ReadonlySet<string>,
  callModel: CallModel,
  model: { readonly model: string; readonly effort: Effort },
  usage: Record<string, Usage>,
): Promise<IdOverrides> {
  const taken = (section: string) =>
    [...reserved].filter((id) => sectionOf(id) === section).map((id) => id.split('/')[2] ?? '');
  const { slugs } = await callCounted(
    callModel,
    {
      task: 'name',
      ...model,
      system: namingInstructions(),
      prompt: namingPrompt(recipes, taken),
      schema: namingSchema,
    },
    usage,
  );
  const overrides: Record<string, Record<string, string>> = {};
  const given = new Set<string>();
  const problems: string[] = slugs.length === recipes.length ? [] : ['wrong number of slugs'];
  recipes.forEach((recipe, i) => {
    const proposed = slugs[i] ?? '';
    const id = `/${recipe.section}/${proposed}`;
    if (!isSlug(proposed)) problems.push(`"${proposed}" is not a slug`);
    else if (reserved.has(id) || given.has(id)) problems.push(`${id} is already taken`);
    else {
      given.add(id);
      overrides[recipe.section] = { ...overrides[recipe.section], [recipe.title]: proposed };
    }
  });
  if (problems.length > 0) {
    throw new Error(
      `The model's names for ${recipes.length} new recipe(s) cannot be used: ${problems.join('; ')}.\n` +
        `Add these recipes to the overrides file:\n  ${recipes.map((r) => `${r.section}.md "${r.title}"`).join('\n  ')}`,
    );
  }
  return overrides;
}
