// Font files are split by script and style, and the browser fetches one only when text
// needs it. Loading them before a page is shown keeps its text from changing shape.

import { type PageModel, pageTitle } from '../shared/view.ts';

/** Longest wait for a destination's fonts before showing it with fallback fonts. */
const FONT_WAIT_MS = 800;

/** Loads Inter and the given serif styles for the script of `text` (digits included). */
function loadFonts(text: string, serifStyles: readonly string[]): Promise<void> {
  const sample = `${text} 0123456789`;
  return Promise.all([
    document.fonts.load('1em Inter', sample),
    ...serifStyles.map((style) => document.fonts.load(`${style} 1em "Noto Serif Display"`, sample)),
  ]).then(
    () => {},
    () => {},
  );
}

/** Resolves when the page's fonts are ready, or after a short limit on slow connections. */
export function fontsReady(model: PageModel): Promise<void> {
  const serif = model.kind === 'catalogue' ? 'italic 400' : '400';
  const limit = new Promise<void>((resolve) => setTimeout(resolve, FONT_WAIT_MS));
  return Promise.race([loadFonts(pageTitle(model), [serif]), limit]);
}

/** Fetches both serif styles for the current language, ahead of the first navigation. */
export function warmFonts(): Promise<void> {
  return loadFonts(document.title, ['400', 'italic 400']);
}
