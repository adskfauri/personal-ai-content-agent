#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
docker compose --profile certbot run --rm certbot renew --webroot --webroot-path /var/www/certbot --quiet
docker compose --profile https exec -T proxy nginx -s reload
