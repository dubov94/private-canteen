// An in-memory object store with Cloud Storage's generation semantics, for tests.
// `hooks` run before an operation and may throw, delay or act on the store meanwhile.

import { ABSENT, type ObjectStore } from '../src/publication/store.ts';

export interface Hooks {
  beforeRead?: (name: string) => Promise<void> | void;
  beforeWrite?: (name: string) => Promise<void> | void;
  /** Runs after a successful write, e.g. to lose the response. */
  afterWrite?: (name: string) => Promise<void> | void;
  beforeRemove?: (prefix: string) => Promise<void> | void;
}

export function memoryStore(hooks: Hooks = {}) {
  const objects = new Map<string, { bytes: Uint8Array; generation: string }>();
  let generations = 0;
  const store: ObjectStore = {
    location: 'memory',
    async read(name) {
      await hooks.beforeRead?.(name);
      const object = objects.get(name);
      return object && { bytes: object.bytes.slice(), generation: object.generation };
    },
    async write(name, bytes, ifGeneration) {
      await hooks.beforeWrite?.(name);
      if ((objects.get(name)?.generation ?? ABSENT) !== ifGeneration) return undefined;
      const generation = String(++generations);
      objects.set(name, { bytes: bytes.slice(), generation });
      await hooks.afterWrite?.(name);
      return generation;
    },
    async removePrefix(prefix) {
      await hooks.beforeRemove?.(prefix);
      for (const name of [...objects.keys()]) if (name.startsWith(prefix)) objects.delete(name);
    },
  };
  /** Object names, sorted. */
  const names = () => [...objects.keys()].sort();
  return { store, names, hooks };
}
