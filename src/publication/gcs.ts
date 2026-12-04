// A Cloud Storage bucket as an object store, with Application Default Credentials.
// Generations are Cloud Storage's own object generations, so a conditional write is
// atomic on the server. Only object permissions are used: reading needs
// storage.objects.get and .list (roles/storage.objectViewer); publishing also needs
// .create and .delete, which replacing the pointer requires (roles/storage.objectAdmin).
// The client retries conditional writes; a retry after a lost success fails its
// precondition, which `publish` resolves by reading the pointer.

import { Storage } from '@google-cloud/storage';
import type { ObjectStore } from './store.ts';

const statusOf = (error: unknown) => {
  const { code, status } = error as { code?: unknown; status?: unknown };
  return Number(code ?? status);
};

export function gcsStore(name: string): ObjectStore {
  const bucket = new Storage().bucket(name);
  return {
    location: `gs://${name}`,
    async read(object) {
      for (let attempt = 1; ; attempt++) {
        let generation: string;
        try {
          const [metadata] = await bucket.file(object).getMetadata();
          generation = String(metadata.generation);
        } catch (error) {
          if (statusOf(error) !== 404) throw error;
          // Only a missing object in an existing bucket is absent. Listing tells the two
          // apart with object permissions alone: it fails for a missing bucket.
          await bucket.getFiles({ prefix: object, maxResults: 1, autoPaginate: false });
          return undefined;
        }
        try {
          // Download that generation, so bytes and generation always belong together.
          const [bytes] = await bucket.file(object, { generation }).download();
          return { bytes: new Uint8Array(bytes), generation };
        } catch (error) {
          // Replaced or deleted in between: read the object again, a few times at most.
          if (statusOf(error) !== 404 || attempt === 3) throw error;
        }
      }
    },
    async write(object, bytes, ifGeneration) {
      const file = bucket.file(object);
      try {
        await file.save(Buffer.from(bytes), {
          resumable: false,
          contentType: 'application/json',
          metadata: { cacheControl: 'no-store' },
          preconditionOpts: { ifGenerationMatch: ifGeneration },
        });
      } catch (error) {
        if (statusOf(error) === 412) return undefined;
        throw error;
      }
      return String(file.metadata.generation);
    },
    async removePrefix(prefix) {
      await bucket.deleteFiles({ prefix, force: true });
    },
  };
}
