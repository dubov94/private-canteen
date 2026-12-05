# Acceptance

Checks for a release of the code, the content pipeline and the production site. The local
sections need no cloud account and call no paid API; the last two need the provisioned
infrastructure ([runbook](runbook.md)). Steps marked **[approve]** change live resources.

## Automated suite

```sh
npm run check      # Biome and TypeScript
npm run build      # production assets
npm test           # unit tests, including publication and the Worker
npm run test:e2e   # browser tests in Chromium, Firefox and WebKit
terraform -chdir=infra fmt -check && terraform -chdir=infra validate
```

Failure cases that cannot be produced on demand (lost responses, client retries after a success,
concurrent publishers, ID collisions, readers racing a cleanup) are unit tests in
[`test/publication.test.ts`](../test/publication.test.ts), against an in-memory store with Cloud
Storage's generation semantics. [`test/worker.test.ts`](../test/worker.test.ts) runs the Worker
against the real server.

## Local publication and runtime

Uses two validated outputs (for example `output/` and an earlier or smaller one), the source
archive, the production build and a temporary store outside the repository. The outputs and the
archive are only read.

1. Start the production server on an empty store: `npm run build`, create `<tmp>/store`, then
   `PORT=8790 node src/server/main.ts --content <tmp>/store`. `/en` answers `503`.
2. Initial publication: `npm run publish-content -- --from output --to <tmp>/store` reports the
   initial publication; `<tmp>/store/publications/` holds exactly the ID in `current.json`.
3. Content versions: the `content-version` header of `/ru`, `/en`, a recipe page in both
   languages, `/ru/recipes.json`, `/en/recipes.json` and `/languages.json`, the pages'
   `data-version`, and the header of a `304` revalidation are all the same value.
4. In a browser, open a recipe in English and tick two ingredients. Switching to Russian keeps
   the page (no reload), the checks and a matching canonical link; moving to another recipe in
   the sidebar and back keeps them too.
5. Rejections, each leaving `current.json`, the single prefix and the served version unchanged:
   - a copy of the output with a byte appended to `recipes_en.json`: "does not match its manifest";
   - a copy with one recipe removed from `recipes_en.json` and the manifest hash updated:
     "recipe … is missing";
   - the other output without `--accept-id-changes`: "would disappear … nothing was published".
6. Replacement while the page is open: publish the other output with `--accept-id-changes`. It
   reports "Replaced …"; only the new prefix remains; a recipe only in the old one is `404`. In
   the open tab, switching language renders the destination on the server (a full load) with the
   new collection, its canonical link and no ingredient checks. Switching again is client-side,
   and checks ticked now are shared between the languages.
7. Restoration: publish `output` again with `--accept-id-changes`. The content version is the one
   from step 3 again, and the open tab reaches the restored collection on its next language
   switch, with the replaced publication's checks dropped.
8. Identity against the published baseline:
   `npm run ingest -- <archive> --source-only --baseline <tmp>/store` reports
   "0 added, 0 removed, 0 retitled" and writes nothing; a `--baseline` path that does not exist
   stops with "cannot be read".
9. Stop the server and delete `<tmp>`.

## Production image

Build the image, start it on a read-only copy of a validated store
(`docker run -p 8080:8080 -e CONTENT_STORE=/content -v <store>:/content:ro private-canteen`) and
check: `/health` `200`; `/` `302` with `private, no-store`; pages `200` with `no-cache` and a
`content-version`; JSON with `s-maxage=300` and the same version; an unknown page `404` with
`no-store`; assets served; the security headers on every response. `docker inspect` shows user
`node`; the image holds no `src/ingest`, `test`, `.env`, archive, `recipes_*.json` or package
manager; `docker stop` exits with code 0.

## Real Cloud Storage

These checks replace and corrupt what is published, so they run on a bucket nothing is served
from: the content bucket of a new project before go-live (runbook, Provisioning step 5), or, for
a live site, a temporary bucket with the same settings that the runtime identity can read. They
use existing validated outputs; nothing is translated.

**Setup [approve].**

```powershell
$store = "gs://<bucket>"
$runtime = "canteen-runtime@<project>.iam.gserviceaccount.com"
```

To act as the runtime identity, grant yourself Service Account Token Creator on it for the
duration of the checks and keep a separate credentials file for it:

```powershell
gcloud iam service-accounts add-iam-policy-binding $runtime --member="user:<you>" `
  --role=roles/iam.serviceAccountTokenCreator
gcloud auth application-default login --impersonate-service-account=$runtime
Copy-Item "$env:APPDATA\gcloud\application_default_credentials.json" "$env:TEMP\runtime-adc.json"
gcloud auth application-default login      # back to your own ADC
```

**Checks.** Expected results in italics.

1. _Missing bucket:_ `npm run ingest -- <archive> --source-only --baseline gs://$project-missing`
   → _"cannot be read"_, never "nothing published".
2. _Empty bucket:_ the same with `--baseline $store` → _"Nothing is published … initial
   publication"_.
3. _Runtime cannot write:_ `gcloud storage cp README.md "$store/x" --impersonate-service-account=$runtime`
   → _403_. _Runtime can read:_ `gcloud storage ls $store --impersonate-service-account=$runtime`
   → _succeeds_.
