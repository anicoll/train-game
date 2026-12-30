#!/bin/sh
# Install Blood Browser 0.1.12 project-locally into .blood-browser/ using
# the upstream installer (which verifies the download against the
# release SHA256SUMS before placing it). Idempotent: an existing binary
# whose version and SHA-256 receipt match is left untouched. No shell
# rc files are edited (the upstream installer only touches rc files for
# its $HOME/.local default prefix; ours is project-local).
set -eu

VERSION="0.1.12"
TAG="v${VERSION}"
UPSTREAM="https://raw.githubusercontent.com/context-dot-dev/blood-browser/main/install.sh"

ROOT=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
PREFIX="$ROOT/.blood-browser"
BIN="$PREFIX/bin/blood-browser"
RECEIPT="$PREFIX/bin/.blood-browser-installer"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}';
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}

if [ -x "$BIN" ] && [ -f "$RECEIPT" ]; then
  have=$("$BIN" version 2>/dev/null || true)
  if [ "$have" = "blood-browser $VERSION" ] && [ "$(sha256_of "$BIN")" = "$(cat "$RECEIPT")" ]; then
    echo "blood-browser $VERSION already installed at $BIN (sha256 verified)"
    exit 0
  fi
  echo "existing $BIN does not match pinned $VERSION/receipt; reinstalling" >&2
fi

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
curl -fsSL "$UPSTREAM" -o "$tmp"
sh "$tmp" install --prefix "$PREFIX" --version "$TAG"

"$BIN" version >/dev/null
echo "installed: $("$BIN" version) at $BIN"
