output "origin" {
  description = "The Cloud Run service's own URL, which the Worker forwards to."
  value       = google_cloud_run_v2_service.app.uri
}

output "content_store" {
  description = "CONTENT_STORE for publishing: npm run publish-content -- --to <this>."
  value       = "gs://${google_storage_bucket.content.name}"
}

output "image_path" {
  description = "Images built by Cloud Build, tagged with their commit SHA."
  value       = local.image_path
}

output "service" {
  description = "The Cloud Run service, for logs and deployments."
  value       = google_cloud_run_v2_service.app.name
}

output "trigger" {
  description = "The Cloud Build trigger, for running the first build by hand."
  value       = google_cloudbuild_trigger.deploy.name
}
