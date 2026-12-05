# Runbook

Operating <https://cookbook.paveldubov.io>. The architecture is in the
[README](../README.md#deployment). Commands are PowerShell.

Steps marked **[approve]** create, change or delete live resources, cost money or publish
something; an assistant runs them only with the maintainer's explicit approval.

## What is deployed

| Where                | What                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------ |
| GitHub               | `dubov94/private-canteen`, public; the Cloud Build GitHub App installed on this repository |
| Google Cloud project | `private-canteen`, region `europe-west2`                                                   |
| Cloud Run            | service `private-canteen`, identity `canteen-runtime`, public `run.app` URL                |
| Cloud Storage        | `private-canteen-content` (publications), `private-canteen-tfstate` (Terraform state)      |
| Artifact Registry    | repository `private-canteen`, image `server`, five most recent kept                        |
| Cloud Build          | connection `github`, trigger `deploy-main` on pushes to `main`, identity `canteen-build`   |
| Secret Manager       | one regional secret: the GitHub connection's token, created and read by Cloud Build        |
| Billing              | budget `private-canteen monthly`: email alerts only                                        |
| Cloudflare           | Worker `private-canteen` on the Custom Domain `cookbook.paveldubov.io`; one Cache Rule     |

Terraform ([`infra/`](../infra/)) owns all of it except the state bucket, the GitHub connection,
the enabled APIs and the Cache Rule, which are set up once by hand ([Provisioning](#provisioning)).
Cloud Build owns the image the service runs. Nothing else in the Cloudflare zone belongs to this
site.

## Access for maintenance

No keys or long-lived deployment credentials are kept. What each task needs:

| Task                   | Needs                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------ |
| Update recipes         | `ANTHROPIC_API_KEY` in `.env`; Google sign-in                                        |
| Publish content        | Google sign-in                                                                       |
| Update the application | `git push` to `main`                                                                 |
| Change infrastructure  | Google sign-in, Terraform 1.17+, and a Cloudflare API token created for the occasion |
| Read logs and costs    | Google sign-in, or the Cloud Console                                                 |

- **Google sign-in:** `gcloud auth login --update-adc` as the project owner. The tools use these
  Application Default Credentials; sign in again when they have expired.
- **`.env`** (ignored by Git; see [`.env.example`](../.env.example)): `ANTHROPIC_API_KEY`,
  `CONTENT_STORE=gs://private-canteen-content` and `GOOGLE_CLOUD_PROJECT=private-canteen`.
- **Cloudflare API token:** My Profile → API Tokens → Custom token with **Account → Workers
  Scripts → Edit** and, for the `paveldubov.io` zone only, **Zone → Workers Routes → Edit**
  (plus **Cache Rules → Edit** to change the Cache Rule, and **Cache Purge → Purge** to purge by
  API). Give it to Terraform as `CLOUDFLARE_API_TOKEN` in that session only, and delete the token
  when done.
- **Terraform on Windows:** if Application Control blocks a provider binary, run Terraform from
  WSL.

## Updating recipes

Nothing here needs Terraform, Cloudflare, Docker or a deployment.

```powershell
npm run ingest -- recipes.zip --source-only   # free: validates the archive and recipe IDs
npm run ingest -- recipes.zip                 # [approve] paid: translates and validates → ./output
npm run dev                                   # review at http://127.0.0.1:8080
npm run publish-content                       # [approve] publishes ./output
```

The site shows a publication within about a minute of the next visit; edge-cached JSON follows
within five more. The run's report is `.ingestion/report.json`. A run that fails leaves `output`
and the site as they were; removed or renamed recipes stop the run until confirmed with
`--accept-id-changes` ([README](../README.md#ingestion)). Keep the archive and the accepted
`output/` somewhere safe: they are not in Git.

## Updating the application

Push to `main` **[approve]**. Cloud Build runs the checks and tests, builds the image and deploys
it by digest in about nine minutes; a failed step deploys nothing. Content is unaffected.

```powershell
gcloud builds list --region=europe-west2 --limit=3
$build = gcloud builds list --region=europe-west2 --limit=1 --format="value(id)"
gcloud logging read "resource.type=`"build`" AND resource.labels.build_id=`"$build`"" --order=asc --format="value(textPayload)" --limit=5000
```

Push one change at a time and wait for its build: builds run in parallel, and an older one that
finishes last deploys older code. If that happens, deploy `main` again with
`gcloud builds triggers run deploy-main --region=europe-west2 --branch=main`.

To take newer base images (operating system patches), update the digests in
[`Dockerfile`](../Dockerfile) and [`cloudbuild.yaml`](../cloudbuild.yaml) and push.

## Changing infrastructure

```powershell
terraform -chdir=infra init -backend-config="bucket=private-canteen-tfstate"
terraform -chdir=infra plan -out=change.tfplan     # review it
terraform -chdir=infra apply change.tfplan         # [approve]
```

`infra/terraform.tfvars` (ignored by Git; see
[`terraform.example.tfvars`](../infra/terraform.example.tfvars)) holds the project, billing
account, maintainer and Cloudflare IDs, and `image`, which Terraform uses only when it creates
the service. A plan with no pending change reports none, also after deployments: Terraform ignores
the image Cloud Build sets. A change to [`infra/worker.js`](../infra/worker.js) is applied the same
way, after `npm test`.

## Logs and costs

```powershell
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="private-canteen" AND severity>=WARNING' --freshness=7d --limit=50
```

Costs: Cloud Console → Billing → Reports, filtered to the project. Cloudflare → Workers & Pages →
`private-canteen` → Metrics shows requests against the free plan's daily limit. See
[Costs](#costs).

## Troubleshooting and recovery

- **A build failed:** nothing was deployed; fix and push again.
- **A push started no build:** `gcloud builds triggers run deploy-main --region=europe-west2
  --branch=main` shows why. `cloudbuild.builds.create` denied means the Cloud Build account
  (`<project number>@cloudbuild.gserviceaccount.com`) has lost its Builds Editor role.
- **A bad deployment:** roll back by deploying an earlier image by digest **[approve]**, then fix
  `main` (the next push deploys again). Only the five most recent images exist.

  ```powershell
  $image = 'europe-west2-docker.pkg.dev/private-canteen/private-canteen/server'
  gcloud artifacts docker images list $image --include-tags
  gcloud run services update private-canteen --region=europe-west2 --image="$image@sha256:..."
  ```

- **A publication failed or was interrupted:** the previous publication stays current; run
  `npm run publish-content` again. A leftover `publications/<id>/` that `current.json` does not
  name may be removed, but only while no publication is running:

  ```powershell
  gcloud storage cat gs://private-canteen-content/current.json      # the current ID: keep it
  gcloud storage ls gs://private-canteen-content/publications/
  gcloud storage rm -r gs://private-canteen-content/publications/<other id>/
  ```

- **Bad content was published:** publish an earlier validated output again **[approve]**; the
  cloud keeps no history.
- **`503` on every page:** the server has never loaded valid content; look for
  `Content refresh failed` in the logs. An unreadable `current.json` also stops the publisher,
  which never works against an unreadable pointer: restore the pointer by hand (it is
  `{"publication":"<id>","languages":["ru","en"]}` for an ID under `publications/`), or empty the
  bucket and publish again. While a server instance holds valid content it keeps serving it.
- **Old content:** wait six minutes, or purge the edge cache. Cloudflare caches JSON under the
  Cloud Run URL the Worker requests, so purge those URLs: Caching → Configuration → Custom Purge
  → URL, with `<origin>/ru/recipes.json`, `<origin>/en/recipes.json` and
  `<origin>/languages.json`, where `<origin>` is `terraform -chdir=infra output -raw origin`.
  Never purge everything: the zone serves other sites.
- **Cloudflare error 1027:** the Workers free plan's 100,000 requests a day are used up; the site
  returns at 00:00 UTC. The `run.app` URL still works.
- **Cloudflare or Google Cloud outage:** nothing to do; the site returns with the platform.
- **Unexpected traffic or a budget alert:** see [Costs](#costs).

## Restoring on another machine

Everything needed is in Git, the content bucket and the Terraform state bucket. No local file is
irreplaceable except the recipe archive; the accepted `output/` is a convenience.

1. Install Node.js 26 (`.nvmrc`), the Google Cloud CLI and, for infrastructure, Terraform. Clone
   the repository and run `npm ci`.
2. Sign in to Google and create `.env` ([Access](#access-for-maintenance)).
3. Recipes: `npm run ingest -- recipes.zip --source-only` checks the archive against the
   published collection. Without the accepted `output/`, a new ingestion recreates it (paid; the
   translation is new, the recipe IDs are kept).
4. Infrastructure: recreate `infra/terraform.tfvars` from the example (the IDs are in the two
   Consoles; `image` may be any existing image digest) and run `terraform init` as above.

## Provisioning

Only for a new project; the live one exists. `$project` is the new project ID.

1. **Project and APIs:** create the project, link billing (the budget needs Billing Account
   Administrator or Costs Manager), then:

   ```powershell
   gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com `
     iam.googleapis.com iamcredentials.googleapis.com storage.googleapis.com `
     artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com `
     run.googleapis.com logging.googleapis.com billingbudgets.googleapis.com
   ```

   Do not enable Container Scanning: it charges for every pushed image. Narrow the broad roles
   Google grants its default identities. Nothing here runs as the Compute account; triggers
   create builds through the Cloud Build account, which needs only that (the builds themselves
   run as `canteen-build`):

   ```powershell
   $number = gcloud projects describe $project --format="value(projectNumber)"
   $legacy = "serviceAccount:$number@cloudbuild.gserviceaccount.com"
   gcloud projects remove-iam-policy-binding $project --role=roles/editor --member="serviceAccount:$number-compute@developer.gserviceaccount.com"
   gcloud projects add-iam-policy-binding $project --role=roles/cloudbuild.builds.editor --member=$legacy
   gcloud projects remove-iam-policy-binding $project --role=roles/cloudbuild.builds.builder --member=$legacy
   ```

2. **State bucket:** private, versioned, separate from content:

   ```powershell
   gcloud storage buckets create "gs://$project-tfstate" --location=europe-west2 `
     --uniform-bucket-level-access --public-access-prevention
   gcloud storage buckets update "gs://$project-tfstate" --versioning
   ```

3. **GitHub connection:** Cloud Console → Cloud Build → Repositories → 2nd gen → Create host
   connection: region `europe-west2`, name `github`, no KMS key. Install the Cloud Build GitHub
   App on this repository only. Do not link the repository there; Terraform does.
4. **Cloudflare:** check that the zone has no DNS record for the hostname and no Cache Rule
   matching all requests, and that Rocket Loader is off (it rewrites pages, which the Content
   Security Policy blocks). Create the API token ([Access](#access-for-maintenance)).
5. **Content bucket, then its acceptance:** create `infra/terraform.tfvars`, run
   `terraform init`, apply only the bucket and its permissions, and run the
   [Cloud Storage acceptance](acceptance.md#real-cloud-storage):

   ```powershell
   terraform -chdir=infra apply -target="google_storage_bucket_iam_member.runtime_reads_content" `
     -target="google_storage_bucket_iam_member.maintainer_publishes_content"
   ```

6. **Pipeline and first image:** with `main` on GitHub, create the pipeline and build once
   without deploying, then put the image's digest into `terraform.tfvars` as `image`:

   ```powershell
   terraform -chdir=infra apply -target="google_cloudbuild_trigger.deploy"
   gcloud builds triggers run deploy-main --region=europe-west2 --branch=main --substitutions=_DEPLOY=false
   $image = "europe-west2-docker.pkg.dev/$project/private-canteen/server"
   gcloud artifacts docker images describe "${image}:$(git rev-parse HEAD)" --format="value(image_summary.digest)"
   ```

7. **Everything else:** `terraform -chdir=infra apply` creates the service, the budget, the
   Worker and its Custom Domain; Cloudflare then issues the hostname's DNS record and certificate.
8. **Cache Rule:** the zone's Browser Cache TTL would otherwise rewrite the browser `max-age=0` on
   edge-cached JSON. Cloudflare applies cache settings to the Worker's request to Cloud Run, so
   the rule matches the Cloud Run hostname and nothing else. Caching → Cache Rules → Create rule:
   expression `(http.host eq "<run.app hostname>")`, Browser TTL **Respect origin TTL**, nothing
   else set. If the service is ever recreated, update the hostname in the rule.
9. **Publish** (`npm run publish-content`) and run the
   [production acceptance](acceptance.md#production).

## Teardown

**[approve]** Empty the content bucket (`gcloud storage rm "gs://private-canteen-content/**"`;
Terraform does not delete content), then `terraform -chdir=infra destroy`. In Cloudflare, delete
the Cache Rule, the hostname's leftover certificate (SSL/TLS → Edge Certificates) and its DNS
record if one remains. Then delete the project (`gcloud projects delete private-canteen`), which
removes the state bucket and the GitHub connection, and uninstall the Cloud Build GitHub App from
the repository.

## Costs

There are no fixed fees: no load balancer, static IP or minimum instances. With no traffic, only
stored bytes are charged, a fraction of a cent a month; at personal-site traffic (a few thousand
page views a month) the total rounds to cents. List prices as of December 2026, excluding tax:

| Component                                 | With no traffic                                               | With traffic                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Cloudflare Worker and Custom Domain, free | $0                                                            | $0; 100,000 requests a day, then errors until 00:00 UTC                                                  |
| Cloud Run, request-based, 0–3 instances   | $0                                                            | free tier (180,000 vCPU-s, 360,000 GiB-s, 2 million requests a month at Tier 1 prices); London is Tier 2 |
| Internet egress from Cloud Run (London)   | $0                                                            | $0.12/GiB, no free allowance in Europe; about 0.3 GiB a month, so about $0.04                            |
| Content bucket, about 160 kB              | $0.023/GiB-month, no free tier outside the US: under $0.0001  | $0.0004 per 1,000 reads: well under $0.01                                                                |
| Terraform state bucket, versioned         | the same rate for about 40 kB per kept version: under $0.0001 | none                                                                                                     |
| Artifact Registry, five images            | 0.5 GiB free, then $0.10/GiB-month; five images fit           | none from Cloud Run in the same region                                                                   |
| Cloud Build, about 9 minutes per push     | $0                                                            | 2,500 free minutes a month on the default pool; otherwise $0.006/min, about $0.05 a push                 |
| Secret Manager, Logging (30 days), budget | within free tiers (one secret version; under 50 GiB of logs)  | within free tiers                                                                                        |

**The budget is an alert, not a cap.** It emails the billing account's administrators at 50, 90
and 100 per cent of `monthly_budget` (default 5, in the account's currency) and on a forecast of
100 per cent; nothing stops automatically. The `run.app` URL is public, so sustained abusive
traffic straight at it would be billed: at most three busy instances (about US$9 a day of
compute), plus requests ($0.40 a million) and, above all, egress ($0.12/GiB). The instance limit
bounds the rate, not the bill. If an alert arrives for traffic you did not expect, take the
service offline **[approve]** with
`gcloud run services update private-canteen --region=europe-west2 --ingress=internal`, and bring
it back with `--ingress=all`.
