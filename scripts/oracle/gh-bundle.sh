#!/usr/bin/env bash
# Run once in Oracle Cloud Shell. Creates an OCI API key for GitHub Actions and prints ONE value
# to paste into the GitHub environment secret OCI_BUNDLE. The private key never leaves your clipboard.
set -eu
cd ~/socialai
[ -f oci_api_key.pem ] || { openssl genrsa -out oci_api_key.pem 2048 2>/dev/null; openssl rsa -pubout -in oci_api_key.pem -out oci_api_key_public.pem 2>/dev/null
  oci iam user api-key upload --user-id "$OCI_CS_USER_OCID" --key-file oci_api_key_public.pem >/dev/null; }
PUB=$(grep -v -- ----- oci_api_key_public.pem | tr -d '\n')
FP=$(oci iam user api-key list --user-id "$OCI_CS_USER_OCID" --all 2>/dev/null | python3 -c "import sys,json;print(next(k['fingerprint'] for k in json.load(sys.stdin)['data'] if '$PUB' in k['key-value'].replace('\n','')))")
{ echo "USER=$OCI_CS_USER_OCID"; echo "TENANCY=$OCI_TENANCY"; echo "FP=$FP"; echo "REGION=${OCI_REGION:-ap-osaka-1}"
  echo "SSHPUB=$(cat id_rsa.pub)"; echo "KEY=$(base64 -w0 oci_api_key.pem)"; } | base64 -w0; echo
