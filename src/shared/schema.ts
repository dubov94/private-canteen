// The public data contract: `GET /:lang/recipes.json` returns a `Cookbook`.
// Every language uses this exact shape; the language is given by the URL.

import { z } from 'zod';
import { isRecipeId, sectionOf } from './ids.ts';

const text = z
  .string()
  .refine(
    (value) => value !== '' && value.trim() === value,
    'Expected non-empty text without surrounding whitespace',
  );

const recipeSchema = z.strictObject({
  id: z.string().refine(isRecipeId, 'Expected an ID such as /section/recipe'),
  title: text,
  servings: text,
  duration: text,
  ingredients: z.array(text).min(1),
  equipment: text.optional(),
  steps: z.array(text).min(1),
  storage: text,
});

const sectionSchema = z.strictObject({
  title: text,
  recipes: z.array(recipeSchema).min(1),
});

export const cookbookSchema = z
  .array(sectionSchema)
  .min(1)
  .superRefine((sections, ctx) => {
    // Failed element refinements do not stop this check, so malformed IDs are
    // skipped here; they are already reported by the recipe schema.
    const sectionIds = new Set<string>();
    const recipeIds = new Set<string>();
    sections.forEach((section, s) => {
      let sectionId: string | undefined;
      section.recipes.forEach((recipe, r) => {
        if (!isRecipeId(recipe.id)) return;
        const path = [s, 'recipes', r, 'id'];
        sectionId ??= sectionOf(recipe.id);
        if (sectionOf(recipe.id) !== sectionId) {
          ctx.addIssue({
            code: 'custom',
            message: `Recipe ${recipe.id} does not belong to section ${sectionId}`,
            path,
          });
        }
        if (recipeIds.has(recipe.id)) {
          ctx.addIssue({ code: 'custom', message: `Duplicate recipe ID ${recipe.id}`, path });
        }
        recipeIds.add(recipe.id);
      });
      if (sectionId === undefined) return;
      if (sectionIds.has(sectionId)) {
        ctx.addIssue({
          code: 'custom',
          message: `Section ${sectionId} appears more than once`,
          path: [s],
        });
      }
      sectionIds.add(sectionId);
    });
  });

export type Recipe = z.infer<typeof recipeSchema>;
export type Section = z.infer<typeof sectionSchema>;
export type Cookbook = z.infer<typeof cookbookSchema>;

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** One language's published bytes as a cookbook; errors never quote the content. */
export function parseEdition(file: string, bytes: Uint8Array): Cookbook {
  let data: unknown;
  try {
    data = JSON.parse(utf8.decode(bytes));
  } catch {
    throw new Error(`${file} is not valid UTF-8 JSON`);
  }
  const result = cookbookSchema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`${file} does not match the schema: ${issues.join('; ')}`);
  }
  return result.data;
}

/** Per recipe ID: its section and the shape of its lists, which every edition shares. */
function structure(cookbook: Cookbook): Map<string, string> {
  return new Map(
    cookbook.flatMap((section) =>
      section.recipes.map((recipe) => [
        recipe.id,
        `${recipe.ingredients.length} ${recipe.steps.length} ${recipe.equipment !== undefined}`,
      ]),
    ),
  );
}

/**
 * Checks that every edition has exactly the recipes of `source`, with the same IDs (and
 * so sections), list lengths and optional fields. Ingredient checks and navigation
 * between languages rely on this. Errors name recipe IDs, never content.
 */
export function checkEditions(source: Cookbook, editions: ReadonlyMap<string, Cookbook>) {
  const expected = structure(source);
  for (const [name, edition] of editions) {
    const actual = structure(edition);
    const ids = new Set([...expected.keys(), ...actual.keys()]);
    for (const id of ids) {
      if (actual.get(id) !== expected.get(id)) {
        const problem = !actual.has(id)
          ? 'is missing'
          : !expected.has(id)
            ? 'is not in the source'
            : 'has a different structure';
        throw new Error(`${name}: recipe ${id} ${problem}`);
      }
    }
  }
}
