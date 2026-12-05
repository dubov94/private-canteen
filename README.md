# Private Canteen

**Частный общепит** — a small, personal, multilingual cookbook served at
<https://cookbook.paveldubov.io>.

Recipes are written in Russian Markdown. A local command-line tool parses them, translates the
whole collection with Claude, validates the result and publishes one JSON file per language.
A single Node.js service renders the site and a read-only API from that published data.

This repository contains code only. Real recipes, translations and ingestion reports are never
committed; tests use invented fixtures.

## Requirements

- Node.js 26 LTS (see `.nvmrc`). TypeScript runs directly through Node's type stripping.
- For browser tests, Playwright's browsers: `npx playwright install chromium firefox webkit`.
- For deployment: the Google Cloud CLI, Terraform 1.17 or later, and Docker to run the image
  locally ([runbook](docs/runbook.md)).

## Commands

```sh
npm ci                 # install locked dependencies
npm run dev:fixtures   # serve the invented fixtures at http://127.0.0.1:8080
npm run dev            # the same, previewing the validated output in ./output
npm run build          # build browser assets into dist/
npm start              # serve built assets and ./output without watching
npm run check          # Biome lint and format check, TypeScript type check
npm run format         # apply Biome formatting and safe fixes
npm test               # unit tests (node:test)
npm run test:e2e       # browser tests in Chromium, Firefox and WebKit (builds first)
npm run ingest -- recipes.zip --source-only   # validate the source and IDs (free, writes nothing)
npm run ingest -- recipes.zip                 # name, translate (paid), validate → ./output
npm run publish-content                       # publish ./output to CONTENT_STORE, no retranslation
```

