#!/usr/bin/env bash
# Installe la CLI opencode v2.x épinglée (avec court-circuit sur cache existant).
#
# Pourquoi pas https://opencode.ai/install ? Ce script n'installe que les
# releases 1.x (dernière : 1.19.6), dont `opencode run` se bloque en
# non-interactif. Les releases 2.x sont publiées sur anomalyco/opencode ;
# on télécharge donc directement le binaire Linux x64.
set -euo pipefail

VERSION="${OPENCODE_VERSION:-2.4.6}"
SHA256="fea03236fe825c9fcdebe879dc227d88031580656769fb38742ccdd7cce90fa9"
BIN="$HOME/.opencode/bin/opencode"

if [ -x "$BIN" ] && "$BIN" --version 2>/dev/null | grep -qF "$VERSION"; then
  echo "opencode v${VERSION} déjà présent (cache)."
  "$BIN" --version
  exit 0
fi

case "$(uname -m)" in
  x86_64) ASSET='opencode-linux-x64.tar.gz' ;;
  *) echo "::error::architecture non supportée par install-opencode.sh : $(uname -m)" >&2; exit 1 ;;
esac

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
URL="https://github.com/anomalyco/opencode/releases/download/v${VERSION}/${ASSET}"

echo "Téléchargement d'opencode v${VERSION} (${ASSET})…"
curl -fsSL --retry 3 --retry-delay 2 "$URL" -o "$TMP/opencode.tar.gz"
echo "${SHA256}  ${TMP}/opencode.tar.gz" | sha256sum -c -
tar -xzf "$TMP/opencode.tar.gz" -C "$TMP"

mkdir -p "$HOME/.opencode/bin"
install -m 0755 "$TMP/opencode" "$BIN"
"$BIN" --version
