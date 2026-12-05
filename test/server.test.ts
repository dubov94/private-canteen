import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { directoryStore } from '../src/publication/directory.ts';
import { buildApp } from '../src/server/app.ts';
import { loadAssets } from '../src/server/assets.ts';
import { storeSource } from '../src/server/content.ts';
import { AUTHOR_URL, REPOSITORY_URL } from '../src/shared/site.ts';
import { currentFile, FIXTURE_CONTENT_DIR, publish, temporaryContent } from './helpers.ts';

function serve(t: TestContext, dir = temporaryContent(t)) {
  const app = buildApp({ source: storeSource(directoryStore(dir)), refreshMs: 0 });
  t.after(() => app.close());
  return { app, dir };
}

const current = (dir: string, code: string) => readFileSync(currentFile(dir, code), 'utf8');

/** Publishes the current content with one language's file edited. */
function rewrite(dir: string, code: string, edit: (text: string) => string) {
  const files = { ru: current(dir, 'ru'), en: current(dir, 'en') };
  publish(dir, { ...files, [code]: edit(files[code as 'ru' | 'en']) });
}

const text = (html: string) => html.replace(/<[^>]+>/g, '');

test('health check does not depend on content', async (t) => {
  const { app } = serve(t, temporaryContent(t, { withFixtures: false }));
  const res = await app.inject('/health');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'ok');
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('root redirects to a valid language preference, otherwise to Russian', async (t) => {
  const { app } = serve(t);
  const cases: [Record<string, string>, string][] = [
    [{}, '/ru'],
    [{ cookie: 'lang=en' }, '/en'],
    [{ cookie: 'theme=dark; lang=en; other=1' }, '/en'],
    [{ cookie: 'lang=ru' }, '/ru'],
    [{ cookie: 'lang=de' }, '/ru'],
    [{ cookie: 'lang=EN' }, '/ru'],
    [{ cookie: 'lang=' }, '/ru'],
    [{ cookie: 'xlang=en' }, '/ru'],
    [{ 'accept-language': 'en-GB,en;q=0.9' }, '/ru'],
  ];
  for (const [headers, location] of cases) {
    const res = await app.inject({ url: '/', headers });
    assert.equal(res.statusCode, 302, JSON.stringify(headers));
    assert.equal(res.headers.location, location, JSON.stringify(headers));
    assert.equal(res.headers['cache-control'], 'private, no-store');
  }
});

test('root ignores a preference for a language that is not published', async (t) => {
  const dir = temporaryContent(t);
  publish(dir, { ru: current(dir, 'ru') });
  const { app } = serve(t, dir);
  const res = await app.inject({ url: '/', headers: { cookie: 'lang=en' } });
  assert.equal(res.headers.location, '/ru');
});

test('root falls back to Russian when content is unavailable', async (t) => {
  const { app } = serve(t, temporaryContent(t, { withFixtures: false }));
  const res = await app.inject({ url: '/', headers: { cookie: 'lang=en' } });
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, '/ru');
});

test('language JSON is served byte for byte with validators', async (t) => {
  const { app, dir } = serve(t);
  const res = await app.inject('/en/recipes.json');
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'public, max-age=0, s-maxage=300, must-revalidate');
  assert.deepEqual(res.rawPayload, readFileSync(currentFile(dir, 'en')));
  const etag = String(res.headers.etag);
  for (const ifNoneMatch of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
    const cached = await app.inject({
      url: '/en/recipes.json',
      headers: { 'if-none-match': ifNoneMatch },
    });
    assert.equal(cached.statusCode, 304, ifNoneMatch);
    assert.equal(cached.body, '');
  }
  const ru = await app.inject({ url: '/ru/recipes.json', headers: { 'if-none-match': etag } });
  assert.equal(ru.statusCode, 200);
  assert.notEqual(ru.headers.etag, etag);
});

test('the published language list is public JSON', async (t) => {
  const { app } = serve(t);
  const res = await app.inject('/languages.json');
  assert.deepEqual(res.json(), ['ru', 'en']);
  assert.equal(res.headers['cache-control'], 'public, max-age=0, s-maxage=300, must-revalidate');
  assert.ok(res.headers.etag);
});

