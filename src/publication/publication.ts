// Publications in an object store (layout in `src/shared/publication.ts`). Writers stage
// a complete publication under a new prefix, read it back, and then switch the pointer
// with a generation precondition, so readers only ever see whole publications and a
// concurrent writer cannot be overwritten. The same code serves the local output
// directory and the Cloud Storage bucket.

import { hash, randomBytes } from 'node:crypto';
import {
  POINTER_FILE,
  type Pointer,
  parsePointer,
  publicationPath,
  recipesFile,
} from '../shared/publication.ts';
import { type Cookbook, parseEdition } from '../shared/schema.ts';
import { ABSENT, type ObjectStore, openStore } from './store.ts';

/** A local publication's description of its own files; never published. */
export const MANIFEST_FILE = 'manifest.json';

export interface Manifest {
  readonly publication: string;
  readonly createdAt: string;
  /** SHA-256 of the source archive. */
  readonly archive: string;
  readonly settings: unknown;
  /** File name → SHA-256 of its bytes. */
  readonly files: Readonly<Record<string, string>>;
}

export const sha256 = (data: string | Uint8Array) => hash('sha256', data, 'hex');

/** A new, sortable publication ID such as `20261204T101500Z-1a2b3c4d`. */
export function newPublicationId(now = new Date()): string {
  const time = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
  return `${time}-${randomBytes(4).toString('hex')}`;
}

const prefixOf = (id: string) => publicationPath(id, '');

/** The pointer with its generation, or `undefined` if nothing is published. */
export async function readPointer(store: ObjectStore) {
  const object = await store.read(POINTER_FILE);
  if (!object) return undefined;
  const pointer = parsePointer(new TextDecoder().decode(object.bytes));
  return { pointer, generation: object.generation };
}

export interface CurrentPublication {
  readonly pointer: Pointer;
  /** The pointer's generation: the precondition for replacing exactly this publication. */
  readonly generation: string;
  /** File name (`recipes_<code>.json` and any `extra`) → bytes. */
  readonly files: ReadonlyMap<string, Uint8Array>;
}

/**
 * The current publication with every language file it lists, plus the `extra` files, or
 * `undefined` if nothing is published. Publications are immutable, so the files belong
 * to the pointer read with them; if one disappears because a newer publication replaced
 * and removed it meanwhile, the pointer is read again, a few times at most.
 */
export async function readPublication(
  store: ObjectStore,
  extra: readonly string[] = [],
): Promise<CurrentPublication | undefined> {
  for (let attempt = 1; ; attempt++) {
    const current = await readPointer(store);
    if (!current) return undefined;
    const { pointer, generation } = current;
    const names = [...pointer.languages.map(recipesFile), ...extra];
    const files = new Map<string, Uint8Array>();
    for (const name of names) {
      const object = await store.read(publicationPath(pointer.publication, name));
      if (!object) break;
      files.set(name, object.bytes);
    }
    if (files.size === names.length) return { pointer, generation, files };
    if (attempt === 3) {
      throw new Error(`${store.location}: publication ${pointer.publication} is incomplete`);
    }
  }
}

/** The source-language edition of a publication, which every publication must have. */
export function sourceEdition(current: CurrentPublication, code: string): Cookbook {
  const bytes = current.files.get(recipesFile(code));
  if (!bytes) throw new Error(`publication ${current.pointer.publication} has no ${code} edition`);
  return parseEdition(recipesFile(code), bytes);
}

/**
 * The source-language edition of the publication at `location`: the authority for
 * existing recipe IDs. Without a location there is no baseline (local work); an existing
 * store with nothing published has none yet (the initial publication). A store that
 * cannot be read rejects: the caller must not fall back to anything else.
 */
export async function readBaseline(
  location: string | undefined,
  code: string,
): Promise<{ readonly cookbook?: Cookbook; readonly note: string }> {
  if (!location) {
    return { note: 'No published baseline configured: existing IDs come from overrides only.' };
  }
  let cookbook: Cookbook | undefined;
  try {
    const current = await readPublication(await openStore(location));
    cookbook = current && sourceEdition(current, code);
  } catch (error) {
    throw new Error(`The published baseline in ${location} cannot be read; nothing was done.`, {
      cause: error,
    });
  }
  return cookbook
    ? { cookbook, note: `Baseline: the publication in ${location}.` }
    : { note: `Nothing is published in ${location} yet: this will be the initial publication.` };
}

