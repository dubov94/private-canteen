import Fastify, {
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
  LogController,
} from 'fastify';
import { isSlug } from '../shared/ids.ts';
import { findLanguage, type Language, SOURCE_LANGUAGE } from '../shared/languages.ts';
import { findRecipe, type PageModel, renderDocument } from '../shared/view.ts';
import { type Assets, NO_ASSETS } from './assets.ts';
import {
  type ContentSource,
  ContentStore,
  type Edition,
  type Entity,
  entity,
  type Snapshot,
} from './content.ts';

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";
const HTML = 'text/html; charset=utf-8';
const JSON_TYPE = 'application/json; charset=utf-8';
/** The edge keeps public JSON for five minutes; browsers revalidate. */
const PUBLIC_JSON_CACHE = 'public, max-age=0, s-maxage=300, must-revalidate';
const HTML_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const SHORT_CACHE = 'public, max-age=3600';
const NO_STORE = 'no-store';
/** The publication's opaque content version, for clients to keep data coherent. */
const CONTENT_VERSION = 'content-version';

export interface AppOptions {
  readonly source: ContentSource;
  readonly refreshMs: number;
  /** The built assets to serve; read per request so development rebuilds take effect. */
  readonly assets?: () => Assets;
  readonly logger?: FastifyServerOptions['logger'];
}

type Resolved =
  | { readonly ok: true; readonly snapshot: Snapshot; readonly edition: Edition }
  | { readonly ok: false; readonly status: 404 | 503; readonly language: Language };

