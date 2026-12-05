# Runbook

How to provision, operate and remove the production site. The architecture is described in the
[README](../README.md#deployment). Commands are PowerShell unless marked otherwise.

**Who does what.** **[you]**: needs your Google, GitHub or Cloudflare account. **[you approve]**:
creates, changes or deletes real resources, costs money or publishes something, so it runs only
with your explicit approval. **[Claude]**: can be done without your accounts: local builds and
tests, reviewing a plan or log you share, read-only checks of public URLs.

**Ownership.** Terraform ([`infra/`](../infra/)) owns the Google Cloud resources and the two
Cloudflare resources (the Worker and its Custom Domain); Cloud Build owns the image Cloud Run
runs; the maintainer owns the content. One Cloudflare Cache Rule for the Worker's requests is
added by hand (step 10); nothing else in the zone is touched. CI never
applies Terraform and never sees content or model keys.

## Settings used below

```powershell
$project = 'your-project-id'          # globally unique
$region  = 'europe-west2'
$bucket  = "$project-content"         # created by Terraform
$state   = "$project-tfstate"         # created by hand in step 4
```

## Provisioning

### 1. Tools and sign-in [you]

Install the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install),
[Terraform](https://developer.hashicorp.com/terraform/install) 1.17 or later and Node.js 26
(`.nvmrc`); Docker only to run the image locally.

```powershell
gcloud auth login
gcloud auth application-default login       # ADC for Terraform and publishing; no keys
gcloud config set project $project
gcloud auth application-default set-quota-project $project
```

If Windows refuses to run a Terraform provider ("An Application Control policy has blocked this
file"), run Terraform from WSL or another machine with the same credentials instead.

### 2. Project and billing [you]

```powershell
gcloud projects create $project
gcloud billing accounts list
gcloud billing projects link $project --billing-account=XXXXXX-XXXXXX-XXXXXX
```

Creating the budget needs Billing Account Administrator or Costs Manager on that account.

### 3. APIs [you]

```powershell
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com `
  iam.googleapis.com iamcredentials.googleapis.com storage.googleapis.com `
  artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com `
  run.googleapis.com logging.googleapis.com billingbudgets.googleapis.com
```

Do not enable Container Scanning: it charges for every pushed image.

### 4. Terraform state bucket [you]

A private bucket of its own, never the content bucket. Versioning keeps earlier states.

```powershell
gcloud storage buckets create "gs://$state" --location=$region `
  --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update "gs://$state" --versioning
```

### 5. GitHub connection [you]

In the Console: Cloud Build → Repositories → **2nd gen** → Create host connection. Region
`europe-west2`, provider GitHub, name `github`. Authorise, then install the Google Cloud Build
GitHub App with **Only select repositories: private-canteen**. Do not link the repository there;
Terraform does. (The Console keeps the connection's token in Secret Manager.)

### 6. Cloudflare token [you]

1. Check, read-only, what in the zone would also apply to this hostname or to the Worker's
   requests to Cloud Run, and note anything that conflicts for the go-live decision:
   - no DNS record for `cookbook` (a Custom Domain cannot be created over an existing CNAME);
   - no Cache Rule that matches all requests;
   - **Rocket Loader** and **Email Address Obfuscation** off: both rewrite HTML, which the
     page's Content Security Policy blocks.
2. Create an API token (My Profile → API Tokens → Custom token) with only **Account → Workers
   Scripts → Edit**, and **Zone → Workers Routes → Edit** and **Zone → Cache Rules → Edit** for
   the `paveldubov.io` zone only. Note the account ID and zone ID from the zone's overview page.
3. Before any Terraform plan or apply, in that PowerShell session only:
   `$env:CLOUDFLARE_API_TOKEN = [Net.NetworkCredential]::new('', (Read-Host -AsSecureString)).Password`.

### 7. Terraform variables and state [you]

```powershell
Copy-Item infra\terraform.example.tfvars infra\terraform.tfvars   # ignored by Git
notepad infra\terraform.tfvars    # project, billing account, maintainer, Cloudflare IDs
terraform -chdir=infra init -backend-config="bucket=$state"
```

Now run the [real Cloud Storage acceptance](acceptance.md#real-cloud-storage): it creates only
the content bucket and its permissions and checks publication against them before anything else
is built.

### 8. Code on GitHub, then the build pipeline [you approve]

Push `main` first: a trigger created before the code exists would start a build that fails at
deployment. Then create what the first build needs (image repository, service accounts and
permissions, repository link, trigger):

```powershell
terraform -chdir=infra apply -target="google_cloudbuild_trigger.deploy"
```

### 9. First image [you]

Run the pipeline once without deploying; it runs every check and test, then pushes the image.

```powershell
gcloud builds triggers run deploy-main --region=$region --branch=main --substitutions=_DEPLOY=false
gcloud builds list --region=$region --limit=1          # wait for SUCCESS
$image = "$region-docker.pkg.dev/$project/private-canteen/server"
$digest = gcloud artifacts docker images describe "${image}:$(git rev-parse HEAD)" --format="value(image_summary.digest)"
"image = `"$image@$digest`""                            # add this line to terraform.tfvars
```

### 10. Everything else [you approve]

```powershell
terraform -chdir=infra plan -out=initial.tfplan    # Claude can review it
terraform -chdir=infra apply initial.tfplan
terraform -chdir=infra output
```

This creates the Cloud Run service, the bucket permissions, the budget, the Worker and its Custom
Domain; Cloudflare then creates the DNS record and edge certificate for the hostname, usually
within minutes. From now on every push to `main` deploys, and `terraform plan` reports no changes
after the first automatic deployment (Terraform ignores the image Cloud Build sets).

Then add the one Cache Rule by hand. The zone's Browser Cache TTL would otherwise rewrite the
browser `max-age=0` on edge-cached JSON; the rule makes browsers follow the origin's
`Cache-Control`. Cloudflare applies cache settings to the Worker's request to Cloud Run, so the
rule matches the Cloud Run hostname and changes nothing else. This `PUT` is only for a zone with no
Cache Rules yet; otherwise add the same rule beside the existing ones (dashboard or `POST`).

```powershell
$origin = ([Uri](terraform -chdir=infra output -raw origin)).Host
$rule = @{ description = 'Private Canteen: browsers follow the origin Cache-Control'
  expression = "(http.host eq `"$origin`")"; action = 'set_cache_settings'
  action_parameters = @{ browser_ttl = @{ mode = 'respect_origin' } } }
Invoke-RestMethod -Method Put -ContentType application/json `
  -Uri "https://api.cloudflare.com/client/v4/zones/<zone id>/rulesets/phases/http_request_cache_settings/entrypoint" `
  -Headers @{ Authorization = "Bearer $env:CLOUDFLARE_API_TOKEN" } -Body (@{ rules = @($rule) } | ConvertTo-Json -Depth 6)
```

The rule names the Cloud Run URL: if the service is ever recreated, update its hostname.

### 11. First publication [you approve]

With your ADC and a reviewed ingestion output:

```powershell
$env:CONTENT_STORE = "gs://$bucket"     # or CONTENT_STORE=... in .env
$env:GOOGLE_CLOUD_PROJECT = $project    # or in .env; lets the client find the project
npm run publish-content
```

Then run the [production acceptance](acceptance.md#production).

## Routine operations

- **Application change** [you approve]: push to `main`; follow with
  `gcloud builds list --region=$region`. Content is unaffected. Push one change at a time and
  wait for its build to finish before pushing again: builds run in parallel, and an older one
  that finishes last deploys older code. If that happens, deploy `main` again with
  `gcloud builds triggers run deploy-main --region=$region --branch=main`.
- **Worker change** [you approve]: edit `infra/worker.js`, run `npm test`, then
  `terraform -chdir=infra apply`.
- **Content change**: `npm run ingest -- recipes.zip` (paid, [you approve]), review with
  `npm run dev`, then `npm run publish-content` [you approve]. Nothing is redeployed. The server
  notices within about a minute of the next requests; edge-cached JSON within five minutes.
- **Logs** [you]:

  ```powershell
  gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="private-canteen" AND severity>=WARNING' --freshness=1d --limit=50
  $build = gcloud builds list --region=$region --limit=1 --format="value(id)"
  gcloud logging read "resource.type=`"build`" AND resource.labels.build_id=`"$build`"" --order=asc --format="value(textPayload)" --limit=5000
  ```

- **Troubleshooting:**
  - `503` everywhere: nothing published or the bucket unreadable; look for
    `Content refresh failed` in the logs.
  - Cloudflare error 1027: the Workers Free plan's 100,000 requests a day are used up; the site
    returns at 00:00 UTC.
  - Old content: wait five minutes or purge.
  - Build failed: nothing was deployed; read the build log.
- **Cache purge** [you]: Cloudflare caches JSON under the Cloud Run URL the Worker requests, not
  the public one. Caching → Configuration → Custom Purge, by URL:
  `<origin>/ru/recipes.json`, `<origin>/en/recipes.json`, `<origin>/languages.json`, with
  `<origin>` from `terraform -chdir=infra output -raw origin`. Never purge everything: the zone
  serves other sites.
- **Rollback:**
  - Application [you approve]: `gcloud artifacts docker images list $image --include-tags`
    lists the kept images (the five most recent; cleanup deletes older ones about daily, and a
    revision whose image is gone cannot start new instances); deploy one by digest with
    `gcloud run services update private-canteen --region=$region --image="$image@sha256:..."`.
    The next push to `main` deploys again.
  - Content [you approve]: publish an earlier validated output again; the cloud keeps no
    history.
- **Orphans** [you]: a crash or an activation with an unknown outcome can leave an unused
  `publications/<id>/`. Remove it only while no publication is running anywhere:

  ```powershell
  gcloud storage cat "gs://$bucket/current.json"        # the current ID: keep it
  gcloud storage ls "gs://$bucket/publications/"
  gcloud storage rm -r "gs://$bucket/publications/<other id>/"
  ```

## Teardown [you approve]

1. Empty the content bucket (`gcloud storage rm "gs://$bucket/**"`; Terraform does not delete
   content), then `terraform -chdir=infra destroy` with the Cloudflare token set. This removes
   the Worker and its Custom Domain; delete the cookbook's Cache Rule (Caching → Cache Rules), the
   hostname's leftover certificate under SSL/TLS → Edge Certificates, and its DNS record if one
   remains.
2. Delete the state bucket, the Cloud Build connection (Console) and the GitHub App's access to
   the repository, or delete the whole project (`gcloud projects delete $project`).

## Costs

There are no fixed fees: no load balancer, static IP or minimum instances. With no traffic at all,
only stored bytes are charged, a fraction of a cent a month. At personal-site traffic (a few
thousand page views a month) usage rounds to cents. List prices as of December 2026, excluding tax:

| Component                                  | With no traffic                                                        | With traffic                                                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Cloudflare Worker and Custom Domain (Free) | $0                                                                     | $0; 100,000 requests a day, then errors until 00:00 UTC                                                               |
| Cloud Run, request-based, 0–3 instances    | $0                                                                     | free tier (180,000 vCPU-s, 360,000 GiB-s and 2 million requests a month, credited at Tier 1 prices); London is Tier 2 |
| Internet egress from Cloud Run (London)    | $0                                                                     | $0.12/GiB, no free allowance in Europe; about 0.3 GiB at that traffic, so about $0.04                                 |
| Content bucket, a few hundred kilobytes    | $0.023/GiB-month, no free tier outside three US regions: under $0.0001 | $0.0004 per 1,000 reads: well under $0.01                                                                             |
| Terraform state bucket, versioned          | the same rate for a few kilobytes per state version: under $0.0001     | none; applies are by hand                                                                                             |
| Artifact Registry, five images             | 0.5 GiB free, then $0.10/GiB-month; five images fit within it          | none from Cloud Run in the same region                                                                                |
| Cloud Build, about 10 minutes per push     | $0                                                                     | 2,500 free minutes a month on the default e2-standard-2 pool; otherwise $0.006/min (about $0.06 a push)               |
| Secret Manager, Logging (30 days), budget  | within free tiers (6 secret versions; 50 GiB logs)                     | within free tiers                                                                                                     |

The budget (`monthly_budget`, default 5 in the billing account's currency) emails the billing
account's administrators at 50, 90 and 100 per cent and on a forecast of 100 per cent. It is an
alert, not a cap: nothing stops automatically. `run.app` is public, so a sustained flood could
keep up to three instances busy; the instance limit bounds the rate, and the alert is how you
would find out.