test('unknown languages, assets and API paths are plain uncached 404s', async (t) => {
  const dir = temporaryContent(t);
  publish(dir, { ru: current(dir, 'ru') });
  const { app } = serve(t, dir);
  for (const url of ['/de/recipes.json', '/en/recipes.json', '/assets/app.js', '/ru/data.json']) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 404, url);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8', url);
    assert.equal(res.headers['cache-control'], 'no-store', url);
    assert.deepEqual(res.json(), { error: 'not_found' }, url);
  }
  const post = await app.inject({ method: 'POST', url: '/ru' });
  assert.equal(post.statusCode, 404);
  assert.equal(post.headers['content-type'], 'application/json; charset=utf-8');
});

test('unavailable content is an uncached 503, never a partial response', async (t) => {
  const dir = temporaryContent(t);
  publish(dir, { ru: '[', en: current(dir, 'en') });
  const { app } = serve(t, dir);
  for (const url of ['/languages.json', '/en/recipes.json']) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 503, url);
    assert.deepEqual(res.json(), { error: 'unavailable' }, url);
    assert.equal(res.headers['cache-control'], 'no-store', url);
  }
  for (const url of ['/en', '/en/soups/tomato-basil-soup']) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 503, url);
    assert.match(res.body, /<html lang="en-GB">/, url);
    assert.match(res.body, /temporarily unavailable/, url);
    assert.equal(res.headers['cache-control'], 'no-store', url);
  }
});

test('the catalogue lists every section and recipe in the requested language', async (t) => {
  const { app } = serve(t);
  const res = await app.inject('/en');
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-cache');
  assert.match(
    res.body,
    /^<!doctype html>\n<html lang="en-GB" data-languages="ru en" data-version="[\w-]{16}">/,
  );
  assert.match(res.body, /<title>Private Canteen<\/title>/);
  assert.match(res.body, /<link rel="canonical" href="https:\/\/cookbook\.paveldubov\.io\/en">/);
  assert.match(
    res.body,
    /<link rel="alternate" hreflang="ru" href="https:\/\/cookbook\.paveldubov\.io\/ru">/,
  );
  assert.match(res.body, /<h1><span>Private<\/span> <span class="word2">Canteen<\/span><\/h1>/);
  assert.match(res.body, /<p class="count">10 recipes · 5 sections<\/p>/);
  const sections = [...res.body.matchAll(/<h2 id="section-[a-z-]+">(.*?)<\/h2>/g)].map((m) =>
    text(m[1] ?? ''),
  );
  assert.deepEqual(sections, [
    'Baking2, 2 recipes',
    'Breakfasts3, 3 recipes',
    'Drinks1, 1 recipe',
    'Sauces and dressings2, 2 recipes',
    'Soups2, 2 recipes',
  ]);
  const links = [...res.body.matchAll(/<a class="recipe-link" href="(\/en\/[^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.equal(links.length, 10);
  assert.equal(links[0], '/en/baking/chocolate-biscuits');
  assert.equal(res.headers['set-cookie'], undefined);
});

test('section counts are attached to the final word of the heading', async (t) => {
  const { app } = serve(t);
  const body = (await app.inject('/ru')).body;
  assert.match(
    body,
    /<span class="section-title">Соусы и <span class="section-tail">заправки<sup aria-hidden="true">2<\/sup><span class="sr">, 2 рецепта<\/span><\/span><\/span>/,
  );
  assert.match(
    body,
    /<span class="section-tail">Напитки<sup aria-hidden="true">1<\/sup><span class="sr">, 1 рецепт</,
  );
  assert.match(body, /<p class="count">10 рецептов · 5 разделов<\/p>/);
});

test('the catalogue subtitle links only the approved word to the author site', async (t) => {
  const { app } = serve(t);
  for (const [lang, subtitle, word] of [
    ['ru', 'Личная коллекция рецептов', 'Личная'],
    ['en', 'A personal collection of recipes', 'personal'],
  ]) {
    const body = (await app.inject(`/${lang}`)).body;
    const paragraph = body.match(/<p class="subtitle">(.*?)<\/p>/)?.[1] ?? '';
    assert.equal(text(paragraph), subtitle);
    assert.deepEqual(
      [...paragraph.matchAll(/<a href="([^"]+)"([^>]*)>([^<]+)<\/a>/g)].map((m) => [
        m[1],
        m[2],
        m[3],
      ]),
      [[AUTHOR_URL, ' target="_blank" rel="noopener noreferrer"', word]],
    );
  }
});