function etagMatches(header: string | undefined, etag: string): boolean {
  return (header ?? '').split(',').some((tag) => {
    const value = tag.trim();
    return value === '*' || value.replace(/^W\//, '') === etag;
  });
}

function sendEntity(
  request: FastifyRequest,
  reply: FastifyReply,
  { body, etag }: Entity,
  type: string,
  cacheControl: string,
) {
  reply.header('etag', etag).header('cache-control', cacheControl).type(type);
  if (etagMatches(request.headers['if-none-match'], etag)) return reply.code(304).send();
  return reply.send(body);
}

function setSecurityHeaders(reply: FastifyReply) {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('content-security-policy', CONTENT_SECURITY_POLICY);
  // This host only: no includeSubDomains, since the domain's zone serves other sites.
  reply.header('strict-transport-security', 'max-age=31536000');
}

const ERROR_CODES = { 400: 'bad_request', 404: 'not_found', 500: 'internal', 503: 'unavailable' };

function sendJsonError(reply: FastifyReply, status: keyof typeof ERROR_CODES) {
  return reply
    .code(status)
    .header('cache-control', NO_STORE)
    .type(JSON_TYPE)
    .send(JSON.stringify({ error: ERROR_CODES[status] }));
}

function cookie(header: string | undefined, name: string): string | undefined {
  for (const pair of header?.split(';') ?? []) {
    const separator = pair.indexOf('=');
    if (separator > 0 && pair.slice(0, separator).trim() === name) {
      return pair.slice(separator + 1).trim();
    }
  }
  return undefined;
}

/** `/ru` or `/ru/section/recipe` for a configured language; used to canonicalise `…/` URLs. */
function isPagePath(path: string): boolean {
  const [, code = '', ...rest] = path.split('/');
  return (
    findLanguage(code) !== undefined &&
    (rest.length === 0 || (rest.length === 2 && rest.every(isSlug)))
  );
}

export function buildApp({
  source,
  refreshMs,
  assets = () => NO_ASSETS,
  logger = false,
}: AppOptions) {
  // Cloud Run already logs every request; the app logs only problems.
  const app = Fastify({
    logger,
    logController: new LogController({ disableRequestLogging: true }),
    // Malformed URLs are rejected before routing; answer without echoing the URL.
    frameworkErrors: (_error, _request, reply) => {
      setSecurityHeaders(reply);
      return sendJsonError(reply, 400);
    },
  });
  const store = new ContentStore(source, {
    refreshMs,
    onError: (error) => app.log.error({ err: error }, 'Content refresh failed'),
  });

  async function resolve(code: string): Promise<Resolved> {
    const language = findLanguage(code);
    if (!language) return { ok: false, status: 404, language: SOURCE_LANGUAGE };
    const snapshot = await store.current();
    if (!snapshot) return { ok: false, status: 503, language };
    const edition = snapshot.editions.get(language.code);
    if (!edition) return { ok: false, status: 404, language };
    return { ok: true, snapshot, edition };
  }

  function sendPage(request: FastifyRequest, reply: FastifyReply, model: PageModel) {
    const page = renderDocument(model, assets().page);
    if (model.kind === 'catalogue' || model.kind === 'recipe') {
      reply.header(CONTENT_VERSION, model.version);
      return sendEntity(request, reply, entity(page), HTML, HTML_CACHE);
    }
    const status = model.kind === 'not-found' ? 404 : 503;
    return reply.code(status).header('cache-control', NO_STORE).type(HTML).send(page);
  }

  function sendError(
    request: FastifyRequest,
    reply: FastifyReply,
    status: 404 | 503,
    language: Language,
    asJson: boolean,
  ) {
    if (asJson) return sendJsonError(reply, status);
    return sendPage(request, reply, {
      kind: status === 404 ? 'not-found' : 'unavailable',
      language,
    });
  }

  app.addHook('onSend', async (_request, reply, payload) => {
    setSecurityHeaders(reply);
    return payload;
  });

  app.get('/health', async (_request, reply) =>
    reply.header('cache-control', NO_STORE).type('text/plain; charset=utf-8').send('ok'),
  );

  // The redirect depends on the cookie, so it must never be cached. Without a valid
  // preference (or without content) it falls back to the source language.
  app.get('/', async (request, reply) => {
    const preferred = cookie(request.headers.cookie, 'lang');
    const snapshot = await store.current();
    const code = preferred && snapshot?.editions.has(preferred) ? preferred : SOURCE_LANGUAGE.code;
    return reply
      .code(302)
      .header('location', `/${code}`)
      .header('cache-control', 'private, no-store')
      .send();
  });

  app.get<{ Params: { name: string } }>('/assets/:name', async (request, reply) => {
    const file = assets().files.get(request.params.name);
    if (!file) return sendJsonError(reply, 404);
    return sendEntity(request, reply, file, file.type, file.immutable ? IMMUTABLE : SHORT_CACHE);
  });

  app.get('/languages.json', async (request, reply) => {
    const snapshot = await store.current();
    if (!snapshot) return sendJsonError(reply, 503);
    reply.header(CONTENT_VERSION, snapshot.contentVersion);
    return sendEntity(request, reply, snapshot.languagesJson, JSON_TYPE, PUBLIC_JSON_CACHE);
  });

  app.get<{ Params: { lang: string } }>('/:lang/recipes.json', async (request, reply) => {
    const resolved = await resolve(request.params.lang);
    if (!resolved.ok) return sendJsonError(reply, resolved.status);
    reply.header(CONTENT_VERSION, resolved.snapshot.contentVersion);
    return sendEntity(request, reply, resolved.edition.json, JSON_TYPE, PUBLIC_JSON_CACHE);
  });

  app.get<{ Params: { lang: string } }>('/:lang', async (request, reply) => {
    const resolved = await resolve(request.params.lang);
    if (!resolved.ok) return sendError(request, reply, resolved.status, resolved.language, false);
    const { snapshot, edition } = resolved;
    return sendPage(request, reply, {
      kind: 'catalogue',
      language: edition.language,
      languages: snapshot.languages,
      version: snapshot.contentVersion,
      cookbook: edition.cookbook,
    });
  });

  app.get<{ Params: { lang: string; section: string; recipe: string } }>(
    '/:lang/:section/:recipe',
    async (request, reply) => {
      const { lang, section, recipe } = request.params;
      const resolved = await resolve(lang);
      if (!resolved.ok) return sendError(request, reply, resolved.status, resolved.language, false);
      const { snapshot, edition } = resolved;
      const entry = findRecipe(edition.cookbook, `/${section}/${recipe}`);
      if (!entry) return sendError(request, reply, 404, edition.language, false);
      return sendPage(request, reply, {
        kind: 'recipe',
        language: edition.language,
        languages: snapshot.languages,
        version: snapshot.contentVersion,
        cookbook: edition.cookbook,
        entry,
      });
    },
  );

  app.setNotFoundHandler(async (request, reply) => {
    const [path = '', query] = request.url.split(/\?(.*)/s, 2);
    const isRead = request.method === 'GET' || request.method === 'HEAD';
    // Page URLs with a trailing slash redirect permanently to their canonical form.
    if (isRead && path.length > 1 && path.endsWith('/') && isPagePath(path.slice(0, -1))) {
      const location = path.slice(0, -1) + (query === undefined ? '' : `?${query}`);
      return reply.code(308).header('location', location).send();
    }
    // Unknown assets and API paths get a plain 404, never an HTML page.
    const asJson = !isRead || path.startsWith('/assets/') || path.endsWith('.json');
    const language = findLanguage(path.split('/')[1] ?? '') ?? SOURCE_LANGUAGE;
    return sendError(request, reply, 404, language, asJson);
  });

  // Client errors become a neutral 400; anything else is logged and hidden behind a 500.
  app.setErrorHandler(async (error: { statusCode?: number }, request, reply) => {
    const status =
      error.statusCode && error.statusCode >= 400 && error.statusCode < 500 ? 400 : 500;
    if (status === 500) request.log.error({ err: error }, 'Request failed');
    return sendJsonError(reply, status);
  });

  return app;
}
