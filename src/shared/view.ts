// Page templates shared by the server (complete documents) and the browser
// (re-rendering the page shell during client-side navigation).

import { type Html, html } from './html.ts';
import {
  ARROW_BACK,
  ARROW_FORWARD,
  ARROW_OPEN,
  DURATION,
  GITHUB,
  PRINT,
  SERVINGS,
} from './icons.ts';
import { sectionId } from './ids.ts';
import { type Language, plural } from './languages.ts';
import { GLASS_MILLILITRES } from './measures.ts';
import type { Cookbook, Recipe, Section } from './schema.ts';
import { AUTHOR_URL, CANONICAL_ORIGIN, REPOSITORY_URL } from './site.ts';

/** Public paths of the built assets. */
export interface PageAssets {
  readonly styles: string;
  readonly script: string;
  /** Font files keyed `inter-<subset>`, `serif-<subset>` or `serif-italic-<subset>`. */
  readonly fonts: Readonly<Record<string, string>>;
  readonly icons: { readonly svg: string; readonly ico: string; readonly appleTouch: string };
}

/**
 * Favicons: browsers that support SVG prefer it; `sizes` on the ICO stops them choosing
 * the ICO instead, which remains for older browsers. iOS uses the touch icon.
 */
function iconLinks({ icons }: PageAssets): Html {
  return html`<link rel="icon" href="${icons.ico}" sizes="32x32"><link rel="icon" href="${icons.svg}" type="image/svg+xml"><link rel="apple-touch-icon" href="${icons.appleTouch}">`;
}

export interface RecipeEntry {
  readonly section: Section;
  readonly recipe: Recipe;
  readonly previous: Recipe | undefined;
  readonly next: Recipe | undefined;
}

export type PageModel =
  | {
      readonly kind: 'catalogue';
      readonly language: Language;
      readonly languages: readonly Language[];
      /** The publication's opaque content version (see the server's snapshot). */
      readonly version: string;
      readonly cookbook: Cookbook;
    }
  | {
      readonly kind: 'recipe';
      readonly language: Language;
      readonly languages: readonly Language[];
      readonly version: string;
      readonly cookbook: Cookbook;
      readonly entry: RecipeEntry;
      /** Sidebar sections to keep expanded besides the current one. */
      readonly openSections?: ReadonlySet<string>;
    }
  | { readonly kind: 'not-found' | 'unavailable'; readonly language: Language };

export function findRecipe(cookbook: Cookbook, id: string): RecipeEntry | undefined {
  const order = cookbook.flatMap((section) =>
    section.recipes.map((recipe) => ({ section, recipe })),
  );
  const index = order.findIndex(({ recipe }) => recipe.id === id);
  const found = order[index];
  if (!found) return undefined;
  return { ...found, previous: order[index - 1]?.recipe, next: order[index + 1]?.recipe };
}

/** Equipment is shown without the source's closing full stop; the data keeps it. */
export function displayEquipment(equipment: string): string {
  return equipment.replace(/\.$/, '');
}

/** "6 (12 pancakes)" becomes "6 servings (12 pancakes)", pluralised for the language. */
export function displayServings(language: Language, servings: string): string {
  const match = /^(\d+(?:\s*[–-]\s*(\d+))?)(.*)$/s.exec(servings);
  if (!match) return `${language.ui.servings}: ${servings}`;
  const [, amount = '', upper, rest = ''] = match;
  const count = Number(upper ?? amount);
  return `${amount} ${plural(language, count, language.ui.servingForms)}${rest}`;
}

export function pageTitle(model: PageModel): string {
  const { ui } = model.language;
  switch (model.kind) {
    case 'catalogue':
    case 'unavailable':
      return ui.brand;
    case 'recipe':
      return `${model.entry.recipe.title} — ${ui.brand}`;
    case 'not-found':
      return `${ui.notFound} — ${ui.brand}`;
  }
}

const pathOf = (model: PageModel) => (model.kind === 'recipe' ? model.entry.recipe.id : '');

function header(model: PageModel): Html {
  const { language } = model;
  const { ui } = language;
  const path = pathOf(model);
  // A switcher appears only when there is another published language to switch to.
  const switcher =
    (model.kind === 'catalogue' || model.kind === 'recipe') &&
    model.languages.length > 1 &&
    html`<div class="langs">${model.languages.map(
      (other, i) =>
        html`${i > 0 && html`<span aria-hidden="true">/</span>`}<a href="/${other.code}${path}" lang="${other.locale}" hreflang="${other.locale}" data-language="${other.code}"${
          other.code === language.code ? html` aria-current="true"` : ''
        }>${other.label}</a>`,
    )}</div>`;
  return html`<header class="top">${
    model.kind !== 'catalogue' && html`<a class="brand" href="/${language.code}">${ui.brand}</a>`
  }<nav class="tools" aria-label="${ui.links}"><a class="github" href="${REPOSITORY_URL}" target="_blank" rel="noopener noreferrer" aria-label="${ui.repository}" title="${ui.repository}">${GITHUB}</a>${switcher}</nav></header>`;
}

