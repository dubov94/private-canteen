// Client-side rendering of same-site navigations, used where the Navigation API exists.
// Each navigation renders the destination in one synchronous DOM update that is complete
// on its own; a view transition only animates between the before and after snapshots,
// so a skipped, interrupted or unsupported transition never leaves the page inconsistent.
// Anything unexpected falls back to the server by reloading the destination URL, and so
// does data from a different publication than the page's: the server then renders the
// destination from the new publication, with its sidebar, languages and links.

import type { Cookbook } from '../shared/schema.ts';
import { findRecipe, type PageModel, pageLinks, pageTitle, renderShell } from '../shared/view.ts';
import { loadCookbook } from './data.ts';
import { fontsReady, warmFonts } from './fonts.ts';
import { documentVersion, parseRoute, published, type Route, sameRoute } from './route.ts';
import { markCurrentRecipe, openSidebarSections } from './sidebar.ts';

/** The navigation context; CSS selects the matching transition from `<html data-motion>`. */
type Motion = 'open' | 'close' | 'switch' | 'language';

interface Options {
  /** The element whose content is the rendered page (header, main content and footer). */
  readonly shell: HTMLElement;
  readonly initial: Route;
  readonly reducedMotion: MediaQueryList;
  /** Called after each render, with the page's content already in the document. */
  readonly onRender: (route: Route) => void;
}

const root = document.documentElement;

function motionBetween(from: Route, to: Route): Motion {
  if (from.id === to.id) return 'language';
  if (!from.id) return 'open';
  if (!to.id) return 'close';
  return 'switch';
}

function pageModel(route: Route, cookbook: Cookbook): PageModel | undefined {
  const base = {
    language: route.language,
    languages: published,
    version: documentVersion,
    cookbook,
  };
  if (!route.id) return { kind: 'catalogue', ...base };
  const entry = findRecipe(cookbook, route.id);
  return entry && { kind: 'recipe', ...base, entry, openSections: openSidebarSections() };
}

function scrollToY(top: number) {
  window.scrollTo({ top, behavior: 'instant' });
}

/** The scroll position at which the sidebar is pinned and the recipe starts at the top. */
function recipeTop(): number {
  const article = document.querySelector('.article');
  if (!article) return 0;
  const sticky = Number.parseFloat(getComputedStyle(root).getPropertyValue('--sticky-top')) || 0;
  return Math.max(0, article.getBoundingClientRect().top + window.scrollY - sticky);
}

function catalogueLink(id: string | undefined): HTMLElement | null {
  return id ? document.querySelector<HTMLElement>(`.index [data-id="${CSS.escape(id)}"]`) : null;
}

/** Pairs a catalogue entry with the recipe page's titles for the travelling-title animation. */
function nameSharedTitles(id: string | undefined) {
  const link = catalogueLink(id);
  const name = link?.querySelector<HTMLElement>('.recipe-name');
  const section = link?.closest('.section')?.querySelector<HTMLElement>('.section-title');
  if (name) name.style.viewTransitionName = 'recipe-title';
  if (section) section.style.viewTransitionName = 'section-title';
}

function clearSharedTitles() {
  for (const element of document.querySelectorAll<HTMLElement>(
    '.index .recipe-name, .index .section-title',
  )) {
    element.style.viewTransitionName = '';
  }
}