test('every page tells readers the size of the volume measure', async (t) => {
  const { app } = serve(t);
  for (const [path, note] of [
    ['/ru', '1 стакан = 250 мл'],
    ['/en/baking/lemon-loaf-cake', '1 cup = 250 ml'],
  ] as const) {
    const footer = (await app.inject(path)).body.match(/<footer class="foot">(.*?)<\/footer>/)?.[1];
    assert.match(footer ?? '', new RegExp(`<span>${note}</span>`));
  }
});

test('the GitHub link sits immediately before the language switcher and opens a new tab', async (t) => {
  const { app } = serve(t);
  for (const url of ['/ru', '/en/soups/tomato-basil-soup']) {
    const body = (await app.inject(url)).body;
    const nav = body.match(/<nav class="tools" aria-label="[^"]+">(.*?)<\/nav>/)?.[1] ?? '';
    assert.match(
      nav,
      new RegExp(
        `^<a class="github" href="${REPOSITORY_URL}" target="_blank" rel="noopener noreferrer" [^>]+><svg[^]*?</svg></a><div class="langs">`,
      ),
      url,
    );
  }
});

test('a recipe page renders the recipe and links to the same recipe in other languages', async (t) => {
  const { app } = serve(t);
  const res = await app.inject('/en/soups/tomato-basil-soup');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /<html lang="en-GB" data-languages="ru en" data-version="[\w-]{16}">/);
  assert.match(res.body, /<title>Tomato and basil soup — Private Canteen<\/title>/);
  assert.match(
    res.body,
    /<h1 tabindex="-1"><span class="recipe-name">Tomato and basil soup<\/span><\/h1>/,
  );
  assert.match(
    res.body,
    /<a href="\/ru\/soups\/tomato-basil-soup" lang="ru" hreflang="ru" data-language="ru">RU<\/a>/,
  );
  assert.match(
    res.body,
    /<a href="\/en\/soups\/tomato-basil-soup" lang="en-GB" hreflang="en-GB" data-language="en" aria-current="true">EN<\/a>/,
  );
  assert.match(res.body, /<span>Tinned tomatoes — 800 g<\/span>/);
  assert.match(res.body, />4 servings<\/span>/);
  assert.match(
    res.body,
    /<a class="recipe-link" href="\/en\/soups\/tomato-basil-soup" data-id="\/soups\/tomato-basil-soup" aria-current="page">/,
  );
  assert.match(res.body, /<details class="sidegroup" data-section="soups" open>/);
  assert.match(res.body, /<details class="sidegroup" data-section="baking">/);
  assert.match(
    res.body,
    /rel="prev">.*?Previous recipe<\/span><span class="adjacent-name">Chicken noodle soup</,
  );
  assert.doesNotMatch(res.body, /rel="next"/);
  assert.equal(res.headers['set-cookie'], undefined);
});

test('script-dependent controls are hidden until the script reveals them', async (t) => {
  const { app } = serve(t);
  const body = (await app.inject('/ru/soups/tomato-basil-soup')).body;
  assert.match(body, /<button class="print" type="button" data-print hidden>/);
  assert.match(body, /<div class="progress" hidden>/);
});

test('equipment is shown without its closing full stop while the data keeps it', async (t) => {
  const { app } = serve(t);
  const page = await app.inject('/ru/soups/tomato-basil-soup');
  assert.match(page.body, /<h3>Оборудование<\/h3><p>погружной блендер<\/p>/);
  const data = (await app.inject('/ru/recipes.json')).json();
  assert.match(JSON.stringify(data), /"equipment":"погружной блендер\."/);
  const none = await app.inject('/ru/breakfasts/apple-porridge');
  assert.doesNotMatch(none.body, /Оборудование/);
});

test('HTML pages support conditional requests and HEAD', async (t) => {
  const { app } = serve(t);
  const first = await app.inject('/ru/baking/lemon-loaf-cake');
  const etag = String(first.headers.etag);
  const cached = await app.inject({
    url: '/ru/baking/lemon-loaf-cake',
    headers: { 'if-none-match': `W/${etag}` },
  });
  assert.equal(cached.statusCode, 304);
  const head = await app.inject({ method: 'HEAD', url: '/ru' });
  assert.equal(head.statusCode, 200);
  assert.equal(head.body, '');
  assert.ok(head.headers.etag);
});

