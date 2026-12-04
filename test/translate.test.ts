// Full ingestion runs against a mocked model. The mock names and translates with the
// invented fixtures (Russian fixture → English fixture), so a correct run reproduces the
// English fixture.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { checkSource, type IngestOptions, ingest } from '../src/ingest/ingest.ts';
import { type CallModel, ModelError, type ModelRequest } from '../src/ingest/model.ts';
import type { TranslationSettings } from '../src/ingest/translate.ts';
import { MANIFEST_FILE, readBaseline, sha256 } from '../src/publication/publication.ts';
import { sectionId } from '../src/shared/ids.ts';
import { findLanguage, type Language, SOURCE_LANGUAGE } from '../src/shared/languages.ts';
import { POINTER_FILE, parsePointer } from '../src/shared/publication.ts';
import { type Cookbook, cookbookSchema } from '../src/shared/schema.ts';
import { currentFile, readFixtureCookbook, temporaryContent } from './helpers.ts';
import { MAIN_SENTINEL, markdownOf } from './ingest-fixtures.ts';
import { zip } from './zip.ts';

const ru = cookbookSchema.parse(readFixtureCookbook('ru'));
const en = cookbookSchema.parse(readFixtureCookbook('en'));
const english = findLanguage('en') as Language;
const SETTINGS: TranslationSettings = {
  model: 'translator-model',
  verifierModel: 'verifier-model',
  effort: 'high',
  attempts: 3,
  concurrency: 4,
};

const recipes = (book: Cookbook) => book.flatMap((section) => section.recipes);
const slugByRussianTitle = new Map(recipes(ru).map((r) => [r.title, r.id.split('/')[2]]));
const englishTitle = new Map(recipes(en).map((recipe) => [recipe.id, recipe.title]));
const englishRecipeTitle = new Map(recipes(ru).map((r) => [r.title, englishTitle.get(r.id)]));
// Recipe units carry no title, so the mock recognises a recipe by its source ingredients.
const recipeByIngredients = new Map(
  recipes(ru).map((recipe) => {
    const {
      id: _id,
      title: _title,
      ...fields
    } = recipes(en).find((other) => other.id === recipe.id) ?? recipe;
    return [JSON.stringify(recipe.ingredients), { id: recipe.id, fields }];
  }),
);

/** The ID of the unit whose source fields these are: a recipe ID or `collection`. */
const unitId = (source: Record<string, unknown>) =>
  Array.isArray(source.sections)
    ? 'collection'
    : (recipeByIngredients.get(JSON.stringify(source.ingredients))?.id ?? 'unknown');
const englishSectionTitle = new Map(
  ru.map((section) => [
    section.title,
    en.find((other) => sectionId(other) === sectionId(section))?.title,
  ]),
);

/** The JSON object that follows `marker` in a prompt. */
function jsonAfter(prompt: string, marker: string): Record<string, unknown> {
  const start = prompt.indexOf(`${marker}\n`) + marker.length + 1;
  const end = prompt.indexOf('\n}', start) + 2;
  return JSON.parse(prompt.slice(start, end));
}

type Fields = Record<string, unknown>;
interface Script {
  /** The slug proposed for a new recipe; defaults to the fixture's. */
  name?: (title: string) => string | undefined;
  /** Rewrites a correct answer, e.g. to inject a fault; `attempt` counts from 1 per unit. */
  translate?: (fields: Fields, attempt: number, id: string) => Fields;
  verify?: (id: string, translation: Fields, prompt: string) => object[];
  fail?: (request: ModelRequest<unknown>) => boolean;
}

