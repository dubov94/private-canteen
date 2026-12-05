// Recipe IDs are URL paths relative to the language prefix: `/<section>/<recipe>`.
// The section segment is the source file name; both segments are lower-kebab-case.

import type { Cookbook } from './schema.ts';

const SEGMENT = '[a-z0-9]+(?:-[a-z0-9]+)*';
const SLUG = new RegExp(`^${SEGMENT}$`);
/** Longest segment: well within what the server accepts as one path segment. */
const MAX_SEGMENT = 80;

export function isSlug(value: string): boolean {
  return value.length <= MAX_SEGMENT && SLUG.test(value);
}

export function isRecipeId(value: string): boolean {
  const [empty, section, recipe, ...rest] = value.split('/');
  return (
    empty === '' &&
    rest.length === 0 &&
    section !== undefined &&
    recipe !== undefined &&
    isSlug(section) &&
    isSlug(recipe)
  );
}

/** Returns the section segment of a valid recipe ID. */
export function sectionOf(id: string): string {
  if (!isRecipeId(id)) throw new Error(`Invalid recipe ID: ${id}`);
  return id.slice(1, id.indexOf('/', 1));
}

/** A section's ID: the section segment its recipes share. */
export const sectionId = (section: { readonly recipes: readonly { readonly id: string }[] }) =>
  sectionOf(section.recipes[0]?.id ?? '');

/** Recipe ID → source-language title. */
export function titlesById(cookbook: Cookbook | undefined): Map<string, string> {
  return new Map(
    (cookbook ?? []).flatMap((section) =>
      section.recipes.map((recipe) => [recipe.id, recipe.title] as const),
    ),
  );
}

export interface IdentityChanges {
  /** IDs the baseline does not have. */
  readonly added: readonly { readonly id: string; readonly title: string }[];
  /** Baseline IDs that no longer exist: renamed, moved or removed recipes. */
  readonly removed: readonly { readonly id: string; readonly title: string }[];
  /** Baseline IDs now given to a recipe with a different title, through an override. */
  readonly retitled: readonly { readonly id: string; readonly from: string; readonly to: string }[];
}

/** Every change of identity between the baseline and the new cookbook, by recipe ID. */
export function identityChanges(baseline: Cookbook | undefined, next: Cookbook): IdentityChanges {
  const before = titlesById(baseline);
  const after = titlesById(next);
  const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return {
    added: [...after]
      .filter(([id]) => !before.has(id))
      .map(([id, title]) => ({ id, title }))
      .sort((a, b) => byId(a.id, b.id)),
    removed: [...before]
      .filter(([id]) => !after.has(id))
      .map(([id, title]) => ({ id, title }))
      .sort((a, b) => byId(a.id, b.id)),
    retitled: [...after]
      .flatMap(([id, to]) => {
        const from = before.get(id);
        return from !== undefined && from !== to ? [{ id, from, to }] : [];
      })
      .sort((a, b) => byId(a.id, b.id)),
  };
}

/** The changes that need explicit acceptance, one line each. */
export function disruptiveChanges(changes: IdentityChanges): string[] {
  return [
    ...changes.removed.map(({ id, title }) => `  ${id} ("${title}") would disappear`),
    ...changes.retitled.map(({ id, from, to }) => `  ${id} would move from "${from}" to "${to}"`),
  ];
}
