// Built frontend assets (`npm run build` writes `dist/`), held in memory.

import { readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { PageAssets } from '../shared/view.ts';
import { type Entity, entity } from './content.ts';

export interface AssetFile extends Entity {
  readonly type: string;
  /** Content-hashed names never change and can be cached indefinitely. */
  readonly immutable: boolean;
}

export interface Assets {
  readonly page: PageAssets | undefined;
  /** Files served under `/assets/`, keyed by file name. */
  readonly files: ReadonlyMap<string, AssetFile>;
}

export const NO_ASSETS: Assets = { page: undefined, files: new Map() };

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** esbuild appends an eight-character content hash: `app-ABCD1234.js`. */
const HASHED = /-[A-Z0-9]{8}\.[a-z0-9]+$/;

export async function loadAssets(dir: string): Promise<Assets> {
  let manifest: string;
  try {
    manifest = await readFile(join(dir, 'manifest.json'), 'utf8');
  } catch {
    throw new Error(`No built assets in ${dir}; run "npm run build" first`);
  }
  const files = new Map<string, AssetFile>();
  for (const name of await readdir(join(dir, 'assets'))) {
    const type = TYPES[extname(name)];
    if (!type) continue;
    const body = await readFile(join(dir, 'assets', name));
    files.set(name, { ...entity(body), type, immutable: HASHED.test(name) });
  }
  return { page: JSON.parse(manifest) as PageAssets, files };
}
