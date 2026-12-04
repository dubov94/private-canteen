import { findLanguage, type Language } from '../shared/languages.ts';

/** A page the client can render: a language catalogue or one of its recipes. */
export interface Route {
  readonly language: Language;
  readonly id: string | undefined;
}

/**
 * The content version of the publication the page was rendered from. The client renders
 * only data of this version, so everything on the page (the retained sidebar, the
 * language list, links and ingredient checks) always belongs to one publication.
 */
export const documentVersion = document.documentElement.dataset.version ?? '';

/** Languages published with the current page, as listed by the server on `<html>`. */
export const published: readonly Language[] = (document.documentElement.dataset.languages ?? '')
  .split(' ')
  .flatMap((code) => {
    const language = findLanguage(code);
    return language ? [language] : [];
  });

export function parseRoute(url: URL): Route | undefined {
  const match = /^\/([^/]+)(\/[^/]+\/[^/]+)?$/.exec(url.pathname);
  const language = published.find((candidate) => candidate.code === match?.[1]);
  return language && { language, id: match?.[2] };
}

export const sameRoute = (a: Route, b: Route) => a.language === b.language && a.id === b.id;
