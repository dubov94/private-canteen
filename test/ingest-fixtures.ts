// Invented section sources in the archive's Markdown format.

export interface FixtureRecipe {
  readonly title: string;
  readonly meta?: string;
  readonly ingredients?: readonly string[];
  readonly equipment?: string;
  readonly steps?: readonly string[];
  readonly storage?: string;
}

export function sectionMarkdown(title: string, recipes: readonly FixtureRecipe[]): string {
  return `## ${title}\n\n${recipes
    .map((recipe) =>
      [
        `### ${recipe.title}`,
        '',
        `*${recipe.meta ?? 'Порций: 4 | Время: 30–40 минут'}*`,
        '',
        '**Ингредиенты:**',
        '',
        ...(recipe.ingredients ?? ['Мука — 200 г', 'Соль — ½ чайной ложки']).map((i) => `- ${i}`),
        '',
        ...(recipe.equipment ? [`**Оборудование:** ${recipe.equipment}`, ''] : []),
        '**Инструкция:**',
        '',
        ...(recipe.steps ?? ['Смешайте.', 'Выпекайте 20-25 минут.']).map(
          (s, i) => `${i + 1}. ${s}`,
        ),
        '',
        `**Хранение:** ${recipe.storage ?? 'Храните до 2 дней.'}`,
      ].join('\n'),
    )
    .join('\n\n')}\n`;
}

/** The source Markdown of a section of an existing cookbook, recipes in their given order. */
export function markdownOf(section: {
  title: string;
  recipes: readonly {
    title: string;
    servings: string;
    duration: string;
    ingredients: readonly string[];
    equipment?: string | undefined;
    steps: readonly string[];
    storage: string;
  }[];
}): string {
  return sectionMarkdown(
    section.title,
    section.recipes.map((recipe) => ({
      title: recipe.title,
      meta: `Порций: ${recipe.servings} | Время: ${recipe.duration}`,
      ingredients: recipe.ingredients,
      ...(recipe.equipment ? { equipment: recipe.equipment } : {}),
      steps: recipe.steps,
      storage: recipe.storage,
    })),
  );
}

/** Text that must never leave the archive: it is only ever placed in main.md. */
export const MAIN_SENTINEL = 'MAIN-SENTINEL-7f3c';
