#!/bin/sh
# Container entrypoint of the local development stack (compose.yaml).
# 1. Reinstalls dependencies when the node_modules volume no longer matches package-lock.json.
# 2. Starts the Void dev server (it applies db/migrations to the local D1 state on start).
# 3. Unless SEED_DEV_DATA=0: once /api/v1/health answers, runs the idempotent db/seed/dev.sql.
set -eu

if ! cmp -s package-lock.json node_modules/.package-lock.json.installed 2>/dev/null; then
  echo "[dev-start] installing dependencies (package-lock.json changed)"
  npm ci --no-audit --no-fund
  cp package-lock.json node_modules/.package-lock.json.installed
fi

if [ "${SEED_DEV_DATA:-1}" != "0" ]; then
  (
    until node -e "fetch('http://127.0.0.1:5173/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; do
      sleep 1
    done
    if npx void db execute --file db/seed/dev.sql >/dev/null; then
      echo "[dev-start] dev seed applied (admin@example.com / dev-admin-password)"
    else
      echo "[dev-start] dev seed FAILED" >&2
    fi
  ) &
fi

exec npx vite dev
