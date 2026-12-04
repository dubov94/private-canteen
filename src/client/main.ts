// Progressive enhancement of the server-rendered pages. Every link is a real URL and
// every page is complete without this script; see navigation.ts for client rendering.

import { restoreIngredients, trackIngredients } from './ingredients.ts';
import { enableClientNavigation } from './navigation.ts';
import { parseRoute, type Route } from './route.ts';
import { animateSidebarSections, holdClickedLinks, revealCurrentRecipe } from './sidebar.ts';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let current = parseRoute(new URL(location.href));

/** Applies browser-side state to page content, after the initial load and each render. */
function enhance(route: Route) {
  document.querySelector<HTMLElement>('[data-print]')?.removeAttribute('hidden');
  restoreIngredients(route);
  revealCurrentRecipe();
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('[data-print]')) print();
  // An explicit language choice becomes the preference used by `/`.
  const language = target?.closest<HTMLElement>('[data-language]')?.dataset.language;
  if (language) {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    // biome-ignore lint/suspicious/noDocumentCookie: the write must be synchronous so it lands before a full-page navigation.
    document.cookie = `lang=${language}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }
});

// Error pages are not routes (no published-language list) and are left as they are.
const shell = document.querySelector<HTMLElement>('.shell');
if (current && shell) {
  enhance(current);
  trackIngredients(() => current);
  animateSidebarSections(reducedMotion);
  holdClickedLinks();
  enableClientNavigation({
    shell,
    initial: current,
    reducedMotion,
    onRender: (route) => {
      current = route;
      enhance(route);
    },
  });
}