function mockModel(script: Script = {}) {
  const calls: ModelRequest<unknown>[] = [];
  const attempts = new Map<string, number>();
  const callModel: CallModel = async <T>(request: ModelRequest<T>) => {
    calls.push(request as ModelRequest<unknown>);
    if (script.fail?.(request as ModelRequest<unknown>)) throw new Error('network down');
    const usage = { inputTokens: 1000, outputTokens: 500 };
    if (request.task === 'name') {
      const marker = 'Recipes to name, in order:\n';
      const named: { title: string }[] = JSON.parse(
        request.prompt.slice(request.prompt.indexOf(marker) + marker.length),
      );
      const slug = script.name ?? ((title: string) => slugByRussianTitle.get(title));
      return { value: { slugs: named.map((r) => slug(r.title)) } as T, usage };
    }
    if (request.task === 'verify') {
      const id = unitId(jsonAfter(request.prompt, 'Source:'));
      const translation = jsonAfter(request.prompt, 'Translation:');
      return {
        value: { findings: script.verify?.(id, translation, request.prompt) ?? [] } as T,
        usage,
      };
    }
    const source = jsonAfter(request.prompt, request.task === 'repair' ? 'Source:' : 'Translate:');
    const key = JSON.stringify(source);
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);
    const id = unitId(source);
    const correct: Fields =
      id === 'collection'
        ? {
            sections: (source.sections as string[]).map((title) => englishSectionTitle.get(title)),
            recipes: (source.recipes as string[]).map((title) => englishRecipeTitle.get(title)),
          }
        : (recipeByIngredients.get(JSON.stringify(source.ingredients))?.fields ?? {});
    return {
      value: (script.translate?.(structuredClone(correct), attempt, id) ?? correct) as T,
      usage,
    };
  };
  return { callModel, calls };
}

function workspace(t: TestContext) {
  const dir = temporaryContent(t, { withFixtures: false });
  const archive = join(dir, 'recipes.zip');
  const writeArchive = (book: Cookbook) =>
    writeFileSync(
      archive,
      zip([
        ...book.map((section) => ({
          name: `recipes/${sectionId(section)}.md`,
          data: markdownOf(section),
        })),
        { name: 'recipes/main.md', data: `# Оглавление\n\n${MAIN_SENTINEL}\n` },
      ]),
    );
  writeArchive(ru);
  // No overrides file: a full run names new recipes itself.
  const outputDir = join(dir, 'output');
  const reportFile = join(dir, '.ingestion', 'report.json');
  const options = {
    archive,
    baseline: undefined,
    overridesFile: join(dir, '.ingestion', 'id-overrides.json'),
    acceptIdChanges: false,
  };
  const run = (overrides: Partial<IngestOptions> = {}) =>
    ingest({
      ...options,
      outputDir,
      reportFile,
      callModel: mockModel().callModel,
      settings: SETTINGS,
      ...overrides,
    });
  const check = (baseline?: Cookbook) => checkSource({ ...options, baseline });
  const output = (code: string) =>
    JSON.parse(readFileSync(currentFile(outputDir, code), 'utf8')) as unknown;
  /** The current publication as the baseline, as if it had been published. */
  const published = async () => (await readBaseline(outputDir, SOURCE_LANGUAGE.code)).cookbook;
  const pointer = () => readFileSync(join(outputDir, POINTER_FILE), 'utf8');
  const report = () => JSON.parse(readFileSync(reportFile, 'utf8'));
  return { dir, outputDir, run, check, output, published, pointer, report, writeArchive };
}

const count = (calls: readonly ModelRequest<unknown>[], task: string) =>
  calls.filter((call) => call.task === task).length;

