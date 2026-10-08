# Oracle LLM cost and free-use limits

The target is $0 per month. A deployment is not approved merely because a resource can be created during a free trial. The account must remain on the Free Tier without converting to Pay As You Go, and the OCI Console must show each provisioned resource as Always Free eligible with a $0 estimate.

| Resource | Free-use condition | Cost guard |
| --- | --- | --- |
| Ampere A1 VM | Home region; 1,500 OCPU-hours and 9,000 GB-hours monthly, equivalent to 2 OCPUs and 12 GB RAM continuously | One VM only; no GPU; do not exceed tenancy allocation |
| Boot/block volumes | Up to 200 GB combined in the home region | Keep the default 50 GB boot volume; no extra disk unless total and estimate remain free |
| Public IPv4 | The Always Free resource page does not explicitly list a public IPv4 entitlement for A1 | Check the exact address/resource in this tenancy's Console before creation; stop if it is not explicitly free and $0 |
| Network egress | Oracle documents 10 TB/month outbound data allowance | Watch usage; don't add NAT, paid load balancers, or paid connectivity |
| HTTPS certificate | Let's Encrypt IP certificate issuance is free and automated, with 160-hour validity | Keep renewal automated; allow HTTP-01 validation on port 80 |
| Cloudflare Workers AI fallback | Uses a separate Cloudflare free allowance | Optional; turn off to avoid consuming it. A quota limit can reject fallback requests |
| Domain or Tunnel | No new domain is assumed or purchased | Use a free public-IP certificate if the IP itself is confirmed free. A Named Tunnel requires an existing Cloudflare DNS zone; Quick Tunnels are temporary only |

Oracle may reclaim an Always Free VM when its CPU, network, and (for A1) memory utilization remain below published thresholds for seven days. Do not create artificial background load to avoid reclamation; a reclaimed VM may make the service unavailable and require rebuilding it from the deployment instructions.

Official sources: [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), [Oracle networking pricing](https://www.oracle.com/cloud/networking/virtual-cloud-network/pricing/), [Let's Encrypt IP certificates](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability), [Cloudflare Tunnel prerequisites](https://developers.cloudflare.com/tunnel/get-started/), [Cloudflare Workers AI pricing and limits](https://developers.cloudflare.com/workers-ai/platform/pricing/).
