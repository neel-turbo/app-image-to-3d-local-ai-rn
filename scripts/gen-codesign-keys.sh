#!/usr/bin/env sh
# Creates the RSA key pair Re.Pack uses to sign OTA bundles, then embeds the
# public key in the shell binary (RepackPublicKey in Info.plist + strings.xml).
# Keep code-signing.pem SECRET (it is git-ignored). Rebuild the shell afterwards.
set -e
umask 077 # only your user can read the private key
cd "$(dirname "$0")/.."
if [ -f code-signing.pem ]; then
  echo "code-signing.pem already exists — delete it (and rebuild the shell) to rotate keys."
else
  if command -v ssh-keygen >/dev/null 2>&1; then
    # Re.Pack's documented way (macOS ships ssh-keygen)
    ssh-keygen -t rsa -b 4096 -m PEM -f code-signing.pem -N "" -q
  else
    openssl genrsa -traditional -out code-signing.pem 4096 2>/dev/null || openssl genrsa -out code-signing.pem 4096
  fi
  openssl rsa -in code-signing.pem -pubout -outform PEM -out code-signing.pem.pub 2>/dev/null
  echo "✓ code-signing.pem (private) and code-signing.pem.pub (public) created"
fi
node -e "
const {plugins} = require('@callstack/repack');
const result = plugins.embedPublicKey({publicKeyPath: './code-signing.pem.pub', projectRoot: './apps/host'});
console.log('✓ RepackPublicKey embedded in the shell:', JSON.stringify(result));
"
echo "Next: rebuild the shell app (pnpm pods && pnpm ios / pnpm android)."