test('a full run names, translates and verifies everything, then publishes locally', async (t) => {
  const { run, output, outputDir, report } = workspace(t);
  const { callModel, calls } = mockModel();
  const result = await run({ callModel });
  assert.deepEqual(output('ru'), ru);
  assert.deepEqual(output('en'), en);
  const units = recipes(ru).length + 1;
  // No baseline: one request names every recipe, then each unit is translated.
  assert.deepEqual(
    ['name', 'translate', 'verify', 'repair'].map((task) => count(calls, task)),
    [1, units, units, 0],
  );
  assert.ok(calls.every((call) => !call.prompt.includes(MAIN_SENTINEL)));
  assert.ok(
    calls
      .filter((call) => call.task !== 'verify')
      .every((call) => call.model === 'translator-model'),
  );
  assert.ok(
    calls.filter((call) => call.task === 'verify').every((call) => call.model === 'verifier-model'),
  );

  // The manifest and the report describe exactly this publication.
  const pointer = parsePointer(readFileSync(join(outputDir, POINTER_FILE), 'utf8'));
  assert.equal(pointer.publication, result.publication);
  assert.deepEqual(pointer.languages, ['ru', 'en']);
  const manifest = JSON.parse(
    readFileSync(join(outputDir, 'publications', result.publication, MANIFEST_FILE), 'utf8'),
  );
  assert.deepEqual(manifest.files, {
    'recipes_ru.json': sha256(readFileSync(currentFile(outputDir, 'ru'))),
    'recipes_en.json': sha256(readFileSync(currentFile(outputDir, 'en'))),
  });
  const written = report();
  assert.deepEqual(written.outcome, { ok: true, publication: result.publication });
  assert.equal(written.archive, manifest.archive);
  assert.deepEqual(written.usage['translator-model'], {
    inputTokens: (units + 1) * 1000,
    outputTokens: (units + 1) * 500,
  });
});

test('the Russian edition is exactly what the free source check produces', async (t) => {
  const { run, check, output, published } = workspace(t);
  await run();
  assert.deepEqual(output('ru'), (await check(await published())).cookbook);
});

test('every run translates everything again and reuses only the baseline IDs', async (t) => {
  const { run, outputDir, published } = workspace(t);
  const first = mockModel();
  const { publication } = await run({ callModel: first.callModel });
  const second = mockModel();
  const next = await run({ callModel: second.callModel, baseline: await published() });
  assert.equal(count(second.calls, 'name'), 0);
  for (const task of ['translate', 'verify']) {
    assert.equal(count(second.calls, task), count(first.calls, task));
  }
  // The new publication replaces the old one, which is removed.
  assert.notEqual(next.publication, publication);
  assert.equal(existsSync(join(outputDir, 'publications', publication)), false);
});

test('local output is not an ID registry: without a baseline, IDs come from naming', async (t) => {
  const { run } = workspace(t);
  await run();
  const { callModel, calls } = mockModel();
  await run({ callModel });
  assert.equal(count(calls, 'name'), 1);
});

test('a recipe added to the source is named and translated by the next full run', async (t) => {
  const { run, check, output, published, writeArchive } = workspace(t);
  const withoutOne = structuredClone(ru) as Cookbook;
  const removed = withoutOne[0]?.recipes.pop();
  writeArchive(withoutOne);
  await run();
  const baseline = await published();
  writeArchive(ru);
  await assert.rejects(
    check(baseline),
    new RegExp(`1 new recipe\\(s\\) have no ID yet[\\s\\S]*"${removed?.title}"`),
  );
  const { callModel, calls } = mockModel();
  const result = await run({ callModel, baseline });
  assert.deepEqual(result.changes, {
    added: [{ id: removed?.id, title: removed?.title }],
    removed: [],
    retitled: [],
  });
  assert.equal(count(calls, 'name'), 1);
  assert.match(calls[0]?.prompt ?? '', new RegExp(`"title": "${removed?.title}"`));
  assert.deepEqual(output('ru'), ru);
  assert.deepEqual(output('en'), en);
});

test('naming never gives a disappearing recipe’s ID to a new recipe', async (t) => {
  const { run, pointer, published, writeArchive, report } = workspace(t);
  await run();
  const baseline = await published();
  const before = pointer();
  // One recipe leaves the source and a new one arrives in the same section.
  const changed = structuredClone(ru) as Cookbook;
  const section = changed[0] as { recipes: { title: string; id: string }[] };
  const gone = section.recipes[0] as { title: string; id: string };
  section.recipes[0] = { ...gone, title: 'Совсем другое блюдо' };
  writeArchive(changed);
  const { callModel } = mockModel({ name: () => gone.id.split('/')[2] });
  await assert.rejects(
    run({ callModel, baseline, acceptIdChanges: true }),
    new RegExp(`${gone.id} is already taken`),
  );
  assert.equal(pointer(), before);
  assert.equal(report().outcome.stage, 'naming');
});

