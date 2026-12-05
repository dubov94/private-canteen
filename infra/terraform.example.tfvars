# Copy to terraform.tfvars (ignored by Git) and fill in. See docs/runbook.md.
project_id            = "your-project-id"
billing_account       = "XXXXXX-XXXXXX-XXXXXX"
maintainer            = "user:you@example.com"
cloudflare_account_id = "0123456789abcdef0123456789abcdef"
cloudflare_zone_id    = "0123456789abcdef0123456789abcdef"

# After the first build (docs/runbook.md):
# image = "europe-west2-docker.pkg.dev/your-project-id/private-canteen/server@sha256:..."

# Defaults, for reference:
# region            = "europe-west2"
# domain            = "cookbook.paveldubov.io"
# monthly_budget    = 5
# github_connection = "github"
# github_repository = "https://github.com/dubov94/private-canteen.git"
