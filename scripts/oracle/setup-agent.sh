#!/usr/bin/env bash
# Installs the SocialAI Local AI Agent on the Oracle server as a systemd service.
# Usage (on the server):  sudo ./setup-agent.sh https://<your-worker-host>/ ./LocalAiAgent-linux-arm64.tar.gz
# The Agent key is read from a hidden prompt and stored only in /etc/socialai/agent.env (root, 600).
set -euo pipefail
API_URL="${1:?Worker URL (https://...) is required}"
BUNDLE="${2:?Path to published LocalAiAgent linux-arm64 tar.gz is required}"
case "$API_URL" in https://*) ;; *) echo "Worker URL must be https" >&2; exit 1 ;; esac

install -d -m 755 /opt/socialai-agent
tar -xzf "$BUNDLE" -C /opt/socialai-agent
chmod +x /opt/socialai-agent/LocalAiAgent
id socialai >/dev/null 2>&1 || useradd --system --home /var/lib/socialai --create-home --shell /usr/sbin/nologin socialai

install -d -m 700 /etc/socialai
read -r -s -p "LOCAL_AI_AGENT_KEY (입력 숨김): " KEY; echo
[ -n "$KEY" ] || { echo "key is empty" >&2; exit 1; }
umask 077
cat > /etc/socialai/agent.env <<EOF
SOCIALAI_API_URL=$API_URL
SOCIALAI_LOCAL_AI_ENABLED=true
SOCIALAI_LOCAL_AI_AGENT_KEY=$KEY
SOCIALAI_LOCAL_AI_AGENT_ID=oracle-a1-agent
SOCIALAI_LOCAL_AI_TIMEOUT_SECONDS=900
EOF
unset KEY

cat > /etc/systemd/system/socialai-agent.service <<'EOF'
[Unit]
Description=SocialAI Local AI Agent
After=network-online.target ollama.service
Wants=network-online.target

[Service]
User=socialai
EnvironmentFile=/etc/socialai/agent.env
WorkingDirectory=/var/lib/socialai
ExecStart=/opt/socialai-agent/LocalAiAgent
Restart=always
RestartSec=15
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/socialai
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now socialai-agent
systemctl --no-pager status socialai-agent | head -5
