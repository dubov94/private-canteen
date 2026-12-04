// The layout of a publication store, the same in a local directory and in Cloud Storage:
//
//   current.json                              { "publication": "<id>", "languages": ["ru", "en"] }
//   publications/<id>/recipes_<code>.json     one complete, validated collection
//
// A publication is written in full before the pointer names it and never changes
// afterwards, so switching the pointer replaces the whole collection at once.

import { z } from 'zod';

export const POINTER_FILE = 'current.json';

const PUBLICATION_ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;

const pointerSchema = z.strictObject({
  publication: z.string().regex(PUBLICATION_ID, 'Expected a publication ID'),
  languages: z.array(z.string().regex(/^[a-z]{2,3}$/, 'Expected a language code')).min(1),
});
export type Pointer = z.infer<typeof pointerSchema>;

export const recipesFile = (code: string) => `recipes_${code}.json`;

/** A file's path within the store; the ID is validated, so the path cannot escape it. */
export function publicationPath(id: string, file: string): string {
  if (!PUBLICATION_ID.test(id)) throw new Error('Invalid publication ID');
  return `publications/${id}/${file}`;
}

/** The pointer from its JSON text; throws a message that does not quote the content. */
export function parsePointer(text: string): Pointer {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${POINTER_FILE} is not valid JSON`);
  }
  const pointer = pointerSchema.safeParse(data);
  if (!pointer.success) throw new Error(`${POINTER_FILE} does not match the schema`);
  return pointer.data;
}
