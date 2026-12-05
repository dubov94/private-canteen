// The Cloudflare Worker in front of Cloud Run: what it sends to the origin, and that the
// application's behaviour survives the proxy unchanged. Cloudflare's own caching cannot run
// here; it is part of the production acceptance (docs/acceptance.md).

import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import worker from '../infra/worker.js';
import { directoryStore } from '../src/publication/directory.ts';
import { buildApp } from '../src/server/app.ts';
import { storeSource } from '../src/server/content.ts';
import { CANONICAL_ORIGIN } from '../src/shared/site.ts';
import { temporaryContent } from './helpers.ts';

const SITE = 'https://cookbook.example';
const ORIGIN = 'https://canteen-123.europe-west2.run.app';

/**
 * Replaces `fetch` for one test (mocked once: repeated mocks of one method do not restore
 * cleanly) and returns a function that runs the Worker and reports what it forwarded.
 */
function viaMockOrigin(t: TestContext) {
  let calls: { request: Request; init: RequestInit & { cf?: unknown } }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: Request, init: RequestInit) => {
    calls.push({ request: input, init });
    return new Response('from origin', { status: 200, headers: { 'x-origin': 'yes' } });
  });
  return async (request: Request) => {
    calls = [];
    const response = await worker.fetch(request, { ORIGIN });
    return { response, call: calls[0] };
  };
}

test('every request goes to the origin with its path, query, method and headers', async (t) => {
  const forwarded = viaMockOrigin(t);
  const { response, call } = await forwarded(
    new Request(`${SITE}/en/soups/tomato-soup?ref=a&b=%2F`, {
      headers: { cookie: 'lang=en', 'if-none-match': '"x"', accept: 'text/html' },
    }),
  );
  assert.ok(call);
  assert.equal(call.request.url, `${ORIGIN}/en/soups/tomato-soup?ref=a&b=%2F`);
  assert.equal(call.request.method, 'GET');
  assert.equal(call.request.headers.get('cookie'), 'lang=en');
  assert.equal(call.request.headers.get('if-none-match'), '"x"');
  assert.equal(call.init.redirect, 'manual');
  assert.equal(response.headers.get('x-origin'), 'yes');
  assert.equal(await response.text(), 'from origin');
});

test('no path or query can address another host', async (t) => {
  const forwarded = viaMockOrigin(t);
  for (const path of [
    '//evil.example/x',
    '/%2F%2Fevil.example/x',
    '/@evil.example',
    '/?u=https://evil.example',
  ]) {
    const { call } = await forwarded(new Request(`${SITE}${path}`));
    assert.equal(new URL(call?.request.url ?? '').host, new URL(ORIGIN).host, path);
  }
});

test('only public JSON is made eligible for the edge cache', async (t) => {
  const forwarded = viaMockOrigin(t);
  const eligible = ['/ru/recipes.json', '/en/recipes.json', '/languages.json'];
  const other = [
    '/',
    '/en',
    '/en/soups/tomato-soup',
    '/assets/app.js',
    '/x/recipes.json/y',
    '/health',
  ];
  for (const path of eligible) {
    const { call } = await forwarded(new Request(`${SITE}${path}`));
    assert.deepEqual(call?.init.cf, { cacheEverything: true }, path);
  }
  for (const path of other) {
    const { call } = await forwarded(new Request(`${SITE}${path}`));
    assert.equal(call?.init.cf, undefined, path);
  }
});

test('plain HTTP is redirected to HTTPS without reaching the origin', async (t) => {
  const forwarded = viaMockOrigin(t);
  const { response, call } = await forwarded(new Request('http://cookbook.example/en?x=1'));
  assert.equal(call, undefined);
  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), `${SITE}/en?x=1`);
});

test('through the Worker, the application behaves exactly as it does directly', async (t) => {
  const app = buildApp({ source: storeSource(directoryStore(temporaryContent(t))), refreshMs: 0 });
  t.after(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const get = (path: string, headers: Record<string, string> = {}) =>
    worker.fetch(new Request(`${SITE}${path}`, { headers }), { ORIGIN: origin });

  const root = await get('/', { cookie: 'lang=en' });
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('location'), '/en');
  assert.equal(root.headers.get('cache-control'), 'private, no-store');

  const json = await get('/en/recipes.json?cache=bust');
  assert.equal(json.status, 200);
  assert.equal(
    json.headers.get('cache-control'),
    'public, max-age=0, s-maxage=300, must-revalidate',
  );
  const version = json.headers.get('content-version');
  const etag = json.headers.get('etag');
  assert.ok(version && etag);
  assert.equal((await get('/en/recipes.json', { 'if-none-match': etag })).status, 304);

  const page = await get('/en/soups/tomato-basil-soup');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-version'), version);
  const html = await page.text();
  assert.ok(html.includes(`data-version="${version}"`));
  assert.ok(
    html.includes(`<link rel="canonical" href="${CANONICAL_ORIGIN}/en/soups/tomato-basil-soup">`),
  );

  const slash = await get('/en/?q=1');
  assert.equal(slash.status, 308);
  assert.equal(slash.headers.get('location'), '/en?q=1');

  const missing = await get('/en/soups/missing');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
});
