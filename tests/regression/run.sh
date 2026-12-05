#!/usr/bin/env bash
# Runs the black-box regression suites against the NEW (Void) implementation.
#
#   tests/regression/run.sh            # API + UI
#   tests/regression/run.sh api        # API suite only
#   tests/regression/run.sh ui         # UI suite only
#   tests/regression/run.sh ui ui/40-nojs.spec.ts   # extra args go to vitest / playwright
#
# Each suite gets its own FRESH app instance: `vite dev` on a free port with an empty local D1
# (temporary VOID_PERSIST_TO directory, migrations applied by the dev server, no dev seed), because
# POST /api/v1/setup is one-shot and the UI suite performs the setup through the browser.
# The app runs on Node 24 (/opt/node24/bin is put first on PATH when it exists).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SUITE="${1:-all}"
shift || true

case "$SUITE" in
  all | api | ui) ;;
  *) echo "usage: $0 [all|api|ui] [runner args...]" >&2; exit 2 ;;
esac

if [ -d /opt/node24/bin ]; then
  export PATH="/opt/node24/bin:$PATH"
fi

if [ ! -d "$REPO/node_modules" ]; then
  (cd "$REPO" && npm ci --no-audit --no-fund >/dev/null)
fi
if [ ! -d "$HERE/node_modules" ]; then
  (cd "$HERE" && npm install --no-audit --no-fund >/dev/null)
fi

# Initial-setup secret (SETUP_TOKEN, ADR-0012): the server requires it, the suites present it.
export TMS_SETUP_TOKEN="${TMS_SETUP_TOKEN:-regression-setup-token-0123456789abcdef}"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/tms-regression.XXXXXX")"
SERVER_PID=""
# The dev server records its persist directory in .void/local-d1.json, which `void db` commands
# read. Keep the developer's own record and put it back on exit.
LOCAL_D1_STATE="$REPO/.void/local-d1.json"
if [ -f "$LOCAL_D1_STATE" ]; then
  cp "$LOCAL_D1_STATE" "$TMP/local-d1.json"
fi

free_port() {
  node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'
}

start_server() { # $1 = label
  local label="$1"
  local port log
  port="$(free_port)"
  log="$TMP/$label.server.log"
  mkdir -p "$TMP/$label.state"
  # setsid: the dev server and its workerd children share one process group that stop_server kills.
  (
    cd "$REPO"
    VITE_HOST=127.0.0.1 VITE_PORT="$port" VOID_PERSIST_TO="$TMP/$label.state" \
      SESSION_SIGNING_KEYS='{"regkey":"regression-signing-key-0123456789abcdef"}' \
      SETUP_TOKEN="$TMS_SETUP_TOKEN" \
      exec setsid npx vite dev
  ) >"$log" 2>&1 &
  SERVER_PID=$!
  export TMS_BASE_URL="http://127.0.0.1:$port"
  for _ in $(seq 1 240); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' "$TMS_BASE_URL/api/v1/health")" = "200" ]; then
      echo "[run] $label app ready at $TMS_BASE_URL (pid $SERVER_PID, log $log)"
      return 0
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "[run] app exited early:"; cat "$log"; return 1
    fi
    sleep 0.25
  done
  echo "[run] app did not become healthy"; cat "$log"; return 1
}

stop_server() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -TERM -- "-$SERVER_PID" 2>/dev/null || kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""
}

restore_local_d1_state() {
  if [ -f "$TMP/local-d1.json" ]; then
    cp "$TMP/local-d1.json" "$LOCAL_D1_STATE"
  else
    rm -f "$LOCAL_D1_STATE"
  fi
}

cleanup() { stop_server; restore_local_d1_state; rm -rf "$TMP"; }
trap cleanup EXIT INT TERM

STATUS=0
START_TS=$(date +%s)

if [ "$SUITE" = "all" ] || [ "$SUITE" = "api" ]; then
  start_server api
  (cd "$HERE" && npx vitest run --config vitest.config.ts "$@") || STATUS=$?
  stop_server
fi

if [ "$SUITE" = "all" ] || [ "$SUITE" = "ui" ]; then
  start_server ui
  (cd "$HERE" && npx playwright test --config playwright.config.ts --trace off "$@") || STATUS=$?
  stop_server
fi

echo "[run] finished in $(( $(date +%s) - START_TS ))s with exit code $STATUS"
exit $STATUS