function recipeLink(language: Language, recipe: Recipe, current = false): Html {
  return html`<a class="recipe-link" href="/${language.code}${recipe.id}" data-id="${recipe.id}"${
    current ? html` aria-current="page"` : ''
  }><span class="recipe-name">${recipe.title}</span>${ARROW_OPEN}</a>`;
}

/** Keeps the raised count attached to the final word, however the heading wraps. */
function sectionHeading(language: Language, section: Section): Html {
  const count = section.recipes.length;
  const split = section.title.lastIndexOf(' ') + 1;
  return html`<span class="section-title">${section.title.slice(0, split)}<span class="section-tail">${section.title.slice(split)}<sup aria-hidden="true">${count}</sup><span class="sr">, ${count} ${plural(language, count, language.ui.recipes)}</span></span></span>`;
}

/* Catalogue */

/** The brand as two words: upright sans, then italic serif. */
function masthead(language: Language): Html {
  const { brand } = language.ui;
  const space = brand.indexOf(' ');
  return html`<h1><span>${brand.slice(0, space)}</span> <span class="word2">${brand.slice(space + 1)}</span></h1>`;
}

function collectionSummary(language: Language, cookbook: Cookbook): Html {
  const { ui } = language;
  const [before, link, after] = ui.subtitle;
  const recipes = cookbook.reduce((sum, section) => sum + section.recipes.length, 0);
  const sections = cookbook.length;
  return html`<div class="hero-meta"><p class="subtitle">${before}<a href="${AUTHOR_URL}" target="_blank" rel="noopener noreferrer">${link}</a>${after}</p><p class="count">${recipes} ${plural(language, recipes, ui.recipes)} · ${sections} ${plural(language, sections, ui.sections)}</p></div>`;
}

function catalogueSection(language: Language, section: Section): Html {
  const id = `section-${sectionId(section)}`;
  const items = section.recipes.map((recipe) => html`<li>${recipeLink(language, recipe)}</li>`);
  return html`<section class="section" aria-labelledby="${id}"><h2 id="${id}">${sectionHeading(language, section)}</h2><ul class="recipe-list">${items}</ul></section>`;
}

function catalogue(language: Language, cookbook: Cookbook): Html {
  const sections = cookbook.map((section) => catalogueSection(language, section));
  return html`<main><section class="hero">${masthead(language)}${collectionSummary(language, cookbook)}</section><div class="index">${sections}</div></main>`;
}

/* Recipe */

type RecipeModel = Extract<PageModel, { kind: 'recipe' }>;

function back(language: Language, className: string): Html {
  return html`<a class="${className}" href="/${language.code}">${ARROW_BACK}${language.ui.allRecipes}</a>`;
}

/** The whole catalogue as collapsible sections; the current one is always open. */
function sidebar({ language, cookbook, entry, openSections }: RecipeModel): Html {
  const current = sectionId(entry.section);
  const sections = cookbook.map((section) => {
    const id = sectionId(section);
    const open = id === current || openSections?.has(id);
    const items = section.recipes.map(
      (recipe) => html`<li>${recipeLink(language, recipe, recipe.id === entry.recipe.id)}</li>`,
    );
    return html`<details class="sidegroup" data-section="${id}"${open ? html` open` : ''}><summary>${section.title}</summary><ul class="recipe-list">${items}</ul></details>`;
  });
  return html`<aside class="sidebar"><nav class="sideinner" aria-label="${language.ui.contents}">${back(language, 'back')}${sections}</nav></aside>`;
}

function recipeMeta(language: Language, recipe: Recipe): Html {
  const servings = displayServings(language, recipe.servings);
  return html`<div class="meta"><span>${SERVINGS}${servings}</span><span>${DURATION}${recipe.duration}</span><button class="print" type="button" data-print hidden>${PRINT}${language.ui.print}</button></div>`;
}

/** Ingredients as checkboxes; progress and reset appear once the script runs. */
function ingredients(language: Language, recipe: Recipe): Html {
  const { ui } = language;
  const items = recipe.ingredients.map(
    (item, i) =>
      html`<li><label><input type="checkbox" data-ingredient="${i}"><span>${item}</span></label></li>`,
  );
  const equipment = recipe.equipment && displayEquipment(recipe.equipment);
  return html`<section class="ingredients" aria-labelledby="ingredients-title"><h2 id="ingredients-title">${ui.ingredients}</h2><div class="ingredient-content"><ul class="ingredient-list">${items}</ul><div class="progress" hidden><span data-progress></span><button class="reset" type="button" data-reset>${ui.reset}</button></div>${
    equipment && html`<section class="extra"><h3>${ui.equipment}</h3><p>${equipment}</p></section>`
  }</div></section>`;
}