4. _Initial publication:_ `npm run publish-content -- --to $store` → _initial publication_;
   `gcloud storage ls -r "$store/**"` → _`current.json` and one `publications/<id>/`_.
5. _Generations:_ note `gcloud storage objects describe "$store/current.json" --format="value(generation)"`;
   publish again → _a different generation, "Replaced <id>", only the new prefix left_.
6. _Conflict:_ start two publications at once
   (`1..2 | ForEach-Object { Start-Job { Set-Location $using:PWD; npm run publish-content -- --to $using:store } } | Wait-Job | Receive-Job`)
   → _one "Published", one "another publication became current"; exactly one prefix left, the
   one in `current.json`_.
7. _Identity:_ `npm run publish-content -- --from <smaller output> --to $store` → _refused,
   "would disappear"_, store unchanged; source-only ingestion with `--baseline $store` →
   _"0 added, 0 removed, 0 retitled"_.
8. _Runtime reads and refreshes:_ start the production server as the runtime identity:

   ```powershell
   npm run build
   $env:GOOGLE_APPLICATION_CREDENTIALS = "$env:TEMP\runtime-adc.json"
   node src/server/main.ts --content $store
   ```

   → _`/en` and `/ru/recipes.json` served with one content version_. Publish the smaller output
   with `--accept-id-changes` from another terminal, then keep requesting `/en` → _within about a
   minute the server serves the new version_; publish `output` again → _the original version
   returns_.
9. _Failure keeps the last good content:_ with the server running, keep the pointer and replace
   it with something invalid:

   ```powershell
   gcloud storage cp "$store/current.json" good.json
   Set-Content bad.json '{}'; gcloud storage cp bad.json "$store/current.json"
   ```

   Request `/en` again after a minute → _the same version, and "Content refresh failed" in the
   server's log_. `npm run publish-content -- --to $store` → _refused, "cannot be read"_: the
   publisher never works against an unreadable pointer. Restore it with
   `gcloud storage cp good.json "$store/current.json"` → _the server keeps the same version and
   logs no further failures_; delete `good.json` and `bad.json`.
10. _A pointer to a publication that does not exist_ (valid JSON naming an ID with no files) →
    _the same: the server keeps its version and logs the failure, and the publisher refuses with
    "cannot be read"_; restore the saved pointer.

**Clean up.** Stop the server, `Remove-Item Env:GOOGLE_APPLICATION_CREDENTIALS`, delete
`$env:TEMP\runtime-adc.json`, and remove the Token Creator binding
(`gcloud iam service-accounts remove-iam-policy-binding` with the same arguments). Before
go-live, leave the full collection published; delete a temporary bucket.

## Production

On the live site. The HTTP checks need no account; the rest needs the maintainer's.

- **Content:** both languages list every recipe, and every recipe page answers `200` in both.
- **HTTPS:** `https://cookbook.paveldubov.io/ru` loads with a valid certificate; `http://`
  answers with a `301` to `https://`; responses carry `strict-transport-security` for this host
  only (no `includeSubDomains`), the Content Security Policy and `nosniff`.
- **In a browser:** catalogue to recipe and back without a page load; a language switch keeps the
  recipe and the ingredient checks; the chosen language is remembered at `/`; no horizontal
  overflow from 320 px; no console errors; no third-party requests.
- **Proxy fidelity:** through the domain, `/` with `Cookie: lang=en` is a `302` to `/en` with
  `private, no-store`; `/en/` is a `308` to `/en`; a conditional request with a page's ETag is a
  `304`; an unknown recipe is a `404` with `no-store`; canonical links name the domain, also when
  the page is fetched from the `run.app` URL.
- **Edge cache:** a repeated request to `/en/recipes.json` reports `cf-cache-status: HIT` and the
  same `content-version`; `/ru/recipes.json` is cached separately; `/`, pages and a `404` JSON
  response are never a `HIT`.
- **Caching seen by browsers:** through the domain, `cache-control` arrives as the origin sent it:
  `public, max-age=0, s-maxage=300, must-revalidate` on JSON, `no-cache` on pages,
  `private, no-store` on `/` and `no-store` on errors; pages load without console errors (nothing
  in the zone rewrites their HTML).
- **Content versions:** `content-version` arrives on pages and JSON with the same value as
  `data-version` on the page.
- **Independent deployment:** a push to `main` that changes no content creates a new revision
  in the region and service Terraform configured (the build log's deploy step names them) and
  leaves the content version unchanged.
- **Independent publication:** publishing changes the content version at the origin within about
  a minute of requests and at the edge within five more, without a deployment; purging the JSON
  URLs (runbook) makes the edge immediate. Publish the full collection again afterwards.
- **Failure:** with an invalid `current.json` (keep the original and restore it within minutes),
  the service keeps serving its last publication and logs `Content refresh failed`.
- **Ownership:** `terraform -chdir=infra plan` reports no changes after an automatic deployment.
- **Access:** anonymous requests to both buckets are refused; the project's IAM policy holds only
  the owner, the build identity's log writing, the Cloud Build account's Builds Editor role and
  Google's service agents; no service account has keys.
- **Costs:** the budget exists with its thresholds
  (`gcloud billing budgets list --billing-account=…`); after a few days the billing report shows
  no fixed-price SKUs.
