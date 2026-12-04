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

## Publication

Published content is a **publication store**: a local directory or a Cloud Storage bucket behind one
small interface ([`src/publication/`](src/publication/)), with this layout
([`src/shared/publication.ts`](src/shared/publication.ts)):

```text
current.json                               { "publication": "<id>", "languages": ["ru", "en"] }
publications/<id>/recipes_<lang>.json      one complete, immutable collection
```

`publish` ([`src/publication/publication.ts`](src/publication/publication.ts)) makes a
complete set of language files current:

1. **Stage:** the files are written under a new publication ID, each only if it does not exist
   yet, and read back to confirm they arrived intact. On failure this run's staging is removed,
   unless an object already existed under the ID (a retried upload or, in theory, another
   publication with the same ID): then nothing under it is removed.
2. **Activate:** `current.json` is replaced only if its generation is still the one read
   (Cloud Storage's `ifGenerationMatch`; an absent pointer for the first publication). The pointer
   then decides the outcome, because a retried write fails its precondition after an earlier
   attempt succeeded: if it names this publication, the run succeeded; if it names another, the
   generation has moved on, this run's staging is removed and the conflict is reported (publish
   again if it should win). If the write failed in transit or the pointer cannot be read, the
   outcome is unknown and the staging is kept, since it may still become current.
3. **Clean up:** only the publication this run replaced is removed, never another run's staging.
   A server still reading it reads the pointer again (at most three attempts).

A publication's files are only ever removed when they provably are not and cannot become
current; whenever that is uncertain they are kept. A directory store makes every object appear
whole (written aside, then renamed into place).

**Cloud Storage permissions.** Only object permissions are used, granted on the bucket: the
server needs `roles/storage.objectViewer` (objects get and list; listing tells a missing object
from a missing bucket), the publisher `roles/storage.objectAdmin` (also create and delete, which
replacing `current.json` requires).

**History and orphans.** No history is kept. A crash, or an activation with an unknown outcome,
can leave an unreferenced `publications/<id>/` behind. It may be removed by hand only while no
publication is running anywhere, since a running one may be about to activate its staging: read
the current ID with `gcloud storage cat gs://<bucket>/current.json`, list the others with
`gcloud storage ls gs://<bucket>/publications/`, and remove each with
`gcloud storage rm -r gs://<bucket>/publications/<id>/`.

## Layout

- `src/shared/`: public data contract, recipe IDs, language configuration with interface text,
  and the publication layout.
- `src/publication/`: publication stores (a directory or a Cloud Storage bucket behind one small
  interface), and reading and publishing publications.
- `src/ingest/sort.ts`: the deterministic order of sections and recipes in each language.
- `test/`: unit tests, with an in-memory store that has Cloud Storage's generation semantics.
  `test/fixtures/content/` is a publication store of invented recipes.

## Data contract

`GET /:lang/recipes.json` returns `Section[]` (see [`src/shared/schema.ts`](src/shared/schema.ts)):
a section has `title` and `recipes`; a recipe has `id`, `title`, `servings`, `duration`,
`ingredients`, optional `equipment`, `steps` and `storage`. All values are strings or arrays of
strings. Recipe IDs are paths such as `/soups/tomato-basil-soup` and are identical in every
language. Sections and recipes are sorted by localised title for each language.