test('missing pages are uncached HTML 404s in the requested language', async (t) => {
  const { app } = serve(t);
  const cases: [string, string][] = [
    ['/en/soups/missing', 'en-GB'],
    ['/en/Soups/tomato-basil-soup', 'en-GB'],
    ['/en/soups/tomato-basil-soup//', 'en-GB'],
    ['/de/', 'ru'],
    ['/de', 'ru'],
    ['/favicon.ico', 'ru'],
    ['/a/b/c/d', 'ru'],
  ];
  for (const [url, locale] of cases) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 404, url);
    assert.equal(res.headers['content-type'], 'text/html; charset=utf-8', url);
    assert.equal(res.headers['cache-control'], 'no-store', url);
    assert.match(res.body, new RegExp(`<html lang="${locale}">`), url);
  }
});

test('content changes are picked up, and invalid changes keep the last good content', async (t) => {
  const { app, dir } = serve(t);
  rewrite(dir, 'en', (json) => json.replace('"Tomato and basil soup"', '"Roast tomato soup"'));
  assert.match((await app.inject('/en')).body, /Roast tomato soup/);
  rewrite(dir, 'en', () => '[');
  const res = await app.inject('/en');
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Roast tomato soup/);
  // A publication whose editions disagree is not served either.
  const book = JSON.parse(readFileSync(currentFile(FIXTURE_CONTENT_DIR, 'en'), 'utf8'));
  book[0].recipes.pop();
  publish(dir, { ru: current(dir, 'ru'), en: JSON.stringify(book) });
  assert.match((await app.inject('/en')).body, /Roast tomato soup/);
});

test('every response of a publication carries its content version, never its ID', async (t) => {
  const { app, dir } = serve(t);
  const versionOf = async (url: string, headers: Record<string, string> = {}) => {
    const res = await app.inject({ url, headers });
    return { res, version: res.headers['content-version'] };
  };
  const { res: en, version } = await versionOf('/en/recipes.json');
  assert.match(String(version), /^[\w-]{16}$/);
  assert.equal((await versionOf('/ru/recipes.json')).version, version);
  assert.equal((await versionOf('/languages.json')).version, version);
  const page = await versionOf('/ru/soups/tomato-basil-soup');
  assert.equal(page.version, version);
  assert.match(page.res.body, new RegExp(`data-version="${version}"`));
  // Error pages belong to no publication.
  assert.equal((await versionOf('/ru/soups/unknown')).version, undefined);
  // Revalidation keeps the version, so a cached body is never paired with another one.
  const cached = await versionOf('/en/recipes.json', { 'if-none-match': String(en.headers.etag) });
  assert.deepEqual([cached.res.statusCode, cached.version], [304, version]);
  // The publication ID is not exposed.
  const id = JSON.parse(readFileSync(join(dir, 'current.json'), 'utf8')).publication;
  for (const url of ['/en', '/en/recipes.json', '/languages.json']) {
    const res = await app.inject(url);
    assert.ok(!res.body.includes(id) && !JSON.stringify(res.headers).includes(id), url);
  }

  rewrite(dir, 'en', (json) => json.replace('"Tomato and basil soup"', '"Roast tomato soup"'));
  // The first request after the change starts the refresh; a later one sees it.
  let next = version;
  for (let attempt = 0; attempt < 50 && next === version; attempt++) {
    next = (await versionOf('/en/recipes.json')).version;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.notEqual(next, version);
  assert.equal((await versionOf('/ru/recipes.json')).version, next);
});

test('recipe text is escaped', async (t) => {
  const { app, dir } = serve(t);
  rewrite(dir, 'en', (json) =>
    json.replace('"Tomato and basil soup"', JSON.stringify('<script>alert("x")</script> & co')),
  );
  const body = (await app.inject('/en/soups/tomato-basil-soup')).body;
  assert.doesNotMatch(body, /<script>/);
  assert.match(
    body,
    /<span class="recipe-name">&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; co<\/span>/,
  );
});

test('page URLs with a trailing slash redirect permanently to the canonical URL', async (t) => {
  const { app } = serve(t);
  const cases: [string, string][] = [
    ['/ru/', '/ru'],
    ['/en/soups/tomato-basil-soup/', '/en/soups/tomato-basil-soup'],
    ['/en/soups/missing/?from=x', '/en/soups/missing?from=x'],
  ];
  for (const [url, location] of cases) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 308, url);
    assert.equal(res.headers.location, location, url);
  }
  for (const url of ['//example.com/', '/ru/recipes.json/', '/assets/app.js/', '/ru/a/b/c/']) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 404, url);
  }
});

