#!/usr/bin/env bash
# Generate reusable self-signed code-signing certificates for macOS (.p12) and Windows (.pfx)
# to pin a consistent virtual signing identity in GitHub Actions without paid developer accounts.
#
# Usage:
#   ./scripts/generate-self-signed-certs.sh [COMMON_NAME] [PASSWORD]
#
# Output is written to ./certs/ (already git-ignored). NEVER commit ./certs/ to Git!

set -euo pipefail

CN="${1:-GitMan Self-Signed}"
CERT_PASS="${2:-gitman-self-signed-change-me}"
OUT_DIR="certs"
DAYS=3650

mkdir -p "${OUT_DIR}"

EXT_CFG="${OUT_DIR}/codesign.cnf"
cat > "${EXT_CFG}" <<EOF
[req]
distinguished_name = req_distinguished_name
x509_extensions = v3_codesign
prompt = no

[req_distinguished_name]
CN = ${CN}
O = GitMan

[v3_codesign]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
EOF

echo "Generating 4096-bit RSA key & 10-year self-signed code-signing certificate (CN=${CN})..."
openssl req -x509 -newkey rsa:4096 -sha256 -days "${DAYS}" -nodes \
  -keyout "${OUT_DIR}/codesign.key" \
  -out "${OUT_DIR}/codesign.crt" \
  -config "${EXT_CFG}"

# Detect whether OpenSSL supports -legacy (OpenSSL 3.x) for macOS Keychain compatibility
LEGACY_FLAG=()
if openssl pkcs12 -help 2>&1 | grep -q -- "-legacy"; then
  LEGACY_FLAG=(-legacy)
fi

# macOS .p12 (uses -legacy on OpenSSL 3 so `security import` accepts it cleanly)
openssl pkcs12 -export "${LEGACY_FLAG[@]}" \
  -inkey "${OUT_DIR}/codesign.key" \
  -in "${OUT_DIR}/codesign.crt" \
  -out "${OUT_DIR}/macos-selfsigned.p12" \
  -name "${CN}" \
  -passout "pass:${CERT_PASS}"

# Windows .pfx (standard Authenticode PKCS#12)
openssl pkcs12 -export "${LEGACY_FLAG[@]}" \
  -inkey "${OUT_DIR}/codesign.key" \
  -in "${OUT_DIR}/codesign.crt" \
  -out "${OUT_DIR}/windows-selfsigned.pfx" \
  -name "${CN}" \
  -passout "pass:${CERT_PASS}"

# Base64 encodings (single-line) for GitHub Actions Secrets
base64 < "${OUT_DIR}/macos-selfsigned.p12" | tr -d '\n' > "${OUT_DIR}/macos-selfsigned.p12.base64"
base64 < "${OUT_DIR}/windows-selfsigned.pfx" | tr -d '\n' > "${OUT_DIR}/windows-selfsigned.pfx.base64"

rm -f "${EXT_CFG}"

echo ""
echo "Done! Certificates saved under ./${OUT_DIR}/ (git-ignored)."
echo ""
echo "To enable fixed virtual signing in GitHub Actions, set these repository secrets:"
echo "  gh secret set MACOS_SELF_SIGNED_CERT_BASE64 < ${OUT_DIR}/macos-selfsigned.p12.base64"
echo "  gh secret set MACOS_SELF_SIGNED_CERT_PASSWORD --body \"${CERT_PASS}\""
echo "  gh secret set MACOS_SELF_SIGNED_IDENTITY --body \"${CN}\""
echo ""
echo "  gh secret set WINDOWS_CERTIFICATE_BASE64 < ${OUT_DIR}/windows-selfsigned.pfx.base64"
echo "  gh secret set WINDOWS_CERTIFICATE_PASSWORD --body \"${CERT_PASS}\""
echo ""
echo "Keep ./${OUT_DIR}/ safe offline and NEVER commit it to your repository."