test('a changed number is caught by the checks and repaired before verification', async (t) => {
  const { run, output, report } = workspace(t);
  const { callModel, calls } = mockModel({
    translate: (fields, attempt, id) =>
      attempt === 1 && id === '/baking/lemon-loaf-cake'
        ? {
            ...fields,
            steps: (fields.steps as string[]).map((step) => step.replace('175 °C', '180 °C')),
          }
        : fields,
  });
  await run({ callModel });
  assert.deepEqual(output('en'), en);
  const repair = calls.find((call) => call.task === 'repair');
  assert.match(repair?.prompt ?? '', /The source's number\(s\) 175 are missing or changed/);
  const unit = report().languages[0].units.find(
    (u: { id: string }) => u.id === '/baking/lemon-loaf-cake',
  );
  assert.equal(unit.attempts, 2);
  assert.equal(unit.rounds[0].verifier.length, 0);
  // Verification runs only on a translation that passes the checks.
  const verified = calls.filter(
    (call) => call.task === 'verify' && call.prompt.includes('title is “Lemon loaf cake”'),
  );
  assert.equal(verified.length, 1);
});

test('a lost ingredient and a converted unit are caught by the checks and repaired', async (t) => {
  const faults: Record<string, (fields: Fields) => Fields> = {
    '/breakfasts/apple-porridge': (fields) => ({
      ...fields,
      ingredients: (fields.ingredients as string[]).slice(1),
    }),
    '/breakfasts/spring-onion-omelette': (fields) => ({
      ...fields,
      ingredients: (fields.ingredients as string[]).map((i) => i.replace('15 g', '½ oz')),
    }),
  };
  const { run, output } = workspace(t);
  const { callModel, calls } = mockModel({
    translate: (fields, attempt, id) => (attempt === 1 ? (faults[id]?.(fields) ?? fields) : fields),
  });
  await run({ callModel });
  assert.deepEqual(output('en'), en);
  const repairs = calls.filter((call) => call.task === 'repair').map((call) => call.prompt);
  assert.ok(repairs.some((prompt) => /The source has 6 items and the translation 5/.test(prompt)));
  assert.ok(
    repairs.some((prompt) => /The source's number\(s\) 15 are missing or changed/.test(prompt)),
  );
});

test('a verifier finding is sent back for repair, then verified again', async (t) => {
  const { run, output, report } = workspace(t);
  let flagged = false;
  const { callModel, calls } = mockModel({
    verify: (id) => {
      if (flagged || id !== '/baking/chocolate-biscuits') return [];
      flagged = true;
      return [
        {
          path: 'steps[1]',
          category: 'editorial',
          severity: 'error',
          problem: 'A calque of Russian word order.',
          suggestion: 'Cream the butter and sugar.',
        },
        {
          path: 'steps[0]',
          category: 'editorial',
          severity: 'note',
          problem: 'An equally natural alternative wording exists.',
          suggestion: '',
        },
      ];
    },
  });
  await run({ callModel });
  assert.deepEqual(output('en'), en);
  const repair = calls.find((call) => call.task === 'repair');
  assert.match(
    repair?.prompt ?? '',
    /A calque of Russian word order\. Suggested: Cream the butter and sugar\./,
  );
  const unit = report().languages[0].units.find(
    (u: { id: string }) => u.id === '/baking/chocolate-biscuits',
  );
  assert.equal(unit.attempts, 2);
  assert.equal(unit.rounds[0].verifier.length, 1);
});

test('titles are settled first, then given to every recipe as context', async (t) => {
  const { run } = workspace(t);
  const { callModel, calls } = mockModel();
  await run({ callModel });
  const isCollection = (call: ModelRequest<unknown>) =>
    call.prompt.startsWith('The whole collection');
  const recipeTranslations = calls.filter((c) => c.task === 'translate' && !isCollection(c));
  // The titles are translated and verified before any recipe starts.
  const lastCollectionCall = calls.findLastIndex(isCollection);
  assert.ok(lastCollectionCall < calls.indexOf(recipeTranslations[0] as ModelRequest<unknown>));
  assert.equal(recipeTranslations.length, recipes(ru).length);
  for (const call of recipeTranslations) {
    assert.match(call.prompt, /its title is “[^”]+”; the title is settled/);
    assert.equal('title' in jsonAfter(call.prompt, 'Translate:'), false);
  }
});

test('unresolved titles stop the language before any recipe', async (t) => {
  const { run, report } = workspace(t);
  const { callModel, calls } = mockModel({
    verify: (id) =>
      id === 'collection'
        ? [
            {
              path: 'recipes[0]',
              category: 'editorial',
              severity: 'error',
              problem: 'Not informative.',
              suggestion: '',
            },
          ]
        : [],
  });
  await assert.rejects(run({ callModel }), /Unresolved problems in the titles/);
  assert.equal(calls.filter((call) => call.task === 'translate').length, 1);
  assert.deepEqual(
    report().languages[0].units.map((u: { id: string; attempts: number }) => [u.id, u.attempts]),
    [['collection', SETTINGS.attempts]],
  );
});

const calque = {
  path: 'steps[1]',
  category: 'editorial',
  severity: 'error',
  problem: 'A calque of Russian word order.',
  suggestion: '',
};
const BISCUITS = '/baking/chocolate-biscuits';
const note = (path: string) => ({
  path,
  category: 'editorial',
  severity: 'note',
  problem: 'An equally natural alternative exists.',
  suggestion: '',
});
const isReview = (prompt: string) => prompt.includes('Outstanding problems from that review');

test('after a repair the verifier checks the outstanding problems and what changed', async (t) => {
  const { run, output, report } = workspace(t);
  const prompts: string[] = [];
  const { callModel } = mockModel({
    translate: (fields, attempt, id) =>
      id === BISCUITS && attempt === 1
        ? {
            ...fields,
            steps: (fields.steps as string[]).map((s, i) => (i === 1 ? `${s} Then.` : s)),
          }
        : fields,
    verify: (id, _translation, prompt) => {
      if (id !== BISCUITS) return [];
      prompts.push(prompt);
      return isReview(prompt) ? [] : [calque, note('storage'), note('steps[1]')];
    },
  });
  await run({ callModel });
  assert.deepEqual(output('en'), en);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1] ?? '', /Outstanding problems[\s\S]*A calque of Russian word order/);
  assert.match(prompts[1] ?? '', /Fields changed by the revision: steps\[1\]\./);
  const unit = report().languages[0].units.find((u: { id: string }) => u.id === BISCUITS);
  assert.deepEqual(
    unit.rounds.map((r: { changed?: string[] }) => r.changed),
    [undefined, ['steps[1]']],
  );
  // The note on the unchanged field still stands; the changed field was reviewed again.
  assert.deepEqual(unit.notes, [note('storage')]);
});

