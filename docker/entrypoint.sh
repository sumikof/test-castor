#!/bin/sh
# Entrypoint of the local development image (Dockerfile, ADR-0011). Starts as root only to pick the
# user, then runs the command as the owner of the bind-mounted source (/app = the host checkout),
# so the dev server can write next to the sources (Void writes .void-wrangler.jsonc there) on any
# host: uid 1000, a CI runner (uid 1001), a root-owned checkout. Host files are never chowned; only
# the named volumes (container-only state) are handed to that user when it differs.
set -eu

if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

owner="$(stat -c '%u:%g' /app)"
uid="${owner%%:*}"
for dir in /app/node_modules /app/.void /state; do
  if [ "$(stat -c '%u:%g' "$dir")" != "$owner" ]; then
    chown -R "$owner" "$dir"
  fi
done

if [ "$uid" = "0" ]; then
  export HOME=/root
else
  export HOME=/state/home
  mkdir -p "$HOME"
  chown "$owner" "$HOME"
fi
exec setpriv --reuid="$uid" --regid="${owner#*:}" --clear-groups "$@"
