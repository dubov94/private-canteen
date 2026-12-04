// Development server in a single process: esbuild rebuilds the browser assets when
// client files change and the running server serves them from the next request.
// Run it under `node --watch` so that server and shared code changes restart it.
//   node --watch scripts/dev.ts [--content <dir | gs://bucket>]  (default: output)
// Environment: PORT (default 8080), HOST (default 127.0.0.1).

import { rmSync } from 'node:fs';
import { parseArgs } from 'node:util';
import * as esbuild from 'esbuild';
import { openStore } from '../src/publication/store.ts';
import { buildApp } from '../src/server/app.ts';
import { type Assets, loadAssets, NO_ASSETS } from '../src/server/assets.ts';
import { refreshInterval, storeSource } from '../src/server/content.ts';
import { DIST, options, writeManifest } from './build.ts';

const { values } = parseArgs({
  options: { content: { type: 'string', default: 'output' } },
});

let built: Assets = NO_ASSETS;

rmSync(DIST, { recursive: true, force: true });
const context = await esbuild.context({
  ...options,
  plugins: [
    {
      name: 'reload-assets',
      setup(build) {
        build.onEnd(async (result) => {
          if (result.errors.length > 0 || !result.metafile) return;
          writeManifest(result.metafile);
          built = await loadAssets(DIST);
        });
      },
    },
  ],
});
await context.rebuild();
await context.watch();

const store = await openStore(values.content);
const app = buildApp({
  source: storeSource(store),
  refreshMs: refreshInterval(store),
  assets: () => built,
  logger: true,
});
await app.listen({ port: Number(process.env.PORT ?? 8080), host: process.env.HOST ?? '127.0.0.1' });
app.log.info({ content: store.location }, 'Serving content; assets rebuild on change');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    Promise.all([context.dispose(), app.close()]).catch(() => {});
  });
}
