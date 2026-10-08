# Oracle LLM deployment

This is the deployment runbook for the ARM64 Ollama gateway under `oracle-llm/`. Do not change the tenancy to Pay As You Go or create a resource unless OCI labels it Always Free eligible and the Console estimate is exactly $0. The A1 allocation documented by Oracle is 1,500 OCPU-hours and 9,000 GB-hours per month (2 OCPUs and 12 GB RAM continuously); combined boot and block volumes have a 200 GB home-region allowance. Idle Always Free compute may be reclaimed after seven days under Oracle's published utilization criteria.

Official references: [Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), [Oracle Free Tier](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm), [Let's Encrypt IP certificates](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability), [Certbot IP certificate support](https://letsencrypt.org/2026/03/11/shorter-certs-certbot).

## OCI account and VM

1. Sign in to the existing OCI tenancy and use its immutable home region. Check **Limits, Quotas and Usage** for A1 capacity and existing VM/storage use before creating anything.
2. Confirm that the account is still eligible for the Always Free A1 offer. Do not upgrade the account. If OCI asks for a paid shape, larger quota, or paid account conversion, stop.
3. Create one `VM.Standard.A1.Flex` Ubuntu ARM64 VM with 2 OCPUs, 12 GB RAM, and the default 50 GB boot volume. The Console must show **Always Free Eligible** and a $0 estimate before creation. Keep all combined boot/block volumes within 200 GB in the home region.
4. The direct-IP HTTPS setup needs a public IPv4 address. OCI's Always Free list does not explicitly confirm that an A1 public IPv4 is free. Only enable it if this tenancy's Console identifies the exact address/resource as free and the estimate remains $0. Otherwise stop before provisioning the VM/network path. Do not add a reserved IP, NAT gateway, paid load balancer, or paid DNS/domain.
5. Use a public subnet only if the public address is confirmed free. Allow inbound TCP 80 and 443 for ACME validation and the API. Restrict SSH (TCP 22) to the user's current public IP. Do not allow inbound TCP 11434. Keep the VM out of any paid network product.

## Install and start the model service

On the Ubuntu VM, install Docker Engine and the Compose plugin using Ubuntu's supported packages. Copy this repository's `oracle-llm/` directory to `/opt/personal-ai-content-agent/oracle-llm` and create the ignored runtime file:

```sh
cd /opt/personal-ai-content-agent/oracle-llm
cp .env.example .env
chmod 600 .env
```

Enter `ORACLE_LLM_API_KEY` and `PUBLIC_IP` in `.env`. Use a unique random key and keep its source-of-truth value in Bitwarden. Enter that same key later as the Cloudflare Worker Secret `SELF_HOSTED_AI_API_KEY`. Never paste it in chat or a Git-tracked file. If using a Named Tunnel instead, use a token only from an existing Cloudflare zone and do not enable the optional tunnel profile until that setup exists.

Start the model runtime. The first start downloads about 7 GB of model files and can take time:

```sh
docker compose up -d ollama gateway
```

The gateway waits for the model-bootstrap container to pull both pinned models. Confirm readiness from inside the gateway container without printing the API key:

```sh
docker compose exec gateway node -e 'fetch("http://127.0.0.1:8080/ready",{headers:{authorization:"Bearer "+process.env.API_KEY}}).then(async r=>{console.log(r.status,await r.text());process.exit(r.ok?0:1)}).catch(()=>process.exit(1))'
```

## Obtain HTTPS for an IP address

Let's Encrypt IP certificates are valid for 160 hours, so automatic renewal is required. Ensure OCI and Ubuntu firewalls permit inbound port 80 before starting. The script creates no OCI resources; it uses the already configured free IP, issues a certificate, and then starts the proxy:

```sh
./scripts/issue-ip-certificate.sh
```

Install and enable the included systemd timer to run `scripts/renew-ip-certificate.sh` every 12 hours. After `certbot renew`, the script reloads Nginx:

```sh
sudo bash ./scripts/install-cert-renew-timer.sh
systemctl list-timers socialai-cert-renew.timer
```

The IP certificate is valid for 160 hours. Monitor the timer and certificate expiry; an expired certificate makes the Worker reject the endpoint. If the IP changes, issue a new certificate and update the Dashboard endpoint.

The proxy listens on ports 80 and 443. Only port 443 carries model requests; the gateway requires a bearer API key. Port 80 is only used to serve ACME validation files and redirect other requests to HTTPS. Ollama remains on the private Compose network.

## Connect SocialAI

1. In the Cloudflare dashboard, register the same `SELF_HOSTED_AI_API_KEY` value as a Worker Secret. Wrangler prompts for the value; do not put it in a command argument, shell history, or output.
2. Deploy the Cloudflare Worker and additive D1 migrations after checks pass. `0011` removes old Cloud Run endpoint settings and restores the Cloudflare provider only when a database still selects Cloud Run. It does not delete usage history.
3. In **Settings → AI Provider**, select **Oracle Self-hosted**, select Gemma 4 E2B or Qwen3 4B, and enter `https://<Oracle public IPv4>` in Self-hosted HTTPS Endpoint. Save, then run **연결 테스트**. The endpoint is not stored in production settings until the real address exists.
4. Keep fallback disabled if the requirement is to avoid Workers AI usage. If enabled, the Dashboard displays that this fallback uses Cloudflare's separate free allowance.
5. Create a test candidate and inspect the model, prompt version, and D1 usage record. Do not publish a real Threads post as an integration test.

## Restart and recovery

```sh
docker compose restart gateway
docker compose restart ollama
docker compose logs --tail=100 gateway ollama proxy
```

Logs must not contain the API key. If model downloads or the gateway fail, check free boot-volume space, Docker health, OCI outbound connectivity, and the configured key name. Preserve the Ollama volume when rebuilding containers. To return SocialAI to Workers AI, select that provider in Dashboard Settings; do not delete Oracle storage or historical D1 records as part of rollback.