/** What a publication replaces: the current one as read, or nothing yet. */
export interface Base {
  /** The pointer's generation as read, or `ABSENT`; the pointer is replaced only if unchanged. */
  readonly generation: string;
  readonly publication?: string;
}

export const baseOf = (
  current: { readonly pointer: Pointer; readonly generation: string } | undefined,
): Base =>
  current
    ? { generation: current.generation, publication: current.pointer.publication }
    : { generation: ABSENT };

export interface Published {
  readonly publication: string;
  /** The publication this one replaced, if any. */
  readonly replaced?: string;
  /** The replaced publication's prefix, if removing it failed; it can be removed by hand. */
  readonly leftover?: string;
}

const equal = (a: Uint8Array, b: Uint8Array) => sha256(a) === sha256(b);

/**
 * Publishes `files` (file name → bytes) under the new ID `id` and makes it current with
 * `languages`, provided the pointer is still `base`: the state the caller read and
 * checked. The previous publication stays current until the pointer switches.
 *
 * Staged files are removed only when this run created all of them and its activation
 * provably cannot take effect. Whenever that is uncertain they are kept: an orphan is
 * harmless, a removed current publication is not.
 */
export async function publish(
  store: ObjectStore,
  id: string,
  files: ReadonlyMap<string, Uint8Array>,
  languages: readonly string[],
  base: Base,
): Promise<Published> {
  const staging = prefixOf(id);
  // Whether this run created every staged object; otherwise nothing under it is removed.
  let owned = true;
  const discard = async () => {
    if (owned) await store.removePrefix(staging).catch(() => {});
  };
  const kept = (problem: string, cause: unknown) =>
    new Error(
      `${store.location}: ${problem}. ${staging} was kept; once no publication is running and ${POINTER_FILE} does not name it, it can be removed.`,
      { cause },
    );

  try {
    for (const [name, bytes] of files) {
      const path = publicationPath(id, name);
      if ((await store.write(path, bytes, ABSENT)) !== undefined) continue;
      // Already there: an earlier attempt of this very write, or another publication
      // with the same ID. Either way this run can no longer claim the prefix.
      owned = false;
      const existing = await store.read(path);
      if (!existing || !equal(existing.bytes, bytes)) {
        throw new Error(`${store.location}: ${staging} already exists; nothing was changed`);
      }
    }
    for (const [name, bytes] of files) {
      const stored = await store.read(publicationPath(id, name));
      if (!stored || !equal(stored.bytes, bytes)) {
        throw new Error(`${store.location}: ${staging}${name} did not upload intact`);
      }
    }
  } catch (error) {
    await discard();
    throw error;
  }

  const pointer: Pointer = { publication: id, languages: [...languages] };
  const pointerBytes = new TextEncoder().encode(`${JSON.stringify(pointer, null, 2)}\n`);
  let written: string | undefined;
  try {
    written = await store.write(POINTER_FILE, pointerBytes, base.generation);
  } catch (error) {
    // The write may still take effect later, so nothing staged is removed: either the
    // pointer already names this publication, or the outcome stays unknown.
    const after = await readPointer(store).catch(() => undefined);
    if (after?.pointer.publication !== id) {
      throw kept(`activating ${id} failed and its outcome is unknown`, error);
    }
    written = after.generation;
  }
  if (written === undefined) {
    // The precondition failed. A retried write fails it too after an earlier attempt
    // succeeded, so the pointer decides. If it names another publication, its
    // generation has moved on and this activation can never take effect.
    let after: Awaited<ReturnType<typeof readPointer>>;
    try {
      after = await readPointer(store);
    } catch (error) {
      throw kept(`activating ${id} could not be confirmed`, error);
    }
    if (after?.pointer.publication !== id) {
      await discard();
      throw new Error(
        `${store.location}: another publication became current since it was read; nothing was changed. Publish again if this one should be current.`,
      );
    }
  }

  // Only the publication this run replaced is removed: other prefixes may be another
  // run's staging. A reader still loading it re-reads the pointer.
  const replaced = base.publication;
  if (!replaced || replaced === id) return { publication: id };
  try {
    await store.removePrefix(prefixOf(replaced));
    return { publication: id, replaced };
  } catch {
    return { publication: id, replaced, leftover: prefixOf(replaced) };
  }
}
