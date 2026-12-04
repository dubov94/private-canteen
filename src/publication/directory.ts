// A local directory as an object store, for local output, development and tests. The
// generation of an object is the hash of its bytes. Readers always see whole objects:
// a write goes to a temporary file first and is then renamed into place. Checking the
// precondition is not atomic with the rename, which is enough for a directory written
// by one person at a time.

import { hash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ABSENT, type ObjectStore } from './store.ts';

const NAME = /^[\w.-]+(?:\/[\w.-]+)*$/;

export function directoryStore(dir: string): ObjectStore {
  const path = (name: string) => {
    if (!NAME.test(name) || name.split('/').some((part) => /^\.+$/.test(part))) {
      throw new Error(`Invalid object name: ${name}`);
    }
    return join(dir, name);
  };
  const generationOf = (bytes: Uint8Array) => hash('sha256', bytes, 'hex');

  const read: ObjectStore['read'] = async (name) => {
    try {
      const bytes = new Uint8Array(await readFile(path(name)));
      return { bytes, generation: generationOf(bytes) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // Only a missing object in an existing store is absent; a missing store is an error.
      if (
        !(await stat(dir).then(
          (s) => s.isDirectory(),
          () => false,
        ))
      ) {
        throw new Error(`${dir} does not exist`);
      }
      return undefined;
    }
  };

  return {
    location: dir,
    read,
    async write(name, bytes, ifGeneration) {
      const target = path(name);
      await mkdir(dirname(target), { recursive: true });
      if (((await read(name))?.generation ?? ABSENT) !== ifGeneration) return undefined;
      // The object appears complete or not at all: written aside, then renamed into place.
      const temporary = `${target}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        await writeFile(temporary, bytes);
        await rename(temporary, target);
      } finally {
        await rm(temporary, { force: true });
      }
      return generationOf(bytes);
    },
    async removePrefix(prefix) {
      // Publication prefixes are directories (`publications/<id>/`).
      await rm(path(prefix.replace(/\/$/, '')), { recursive: true, force: true });
    },
  };
}
