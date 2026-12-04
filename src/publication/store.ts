// Object storage as publication needs it: named objects, read whole and written only
// under a generation precondition. A local directory and a Cloud Storage bucket both
// implement it, so publication and the runtime work the same way on either.

import { resolve } from 'node:path';

export interface StoredObject {
  readonly bytes: Uint8Array;
  /** Changes whenever the object is replaced; `ABSENT` is never one. */
  readonly generation: string;
}

/** The generation precondition for an object that must not exist yet. */
export const ABSENT = '0';

export interface ObjectStore {
  /** Where the store is, for messages: a directory or `gs://bucket`. */
  readonly location: string;
  /** The object, or `undefined` if it does not exist. Other failures reject. */
  read(name: string): Promise<StoredObject | undefined>;
  /**
   * Writes the object only if its generation is still `ifGeneration` (`ABSENT`: it must
   * not exist). Resolves with the new generation, or `undefined` if the precondition
   * failed. Any other rejection leaves the outcome unknown.
   */
  write(name: string, bytes: Uint8Array, ifGeneration: string): Promise<string | undefined>;
  /** Deletes every object whose name starts with `prefix`. */
  removePrefix(prefix: string): Promise<void>;
}

const BUCKET = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,220}[a-z0-9])\/?$/;

/** A store from `gs://<bucket>` or a directory path. */
export async function openStore(location: string): Promise<ObjectStore> {
  if (!location.startsWith('gs://')) {
    const { directoryStore } = await import('./directory.ts');
    return directoryStore(resolve(location));
  }
  const bucket = BUCKET.exec(location)?.[1];
  if (!bucket) throw new Error(`Not a bucket location: ${location}`);
  // Loaded only when needed, so local work does not load the cloud client.
  const { gcsStore } = await import('./gcs.ts');
  return gcsStore(bucket);
}
