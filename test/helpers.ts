import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { newPublicationId } from '../src/publication/publication.ts';
import {
  POINTER_FILE,
  parsePointer,
  publicationPath,
  recipesFile,
} from '../src/shared/publication.ts';

/** The invented fixtures as a publication store, as ingestion writes it. */
export const FIXTURE_CONTENT_DIR = join(import.meta.dirname, 'fixtures', 'content');

/** The path of a language's file in a store's current publication. */
export function currentFile(dir: string, code: string): string {
  const pointer = parsePointer(readFileSync(join(dir, POINTER_FILE), 'utf8'));
  return join(dir, publicationPath(pointer.publication, recipesFile(code)));
}

export function readFixtureCookbook(code: string): unknown {
  return JSON.parse(readFileSync(currentFile(FIXTURE_CONTENT_DIR, code), 'utf8'));
}

/** Writes a new publication with exactly these language files and points the store at it. */
export function publish(dir: string, files: Readonly<Record<string, string | Uint8Array>>) {
  const id = newPublicationId();
  mkdirSync(join(dir, 'publications', id), { recursive: true });
  for (const [code, content] of Object.entries(files)) {
    writeFileSync(join(dir, publicationPath(id, recipesFile(code))), content);
  }
  const pointer = { publication: id, languages: Object.keys(files) };
  writeFileSync(join(dir, POINTER_FILE), JSON.stringify(pointer));
  return id;
}

/** A temporary content directory, optionally pre-filled with the fixtures, removed after the test. */
export function temporaryContent(t: TestContext, { withFixtures = true } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'canteen-'));
  if (withFixtures) cpSync(FIXTURE_CONTENT_DIR, dir, { recursive: true });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
