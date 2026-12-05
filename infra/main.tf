# One public Cloud Run service that scales to zero and reads published content from a
# private bucket; Cloudflare fronts it (edge.tf). Terraform owns this configuration, Cloud
# Build the image the service runs, and the maintainer the content.

locals {
  name           = "private-canteen"
  content_bucket = "${var.project_id}-content"
  image_path     = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}/server"
}

data "google_project" "this" {}

# Content

resource "google_storage_bucket" "content" {
  name                        = local.content_bucket
  location                    = upper(var.region)
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # Publications are replaced as a whole and history is deliberately not kept.
  versioning {
    enabled = false
  }
  soft_delete_policy {
    retention_duration_seconds = 0
  }
}

# Identities: no keys anywhere.

resource "google_service_account" "runtime" {
  account_id   = "canteen-runtime"
  display_name = "Private Canteen: Cloud Run runtime"
}

resource "google_service_account" "build" {
  account_id   = "canteen-build"
  display_name = "Private Canteen: Cloud Build"
}

resource "google_storage_bucket_iam_member" "runtime_reads_content" {
  bucket = google_storage_bucket.content.name
  role   = "roles/storage.objectViewer"
  member = google_service_account.runtime.member
}

resource "google_storage_bucket_iam_member" "maintainer_publishes_content" {
  bucket = google_storage_bucket.content.name
  role   = "roles/storage.objectAdmin"
  member = var.maintainer
}

resource "google_artifact_registry_repository_iam_member" "build_pushes_images" {
  location   = google_artifact_registry_repository.images.location
  repository = google_artifact_registry_repository.images.name
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.build.member
}

resource "google_project_iam_member" "build_writes_logs" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = google_service_account.build.member
}

resource "google_cloud_run_v2_service_iam_member" "build_deploys" {
  name     = google_cloud_run_v2_service.app.name
  location = google_cloud_run_v2_service.app.location
  role     = "roles/run.developer"
  member   = google_service_account.build.member
}

resource "google_service_account_iam_member" "build_acts_as_runtime" {
  service_account_id = google_service_account.runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.build.member
}

# Images

resource "google_artifact_registry_repository" "images" {
  repository_id          = local.name
  location               = var.region
  format                 = "DOCKER"
  cleanup_policy_dry_run = false

  # Only the five most recent images stay, for rollback; cleanup (about daily) deletes the
  # rest whatever their age, so storage stays within the free allowance.
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 5
    }
  }
  cleanup_policies {
    id     = "delete-others"
    action = "DELETE"
    condition {
      tag_state = "ANY"
    }
  }
}

# Application

resource "google_cloud_run_v2_service" "app" {
  name                = local.name
  location            = var.region
  deletion_protection = false

  # A public, read-only website: anyone may invoke it, on its run.app URL too.
  invoker_iam_disabled = true

  template {
    service_account = google_service_account.runtime.email

    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }

    containers {
      image = var.image

      ports {
        container_port = 8080
      }
      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        # Request-based billing: CPU only while requests are handled.
        cpu_idle = true
      }
      env {
        name  = "CONTENT_STORE"
        value = "gs://${google_storage_bucket.content.name}"
      }
      # Ready once the server answers. No liveness probe: instances are stateless and
      # short-lived, and periodic probes would only add traffic to idle instances.
      startup_probe {
        http_get {
          path = "/health"
        }
        period_seconds    = 2
        timeout_seconds   = 1
        failure_threshold = 15
      }
    }
  }

  lifecycle {
    # Cloud Build deploys new images; Terraform only supplies the first one.
    ignore_changes = [template[0].containers[0].image, client, client_version]

    precondition {
      condition     = var.image != ""
      error_message = "Set var.image to the first image built by Cloud Build (docs/runbook.md)."
    }
  }
}

# Continuous delivery: pushes to main run cloudbuild.yaml as the build service account.

resource "google_cloudbuildv2_repository" "app" {
  name              = local.name
  location          = var.region
  parent_connection = "projects/${var.project_id}/locations/${var.region}/connections/${var.github_connection}"
  remote_uri        = var.github_repository
}

resource "google_cloudbuild_trigger" "deploy" {
  name            = "deploy-main"
  location        = var.region
  description     = "Test, build and deploy the application on every push to main."
  service_account = google_service_account.build.id
  filename        = "cloudbuild.yaml"

  # cloudbuild.yaml has no defaults for these: the build follows this configuration.
  substitutions = {
    _REGION     = var.region
    _REPOSITORY = google_artifact_registry_repository.images.repository_id
    _SERVICE    = local.name
  }

  repository_event_config {
    repository = google_cloudbuildv2_repository.app.id
    push {
      branch = "^main$"
    }
  }

  # The first build runs before the service exists, so only these are needed for it.
  depends_on = [
    google_artifact_registry_repository_iam_member.build_pushes_images,
    google_project_iam_member.build_writes_logs,
  ]
}
