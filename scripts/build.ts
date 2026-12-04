// Builds the browser script, stylesheet, fonts and icons into dist/assets with content
// hashes, copies the font licences and writes dist/manifest.json for the server.
// Icons are copied byte for byte.
//   node scripts/build.ts

import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as esbuild from 'esbuild';
import type { PageAssets } from '../src/shared/view.ts';

const ROOT = join(import.meta.dirname, '..');
export const DIST = join(ROOT, 'dist');
const ASSETS = join(DIST, 'assets');
const SCRIPT = 'src/client/main.ts';
const STYLES = 'src/client/styles.css';
const ICONS = {
  svg: 'src/client/icons/favicon.svg',
  ico: 'src/client/icons/favicon.ico',
  appleTouch: 'src/client/icons/apple-touch-icon.png',
} as const;

const LICENCES: Record<string, string> = {
  'inter-LICENSE.txt': 'node_modules/@fontsource-variable/inter/LICENSE',
  'noto-serif-display-LICENSE.txt': 'node_modules/@fontsource/noto-serif-display/LICENSE',
};

export const options = {
  absWorkingDir: ROOT,
  entryPoints: [
    { in: SCRIPT, out: 'app' },
    { in: STYLES, out: 'styles' },
    { in: ICONS.svg, out: 'favicon' },
    { in: ICONS.ico, out: 'favicon' },
    { in: ICONS.appleTouch, out: 'apple-touch-icon' },
  ],
  outdir: ASSETS,
  entryNames: '[name]-[hash]',
  assetNames: '[name]-[hash]',
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  loader: { '.woff2': 'file', '.svg': 'copy', '.ico': 'copy', '.png': 'copy' },
  metafile: true,
  logLevel: 'warning',
} satisfies esbuild.BuildOptions;

/** Font keys used by the page templates: `inter-latin`, `serif-cyrillic`, `serif-italic-latin`… */
function fontKey(file: string): string | undefined {
  const match = /^(inter|noto-serif-display)-(latin|cyrillic)-(?:wght|400)-(normal|italic)-/.exec(
    basename(file),
  );
  if (!match) return undefined;
  const [, family, subset, style] = match;
  const name = family === 'inter' ? 'inter' : style === 'italic' ? 'serif-italic' : 'serif';
  return `${name}-${subset}`;
}

export function writeManifest(metafile: esbuild.Metafile) {
  const manifest = {
    styles: '',
    script: '',
    fonts: {} as Record<string, string>,
    icons: { svg: '', ico: '', appleTouch: '' },
  };
  const icons = Object.entries(ICONS) as [keyof typeof ICONS, string][];
  for (const [file, output] of Object.entries(metafile.outputs)) {
    const path = `/assets/${basename(file)}`;
    const font = fontKey(file);
    const icon = icons.find(([, source]) => source === output.entryPoint)?.[0];
    if (output.entryPoint === SCRIPT) manifest.script = path;
    else if (output.entryPoint === STYLES) manifest.styles = path;
    else if (icon) manifest.icons[icon] = path;
    else if (font) manifest.fonts[font] = path;
  }
  for (const [name, source] of Object.entries(LICENCES)) {
    copyFileSync(join(ROOT, source), join(ASSETS, name));
  }
  writeFileSync(
    join(DIST, 'manifest.json'),
    `${JSON.stringify(manifest satisfies PageAssets, null, 2)}\n`,
  );
}

if (import.meta.main) {
  rmSync(DIST, { recursive: true, force: true });
  const result = await esbuild.build(options);
  writeManifest(result.metafile);
}
