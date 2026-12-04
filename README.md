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

## Commands

```sh
npm ci                 # install locked dependencies
npm run check          # Biome lint and format check, TypeScript type check
npm run format         # apply Biome formatting and safe fixes
npm test               # unit tests (node:test)
```

## Layout

- `src/shared/`: public data contract, recipe IDs and language configuration with interface
  text.
- `src/ingest/sort.ts`: the deterministic order of sections and recipes in each language.
- `test/`: unit tests.

## Data contract

`GET /:lang/recipes.json` returns `Section[]` (see [`src/shared/schema.ts`](src/shared/schema.ts)):
a section has `title` and `recipes`; a recipe has `id`, `title`, `servings`, `duration`,
`ingredients`, optional `equipment`, `steps` and `storage`. All values are strings or arrays of
strings. Recipe IDs are paths such as `/soups/tomato-basil-soup` and are identical in every
language. Sections and recipes are sorted by localised title for each language.