export function enableClientNavigation({ shell, initial, reducedMotion, onRender }: Options) {
  const navigation = window.navigation;
  if (!navigation) return;

  let current = initial;
  let transition: ViewTransition | undefined;
  let catalogueScroll = 0;
  // Browsers restore scroll on back and forward inconsistently, so positions are kept here.
  const entryScroll = new Map<string, number>();

  function render(model: PageModel, route: Route) {
    const sidebar = shell.querySelector('.sidebar');
    const switching =
      model.kind === 'recipe' && sidebar && current.id && current.language === route.language;
    if (switching) {
      // Between recipes the sidebar stays the same element, keeping its scroll position,
      // open sections and hover state; only the header and the article are replaced.
      const next = document.createElement('template');
      next.innerHTML = renderShell(model).value;
      for (const selector of ['.top', '.article']) {
        const replacement = next.content.querySelector(selector);
        if (replacement) shell.querySelector(selector)?.replaceWith(replacement);
      }
      markCurrentRecipe(model.entry.recipe.id);
    } else {
      const sidebarScroll = document.querySelector('.sideinner')?.scrollTop ?? 0;
      shell.innerHTML = renderShell(model).value;
      const rendered = document.querySelector('.sideinner');
      if (rendered) rendered.scrollTop = sidebarScroll;
    }
    document.title = pageTitle(model);
    root.lang = model.language.locale;
    for (const link of document.head.querySelectorAll(
      'link[rel="canonical"], link[rel="alternate"]',
    )) {
      link.remove();
    }
    document.head.insertAdjacentHTML('beforeend', pageLinks(model).value);
    current = route;
    onRender(route);
  }

  function restoreScroll(event: NavigateEvent, motion: Motion, previousY: number) {
    if (event.navigationType === 'traverse') {
      const saved = entryScroll.get(event.destination.key);
      if (saved === undefined) event.scroll();
      else scrollToY(saved);
    } else if (motion === 'language') {
      scrollToY(previousY);
    } else if (motion === 'close') {
      scrollToY(catalogueScroll);
    } else if (motion === 'switch') {
      // Between recipes the sidebar keeps its place: scroll back only as far as needed.
      scrollToY(Math.min(previousY, recipeTop()));
    } else {
      scrollToY(0);
    }
  }

  function moveFocus(motion: Motion, from: Route, to: Route) {
    const target =
      motion === 'language'
        ? document.querySelector<HTMLElement>(`[data-language="${to.language.code}"]`)
        : to.id
          ? document.querySelector<HTMLElement>('.article h1')
          : catalogueLink(from.id);
    target?.focus({ preventScroll: true });
  }

  async function navigate(event: NavigateEvent, from: Route, to: Route) {
    if (sameRoute(from, to)) {
      if (event.navigationType === 'traverse') event.scroll();
      return;
    }
    let model: PageModel | undefined;
    try {
      const loaded = await loadCookbook(to.language, event.signal);
      // Data from another publication is not mixed with this page: the server renders it.
      // Same version as the page: the very bytes the server validated and rendered it from.
      if (loaded.version === documentVersion) model = pageModel(to, loaded.data as Cookbook);
    } catch {
      // Without data the server renders the page (below).
    }
    if (event.signal.aborted) return;
    if (!model) {
      location.reload();
      return;
    }
    const page = model;
    await fontsReady(page);
    if (event.signal.aborted) return;

    const motion = motionBetween(from, to);
    const previousY = window.scrollY;
    if (!from.id) catalogueScroll = previousY;
    const update = () => {
      // A skipped transition still runs its update; a superseded navigation must not render.
      if (event.signal.aborted) return;
      render(page, to);
      restoreScroll(event, motion, previousY);
      moveFocus(motion, from, to);
    };

    if (typeof document.startViewTransition !== 'function' || reducedMotion.matches) {
      update();
      return;
    }
    transition?.skipTransition();
    clearSharedTitles();
    root.dataset.motion = motion;
    if (motion === 'open') nameSharedTitles(to.id);
    const started = document.startViewTransition(() => {
      update();
      if (motion === 'close') nameSharedTitles(from.id);
    });
    transition = started;
    started.ready.catch(() => {});
    started.finished
      .catch(() => {})
      .finally(() => {
        if (transition !== started) return;
        transition = undefined;
        delete root.dataset.motion;
        clearSharedTitles();
      });
    await started.updateCallbackDone;
  }

  navigation.addEventListener('navigate', (event) => {
    if (
      !event.canIntercept ||
      event.hashChange ||
      event.downloadRequest !== null ||
      event.formData ||
      event.navigationType === 'reload'
    ) {
      return;
    }
    const from = current;
    const to = parseRoute(new URL(event.destination.url));
    if (!to) return;
    const leaving = navigation.currentEntry?.key;
    if (leaving) entryScroll.set(leaving, window.scrollY);
    event.intercept({
      scroll: 'manual',
      focusReset: 'manual',
      handler: () => navigate(event, from, to),
    });
  });

  // Prepare the first navigation: this language's data and the other page kind's fonts.
  addEventListener(
    'load',
    () => {
      loadCookbook(current.language).catch(() => {});
      void warmFonts();
    },
    { once: true },
  );
}
