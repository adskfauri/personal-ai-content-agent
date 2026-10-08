#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ -z "${PUBLIC_IP:-}" && -f .env ]]; then
  PUBLIC_IP="$(awk -F= '$1 == "PUBLIC_IP" { print substr($0, index($0, "=") + 1); exit }' .env)"
fi
if [[ ! "${PUBLIC_IP:-}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  echo "Set PUBLIC_IP to the Oracle instance's public IPv4 in oracle-llm/.env." >&2
  exit 2
fi

docker compose --profile acme-bootstrap up -d acme-bootstrap
docker compose --profile certbot run --rm certbot certonly \
  --webroot --webroot-path /var/www/certbot \
  --preferred-profile shortlived --ip-address "$PUBLIC_IP" \
  --agree-tos --non-interactive --register-unsafely-without-email
docker compose --profile acme-bootstrap stop acme-bootstrap
docker compose --profile https up -d proxy
