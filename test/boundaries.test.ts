// Server, publication and shared code ship in the production image, so they may only
// depend on each other, on Node built-ins (not shared code) and on runtime dependencies. Ingestion
// code and dev-only packages must stay out. Shared code also runs in the browser.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const SRC = join(import.meta.dirname, '..', 'src');
const runtimeDependencies = Object.keys(
  JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).dependencies,
);

function imports(dir: string): [file: string, specifier: string][] {
  return readdirSync(join(SRC, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) =>
      [
        ...readFileSync(join(SRC, dir, file), 'utf8').matchAll(
          /\b(?:from|import)\s*\(?\s*'([^']+)'/g,
        ),
      ].map(([, specifier = '']): [string, string] => [`${dir}/${file}`, specifier]),
    );
}

const local = (specifier: string) => /^\.\/[^.]/.test(specifier) && !specifier.includes('..');

test('shared code imports only shared modules and runtime dependencies', () => {
  for (const [file, specifier] of imports('shared')) {
    assert.ok(
      local(specifier) || runtimeDependencies.includes(specifier),
      `${file} imports ${specifier}`,
    );
  }
});

test('server code imports only server, shared, publication, built-in and runtime modules', () => {
  for (const [file, specifier] of imports('server')) {
    const allowed =
      local(specifier) ||
      /^\.\.\/(shared|publication)\/[\w-]+\.ts$/.test(specifier) ||
      specifier.startsWith('node:') ||
      runtimeDependencies.includes(specifier);
    assert.ok(allowed, `${file} imports ${specifier}`);
  }
});

// Publication and storage ship with the server, which reads the bucket through them.
test('publication code imports only publication, shared, built-in and runtime modules', () => {
  for (const [file, specifier] of imports('publication')) {
    const allowed =
      local(specifier) ||
      /^\.\.\/shared\/[\w-]+\.ts$/.test(specifier) ||
      specifier.startsWith('node:') ||
      runtimeDependencies.includes(specifier);
    assert.ok(allowed, `${file} imports ${specifier}`);
  }
});
