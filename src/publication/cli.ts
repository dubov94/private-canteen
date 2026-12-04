// Publishes the current validated local output to the publication store, normally the
// bucket, without translating or verifying anything again.
//   npm run publish-content -- [--from output] [--to <dir | gs://bucket>] [--accept-id-changes]
// --to defaults to CONTENT_STORE (from the environment or a local .env). Cloud Storage
// uses Application Default Credentials. Rollback is publishing an earlier output again.

import { parseArgs } from 'node:util';
import { disruptiveChanges, identityChanges } from '../shared/ids.ts';
import { SOURCE_LANGUAGE } from '../shared/languages.ts';
import type { Cookbook } from '../shared/schema.ts';
import {
  baseOf,
  type CurrentPublication,
  newPublicationId,
  publish,
  readPublication,
  sourceEdition,
} from './publication.ts';
import { readRelease } from './release.ts';
import { openStore } from './store.ts';

const USAGE =
  'Usage: npm run publish-content -- [--from <dir>] [--to <dir | gs://bucket>] [--accept-id-changes]';

try {
  process.loadEnvFile('.env');
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

const { values } = parseArgs({
  options: {
    from: { type: 'string', default: 'output' },
    to: { type: 'string', default: process.env.CONTENT_STORE },
    'accept-id-changes': { type: 'boolean', default: false },
  },
});
if (!values.to) {
  console.error(`${USAGE}\nSet --to or CONTENT_STORE.`);
  process.exit(2);
}

try {
  const release = await readRelease(await openStore(values.from), SOURCE_LANGUAGE.code);
  console.log(`Validated output ${release.publication}: ${release.languages.join(', ')}`);

  // Publication is where IDs become public: compare with what is published now. The
  // same read is the activation's precondition, so nothing published in between can
  // escape this check.
  const target = await openStore(values.to);
  let current: CurrentPublication | undefined;
  let published: Cookbook | undefined;
  try {
    current = await readPublication(target);
    published = current && sourceEdition(current, SOURCE_LANGUAGE.code);
  } catch (error) {
    throw new Error(`${target.location} cannot be read; nothing was published.`, { cause: error });
  }
  console.log(
    current
      ? `Currently published: ${current.pointer.publication}.`
      : `Nothing is published in ${target.location} yet: this is the initial publication.`,
  );
  const changes = identityChanges(published, release.source);
  const lines = disruptiveChanges(changes);
  if (published && lines.length > 0 && !values['accept-id-changes']) {
    throw new Error(
      `Published recipe IDs would change:\n${lines.join('\n')}\nRerun with --accept-id-changes if this is intended; nothing was published.`,
    );
  }

  const result = await publish(
    target,
    newPublicationId(),
    release.files,
    release.languages,
    baseOf(current),
  );
  console.log(
    [
      `Published ${result.publication} to ${target.location}${published ? ` (${changes.added.length} recipes added)` : ''}.`,
      ...(result.replaced ? [`Replaced ${result.replaced}.`] : []),
      ...(result.leftover
        ? [`Could not remove ${result.leftover}; it is no longer used and can be removed.`]
        : []),
      'Readers see it within a minute; shared caches keep older data for up to five minutes.',
    ].join('\n'),
  );
} catch (error) {
  const { message, cause } = error as Error;
  console.error(cause instanceof Error ? `${message}\n  ${cause.message}` : message);
  process.exitCode = 1;
}
