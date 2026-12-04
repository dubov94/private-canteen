import type { Language } from '../shared/languages.ts';

const FRESHNESS_MS = 5 * 60 * 1000;

/** A language's data with the content version of the publication it belongs to. */
export interface Loaded {
  /** Unchecked JSON: it is the server's validated output only if `version` is the page's. */
  readonly data: unknown;
  readonly version: string;
}

// One language's data at a time, so a page is never rendered from two publications.
let cached: (Loaded & { code: string; fetchedAt: number }) | undefined;

/**
 * The published data for a language. Data younger than five minutes is reused; older
 * data is fetched again, which the browser turns into a conditional request.
 */
export async function loadCookbook(language: Language, signal?: AbortSignal): Promise<Loaded> {
  if (cached?.code === language.code && Date.now() - cached.fetchedAt < FRESHNESS_MS) {
    return cached;
  }
  const response = await fetch(`/${language.code}/recipes.json`, { cache: 'no-cache', signal });
  if (!response.ok) throw new Error(`Unexpected status ${response.status}`);
  const data: unknown = await response.json();
  const version = response.headers.get('content-version') ?? '';
  cached = { code: language.code, data, version, fetchedAt: Date.now() };
  return cached;
}
