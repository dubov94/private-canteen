variable "project_id" {
  description = "Google Cloud project that holds everything."
  type        = string
}

variable "region" {
  description = "Region for the bucket, the registry, Cloud Run and Cloud Build."
  type        = string
  default     = "europe-west2"
}

variable "domain" {
  description = "The site's hostname; the application's canonical origin (src/shared/site.ts) must match."
  type        = string
  default     = "cookbook.paveldubov.io"
}

variable "cloudflare_account_id" {
  description = "Cloudflare account that owns the Worker."
  type        = string
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone that contains var.domain."
  type        = string
}

variable "maintainer" {
  description = "IAM member who publishes content with Application Default Credentials, e.g. user:name@example.com."
  type        = string
}

variable "billing_account" {
  description = "Billing account ID (XXXXXX-XXXXXX-XXXXXX) for the budget alert."
  type        = string
}

variable "monthly_budget" {
  description = "Monthly budget in the billing account's currency; alerts at 50, 90 and 100 per cent."
  type        = number
  default     = 5
}

variable "github_connection" {
  description = "Name of the Cloud Build GitHub connection in var.region, created once in the Console."
  type        = string
  default     = "github"
}

variable "github_repository" {
  description = "Clone URL of the application repository."
  type        = string
  default     = "https://github.com/dubov94/private-canteen.git"
}

variable "image" {
  description = <<-EOT
    Image the Cloud Run service is created with: the digest reference of the first image built by
    Cloud Build (docs/runbook.md). Afterwards Cloud Build deploys new images and Terraform ignores
    this value.
  EOT
  type        = string
  default     = ""
}
