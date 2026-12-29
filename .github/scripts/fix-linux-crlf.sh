#!/usr/bin/env bash
set -euo pipefail

# Preserve Windows CRLF byte sequences for model catalog dependencies whose
# SHA-256 digests in catalog.json were recorded under Windows core.autocrlf=true
# (* text=auto in 方块长沙/.gitattributes). Uses local untracked .git/info/attributes
# so the tracked repository stays completely untouched and `git status` stays clean.
ATTR_FILE=".git/info/attributes"
mkdir -p "$(dirname "$ATTR_FILE")"

cat >> "$ATTR_FILE" <<'EOF'
方块长沙/assets/models/city-kit/License.txt text eol=crlf
方块长沙/assets/models/landmarks/*.json text eol=crlf
方块长沙/assets/models/nongeo-props/*.provenance.json text eol=crlf
EOF

git checkout-index --force -- \
  方块长沙/assets/models/city-kit/License.txt \
  方块长沙/assets/models/landmarks/*.json \
  方块长沙/assets/models/nongeo-props/*.provenance.json
