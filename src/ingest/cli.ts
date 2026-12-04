// Local ingestion command.
//   npm run ingest -- <archive.zip> [--source-only] [--baseline <store>] [--output output]
//                     [--accept-id-changes]
// --source-only validates the source and its IDs for free and writes nothing. Otherwise
// every configured language is translated from scratch with the Claude API (paid) and
// a new publication is written to the local output store. Settings come from the
// environment or a local .env file:
//   ANTHROPIC_API_KEY, ANTHROPIC_MODEL (translator, default claude-sonnet-5-5),
//   ANTHROPIC_VERIFIER_MODEL (verifier, default claude-opus-5-5).
// Existing recipe IDs come from the baseline: the current publication of the store given
// with --baseline, by default CONTENT_STORE (the published bucket). If that store cannot
// be read the command stops; it never falls back to other data. The optional
// .ingestion/id-overrides.json pins or corrects an ID.

import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { readBaseline } from '../publication/publication.ts';
import { type IdentityChanges, sectionId } from '../shared/ids.ts';
import { SOURCE_LANGUAGE } from '../shared/languages.ts';
import { anthropicModel, estimatedUsd } from './anthropic.ts';
import { checkSource, ingest, type SourceCheck } from './ingest.ts';

const USAGE =
  'Usage: npm run ingest -- <archive.zip> [--source-only] [--baseline <store>] [--output <dir>] [--accept-id-changes]';
const WORK_DIR = '.ingestion';
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const DEFAULT_VERIFIER_MODEL = 'claude-opus-5-5';

/** Values from .env fill in only what the environment does not already set. */
function loadEnvFile() {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function summary(result: SourceCheck): string[] {
  const { cookbook, changes } = result;
  const recipes = cookbook.reduce((sum, section) => sum + section.recipes.length, 0);
  const list = (title: string, items: readonly string[]) =>
    items.length > 0 ? [title, ...items.map((item) => `  ${item}`)] : [];
  const describe = (c: IdentityChanges) => [
    ...list(
      'Recipe IDs removed:',
      c.removed.map(({ id, title }) => `${id} "${title}"`),
    ),
    ...list(
      'Recipe IDs given to a retitled recipe:',
      c.retitled.map(({ id, from, to }) => `${id} "${from}" → "${to}"`),
    ),
    ...list(
      'Recipe IDs added:',
      c.added.length < recipes ? c.added.map(({ id, title }) => `${id} "${title}"`) : [],
    ),
  ];
  return [
    `Russian source: ${cookbook.length} sections, ${recipes} recipes`,
    ...cookbook.map(
      (section) => `  ${section.title} (${sectionId(section)}): ${section.recipes.length}`,
    ),
    `Against the baseline: ${changes.added.length} added, ${changes.removed.length} removed, ${changes.retitled.length} retitled`,
    ...describe(changes),
    ...result.ignoredEntries.map((entry) => `Ignored archive entry: ${entry}`),
    ...result.unusedOverrides.map((entry) => `Unused ID override: ${entry}`),
  ];
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'source-only': { type: 'boolean', default: false },
    baseline: { type: 'string' },
    output: { type: 'string', default: 'output' },
    'accept-id-changes': { type: 'boolean', default: false },
  },
});

const [archive, ...extra] = positionals;
if (!archive || extra.length > 0) {
  console.error(USAGE);
  process.exit(2);
}

const reportFile = `${WORK_DIR}/report.json`;
let ingesting = false;
try {
  loadEnvFile();
  const location = values.baseline ?? process.env.CONTENT_STORE;
  const { cookbook: baseline, note } = await readBaseline(location, SOURCE_LANGUAGE.code);
  console.log(note);
  const options = {
    archive,
    baseline,
    overridesFile: `${WORK_DIR}/id-overrides.json`,
    acceptIdChanges: values['accept-id-changes'],
  };

  if (values['source-only']) {
    console.log(
      [...summary(await checkSource(options)), 'Source is valid; nothing was written.'].join('\n'),
    );
  } else {
    const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
    const settings = {
      model,
      verifierModel: process.env.ANTHROPIC_VERIFIER_MODEL || DEFAULT_VERIFIER_MODEL,
      effort: 'high',
      attempts: 3,
      concurrency: 4,
    } as const;
    console.log(`Translating with ${model}; verifying with ${settings.verifierModel}.`);
    // Credentials come from the environment (ANTHROPIC_API_KEY) or an `ant auth` profile.
    // The SDK retries rate limits, overload and connection errors with backoff.
    const client = new Anthropic({ maxRetries: 4 });
    ingesting = true;
    const result = await ingest({
      ...options,
      outputDir: values.output,
      reportFile,
      callModel: anthropicModel(client),
      settings,
      onUnit: (language, unit) => {
        const status = unit.ok ? 'ok' : 'UNRESOLVED';
        console.log(`  ${language.code} ${unit.id}: ${status} after ${unit.attempts} attempt(s)`);
      },
    });
    const cost = Object.entries(result.usage).map(([name, usage]) => {
      const usd = estimatedUsd(name, usage);
      return `  ${name}: ${usage.inputTokens} input and ${usage.outputTokens} output tokens${usd === undefined ? '' : `, about $${usd.toFixed(2)}`}`;
    });
    console.log(
      [
        ...summary(result),
        ...Object.entries(result.named).flatMap(([section, titles]) =>
          Object.entries(titles).map(([title, slug]) => `Named /${section}/${slug} "${title}"`),
        ),
        'API usage:',
        ...cost,
        `Publication ${result.publication} is now current in ${values.output}`,
        ...(result.leftover
          ? [`Could not remove ${result.leftover}; it is no longer used and can be removed.`]
          : []),
        `Report: ${reportFile}`,
      ].join('\n'),
    );
  }
} catch (error) {
  const { message, cause } = error as Error;
  console.error(cause instanceof Error ? `${message}\n  ${cause.message}` : message);
  // A full run writes its report however it ends; earlier failures leave none.
  if (ingesting) console.error(`Report: ${reportFile}`);
  process.exitCode = 1;
}
