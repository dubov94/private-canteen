# Copy to terraform.tfvars (ignored by Git) and fill in. See docs/runbook.md.
# These variables have no default; the optional ones and their defaults are in variables.tf.
project_id            = "your-project-id"
billing_account       = "XXXXXX-XXXXXX-XXXXXX"
maintainer            = "user:you@example.com"
cloudflare_account_id = "0123456789abcdef0123456789abcdef"
cloudflare_zone_id    = "0123456789abcdef0123456789abcdef"

# After the first build (docs/runbook.md):
# image = "europe-west2-docker.pkg.dev/your-project-id/private-canteen/server@sha256:..."
