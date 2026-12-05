# Cloudflare in front of Cloud Run: a Worker (worker.js) on a Workers Custom Domain for
# var.domain. Cloudflare creates that hostname's DNS record and edge certificate; nothing
# else in the zone is managed here.

resource "cloudflare_workers_script" "edge" {
  account_id  = var.cloudflare_account_id
  script_name = local.name
  content     = file("${path.module}/worker.js")
  main_module = "worker.js"
  # Pinned: newer dates may change fetch semantics the Worker relies on.
  compatibility_date = "2026-12-01"

  bindings = [{
    name = "ORIGIN"
    type = "plain_text"
    text = google_cloud_run_v2_service.app.uri
  }]
}

resource "cloudflare_workers_custom_domain" "edge" {
  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = var.domain
  service    = cloudflare_workers_script.edge.script_name
}
