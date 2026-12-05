#!/usr/bin/env bash
# Runs the black-box regression suites against the CURRENT (legacy Hono/Node) implementation.
#
#   tests/regression/run-against-legacy.sh            # API + UI
#   tests/regression/run-against-legacy.sh api        # API suite only
#   tests/regression/run-against-legacy.sh ui         # UI suite only
#
# Each suite gets its own FRESH server instance (temp SQLite DB + free port), because
# POST /api/v1/setup is one-shot and the UI suite performs the setup through the browser.
# Extra args after the suite name are passed to vitest / playwright.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SUITE="${1:-all}"
shift || true

if [ ! -d "$HERE/node_modules" ]; then
  (cd "$HERE" && npm install --no-audit --no-fund >/dev/null)
fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/tms-regression.XXXXXX")"
SERVER_PID=""

free_port() {
  node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'
}

start_server() { # $1 = label
  local label="$1"
  PORT="$(free_port)"
  local db="$TMP/$label.sqlite"
  local log="$TMP/$label.server.log"
  (
    cd "$REPO"
    TMS_DB_PATH="$db" PORT="$PORT" \
      SESSION_SIGNING_KEYS='{"regkey":"regression-signing-key-0123456789abcdef"}' \
      exec npm run --silent start:node
  ) >"$log" 2>&1 &
  SERVER_PID=$!
  export TMS_BASE_URL="http://127.0.0.1:$PORT"
  for _ in $(seq 1 120); do
    if curl -s -o /dev/null "$TMS_BASE_URL/api/v1/auth/me"; then
      echo "[run-against-legacy] $label server ready at $TMS_BASE_URL (pid $SERVER_PID, log $log)"
      return 0
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "[run-against-legacy] server exited early:"; cat "$log"; return 1
    fi
    sleep 0.25
  done
  echo "[run-against-legacy] server did not become ready"; cat "$log"; return 1
}

stop_server() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    # npm spawns node as a child: kill the whole process group of the subshell's children
    pkill -P "$SERVER_PID" 2>/dev/null || true
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""
}

cleanup() { stop_server; rm -rf "$TMP"; }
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

echo "[run-against-legacy] finished in $(( $(date +%s) - START_TS ))s with exit code $STATUS"
exit $STATUS
