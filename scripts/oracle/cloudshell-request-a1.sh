#!/usr/bin/env bash
# Run inside Oracle Cloud Shell (OCI CLI is pre-authenticated there).
# Creates a VCN/subnet if needed, then keeps requesting an Always Free A1 instance
# across all availability domains until capacity frees up, then grows it to 4 OCPU / 24 GB.
# Safe to re-run: it reuses the network and stops if the instance already exists.
set -u
C="${OCI_TENANCY:?run this in Oracle Cloud Shell}"; NAME=socialai-ai-server
mkdir -p ~/socialai && cd ~/socialai
[ -f id_rsa.pub ] || ssh-keygen -t rsa -b 4096 -N '' -f id_rsa -q   # Cloud Shell runs in FIPS mode: no ed25519
q() { "$@" --raw-output 2>/dev/null | grep -o 'ocid1[^" ]*\|^[0-9.]*$' | head -1; }

EXIST=$(q oci compute instance list -c "$C" --display-name $NAME --lifecycle-state RUNNING --query 'data[0].id')
if [ -n "$EXIST" ]; then
  OCPU=$(oci compute instance get --instance-id "$EXIST" --query 'data."shape-config".ocpus' --raw-output 2>/dev/null)
  [ "${OCPU%.*}" -lt 4 ] 2>/dev/null && oci compute instance update --instance-id "$EXIST" --shape-config '{"ocpus":4,"memoryInGBs":24}' --force >/dev/null 2>&1 && echo "resize requested"
  echo "already running: $EXIST (ocpus=$OCPU)"; echo "EXISTS=1" >> "${GITHUB_OUTPUT:-/dev/null}"; exit 0
fi

# Reuse an existing VCN (Always Free allows only 2); create one only if none exists.
VCN=$(q oci network vcn list -c "$C" --lifecycle-state AVAILABLE --query 'data[0].id')
[ -z "$VCN" ] && { oci network vcn create -c "$C" --display-name socialai-vcn --cidr-blocks '["10.0.0.0/16"]' --wait-for-state AVAILABLE 2>&1 | tail -3
  VCN=$(q oci network vcn list -c "$C" --lifecycle-state AVAILABLE --query 'data[0].id'); }
[ -z "$VCN" ] && { echo "VCN 없음"; exit 1; }
IGW=$(q oci network internet-gateway list -c "$C" --vcn-id "$VCN" --query 'data[0].id')
[ -z "$IGW" ] && { oci network internet-gateway create -c "$C" --vcn-id "$VCN" --is-enabled true --display-name socialai-igw --wait-for-state AVAILABLE 2>&1 | tail -3
  IGW=$(q oci network internet-gateway list -c "$C" --vcn-id "$VCN" --query 'data[0].id'); }
RT=$(q oci network vcn get --vcn-id "$VCN" --query 'data."default-route-table-id"')
# Add a default route only if none exists; never overwrite existing rules.
if ! oci network route-table get --rt-id "$RT" --query 'data."route-rules"[].destination' --raw-output 2>/dev/null | grep -q '0.0.0.0/0'; then
  RULES=$(oci network route-table get --rt-id "$RT" --query 'data."route-rules"' --raw-output 2>/dev/null | python3 -c "import sys,json;r=json.loads(sys.stdin.read() or '[]') or [];r.append({'destination':'0.0.0.0/0','networkEntityId':'$IGW'});print(json.dumps(r))")
  oci network route-table update --rt-id "$RT" --force --route-rules "$RULES" >/dev/null || { echo "라우팅 설정 실패"; exit 1; }
fi
SUBNET=$(q oci network subnet list -c "$C" --vcn-id "$VCN" --query 'data[?"prohibit-public-ip-on-vnic"==`false`] | [0].id')
[ -z "$SUBNET" ] && { CIDR=$(oci network vcn get --vcn-id "$VCN" --query 'data."cidr-blocks"[0]' --raw-output | sed 's#\.[0-9]*\.[0-9]*/[0-9]*$#.250.0/24#')
  oci network subnet create -c "$C" --vcn-id "$VCN" --cidr-block "$CIDR" --display-name socialai-public --wait-for-state AVAILABLE 2>&1 | tail -3
  SUBNET=$(q oci network subnet list -c "$C" --vcn-id "$VCN" --query 'data[?"prohibit-public-ip-on-vnic"==`false`] | [0].id'); }
IMAGE=$(q oci compute image list -c "$C" --operating-system "Canonical Ubuntu" --operating-system-version 24.04 --shape VM.Standard.A1.Flex --sort-by TIMECREATED --query 'data[0].id')
for v in VCN IGW RT SUBNET IMAGE; do [ -n "${!v}" ] || { echo "$v 없음"; exit 1; }; done; echo "network/image OK"

cat > cloud-init.yaml <<'EOF'
#cloud-config
write_files:
  - path: /etc/systemd/system/ollama.service.d/override.conf
    content: |
      [Service]
      Environment=OLLAMA_HOST=127.0.0.1:11434
      Environment=OLLAMA_KEEP_ALIVE=30m
runcmd:
  - fallocate -l 8G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
  - curl -fsSL https://ollama.com/install.sh | sh
  - systemctl daemon-reload && systemctl enable --now ollama && sleep 10
  - ollama pull qwen2.5:14b || true
EOF

ADS=$(oci iam availability-domain list -c "$C" --query 'data[].name' --raw-output | tr -d '[]", ' | grep -v '^$')
n=0
while true; do
  for AD in $ADS; do
    n=$((n+1)); echo "[$(date +%H:%M:%S)] #$n $AD 1 OCPU / 6 GB"
    OUT=$(oci compute instance launch -c "$C" --availability-domain "$AD" --display-name $NAME \
      --shape VM.Standard.A1.Flex --shape-config '{"ocpus":1,"memoryInGBs":6}' --image-id "$IMAGE" \
      --subnet-id "$SUBNET" --assign-public-ip true --boot-volume-size-in-gbs 100 \
      --ssh-authorized-keys-file id_rsa.pub --user-data-file cloud-init.yaml \
      --wait-for-state RUNNING --max-wait-seconds 900 --query data.id --raw-output 2>&1)
    if [ $? -eq 0 ]; then
      ID=$(echo "$OUT" | grep ocid1.instance | tail -1); echo "created $ID"
      for try in $(seq 1 30); do
        oci compute instance update --instance-id "$ID" --shape-config '{"ocpus":4,"memoryInGBs":24}' --force --wait-for-state RUNNING --max-wait-seconds 900 >/dev/null 2>&1 && break
        echo "resize to 4/24 waiting for capacity..."; sleep 60; done
      IP=$(q oci compute instance list-vnics --instance-id "$ID" --query 'data[0]."public-ip"')
      echo "DONE  ssh -i ~/socialai/id_rsa ubuntu@$IP"; echo "CREATED=$IP" >> "${GITHUB_OUTPUT:-/dev/null}"; exit 0
    fi
    echo "$OUT" | grep -qiE 'capacity|TooManyRequests|InternalError|timed out' && { sleep 5; continue; }
    echo "$OUT" | tail -5; exit 1
  done
  # GitHub Actions runs one pass per schedule tick instead of looping forever.
  [ "${ONE_PASS:-0}" = 1 ] && { echo "no capacity this round"; exit 0; }
  sleep 60
done
