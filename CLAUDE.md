# Private Canteen

**Частный общепит** / **Private Canteen**: a small, personal, multilingual cookbook at
`https://cookbook.paveldubov.io` (repository `https://github.com/dubov94/private-canteen`).
Prefer a small, understandable system and an excellent reading experience over features or
architectural novelty. [README.md](README.md) describes the system; [docs/runbook.md](docs/runbook.md)
operates it.

## Working agreements

- Communicate with the maintainer in English; write code, comments, commits, docs and tests in
  English. The interface is localised: Russian is the default and source language, British
  English the first translation.
- Choose the simplest implementation that meets actual requirements. No speculative
  abstractions, compatibility layers, extra services or dependencies without a demonstrated
  need. Keep changes small and reviewable; test behaviour; report what was verified and what
  was not.
- The repository is public. Never commit real recipes, the source archive, translations,
  ingestion reports, `.reference/`, `.env`, `*.tfvars` (except the example), Terraform state or
  plans. Tests use invented fixtures only.
- Ask the maintainer before anything billable or outward-facing: pushing, provisioning,
  `terraform apply`, deploying, publishing content, changing DNS or Cloudflare, calling paid
  model APIs. Never create or use service account keys; use ADC.
- Keep the README and runbook current with real commands; document decisions, not history.

## Commands

```sh
npm run check          # Biome lint/format check and TypeScript
npm test               # unit tests (node:test)
npm run test:e2e       # Playwright in Chromium, Firefox and WebKit
npm run build          # browser assets into dist/
npm run dev:fixtures   # local server on invented fixtures
npm run ingest -- <zip> --source-only   # free source and ID validation; writes nothing
terraform -chdir=infra fmt -check && terraform -chdir=infra validate
```

`npm run ingest` without `--source-only` calls the Claude API (paid).

## Product

- Subtitle `Личная коллекция рецептов` / `A personal collection of recipes`; only `Личная` /
  `personal` links to `https://paveldubov.io`. GitHub icon immediately left of the language
  switcher. No author section.
- The catalogue is the homepage. All sections and recipes are shown; counts come from data.
- Out of scope: photos, illustrations, CMS, accounts, search, PWA, serving calculator, separate
  cooking mode, features that exist only to show animation.

## Design

- Editorial typography is the identity: bold Inter masthead with the second word in italic
  Noto Serif Display, no artificial word spacing; Inter for UI and body, the serif for recipe
  titles. Self-hosted WOFF2 (Latin and Cyrillic) with licence notices; no font CDN.
- Colour tokens: paper `#f8f5ed`, ink `#22231f`, muted `#68665e`, accent `#9b382d`. Whitespace
  and hierarchy instead of cards, shadows, rules or decorative graphics. Small raised red section
  counts stay attached to the heading's last word.
- Desktop recipes have a persistent collapsible catalogue sidebar, ingredient and method columns,
  sticky ingredients where space allows. Small screens: one column, a return link, previous/next
  links. No horizontal overflow. Print styles.
- Motion conveys continuity only: shared-title transitions between catalogue and recipe, an
  anchored sidebar with calm replacement between recipes, smooth section expansion, language
  change and checkbox feedback. Interruptible; none on initial load; the method heading never
  jumps. Reduced motion and missing APIs degrade gracefully.
- Links, keyboard use, focus, history, direct URLs and scroll restoration work without
  animation or JavaScript. Ingredient checks are session-local, per recipe, shared across
  languages of one publication. Equipment is shown without its trailing full stop (data keeps
  it); duration ranges use en dashes.

## Architecture invariants

The README describes how each part works; these are the rules changes must keep.

- **Runtime:** one Node.js/Fastify service renders every page and the read-only API from one
  published snapshot; the browser script is a framework-free progressive enhancement.
  `src/server` depends only on `src/shared` and the runtime part of `src/publication`
  (`test/boundaries.test.ts`); ingestion, the archive and model credentials never reach it.
  Nothing may depend on work after a response is sent: Cloud Run's request-based billing gives
  no CPU then, so content checks run within requests, bounded and shared.
- **Routes** (`/`, `/:lang`, `/:lang/:section/:recipe`, `/:lang/recipes.json`, `/languages.json`,
  `/assets/*`, `/health`): `/` is an uncacheable 302 to the `lang` cookie or `/ru`, without
  browser language detection; an explicit URL language wins without changing the preference;
  switching language keeps the recipe ID; ETags and conditional requests; errors are never
  cacheable; no CORS; the server sets no cookies. HSTS covers this host only, never
  `includeSubDomains` (the zone is shared). Avoid paths ending in `z` (reserved by Cloud Run).
- **Data contract:** `Section[]` exactly as in `src/shared/schema.ts`: strings and string arrays,
  no language wrappers or duplicated fields.
- **One publication per page:** responses carry an opaque content version derived from the
  published bytes, never the publication ID. The browser renders only data of its page's version
  and keys session state by it; otherwise the server renders. No polling or client state
  management.
- **Source:** the Russian Markdown ZIP is the only source and untrusted: limits, unsafe entries
  rejected, `main.md` dropped before parsing, model calls, output or logs. The source carries no
  application metadata and is never modified.
- **Recipe IDs:** stable English paths, identical across languages. The published Russian edition
  is the authority; local output never becomes a registry implicitly. New slugs never reuse an
  existing or disappearing ID; overrides are an escape hatch; renames and moves are explicit.
  Titles sort by locale, е and ё alike.
- **Translation:** the whole collection, from scratch, on every ingestion; no caches or
  incremental translation. Prompts, code and configuration are content-agnostic: no cuisine
  assumptions or dish-specific rules. Deterministic checks claim only what they establish and
  pass ambiguity to the separate verification pass as questions; language specifics are
  configuration. Unresolved findings block publication. Tests mock the model.
- **Publication:** local output and the bucket share one layout and one implementation behind a
  narrow store interface. Activate by a generation-guarded pointer write based on the same read
  as the identity check; a failed run leaves the last good publication current; delete only what
  provably is not and cannot become current; a missing or unreadable store is an error, never an
  empty publication or a fallback. Publishing never retranslates.
- **Infrastructure:** no fixed monthly charges and nothing always-on: no load balancer, CDN
  product, database, VPS or queues. The Cloudflare Worker stays a proxy with no application
  logic. In the shared Cloudflare zone, only the Worker, its Custom Domain and the one documented
  Cache Rule belong to this site; change nothing else there. Terraform owns the infrastructure;
  CI deploys images and never applies Terraform. London is preferred, not required.

## Local references

The untracked `.reference/` holds the original brief, the approved HTML prototype and the real
archive. The prototype defines appearance and interaction, not data or implementation; where the
brief conflicts with this file, this file wins.
