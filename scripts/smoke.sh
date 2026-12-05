#!/usr/bin/env bash
# Post-deploy smoke test (docs/deployment.md §5, C3-02). Needs no admin and no secrets, so it also
# passes right after the very first deploy, before SESSION_SIGNING_KEYS / SETUP_TOKEN are set.
#
#   scripts/smoke.sh https://tms.example.com
#
# Checks: GET /api/v1/health is 200 {"status":"ok"} (retried for up to ~60 s while the new version
# propagates), the production security headers on it (nosniff, X-Frame-Options, HSTS, CSP) and that
# a cross-origin unauthenticated POST /api/v1/auth/login is refused with 403 (Origin check, ADR-0006),
# and that a same-origin login with an unknown address is 401 (password hashing works, ADR-0013).
# Exit code = number of failed checks. Prints no response bodies beyond the health JSON.
set -uo pipefail

B="${1:?usage: $0 <base-url>}"
B="${B%/}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/tms-smoke.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
FAILS=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1  ($2)"; FAILS=$((FAILS + 1)); }

status=""
for _ in $(seq 1 12); do
  status="$(curl -s -o "$TMP/health" -D "$TMP/hdr" -w '%{http_code}' --max-time 10 "$B/api/v1/health" || true)"
  [ "$status" = "200" ] && break
  sleep 5
done
if [ "$status" = "200" ] && grep -q '"status":"ok"' "$TMP/health"; then
  pass "health 200 $(cat "$TMP/health")"
else
  fail "health" "got ${status:-no response}"
fi

for h in 'x-content-type-options: nosniff' 'x-frame-options: DENY' \
  'strict-transport-security: max-age=31536000; includeSubDomains' 'content-security-policy: '; do
  grep -qi "^$h" "$TMP/hdr" && pass "header ${h%%:*}" || fail "header ${h%%:*}" "missing or different"
done

status="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST "$B/api/v1/auth/login" \
  -H 'content-type: application/json' -H 'origin: https://evil.example' -d '{}' || true)"
[ "$status" = "403" ] && pass "cross-origin login refused (403)" || fail "cross-origin login" "got ${status:-no response}, expected 403"

# A same-origin login with an unknown address runs the password-hash path (one PBKDF2 derivation)
# and must be an ordinary 401: a 500 here means the runtime refuses the configured PBKDF2 settings
# (ADR-0013). Writes nothing; counts as one failed attempt for the rate limiter.
status="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST "$B/api/v1/auth/login" \
  -H 'content-type: application/json' -H "origin: $B" \
  -d '{"email":"smoke-unknown@example.invalid","password":"smoke-not-a-password"}' || true)"
[ "$status" = "401" ] && pass "unknown-user login is 401 (password hashing works)" \
  || fail "unknown-user login" "got ${status:-no response}, expected 401"

echo "---- $FAILS failing smoke check(s) against $B"
exit "$FAILS"
