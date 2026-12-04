// A validated local publication, read back for publishing elsewhere. Its files must
// match their manifest byte for byte and pass the same validation as everything served,
// so publishing never needs translation or verification again.

import { z } from 'zod';
import { recipesFile } from '../shared/publication.ts';
import { type Cookbook, checkEditions, parseEdition } from '../shared/schema.ts';
import { MANIFEST_FILE, readPublication, sha256 } from './publication.ts';
import type { ObjectStore } from './store.ts';

const manifestSchema = z.looseObject({
  publication: z.string(),
  files: z.record(z.string(), z.string()),
});

export interface Release {
  /** The local publication's ID. */
  readonly publication: string;
  readonly languages: readonly string[];
  /** The language files, by file name; the manifest is not part of a release. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** The source-language edition, for checking identity against the published one. */
  readonly source: Cookbook;
}

export async function readRelease(store: ObjectStore, sourceCode: string): Promise<Release> {
  const current = await readPublication(store, [MANIFEST_FILE]);
  if (!current) throw new Error(`${store.location} has no validated output to publish`);
  const { pointer, files } = current;

  const manifest = manifestSchema.safeParse(
    JSON.parse(new TextDecoder().decode(files.get(MANIFEST_FILE))),
  );
  if (!manifest.success || manifest.data.publication !== pointer.publication) {
    throw new Error(`${store.location}: the manifest does not describe the current publication`);
  }
  const names = pointer.languages.map(recipesFile);
  const listed = Object.keys(manifest.data.files).sort();
  if (JSON.stringify(listed) !== JSON.stringify([...names].sort())) {
    throw new Error(`${store.location}: the manifest lists different files`);
  }
  const release = new Map<string, Uint8Array>();
  for (const name of names) {
    const bytes = files.get(name) ?? new Uint8Array();
    if (sha256(bytes) !== manifest.data.files[name]) {
      throw new Error(`${store.location}: ${name} does not match its manifest`);
    }
    release.set(name, bytes);
  }

  const editions = new Map([...release].map(([name, bytes]) => [name, parseEdition(name, bytes)]));
  const source = editions.get(recipesFile(sourceCode));
  if (!source) throw new Error(`${store.location}: ${recipesFile(sourceCode)} is missing`);
  checkEditions(source, editions);
  return { publication: pointer.publication, languages: pointer.languages, files: release, source };
}