In development, client changes are rebuilt and served on the next request (reload the page);
server or shared code changes restart the process. The server reads the current publication of a
publication store (`--content`: a directory or `gs://<bucket>`; `npm run dev` defaults to
`output`, `npm start` to the `CONTENT_STORE` environment variable, else `output`; see
[Publication](#publication)). When requests arrive, it checks a directory for a new publication at
most every second and a bucket at most once a minute. `npm start` also needs `npm run build` first
(`--assets-dir`, default `dist`). Both listen on `HOST` (default `127.0.0.1`) and `PORT` (default
`8080`).

`CONTENT_STORE` names the published store, normally `gs://<bucket>`; the commands read it from the
environment or a local `.env`, the server from the environment only. Cloud Storage access uses
Application Default Credentials; no keys are involved. Locally, the client also needs the project:
from `gcloud` on PATH or from `GOOGLE_CLOUD_PROJECT` (environment or `.env`).

## HTTP interface

| Route                     | Response                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `/`                       | `302` to the language in the `lang` cookie if it is published, otherwise to `/ru`; never cached |
| `/:lang`                  | Catalogue page                                                                                  |
| `/:lang/:section/:recipe` | Recipe page                                                                                     |
| `/:lang/recipes.json`     | Published data for one language                                                                 |
| `/languages.json`         | Published language codes, e.g. `["ru","en"]`                                                    |
| `/assets/*`               | Built script, stylesheet, fonts, favicons and font licences                                     |
| `/health`                 | `200 ok` without reading content                                                                |

Pages and JSON carry strong ETags and answer conditional requests with `304`. Every response from
one publication also carries its opaque **content version**, derived from the published bytes: the
`content-version` header on pages and JSON, and `data-version` on a page's `<html>`. Error
responses carry none. It changes with the content, never reveals the publication ID, and leaves the
JSON contract unchanged. JSON is cacheable by shared caches for five minutes (`s-maxage=300`);
pages are revalidated on every use; content-hashed assets are immutable. Page URLs with a trailing
slash redirect with `308` to the canonical URL. Unknown pages are HTML `404`s; unknown JSON or
asset paths are JSON `404`s. If no valid content has been loaded, content routes return `503`.
Errors are never cacheable. A failed content refresh keeps serving the last valid content.

Every response carries a Content Security Policy that allows only same-origin resources,
`x-content-type-options: nosniff` and `strict-transport-security` for this host. The server sets
no cookies and sends no CORS headers; only `GET` and `HEAD` are served.

## Frontend

Every page is complete server-rendered HTML; links, history, reloads and printing work without
JavaScript. The browser script enhances this where the Navigation API exists
([`src/client/navigation.ts`](src/client/navigation.ts)): it renders same-site navigations with the
same templates as the server
([`src/shared/view.ts`](src/shared/view.ts)) from `/:lang/recipes.json`, keeps sidebar state,
restores scroll and focus, and wraps the update in a view transition unless reduced motion is
requested. Data is held for one language at a time and revalidated with a conditional request once
it is five minutes old; a destination is shown once its fonts have loaded (at most 0.8 s); anything
unexpected falls back to a normal page load. So does data from another publication: the client
renders only data whose content version matches the page's, so the retained sidebar, the language
list, the canonical and alternate links (replaced on every client render) and ingredient checks
always belong to one publication, and a new publication reaches an open page through one ordinary
server render. The script also keeps ingredient checks in `sessionStorage` (per recipe, shared
across the languages of a publication, dropped when the content version changes), animates sidebar
sections, and stores an explicit language choice in the `lang` cookie.

Page motion is defined in CSS ([`src/client/styles/motion.css`](src/client/styles/motion.css)) by
navigation context: `open` and `close` (catalogue ↔ recipe, with the recipe and section titles
travelling), `switch` (recipe → recipe, sidebar anchored) and `language` (in-place cross-fade).

Fonts are self-hosted from the Fontsource packages: Inter (variable) and Noto Serif Display, Latin
and Cyrillic subsets, both under the SIL Open Font License 1.1. The build copies their licence texts
to `/assets/inter-LICENSE.txt` and `/assets/noto-serif-display-LICENSE.txt`. The GitHub mark is from
Primer Octicons (MIT).

The approved favicons live in [`src/client/icons/`](src/client/icons/) and are copied byte for byte
into the hashed assets: the SVG is the primary icon, the ICO (16, 32 and 48 px) a fallback for older
browsers, and the 180 px PNG the Apple touch icon. Every page links all three. Git and Biome leave
these files untouched.

## Ingestion

`npm run ingest -- <archive.zip> [--source-only] [--baseline <store>] [--output <dir>]
[--accept-id-changes]` reads the Russian Markdown archive. The archive and everything the command
writes stay outside Git. Content moves through four stages, each with its own boundary:

1. **Source validation** (`--source-only`): parsing and IDs, checked for free. No model calls;
   nothing is written.
2. **Validated output** (a full run): new recipes named, every language translated from scratch
   and validated, then written to the output directory (default `output`) as a new publication.
   Adding a recipe to the Markdown and running this is all it takes to prepare it.
3. **Local preview**: `npm run dev` serves the output directory's current publication.
4. **Publication** (`npm run publish-content`): the current local publication is copied to the
   published store without retranslating (see [Publication](#publication)).

The output directory is a publication store with the same layout as the bucket, written by the
same code: `publications/<id>/` holds one complete set of `recipes_<lang>.json` files plus a local
`manifest.json` (archive hash, settings and the SHA-256 of every file), and `current.json` names the
current publication. A run that fails at any stage leaves the previous publication current; a
source check never touches it.

- **Archive:** read in memory, never extracted. Limits: 2 MiB archive, 128 entries, 2 MiB per entry,
  16 MiB in total. Unsafe paths, symbolic links, encrypted or duplicate entries and invalid UTF-8
  are rejected. Sections are the `.md` files at the collection root (the archive root or its
  single top-level directory), named in lower-kebab-case; `main.md` is skipped unread, and
  system files, other files and subdirectories are ignored and listed.
- **Format:** each section file has one `##` title and `###` recipes, each with
  `*Порций: … | Время: …*`, `**Ингредиенты:**` and a bulleted list, optional
  `**Оборудование:** …`, `**Инструкция:**` and a numbered list, and `**Хранение:** …`. Anything
  else, including inline formatting, HTML, comments, escapes and wrapped lines, is an error with its
  file and line. Text is copied verbatim from the source, which carries no application metadata.
- **Recipe IDs:** `/<section file>/<english-slug>`, kept outside the source. The baseline, the
  Russian edition of the current publication in the published store (`--baseline`, by default
  `CONTENT_STORE`), is the authority for existing IDs (matched by section and exact title); local
  output is never used implicitly. A store with nothing published yet means an initial
  publication; a store that cannot be read (including a missing directory or bucket) stops the
  command, which never falls back to other data. Without any store configured there is no
  baseline, for local work. A full run asks the translation model for English slugs for new
  recipes in one request, and rejects any slug the baseline uses, so an existing or disappearing
  ID is never given to another recipe; a source check stops on new recipes instead.
  `.ingestion/id-overrides.json` (`{ "<section>": { "<Russian title>": "<slug>" } }`) is an
  optional escape hatch that wins over both, e.g. to keep a renamed recipe's ID or to settle a
  collision. Changes are compared with the baseline per ID: added, removed (a renamed, moved or
  removed recipe) and retitled (an ID given to a different title by an override). Removed or
  retitled IDs stop the run before any model call unless `--accept-id-changes` is given.
- **Sorting and validation:** sections and recipes sorted by each language's title
  (case-insensitive, е and ё alike) and validated against the data contract; every edition must
  have exactly the Russian recipe IDs in the same sections. The Russian edition is identical to
  what the source check produces.

### Translation

Every run translates the whole collection from scratch into each non-source language in
[`src/shared/languages.ts`](src/shared/languages.ts); nothing is cached or reused. A language is
translated in two steps:

- **Titles:** all section and recipe titles in one unit, with the whole source for reference, so
  that they are decided together and read as the contents of one cookbook.
- **Recipes:** each recipe (without its ID and title) as its own unit, in parallel, with its
  settled title as context.

Conventions of form, capitalisation, ingredient lines and editorial quality live in the
target-language editorial guide ([`src/ingest/prompts.ts`](src/ingest/prompts.ts)), not in anything
generated per collection.

For each unit:

1. The translator model returns the same fields with the same list lengths (structured output).
2. Deterministic checks ([`src/ingest/checks.ts`](src/ingest/checks.ts)) report only objective
   **errors**: structure; every source number present with its value and sign (each side read
   with its own locale's number format); every number written before an exact unit (grams,
   litres, °C, minutes, …) kept before that unit's configured rendering
   ([`src/ingest/units.ts`](src/ingest/units.ts)); and letters only from the edition's writing
   systems (`scripts` in [`src/shared/languages.ts`](src/shared/languages.ts)). Matches they
   cannot decide become **questions** instead: numbers only in the translation (an added
   equivalent, or a number word written in digits) and measures whose word can also name an
   object (a glass, a spoon, a cup). They do not establish which quantity belongs to which
   ingredient.
3. If there are no errors, a separate verification request judges meaning, units and editorial
   quality, including wording, punctuation and typography, and answers the questions.
4. Errors from either step go back to the translator for a repair; a unit gets 3 attempts.
   Questions alone never cause a repair. The verifier reports substantive editorial defects
   (calques, stiff or ambiguous phrasing, wrong or inconsistent terms) as errors, and subjective
   preferences or equally natural alternatives only as notes, which are reported but never
   repaired.
5. After a repair, the verifier does not start again: with the whole unit as context, it checks
   that each problem it left open is resolved and reviews the fields the repair changed, including
   their consistency with related fields. Wording an earlier review accepted is not reopened.
   Problems it left open stay open through rounds the checks reject.

If the titles cannot be resolved, no recipe is translated.

Adding a target language is configuration: its locale and scripts, optionally measure
renderings and conventions. The checks themselves do not change.

Both passes share one editorial guide ([`src/ingest/prompts.ts`](src/ingest/prompts.ts)) of general
principles (fidelity, each dish's culinary identity, idiomatic target-language writing,
established terminology) plus the measure table and the target language's conventions. Nothing in
it depends on a cuisine or on the collection's contents. The size of the cookbook's стакан is
defined once ([`src/shared/measures.ts`](src/shared/measures.ts)): the measure table, the guide
and every page's footer (`1 cup = 250 ml`, `1 стакан = 250 мл`) take it from there.

The pipeline depends only on a small model contract ([`src/ingest/model.ts`](src/ingest/model.ts));
the command line supplies the Claude implementation
([`src/ingest/anthropic.ts`](src/ingest/anthropic.ts)). Settings come from the environment or a
local `.env` (see [`.env.example`](.env.example)): `ANTHROPIC_API_KEY` (or an `ant auth` profile),
`ANTHROPIC_MODEL`, the translator (default `claude-sonnet-5-5`), and `ANTHROPIC_VERIFIER_MODEL`,
the verifier (default `claude-opus-5-5`). Effort is `high`, with 4 requests in parallel. A refused,
truncated or failed request stops the run; there is no fallback model.

Every full run writes `.ingestion/report.json`, however it ends: the outcome (the publication it
wrote, or the stage that failed: source, naming, translation, validation or writing, with the
error and any API request ID), the archive hash, settings, token usage per model (including
billed responses that could not be used), the slugs given to new recipes, the identity changes,
and every completed unit's findings and the verifier's optional notes. The command prints a cost
estimate. If a language's translation is rejected, the assembled candidate is written to
`.ingestion/candidate_recipes_<lang>.json` for inspection; candidates from earlier runs are removed
when a run starts.

## Publication

`npm run publish-content -- [--from output] [--to <dir | gs://bucket>] [--accept-id-changes]`
publishes the current publication of the local output (`--from`) to the published store (`--to`,
by default `CONTENT_STORE`), without translating or verifying anything again
([`src/publication/`](src/publication/)). Both are publication stores with this layout
([`src/shared/publication.ts`](src/shared/publication.ts)):

```text
current.json                               { "publication": "<id>", "languages": ["ru", "en"] }
publications/<id>/recipes_<lang>.json      one complete, immutable collection
```

1. **Validate:** every language file must match the local manifest byte for byte and pass the
   same validation as everything served: the data contract, and identical recipe IDs, sections and
   list lengths in every language. The manifest itself stays local.
2. **Check identity:** the current publication is read once. Its Russian edition is compared with
   the new one per ID (removed or retitled IDs need `--accept-id-changes`), and the same read is
   the precondition for activation, so nothing published in between can escape the check.
3. **Stage:** the files are written under a new publication ID, each only if it does not exist
   yet, and read back to confirm they arrived intact. On failure this run's staging is removed,
   unless an object already existed under the ID (a retried upload or, in theory, another
   publication with the same ID): then nothing under it is removed.
4. **Activate:** `current.json` is replaced only if its generation is still the one read
   (Cloud Storage's `ifGenerationMatch`; an absent pointer for the first publication). The pointer
   then decides the outcome, because a retried write fails its precondition after an earlier
   attempt succeeded: if it names this publication, the run succeeded; if it names another, the
   generation has moved on, this run's staging is removed and the command says so (publish again
   if it should win). If the write failed in transit or the pointer cannot be read, the outcome is
   unknown and the staging is kept, since it may still become current.
5. **Clean up:** only the publication this run replaced is removed, never another run's staging.
   A server still reading it reads the pointer again (at most three attempts).

A publication's files are only ever removed when they provably are not and cannot become
current; whenever that is uncertain they are kept. A directory store makes every object appear
whole (written aside, then renamed into place).

The server reads the same layout through the same code: it serves one validated publication at a
time, all languages from the same pointer, and keeps serving the last good one when a newer one is
incomplete, invalid or inconsistent. A due check for a new publication runs within the request
that notices it, shared by concurrent requests, so it never relies on CPU after a response (Cloud
Run's request-based billing). Once content is loaded, a request waits for the check at most two
seconds and is otherwise answered with the last good publication. Shared caches may serve each
language's JSON from a different publication for up to five minutes; the content version lets the
browser notice.

**Cloud Storage permissions.** Only object permissions are used, granted on the bucket: the
server needs `roles/storage.objectViewer` (objects get and list; listing tells a missing object
from a missing bucket), the publisher `roles/storage.objectAdmin` (also create and delete, which
replacing `current.json` requires).

**History and orphans.** No history is kept: rollback is publishing an earlier validated output
again. A crash, or an activation with an unknown outcome, can leave an unreferenced
`publications/<id>/` behind; the [runbook](docs/runbook.md) describes when and how to remove it.

## Deployment

```text
browser ──HTTPS──▶ Cloudflare Worker ──HTTPS──▶ Cloud Run (run.app) ──▶ private Cloud Storage bucket
                   cookbook.paveldubov.io        europe-west2
```

The design has no fixed monthly charges: nothing runs or is billed while nobody visits.

- **Cloud Run** runs the image with request-based billing, from zero to at most three instances
  (1 vCPU, 512 MiB), as a dedicated identity that can only read the content bucket. The service
  is public; its own `run.app` URL works too, and canonical links always name the domain.
- **Cloudflare Worker** ([`infra/worker.js`](infra/worker.js)) on a Workers Custom Domain, which
  gives the hostname its DNS record and edge certificate. It forwards every request unchanged
  (path, query, method, headers and cookies; redirects pass back to the browser) and makes the
  public JSON eligible for Cloudflare's cache, where it stays for the origin's five minutes per
  path. `/`, pages and errors are never cached; hashed assets follow Cloudflare's default caching.
  It has no application logic.
- **Image** ([`Dockerfile`](Dockerfile)): the server, `src/shared`, the runtime part of
  `src/publication`, production dependencies and the built assets, on a digest-pinned
  `node:26.14.0-bookworm-slim`, as the unprivileged `node` user. No ingestion, tests, content,
  credentials or package managers. To try it locally:
  `docker build -t private-canteen . ; docker run -p 8080:8080 -e CONTENT_STORE=/content -v <store>:/content:ro private-canteen`.
- **Delivery** ([`cloudbuild.yaml`](cloudbuild.yaml)): every push to `main` installs the locked
  dependencies, runs the checks, unit and browser tests, builds the image, pushes it to Artifact
  Registry and deploys it to Cloud Run by digest. A failed step stops the build. Step images are
  pinned by digest, and dependencies install from the lockfile without running their scripts. CI
  needs no secrets and never applies Terraform or touches content.
- **Infrastructure** ([`infra/`](infra/)): one Terraform configuration for the bucket, the
  identities, Artifact Registry (five images kept), Cloud Run, the Cloud Build trigger, a budget
  alert, and the Worker with its Custom Domain. It is applied by hand. In the Cloudflare zone,
  only one Cache Rule is added besides (by hand, see the runbook), so that browsers follow the
  origin's `Cache-Control` despite the zone's Browser Cache TTL; nothing else there is changed.

Terraform owns the infrastructure, Cloud Build the running image and the maintainer the content.
[`docs/runbook.md`](docs/runbook.md) covers maintenance, recovery, provisioning and costs;
[`docs/acceptance.md`](docs/acceptance.md) the checks for a release and for production.

## Layout

- `src/shared/`: public data contract, recipe IDs, language configuration with interface text,
  and page templates; used by the server, the browser and the ingestion tool.
- `src/server/`: HTTP server, content and asset loading; depends only on `src/shared/` and
  `src/publication/`.
- `src/publication/`: publication stores (a directory or a Cloud Storage bucket behind one small
  interface), reading and publishing publications, and the `publish-content` command.
- `src/client/`: browser modules (entry `main.ts`) and the stylesheet (`styles.css` importing
  `styles/*.css` in cascade order).
- `src/ingest/`: local ingestion command (`cli.ts`): archive reading, Markdown parsing, recipe IDs,
  sorting, translation and its checks; never part of the production image.
- `scripts/`: asset build and development server.
- `infra/`: Terraform and the Cloudflare Worker; `docs/`: runbook and acceptance checks.
- `test/`: unit tests, with an in-memory store that has Cloud Storage's generation semantics.
  `test/fixtures/content/` is a publication store of invented recipes.
- `e2e/`: browser tests against the fixtures.

## Data contract

`GET /:lang/recipes.json` returns `Section[]` (see [`src/shared/schema.ts`](src/shared/schema.ts)):
a section has `title` and `recipes`; a recipe has `id`, `title`, `servings`, `duration`,
`ingredients`, optional `equipment`, `steps` and `storage`. All values are strings or arrays of
strings. Recipe IDs are paths such as `/soups/tomato-basil-soup` and are identical in every
language. Sections and recipes are sorted by localised title for each language.
