#!/usr/bin/env bash
# Production-like local check: build, migrate a local D1 for the preview, serve with `vite preview`.
#
#   npm run preview:local                       # keeps data in .void/local-preview/ between runs
#   npm run preview:local -- --fresh            # starts from an empty database
#   PREVIEW_PORT=4173 PREVIEW_PERSIST_TO=/tmp/x npm run preview:local
#
# Signing keys come from the shell (SESSION_SIGNING_KEYS / SESSION_ACTIVE_KEY_ID, see env.ts). When
# SESSION_SIGNING_KEYS is unset an ephemeral random key is generated, so sessions end with the server.
# Likewise SETUP_TOKEN (ADR-0012): when unset, an ephemeral token is generated and printed once, so a
# fresh preview database can be set up through /setup.
# Secret values are never written to disk:
# - `vite preview` gives the Worker only the variables NAMED in the root `.env` and takes their values
#   from the shell first (Void 1.13 withLocalPreviewBindings + @cloudflare/vite-plugin loadEnv). For
#   every env.ts key set in the shell but not named in `.env`, a `NAME=` line (no value) is added for
#   the lifetime of the server; `.env` is restored (or removed if there was none) on exit.
# - `.void/local-d1.json` (rewritten by every `vite build`/`vite preview`) is restored on exit, and
#   the `.void/preview-*` binding directories this run created are removed.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"
if [ -d /opt/node24/bin ]; then export PATH="/opt/node24/bin:$PATH"; fi

FRESH=0
for arg in "$@"; do
  case "$arg" in
    --fresh) FRESH=1 ;;
    *) echo "usage: $0 [--fresh]" >&2; exit 2 ;;
  esac
done

STATE="${PREVIEW_PERSIST_TO:-$REPO/.void/local-preview}"
HOST="${PREVIEW_HOST:-127.0.0.1}"
PORT="${PREVIEW_PORT:-4173}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/tms-preview.XXXXXX")"
LOCAL_D1_STATE="$REPO/.void/local-d1.json"
ENV_FILE="$REPO/.env"

[ -f "$LOCAL_D1_STATE" ] && cp "$LOCAL_D1_STATE" "$TMP/local-d1.json"
[ -f "$ENV_FILE" ] && cp "$ENV_FILE" "$TMP/env"
mkdir -p "$REPO/.void"
ls -d "$REPO"/.void/preview-*/ 2>/dev/null | sort >"$TMP/preview-dirs.before" || true

cleanup() {
  if [ -f "$TMP/local-d1.json" ]; then cp "$TMP/local-d1.json" "$LOCAL_D1_STATE"; else rm -f "$LOCAL_D1_STATE"; fi
  if [ -f "$TMP/env" ]; then cp "$TMP/env" "$ENV_FILE"; else rm -f "$ENV_FILE"; fi
  ls -d "$REPO"/.void/preview-*/ 2>/dev/null | sort | comm -13 "$TMP/preview-dirs.before" - | grep -vxF "${STATE%/}/" | xargs -r rm -rf || true
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if [ "$FRESH" = 1 ]; then rm -rf "$STATE"; fi
mkdir -p "$STATE"
export VOID_PERSIST_TO="$STATE"

echo "[preview] building"
npx vite build >"$TMP/build.log" 2>&1 || { cat "$TMP/build.log"; exit 1; }
echo "[preview] applying migrations to the local D1 in $STATE"
npx void db migrate

if [ -z "${SESSION_SIGNING_KEYS:-}" ] && ! grep -q '^SESSION_SIGNING_KEYS=.' "$ENV_FILE" 2>/dev/null; then
  SESSION_SIGNING_KEYS="{\"preview\":\"$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))')\"}"
  echo "[preview] SESSION_SIGNING_KEYS not set: using an ephemeral key (sessions end with this server)"
fi
if [ -n "${SESSION_SIGNING_KEYS:-}" ]; then export SESSION_SIGNING_KEYS; fi
if [ -z "${SETUP_TOKEN:-}" ] && ! grep -q '^SETUP_TOKEN=.' "$ENV_FILE" 2>/dev/null; then
  SETUP_TOKEN="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))')"
  echo "[preview] SETUP_TOKEN not set: ephemeral setup token for /setup on this server: $SETUP_TOKEN"
fi
if [ -n "${SETUP_TOKEN:-}" ]; then export SETUP_TOKEN; fi

if [ -s "$ENV_FILE" ] && [ -n "$(tail -c1 "$ENV_FILE")" ]; then echo >>"$ENV_FILE"; fi
for name in $(sed -n 's/^  \([A-Z][A-Z0-9_]*\):.*/\1/p' env.ts); do
  if [ -n "${!name:-}" ] && ! grep -q "^${name}=" "$ENV_FILE" 2>/dev/null; then
    printf '%s=\n' "$name" >>"$ENV_FILE"
  fi
done

echo "[preview] serving the production build on http://$HOST:$PORT (Ctrl-C stops and cleans up)"
npx vite preview --host "$HOST" --port "$PORT" --strictPort