function method(language: Language, recipe: Recipe): Html {
  const { ui } = language;
  const steps = recipe.steps.map((step) => html`<li>${step}</li>`);
  return html`<section class="method" aria-labelledby="method-title"><h2 id="method-title">${ui.method}</h2><div class="method-content"><ol class="steps">${steps}</ol><section class="extra"><h3>${ui.storage}</h3><p>${recipe.storage}</p></section></div></section>`;
}

function adjacentRecipes(language: Language, { previous, next }: RecipeEntry): Html | undefined {
  if (!previous && !next) return undefined;
  const { ui } = language;
  const link = (recipe: Recipe, rel: string, label: Html, className: string) =>
    html`<a class="${className}" href="/${language.code}${recipe.id}" rel="${rel}"><span class="adjacent-label">${label}</span><span class="adjacent-name">${recipe.title}</span></a>`;
  const before =
    previous && link(previous, 'prev', html`${ARROW_BACK}${ui.previous}`, 'adjacent-link');
  const after =
    next && link(next, 'next', html`${ui.next}${ARROW_FORWARD}`, 'adjacent-link adjacent-next');
  return html`<nav class="adjacent" aria-label="${ui.otherRecipes}">${before}${after}</nav>`;
}

function recipePage(model: RecipeModel): Html {
  const { language, entry } = model;
  const { section, recipe } = entry;
  return html`<main><div class="detail">${sidebar(model)}<article class="article">${back(language, 'back mobileback')}<p class="eyebrow"><span class="section-title">${section.title}</span></p><h1 tabindex="-1"><span class="recipe-name">${recipe.title}</span></h1>${recipeMeta(language, recipe)}<div class="recipebody">${ingredients(language, recipe)}${method(language, recipe)}</div>${adjacentRecipes(language, entry)}</article></div></main>`;
}

/* Messages */

function message(language: Language, text: string, withLink: boolean): Html {
  return html`<main><section class="message"><h1>${text}</h1>${withLink && back(language, 'back')}</section></main>`;
}

/** Everything inside `.shell`: header, main content and footer. */
export function renderShell(model: PageModel): Html {
  const { language } = model;
  const main =
    model.kind === 'catalogue'
      ? catalogue(language, model.cookbook)
      : model.kind === 'recipe'
        ? recipePage(model)
        : message(
            language,
            model.kind === 'not-found' ? language.ui.notFound : language.ui.unavailable,
            model.kind === 'not-found',
          );
  return html`${header(model)}${main}<footer class="foot"><span>${language.ui.brand}</span><span>1 ${language.ui.glass} = ${GLASS_MILLILITRES} ${language.ui.millilitres}</span></footer>`;
}

function fontPreloads(model: PageModel, assets: PageAssets): Html[] {
  const subsets = model.language.scripts.map((script) => script.toLowerCase());
  const serif =
    model.kind === 'catalogue' ? 'serif-italic' : model.kind === 'recipe' ? 'serif' : '';
  const keys = [
    ...subsets.map((subset) => `inter-${subset}`),
    ...(serif ? subsets.map((subset) => `${serif}-${subset}`) : []),
  ];
  return keys.flatMap((key) => {
    const href = assets.fonts[key];
    return href
      ? [html`<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>`]
      : [];
  });
}

/** The canonical URL and its language alternates; the client replaces them on navigation. */
export function pageLinks(model: PageModel): Html {
  if (model.kind !== 'catalogue' && model.kind !== 'recipe') return html``;
  const path = pathOf(model);
  return html`<link rel="canonical" href="${CANONICAL_ORIGIN}/${model.language.code}${path}">${model.languages.map(
    (other) =>
      html`<link rel="alternate" hreflang="${other.locale}" href="${CANONICAL_ORIGIN}/${other.code}${path}">`,
  )}`;
}

export function renderDocument(model: PageModel, assets?: PageAssets): string {
  const { language } = model;
  const page = model.kind === 'catalogue' || model.kind === 'recipe' ? model : undefined;
  // theme-color repeats the paper colour token; meta tags cannot read CSS variables.
  const head = html`<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#f8f5ed"><title>${pageTitle(model)}</title>${
    assets &&
    html`${iconLinks(assets)}${fontPreloads(model, assets)}<link rel="stylesheet" href="${assets.styles}"><script type="module" src="${assets.script}"></script>`
  }${pageLinks(model)}`;
  const root = html`<html lang="${language.locale}"${
    page
      ? html` data-languages="${page.languages.map((other) => other.code).join(' ')}" data-version="${page.version}"`
      : ''
  }><head>${head}</head><body><div class="shell">${renderShell(model)}</div></body></html>`;
  return `<!doctype html>\n${root.value}\n`;
}
