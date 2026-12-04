// Entry point. Serves built assets and the current publication of a publication store:
// the bucket in production, a local directory in development.
//   node src/server/main.ts [--content <dir | gs://bucket>] [--assets-dir dist]
// Environment: CONTENT_STORE (the default for --content, else `output`), PORT (default
// 8080), HOST (default 127.0.0.1). Cloud Storage uses Application Default Credentials.

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openStore } from '../publication/store.ts';
import { buildApp } from './app.ts';
import { loadAssets } from './assets.ts';
import { refreshInterval, storeSource } from './content.ts';

// Cloud Logging reads `severity` and `message` from structured log lines.
const SEVERITY: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
};

const { values } = parseArgs({
  options: {
    content: { type: 'string', default: process.env.CONTENT_STORE || 'output' },
    'assets-dir': { type: 'string', default: 'dist' },
  },
});
const store = await openStore(values.content);
const assets = await loadAssets(resolve(values['assets-dir']));

const app = buildApp({
  source: storeSource(store),
  refreshMs: refreshInterval(store),
  assets: () => assets,
  logger: {
    messageKey: 'message',
    formatters: { level: (label) => ({ severity: SEVERITY[label] ?? 'DEFAULT' }) },
  },
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.close().catch((error: unknown) => app.log.error({ err: error }, 'Shutdown failed'));
  });
}

await app.listen({ port: Number(process.env.PORT ?? 8080), host: process.env.HOST ?? '127.0.0.1' });
app.log.info({ content: store.location }, 'Serving content');
