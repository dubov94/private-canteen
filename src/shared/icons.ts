import { Html } from './html.ts';

const stroke = (paths: string) =>
  new Html(
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`,
  );

/** The GitHub mark (Primer Octicons, MIT licence). */
export const GITHUB = new Html(
  '<svg viewBox="0 0 16 16" width="21" height="21" fill="currentColor" aria-hidden="true" focusable="false"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>',
);

export const SERVINGS = stroke(
  '<circle cx="9" cy="7.5" r="3.25"/><path d="M3 20v-1.5a6 6 0 0 1 12 0V20"/><path d="M16 4.5a3.25 3.25 0 0 1 0 6"/><path d="M18.5 13.6A6 6 0 0 1 21 18.5V20"/>',
);

export const DURATION = stroke('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>');

/**
 * Arrows are drawn rather than typed: the font subsets do not contain them, so text
 * arrows would come from a different system font on every platform. The stroke keeps
 * its width at any size.
 */
const arrow = (className: string, viewBox: string, path: string) =>
  new Html(
    `<svg class="${className}" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}" vector-effect="non-scaling-stroke"/></svg>`,
  );

export const ARROW_BACK = arrow('arrow-back', '0 0 20 10', 'M19.5 5H.5M4.5 1 .5 5l4 4');
export const ARROW_FORWARD = arrow('arrow-forward', '0 0 20 10', 'M.5 5h19M15.5 1l4 4-4 4');
export const ARROW_OPEN = arrow('arrow', '0 0 10 10', 'M1 9 9 1M3 1h6v6');

export const PRINT = stroke(
  '<path d="M6.5 9V3.5h11V9"/><path d="M6.5 17.5H4.5a2 2 0 0 1-2-2v-4.5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2h-2"/><path d="M6.5 14h11v6.5h-11z"/>',
);