test('an open finding stays open through a round the checks reject', async (t) => {
  const { run, output, report } = workspace(t);
  const reviews: string[] = [];
  const { callModel, calls } = mockModel({
    translate: (fields, attempt, id) => {
      if (id !== BISCUITS) return fields;
      const steps = fields.steps as string[];
      if (attempt === 1)
        return { ...fields, steps: steps.map((s, i) => (i === 1 ? `${s} Then.` : s)) };
      // The repair breaks a number; the next one is right.
      if (attempt === 2)
        return { ...fields, steps: steps.map((s, i) => (i === 0 ? s.replace(/\d+/, '999') : s)) };
      return fields;
    },
    verify: (id, _translation, prompt) => {
      if (id !== BISCUITS) return [];
      reviews.push(prompt);
      return isReview(prompt) ? [] : [calque];
    },
  });
  await run({ callModel });
  assert.deepEqual(output('en'), en);
  // The second repair is asked to fix both the broken number and the open calque.
  const repairs = calls.filter(
    (call) => call.task === 'repair' && call.prompt.includes('Chocolate'),
  );
  assert.match(
    repairs[1]?.prompt ?? '',
    /are missing or changed[\s\S]*A calque of Russian word order/,
  );
  // Only two reviews: the round with the broken number was never shown to the verifier.
  assert.equal(reviews.length, 2);
  assert.match(reviews[1] ?? '', /Outstanding problems[\s\S]*A calque/);
  const unit = report().languages[0].units.find((u: { id: string }) => u.id === BISCUITS);
  assert.equal(unit.attempts, 3);
  assert.equal(unit.ok, true);
});

