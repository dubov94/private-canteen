// Published content as the server sees it: complete, validated snapshots that are
// swapped atomically. A failed refresh never replaces a good snapshot.

import { hash } from 'node:crypto';
import { readPointer, readPublication } from '../publication/publication.ts';
import type { ObjectStore } from '../publication/store.ts';
import { LANGUAGES, type Language, SOURCE_LANGUAGE } from '../shared/languages.ts';
import { recipesFile } from '../shared/publication.ts';
import { type Cookbook, checkEditions, parseEdition } from '../shared/schema.ts';

export interface ContentSource {
  /** A cheap token that changes whenever the published content changes. */
  version(): Promise<string>;
  /**
   * Reads one publication's `recipes_<code>.json` bytes, keyed by language code, with
   * the version they belong to; both always come from the same publication.
   */
  load(): Promise<{
    readonly version: string;
    readonly files: ReadonlyMap<string, Uint8Array>;
  }>;
}

/** A response body with its strong ETag. */
export interface Entity {
  readonly body: Buffer;
  readonly etag: string;
}

export function entity(body: Uint8Array | string): Entity {
  const bytes =
    typeof body === 'string'
      ? Buffer.from(body)
      : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return { body: bytes, etag: `"${hash('sha256', bytes, 'base64url')}"` };
}

export interface Edition {
  readonly language: Language;
  readonly cookbook: Cookbook;
  readonly json: Entity;
}

export interface Snapshot {
  /** The source's version: the publication ID. Internal; never sent to clients. */
  readonly version: string;
  /**
   * An opaque token derived from the published bytes, identical for every response of
   * one publication. Pages and JSON carry it so the browser can tell publications apart
   * without the publication ID.
   */
  readonly contentVersion: string;
  /** Published languages in configured order. */
  readonly languages: readonly Language[];
  readonly editions: ReadonlyMap<string, Edition>;
  readonly languagesJson: Entity;
}

/**
 * Validates every published language and their consistency with the source language;
 * throws rather than return a partial or inconsistent snapshot.
 */
export function buildSnapshot(version: string, files: ReadonlyMap<string, Uint8Array>): Snapshot {
  const cookbooks = new Map<Language, Cookbook>();
  for (const language of LANGUAGES) {
    const bytes = files.get(language.code);
    if (bytes) cookbooks.set(language, parseEdition(recipesFile(language.code), bytes));
  }
  const source = cookbooks.get(SOURCE_LANGUAGE);
  if (!source) throw new Error(`${recipesFile(SOURCE_LANGUAGE.code)} is not published`);
  checkEditions(
    source,
    new Map([...cookbooks].map(([language, book]) => [recipesFile(language.code), book])),
  );
  const editions = new Map(
    [...cookbooks].map(([language, cookbook]) => [
      language.code,
      { language, cookbook, json: entity(files.get(language.code) ?? new Uint8Array()) },
    ]),
  );
  const languages = [...editions.values()].map((edition) => edition.language);
  const etags = [...editions.values()].map(
    (edition) => `${edition.language.code}${edition.json.etag}`,
  );
  return {
    version,
    contentVersion: hash('sha256', etags.join(' '), 'base64url').slice(0, 16),
    languages,
    editions,
    languagesJson: entity(JSON.stringify(languages.map((language) => language.code))),
  };
}

/** How often to check for a new publication: a bucket at most once a minute, a directory every second. */
export const refreshInterval = (store: ObjectStore) =>
  store.location.startsWith('gs://') ? 60_000 : 1_000;

/**
 * The current publication of an object store: a local directory in development, the
 * bucket in production. The publication ID is the version; nothing published is ''.
 */
export function storeSource(store: ObjectStore): ContentSource {
  return {
    async version() {
      return (await readPointer(store))?.pointer.publication ?? '';
    },
    async load() {
      const current = await readPublication(store);
      if (!current) return { version: '', files: new Map() };
      const files = new Map(
        current.pointer.languages.flatMap((code) => {
          const bytes = current.files.get(recipesFile(code));
          return bytes ? [[code, bytes] as const] : [];
        }),
      );
      return { version: current.pointer.publication, files };
    },
  };
}

export interface StoreOptions {
  /** Minimum interval between checks for new content while a snapshot is available. */
  readonly refreshMs: number;
  /** How long a request waits for a due check before it is answered with the snapshot it has. */
  readonly waitMs?: number;
  readonly onError: (error: unknown) => void;
  readonly now?: () => number;
}

const DEFAULT_WAIT_MS = 2_000;

/** Waits for `promise`, but no longer than `ms`. */
async function within(promise: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([promise, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}

export class ContentStore {
  readonly #source: ContentSource;
  readonly #options: StoreOptions;
  #snapshot: Snapshot | undefined;
  #checkedAt = Number.NEGATIVE_INFINITY;
  #refreshing: Promise<void> | undefined;

  constructor(source: ContentSource, options: StoreOptions) {
    this.#source = source;
    this.#options = options;
  }

  /**
   * The current snapshot, or `undefined` if no valid content has been loaded. A due check
   * for new content runs within the request that notices it, shared by concurrent
   * requests, so it does not rely on CPU after a response (Cloud Run's request-based
   * billing). Once a snapshot exists, a request waits for the check at most `waitMs` and
   * otherwise, or if the check fails, is answered with the snapshot it has.
   */
  async current(): Promise<Snapshot | undefined> {
    const now = this.#options.now ?? Date.now;
    if (!this.#snapshot || now() - this.#checkedAt >= this.#options.refreshMs) {
      this.#refreshing ??= this.#refresh(now).finally(() => {
        this.#refreshing = undefined;
      });
    }
    if (this.#refreshing) {
      if (this.#snapshot) await within(this.#refreshing, this.#options.waitMs ?? DEFAULT_WAIT_MS);
      else await this.#refreshing;
    }
    return this.#snapshot;
  }

  async #refresh(now: () => number): Promise<void> {
    try {
      if ((await this.#source.version()) !== this.#snapshot?.version) {
        const { version, files } = await this.#source.load();
        this.#snapshot = buildSnapshot(version, files);
      }
    } catch (error) {
      this.#options.onError(error);
    } finally {
      this.#checkedAt = now();
    }
  }
}
