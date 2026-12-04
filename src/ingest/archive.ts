// Reads the recipe archive in memory: nothing is extracted to disk, limits are enforced
// before and during decompression, and only section files are ever decompressed.
// `main.md` is excluded by name before any of its content is read.

import type { Readable } from 'node:stream';
import * as yauzl from 'yauzl';
import { isSlug } from '../shared/ids.ts';

export interface ArchiveLimits {
  readonly archiveBytes: number;
  readonly totalBytes: number;
  readonly entryBytes: number;
  readonly entries: number;
}

const MIB = 1024 * 1024;
export const DEFAULT_LIMITS: ArchiveLimits = {
  archiveBytes: 2 * MIB,
  totalBytes: 16 * MIB,
  entryBytes: 2 * MIB,
  entries: 128,
};

export interface SourceArchive {
  /** Section Markdown keyed by file name (`fish.md`). */
  readonly sections: ReadonlyMap<string, string>;
  /** Entries that are neither sections, `main.md` nor system files; reported, not read. */
  readonly ignored: readonly string[];
}

const EXCLUDED = 'main.md';
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

/** Operating-system clutter such as `__MACOSX/`, `.DS_Store` or `Thumbs.db`. */
function isSystemPath(path: string): boolean {
  return path
    .split('/')
    .some(
      (part) =>
        part.startsWith('.') ||
        part === '__MACOSX' ||
        part === 'Thumbs.db' ||
        part === 'desktop.ini',
    );
}

async function listEntries(zip: yauzl.ZipFile): Promise<yauzl.Entry[]> {
  const entries: yauzl.Entry[] = [];
  return new Promise((resolve, reject) => {
    zip.on('entry', (entry: yauzl.Entry) => {
      entries.push(entry);
      zip.readEntry();
    });
    zip.on('end', () => resolve(entries));
    zip.on('error', reject);
    zip.readEntry();
  });
}

async function readText(zip: yauzl.ZipFile, entry: yauzl.Entry, limit: number): Promise<string> {
  const stream: Readable = await zip.openReadStreamPromise(entry);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += (chunk as Buffer).length;
    // yauzl also rejects data beyond the declared size; this guards the limit itself.
    if (size > limit) {
      stream.destroy();
      throw new Error(`${entry.fileName} expands beyond ${limit} bytes`);
    }
    chunks.push(chunk as Buffer);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new Error(`${entry.fileName} is not valid UTF-8`);
  }
}

/**
 * The collection root is the archive root, or its single top-level directory when every
 * file is inside it (any name).
 */
function collectionRoot(files: readonly yauzl.Entry[]): string {
  const tops = new Set(files.map((entry) => entry.fileName.split('/')[0]));
  const wrapped = files.every((entry) => entry.fileName.includes('/'));
  return wrapped && tops.size === 1 ? `${[...tops][0]}/` : '';
}

export async function readArchive(
  buffer: Buffer,
  limits: ArchiveLimits = DEFAULT_LIMITS,
): Promise<SourceArchive> {
  if (buffer.length > limits.archiveBytes) {
    throw new Error(`The archive is larger than ${limits.archiveBytes} bytes`);
  }
  // yauzl rejects absolute paths, `..` segments and (strictly) backslashes in names,
  // and data that does not match the declared sizes.
  let zip: yauzl.ZipFile;
  try {
    zip = await yauzl.fromBufferPromise(buffer, {
      lazyEntries: true,
      strictFileNames: true,
      validateEntrySizes: true,
    });
  } catch (error) {
    throw new Error(`The archive cannot be read: ${(error as Error).message}`);
  }
  try {
    if (zip.entryCount > limits.entries) {
      throw new Error(`The archive has more than ${limits.entries} entries`);
    }
    const entries = await listEntries(zip);
    const names = new Set<string>();
    let total = 0;
    for (const entry of entries) {
      if (names.has(entry.fileName)) throw new Error(`Duplicate entry ${entry.fileName}`);
      names.add(entry.fileName);
      if (entry.isEncrypted()) throw new Error(`Encrypted entry ${entry.fileName}`);
      if (((entry.externalFileAttributes >>> 16) & S_IFMT) === S_IFLNK) {
        throw new Error(`Symbolic link ${entry.fileName}`);
      }
      if (entry.uncompressedSize > limits.entryBytes) {
        throw new Error(`${entry.fileName} is larger than ${limits.entryBytes} bytes`);
      }
      total += entry.uncompressedSize;
      if (total > limits.totalBytes) {
        throw new Error(`The archive expands to more than ${limits.totalBytes} bytes`);
      }
    }

    const files = entries.filter(
      (entry) => !entry.fileName.endsWith('/') && !isSystemPath(entry.fileName),
    );
    const root = collectionRoot(files);
    const sections = new Map<string, string>();
    const ignored: string[] = [];
    for (const entry of files) {
      const path = entry.fileName.slice(root.length);
      if (path.toLowerCase() === EXCLUDED) continue;
      if (path.includes('/') || !path.toLowerCase().endsWith('.md')) {
        ignored.push(entry.fileName);
        continue;
      }
      const slug = path.slice(0, -'.md'.length);
      if (!isSlug(slug) || path !== `${slug}.md`) {
        throw new Error(`Section file names must be lower-kebab-case .md files: ${entry.fileName}`);
      }
      sections.set(path, await readText(zip, entry, limits.entryBytes));
    }
    if (sections.size === 0) throw new Error('The archive contains no section files');
    return { sections, ignored };
  } finally {
    zip.close();
  }
}