test('built assets are served with long-lived caching, other files with short caching', async (t) => {
  const assetsDir = temporaryContent(t, { withFixtures: false });
  mkdirSync(join(assetsDir, 'assets'));
  writeFileSync(join(assetsDir, 'assets', 'app-ABCD1234.js'), 'console.log(1)');
  writeFileSync(join(assetsDir, 'assets', 'inter-LICENSE.txt'), 'licence');
  writeFileSync(join(assetsDir, 'assets', 'notes.md'), 'ignored');
  const icons = {
    svg: 'favicon-ABCD1234.svg',
    ico: 'favicon-EFGH5678.ico',
    appleTouch: 'apple-touch-icon-IJKL9012.png',
  };
  for (const name of Object.values(icons)) writeFileSync(join(assetsDir, 'assets', name), 'icon');
  writeFileSync(
    join(assetsDir, 'manifest.json'),
    JSON.stringify({
      styles: '/assets/styles-ABCD1234.css',
      script: '/assets/app-ABCD1234.js',
      fonts: {},
      icons: {
        svg: `/assets/${icons.svg}`,
        ico: `/assets/${icons.ico}`,
        appleTouch: `/assets/${icons.appleTouch}`,
      },
    }),
  );
  const assets = await loadAssets(assetsDir);
  const app = buildApp({
    source: storeSource(directoryStore(temporaryContent(t))),
    refreshMs: 0,
    assets: () => assets,
  });
  t.after(() => app.close());
  const script = await app.inject('/assets/app-ABCD1234.js');
  assert.equal(script.statusCode, 200);
  assert.equal(script.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(script.headers['cache-control'], 'public, max-age=31536000, immutable');
  const licence = await app.inject('/assets/inter-LICENSE.txt');
  assert.equal(licence.headers['cache-control'], 'public, max-age=3600');
  assert.equal((await app.inject('/assets/notes.md')).statusCode, 404);
  for (const [name, type] of [
    [icons.svg, 'image/svg+xml'],
    [icons.ico, 'image/x-icon'],
    [icons.appleTouch, 'image/png'],
  ]) {
    const icon = await app.inject(`/assets/${name}`);
    assert.equal(icon.headers['content-type'], type, name);
    assert.equal(icon.headers['cache-control'], 'public, max-age=31536000, immutable', name);
    assert.equal(icon.headers['x-content-type-options'], 'nosniff', name);
  }
  const page = (await app.inject('/ru')).body;
  assert.match(page, /<link rel="icon" href="\/assets\/favicon-EFGH5678.ico" sizes="32x32">/);
  assert.match(
    page,
    /<link rel="stylesheet" href="\/assets\/styles-ABCD1234.css"><script type="module" src="\/assets\/app-ABCD1234.js"><\/script>/,
  );
});

test('missing built assets are reported clearly', async (t) => {
  await assert.rejects(
    loadAssets(temporaryContent(t, { withFixtures: false })),
    /run "npm run build" first/,
  );
});

test('malformed URLs are uncached JSON errors', async (t) => {
  const { app } = serve(t);
  const res = await app.inject('/ru/soups/%E0%A4%A');
  assert.equal(res.statusCode, 400);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(res.json(), { error: 'bad_request' });
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.ok(res.headers['content-security-policy']);
});

test('every response carries the security headers', async (t) => {
  const { app } = serve(t);
  for (const url of ['/', '/ru', '/ru/recipes.json', '/missing', '/assets/x.css', '/health']) {
    const res = await app.inject(url);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', url);
    assert.match(String(res.headers['content-security-policy']), /^default-src 'self';/, url);
    // HTTPS only for this host; never includeSubDomains: the zone serves other sites.
    assert.equal(res.headers['strict-transport-security'], 'max-age=31536000', url);
    assert.equal(res.headers['access-control-allow-origin'], undefined, url);
  }
});
