# Cloud Run LLM cost and rollout boundary

Checked against official documentation on 2026-10-12. This is an estimate/control plan, not a guarantee of a zero-dollar bill.

## Free allowance and selected region

The current request-based Cloud Run free tier is 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests each month, priced against `us-central1`. Google aggregates this allowance across projects on the same Cloud Billing account; SocialAI cannot assume it owns the whole allowance. Cloud Run prices depend on region, but the free tier is a spending-based discount using Tier 1 pricing. Osaka (`asia-northeast2`) is listed as a supported Cloud Run region. Request-based billable time includes instance startup, graceful shutdown, and active request handling; min instances 0 avoids idle-minimum billing but does not avoid startup/request costs.

## Initial conservative application limit

Both model services use 2 vCPU and 8 GiB, max one instance, request concurrency one, no GPU, min zero, a 150-second application request cap plus 60 seconds of startup/cold-start reserve. Initial D1 limits are three requests/day and 100/month, with separate 90,000 vCPU-second and 180,000 GiB-second monthly ceilings (half of the published free-tier quantities).

Worst-case reserved envelope for 100 monthly calls:

| Resource | Calculation | Reserved envelope | Initial app ceiling | Published request-based free tier |
|---|---:|---:|---:|---:|
| CPU | 2 vCPU × (150s + 60s) × 100 | 42,000 vCPU-s | 90,000 vCPU-s | 180,000 vCPU-s |
| Memory | 8 GiB × (150s + 60s) × 100 | 168,000 GiB-s | 180,000 GiB-s | 360,000 GiB-s |
| Requests | 100 | 100 | 100 | 2,000,000 |

This shows the configured envelope, not Cloud Billing usage. Startup can exceed the 60-second estimate; another project can consume the shared free allowance; API calls can be retried; request disconnects, logs, image imports, networking, and services outside Cloud Run have independent behavior/cost. D1 reservations serialize admission so concurrent requests cannot each spend the same remaining estimate. The estimate is conservative only to its configured bounds and does not intercept external Cloud Billing usage.

## Model and registry size

Pinned GGUF files are about 3.35 GB for Gemma and 2.50 GB for Qwen. Artifact Registry currently includes only 0.5 GiB-month free storage, so either model alone exceeds that allowance if stored there. This implementation instead builds a public, model-only GHCR image; GitHub currently states that public packages are free and Container Registry image storage/bandwidth is currently free. Google documents direct Cloud Run deployment from public GHCR images and currently documents a 9.9 GB external-registry image-layer limit. The full compressed image size still has to be measured by a real Docker build before publication. GHCR policy can change; public publication also redistributes the weights.

Cloud Run imports and retains the deployed image while its revision serves. The cloud-side accounting for the imported copy and any future revision retention should be checked in Billing after a deployment; the app does not create an Artifact Registry repository. Egress outside North America is not covered by the Cloud Run pricing page's 1 GiB North-America-only network free tier. Expected response output is small, but repeated inference or unrelated service traffic can change network totals.

## Spend cap

As of the check date, Google documents Spend Cap budgets for Cloud Run. They pause new Cloud Run usage for the selected project and eligible Cloud Run API service after gross estimated costs exceed the target and reset monthly. Cloud Run's spend-cap scope covers Cloud Run workloads in that project, not just these two named model services. It does not stop in-flight requests, ongoing fixed charges, unrelated services, or all latency overage; any overage during enforcement delay is still billed. The documentation does not specify a universal minimum target amount, and the current project/account eligibility and actual minimum were not verified because this environment has no `gcloud` login/CLI and billing state was not rechecked. No Spend Cap or billing change was made.

## What the application guard cannot guarantee

- D1 counts this SocialAI Worker’s estimates/reservations, not actual Google Billing exports.
- Its configured CPU/memory model, max request, and startup overhead can be wrong or stale.
- The Cloud Run Free Tier is shared with other projects and is priced against a reference region.
- Network, logs, image retention/import, and other activated APIs/services may have separate charges.
- A Cloud Run Spend Cap is useful but enforcement is delayed and in-flight work can finish.

Therefore the target “monthly cost 0 KRW” is not guaranteed by either the Worker guard or Spend Cap. The deployment script refuses to enable billing and has explicit billable-deployment confirmation; it is not a billing disabler.

## Official references

- [Cloud Run pricing](https://cloud.google.com/run/pricing)
- [Cloud Run billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings)
- [Cloud Run request timeout and startup limits](https://docs.cloud.google.com/run/docs/configuring/request-timeout)
- [Cloud Run container quotas](https://docs.cloud.google.com/run/quotas)
- [Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing)
- [Cloud Run public container images](https://docs.cloud.google.com/run/docs/deploying)
- [Spend Cap budgets](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps)
- [GitHub Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages)
- [Gemma checkpoint/model card](https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf)
- [Qwen checkpoint/model card](https://huggingface.co/Qwen/Qwen3-4B-GGUF)