test('a note alone never causes a repair', async (t) => {
  const { run, report } = workspace(t);
  const note = {
    path: 'steps[0]',
    category: 'editorial',
    severity: 'note',
    problem: 'An equally natural alternative wording exists.',
    suggestion: '',
  };
  const { callModel, calls } = mockModel({ verify: () => [note] });
  await run({ callModel });
  assert.equal(count(calls, 'repair'), 0);
  const units = report().languages[0].units;
  assert.ok(units.every((u: { attempts: number; notes: unknown[] }) => u.attempts === 1));
  assert.deepEqual(units[1].notes, [note]);
});

test('ambiguous matches go to the verifier as questions and never force a repair', async (t) => {
  // An added equivalent: extra numbers and an extra cup, which the checks cannot judge.
  const addEquivalent = (fields: Fields, attempt: number, id: string) =>
    attempt === 1 && id === '/baking/lemon-loaf-cake'
      ? {
          ...fields,
          ingredients: (fields.ingredients as string[]).map((item) =>
            item === 'Plain flour — 200 g' ? 'Plain flour — 200 g (about 1⅔ cups)' : item,
          ),
        }
      : fields;
  const unitOf = (written: ReturnType<ReturnType<typeof workspace>['report']>) =>
    written.languages[0].units.find((u: { id: string }) => u.id === '/baking/lemon-loaf-cake');

  // The verifier accepts it: one attempt, no repair.
  const accepted = workspace(t);
  const first = mockModel({ translate: addEquivalent });
  await accepted.run({ callModel: first.callModel });
  const asked = first.calls.find(
    (call) => call.task === 'verify' && call.prompt.includes('title is “Lemon loaf cake”'),
  );
  assert.match(asked?.prompt ?? '', /Questions from the automatic checks:[\s\S]*1\.6/);
  const once = unitOf(accepted.report());
  assert.deepEqual([once.attempts, once.rounds[0].checks.length], [1, 0]);
  assert.ok(once.rounds[0].questions.length > 0);
  assert.equal(count(first.calls, 'repair'), 0);

  // The verifier rejects it: the repair comes from the verifier's error.
  const rejected = workspace(t);
  const second = mockModel({
    translate: addEquivalent,
    verify: (_id, translation) =>
      String((translation.ingredients as string[] | undefined)?.[0]).includes('cups')
        ? [
            {
              path: 'ingredients[0]',
              category: 'unit',
              severity: 'error',
              problem: 'An equivalent in cups was added.',
              suggestion: 'Plain flour — 200 g',
            },
          ]
        : [],
  });
  await rejected.run({ callModel: second.callModel });
  assert.deepEqual(rejected.output('en'), en);
  const twice = unitOf(rejected.report());
  assert.equal(twice.attempts, 2);
  assert.equal(twice.rounds[0].verifier.length, 1);
});

