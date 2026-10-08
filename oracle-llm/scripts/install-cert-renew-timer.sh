#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
install -m 0644 "$SCRIPT_DIR/../systemd/socialai-cert-renew.service" /etc/systemd/system/socialai-cert-renew.service
install -m 0644 "$SCRIPT_DIR/../systemd/socialai-cert-renew.timer" /etc/systemd/system/socialai-cert-renew.timer
systemctl daemon-reload
systemctl enable --now socialai-cert-renew.timer
systemctl status --no-pager socialai-cert-renew.timer
