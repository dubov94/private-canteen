terraform {
  required_version = ">= 1.17"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.29"
    }
  }

  # State lives in a private bucket created once by hand (docs/runbook.md), separate from
  # the content bucket: terraform init -backend-config="bucket=<state bucket>".
  backend "gcs" {
    prefix = "private-canteen"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
  # With user credentials (ADC), the budget API needs requests billed to a project.
  billing_project       = var.project_id
  user_project_override = true
}

# Authenticates with CLOUDFLARE_API_TOKEN from the environment (docs/runbook.md).
provider "cloudflare" {}