test('unresolved problems keep the previous publication and are reported', async (t) => {
  const { run, pointer, report, dir, published } = workspace(t);
  await run();
  const before = pointer();
  const { callModel } = mockModel({
    translate: (fields, _attempt, id) =>
      id === '/drinks/cranberry-drink' ? { ...fields, servings: '6 (2 litres)' } : fields,
  });
  await assert.rejects(
    run({ callModel, baseline: await published() }),
    /Unresolved problems in 1 unit\(s\): \/drinks\/cranberry-drink/,
  );
  assert.equal(pointer(), before);
  const written = report();
  assert.equal(written.outcome.ok, false);
  assert.equal(written.outcome.stage, 'translation');
  const unit = written.languages[0].units.find(
    (u: { id: string }) => u.id === '/drinks/cranberry-drink',
  );
  assert.equal(unit.ok, false);
  assert.equal(unit.attempts, SETTINGS.attempts);
  const candidate = join(dir, '.ingestion', 'candidate_recipes_en.json');
  assert.deepEqual(written.candidates, [candidate]);
  assert.ok(existsSync(candidate));
  // The next run starts without the earlier candidate.
  await run({ baseline: await published() });
  assert.equal(existsSync(candidate), false);
});

test('an API failure stops the run, keeps the publication and reports the usage so far', async (t) => {
  const { run, pointer, report, published } = workspace(t);
  await run();
  const before = pointer();
  let calls = 0;
  const { callModel } = mockModel({ fail: () => ++calls === 3 });
  await assert.rejects(
    run({ callModel, baseline: await published(), settings: { ...SETTINGS, concurrency: 1 } }),
    /en: A request failed for \/[a-z-]+\/[a-z-]+: network down/,
  );
  assert.equal(pointer(), before);
  const written = report();
  assert.deepEqual(written.outcome.stage, 'translation');
  assert.match(written.languages[0].problem, /network down/);
  assert.equal(written.languages[0].units.length, 1);
  assert.deepEqual(written.usage, {
    'translator-model': { inputTokens: 1000, outputTokens: 500 },
    'verifier-model': { inputTokens: 1000, outputTokens: 500 },
  });
});

test('a billed response that cannot be used still counts in the report', async (t) => {
  const { run, report } = workspace(t);
  const failing: CallModel = async () => {
    throw new ModelError('m stopped early: max_tokens', { inputTokens: 7, outputTokens: 9 });
  };
  await assert.rejects(run({ callModel: failing }), /max_tokens/);
  const written = report();
  assert.deepEqual(written.usage, { 'translator-model': { inputTokens: 7, outputTokens: 9 } });
  assert.deepEqual(written.outcome, {
    ok: false,
    stage: 'naming',
    problem: 'm stopped early: max_tokens',
  });
});

test('a failure while writing is reported as such and publishes nothing', async (t) => {
  const { run, outputDir, report } = workspace(t);
  writeFileSync(outputDir, 'not a directory');
  await assert.rejects(run());
  const written = report();
  assert.equal(written.outcome.stage, 'writing');
  assert.equal(written.languages[0].ok, true);
  assert.equal(readFileSync(outputDir, 'utf8'), 'not a directory');
});

test('a third configured language is translated with the same process', async (t) => {
  const { run, output } = workspace(t);
  // The mock answers in English, so the third language shares English number formatting.
  const irish: Language = { ...english, code: 'ga', locale: 'ga', label: 'GA', name: 'Irish' };
  const { callModel, calls } = mockModel();
  await run({ callModel, languages: [SOURCE_LANGUAGE, english, irish] });
  assert.deepEqual(output('en'), en);
  const ga = cookbookSchema.parse(output('ga'));
  const ids = (book: Cookbook) =>
    recipes(book)
      .map((recipe) => recipe.id)
      .sort();
  assert.deepEqual(ids(ga), ids(en));
  assert.ok(calls.some((call) => call.system.includes('into Irish')));
});
