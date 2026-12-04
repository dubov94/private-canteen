// Configured languages. Russian is the source and the default. Adding a language means
// an entry here with its interface text, optionally measure renderings
// (src/ingest/units.ts) and conventions (src/ingest/prompts.ts), and a new ingestion.

/** Word forms for `Intl.PluralRules` categories; `other` is the fallback. */
export type PluralForms = Readonly<Partial<Record<Intl.LDMLPluralRule, string>>> & {
  readonly other: string;
};

export interface UiStrings {
  readonly brand: string;
  /** Subtitle text before, inside and after the link to the author's site. */
  readonly subtitle: readonly [before: string, link: string, after: string];
  readonly links: string;
  readonly repository: string;
  readonly contents: string;
  readonly allRecipes: string;
  readonly recipes: PluralForms;
  readonly sections: PluralForms;
  /** Label for servings that do not start with a number. */
  readonly servings: string;
  readonly servingForms: PluralForms;
  readonly print: string;
  readonly ingredients: string;
  readonly equipment: string;
  readonly method: string;
  readonly storage: string;
  /** Joins checked and total ingredient counts: "3 of 11". */
  readonly of: string;
  readonly reset: string;
  readonly otherRecipes: string;
  readonly previous: string;
  readonly next: string;
  readonly notFound: string;
  readonly unavailable: string;
  /** The cookbook's glass measure and the millilitre, for the footer note on its size. */
  readonly glass: string;
  readonly millilitres: string;
}

/** Unicode script names of the writing systems an edition uses. */
export type Script = 'Latin' | 'Cyrillic';

export interface Language {
  /** Public identifier and URL segment, e.g. `en`. */
  readonly code: string;
  /** BCP 47 tag used for `lang` attributes, collation and translation, e.g. `en-GB`. */
  readonly locale: string;
  /** Label in the language switcher. */
  readonly label: string;
  /** The language's name in English, as used in translation instructions. */
  readonly name: string;
  /**
   * The writing systems of the edition's text, most used first: the font subsets preloaded
   * for its pages, and the only letters a translation into it may contain.
   */
  readonly scripts: readonly Script[];
  readonly ui: UiStrings;
}

export const SOURCE_LANGUAGE: Language = {
  code: 'ru',
  locale: 'ru',
  label: 'RU',
  name: 'Russian',
  scripts: ['Cyrillic', 'Latin'],
  ui: {
    brand: 'Частный общепит',
    subtitle: ['', 'Личная', ' коллекция рецептов'],
    links: 'Ссылки и язык',
    repository: 'Исходный код на GitHub',
    contents: 'Оглавление',
    allRecipes: 'Все рецепты',
    recipes: { one: 'рецепт', few: 'рецепта', many: 'рецептов', other: 'рецепта' },
    sections: { one: 'раздел', few: 'раздела', many: 'разделов', other: 'раздела' },
    servings: 'Порции',
    servingForms: { one: 'порция', few: 'порции', many: 'порций', other: 'порции' },
    print: 'Печать',
    ingredients: 'Ингредиенты',
    equipment: 'Оборудование',
    method: 'Приготовление',
    storage: 'Хранение',
    of: 'из',
    reset: 'Сбросить',
    otherRecipes: 'Другие рецепты',
    previous: 'Предыдущий рецепт',
    next: 'Следующий рецепт',
    notFound: 'Страница не найдена',
    unavailable: 'Рецепты временно недоступны. Попробуйте зайти позже.',
    glass: 'стакан',
    millilitres: 'мл',
  },
};

export const LANGUAGES: readonly Language[] = [
  SOURCE_LANGUAGE,
  {
    code: 'en',
    locale: 'en-GB',
    label: 'EN',
    name: 'British English',
    scripts: ['Latin'],
    ui: {
      brand: 'Private Canteen',
      subtitle: ['A ', 'personal', ' collection of recipes'],
      links: 'Links and language',
      repository: 'Source code on GitHub',
      contents: 'Contents',
      allRecipes: 'All recipes',
      recipes: { one: 'recipe', other: 'recipes' },
      sections: { one: 'section', other: 'sections' },
      servings: 'Servings',
      servingForms: { one: 'serving', other: 'servings' },
      print: 'Print',
      ingredients: 'Ingredients',
      equipment: 'Equipment',
      method: 'Method',
      storage: 'Storage',
      of: 'of',
      reset: 'Reset',
      otherRecipes: 'Other recipes',
      previous: 'Previous recipe',
      next: 'Next recipe',
      notFound: 'Page not found',
      unavailable: 'The recipes are temporarily unavailable. Please try again later.',
      glass: 'cup',
      millilitres: 'ml',
    },
  },
];

export function findLanguage(code: string): Language | undefined {
  return LANGUAGES.find((language) => language.code === code);
}

export function plural(language: Language, count: number, forms: PluralForms): string {
  return forms[new Intl.PluralRules(language.locale).select(count)] ?? forms.other;
}
