// Validated output: a new publication in the local output store, written by the same
// publication code as the bucket, with a manifest describing exactly its files. The
// previous publication stays current unless every file is written intact.

import { mkdir } from 'node:fs/promises';
import { directoryStore } from '../publication/directory.ts';
import {
  baseOf,
  MANIFEST_FILE,
  type Manifest,
  newPublicationId,
  publish,
  readPointer,
  sha256,
} from '../publication/publication.ts';
import { recipesFile } from '../shared/publication.ts';
import type { Cookbook } from '../shared/schema.ts';

const serialise = (cookbook: Cookbook) => `${JSON.stringify(cookbook, null, 2)}\n`;

/**
 * Writes `books` (language code → cookbook) as the output directory's new publication,
 * with the previous publication's prefix if it could not be removed.
 */
export async function writeOutput(
  dir: string,
  books: ReadonlyMap<string, Cookbook>,
  details: Pick<Manifest, 'createdAt' | 'archive' | 'settings'>,
): Promise<{ readonly manifest: Manifest; readonly leftover?: string }> {
  const encoder = new TextEncoder();
  const id = newPublicationId();
  const files = new Map(
    [...books].map(([code, cookbook]) => [recipesFile(code), encoder.encode(serialise(cookbook))]),
  );
  const manifest: Manifest = {
    publication: id,
    ...details,
    files: Object.fromEntries([...files].map(([name, bytes]) => [name, sha256(bytes)])),
  };
  files.set(MANIFEST_FILE, encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`));
  await mkdir(dir, { recursive: true });
  const store = directoryStore(dir);
  const { leftover } = await publish(
    store,
    id,
    files,
    [...books.keys()],
    baseOf(await readPointer(store)),
  );
  return leftover ? { manifest, leftover } : { manifest };
}
