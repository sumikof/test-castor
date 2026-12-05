#!/usr/bin/env bash
# Black-box security probes for the Void implementation (docs/quality/security-assessment.md).
#
#   tests/security/probe.sh                    # starts its own fresh `vite dev` (temp D1), runs, stops
#   TMS_BASE_URL=http://127.0.0.1:5173 tests/security/probe.sh   # against a running FRESH instance
#                                                                 # (POST /api/v1/setup must still be open)
#
# Each probe prints PASS / FAIL with the SEC-xx id of the finding it guards. Exit code = number of
# FAILs. Probes for open findings are expected to FAIL until those findings are fixed.
# Not part of `npm test` (needs a running server, like tests/regression).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
if [ -d /opt/node24/bin ]; then export PATH="/opt/node24/bin:$PATH"; fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/tms-security.XXXXXX")"
SERVER_PID=""
LOCAL_D1_STATE="$REPO/.void/local-d1.json"
[ -f "$LOCAL_D1_STATE" ] && cp "$LOCAL_D1_STATE" "$TMP/local-d1.json"

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -TERM -- "-$SERVER_PID" 2>/dev/null || kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -f "$TMP/local-d1.json" ]; then cp "$TMP/local-d1.json" "$LOCAL_D1_STATE"; fi
  rm -rf "$TMP"
}
trap cleanup EXIT INT TERM

if [ -z "${TMS_BASE_URL:-}" ]; then
  PORT="$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
  mkdir -p "$TMP/state"
  (
    cd "$REPO"
    VITE_HOST=127.0.0.1 VITE_PORT="$PORT" VOID_PERSIST_TO="$TMP/state" \
      SESSION_SIGNING_KEYS='{"probe":"security-probe-signing-key-0123456789abcdef"}' \
      exec setsid npx vite dev
  ) >"$TMP/server.log" 2>&1 &
  SERVER_PID=$!
  TMS_BASE_URL="http://127.0.0.1:$PORT"
  for _ in $(seq 1 240); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "$TMS_BASE_URL/api/v1/health")" = "200" ] && break
    sleep 0.25
  done
fi
B="$TMS_BASE_URL"
J='content-type: application/json'
EVIL='Origin: https://evil.example'
FAILS=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1  ($2)"; FAILS=$((FAILS + 1)); }
code() { curl -s -o "$TMP/body" -w '%{http_code}' "$@"; }

# --- fixture: setup + admin session ---------------------------------------------------------------
code -XPOST "$B/api/v1/setup" -H "$J" \
  -d '{"organization_name":"Probe","admin_email":"probe@example.test","admin_password":"Probe-Passw0rd","admin_display_name":"Probe"}' >/dev/null
c="$(code -c "$TMP/admin.jar" -XPOST "$B/api/v1/auth/login" -H "$J" -H 'cf-connecting-ip: 192.0.2.1' \
  -d '{"email":"probe@example.test","password":"Probe-Passw0rd"}')"
if [ "$c" != "200" ]; then echo "fixture login failed ($c): $(cat "$TMP/body" 2>/dev/null)"; [ -f "$TMP/server.log" ] && tail -20 "$TMP/server.log"; exit 99; fi
COOKIE="$(tail -1 "$TMP/admin.jar" | cut -f7)"

# --- CSRF -------------------------------------------------------------------------------------------
c="$(code -b "$TMP/admin.jar" -XPOST "$B/api/v1/projects" -H "$J" -H "$EVIL" -d '{"name":"csrf"}')"
[ "$c" = "403" ] && pass "OK-CSRF cross-origin cookie POST rejected" || fail "OK-CSRF cross-origin cookie POST" "got $c"

c="$(code -b "$TMP/admin.jar" -XPOST "$B/api/v1/projects" -H "$J" -H 'Origin: null' -d '{"name":"csrf"}')"
[ "$c" = "403" ] && pass "OK-CSRF Origin: null rejected" || fail "OK-CSRF Origin: null" "got $c"

c="$(code -b "$TMP/admin.jar" -XPOST "$B/api/v1/projects" -H "$J" -H "$EVIL" -H $'Authorization: Bearer\tbogus' -d '{"name":"csrf-tab"}')"
case "$c" in 2*) fail "SEC-01 Bearer<TAB> skips origin check and authenticates via cookie" "got $c" ;;
  *) pass "SEC-01 Bearer<TAB> + cookie cross-origin not accepted ($c)" ;; esac

c="$(code -b "$TMP/admin.jar" -XPOST "$B/logout?logout" -H "$EVIL" -H 'content-type: application/x-www-form-urlencoded' -d 'x=1')"
[ "$c" = "403" ] && pass "OK-CSRF cross-origin page action rejected by Void" || fail "OK-CSRF page action" "got $c"

# --- session cookie ---------------------------------------------------------------------------------
SID="$(echo "$COOKIE" | cut -d. -f2)"; SIG="$(echo "$COOKIE" | cut -d. -f3)"
for v in "probe.$SID.${SIG:0:-2}AA" "__proto__.$SID.$SIG" "nokey.$SID.$SIG" "probe.$SID.$SIG.x"; do
  c="$(code -H "Cookie: session=$v" "$B/api/v1/auth/me")"
  [ "$c" = "401" ] && pass "OK-AUTH tampered cookie rejected: ${v:0:12}…" || fail "OK-AUTH tampered cookie ${v:0:12}…" "got $c"
done
c="$(code -D "$TMP/hdr" -o /dev/null -XPOST "$B/api/v1/auth/login" -H "$J" -H 'cf-connecting-ip: 192.0.2.1' \
  -d '{"email":"probe@example.test","password":"Probe-Passw0rd"}')"
if grep -qi '^set-cookie: session=.*HttpOnly.*Secure.*SameSite=Lax' "$TMP/hdr"; then pass "OK-AUTH cookie attributes HttpOnly/Secure/SameSite=Lax"
else fail "OK-AUTH cookie attributes" "$(grep -i set-cookie "$TMP/hdr")"; fi

# --- password length --------------------------------------------------------------------------------
LONG="$(head -c 129 /dev/zero | tr '\0' a)"
c="$(code -XPOST "$B/api/v1/auth/login" -H "$J" -d "{\"email\":\"probe@example.test\",\"password\":\"$LONG\"}")"
[ "$c" = "422" ] && pass "OK-AUTH login password > 128 rejected (422)" || fail "OK-AUTH login password > 128" "got $c"

# --- rate limit -------------------------------------------------------------------------------------
BURST_PIDS=()
for i in $(seq 1 20); do
  curl -s -o /dev/null -w '%{http_code}\n' -XPOST "$B/api/v1/auth/login" -H "$J" -H 'cf-connecting-ip: 198.51.100.7' \
    -d "{\"email\":\"probe@example.test\",\"password\":\"wrong-$i\"}" >"$TMP/burst.$i" 2>/dev/null &
  BURST_PIDS+=("$!")
done
wait "${BURST_PIDS[@]}"   # not a bare `wait`: that would also wait for the dev server
EVALUATED="$(cat "$TMP"/burst.* | grep -c '^401$')"
[ "$EVALUATED" -le 5 ] && pass "SEC-02 parallel login burst limited ($EVALUATED evaluated)" \
  || fail "SEC-02 parallel login burst exceeds limit of 5" "$EVALUATED of 20 passwords evaluated"

# --- body size --------------------------------------------------------------------------------------
node -e "process.stdout.write(JSON.stringify({email:'a@b.cd',password:'x',pad:'y'.repeat(20_000_000)}))" >"$TMP/big.json"
c="$(code -XPOST "$B/api/v1/auth/login" -H "$J" --data-binary @"$TMP/big.json")"
[ "$c" = "413" ] && pass "SEC-03 20 MB unauthenticated body rejected (413)" || fail "SEC-03 20 MB unauthenticated body read and parsed" "got $c"

# --- headers ----------------------------------------------------------------------------------------
curl -s -D "$TMP/hdr" -o /dev/null -b "$TMP/admin.jar" "$B/api/v1/auth/me"
grep -qi '^x-powered-by' "$TMP/hdr" && fail "OK-HDR x-powered-by removed" "present" || pass "OK-HDR x-powered-by absent"
grep -qi '^cache-control: private, no-store' "$TMP/hdr" && pass "OK-HDR API Cache-Control private, no-store" || fail "OK-HDR API Cache-Control" "missing"
grep -qi '^x-content-type-options: nosniff' "$TMP/hdr" && pass "OK-HDR nosniff" || fail "OK-HDR nosniff" "missing"
grep -qi '^x-frame-options: DENY' "$TMP/hdr" && pass "OK-HDR X-Frame-Options DENY" || fail "OK-HDR X-Frame-Options" "missing"
grep -qi '^strict-transport-security' "$TMP/hdr" && pass "SEC-06 HSTS present" || fail "SEC-06 HSTS header" "absent (may be set at the Cloudflare zone instead)"

# --- logout invalidates server-side -----------------------------------------------------------------
code -b "$TMP/admin.jar" -XPOST "$B/api/v1/auth/logout" >/dev/null
c="$(code -H "Cookie: session=$COOKIE" "$B/api/v1/auth/me")"
[ "$c" = "401" ] && pass "OK-AUTH old cookie rejected after logout" || fail "OK-AUTH logout invalidation" "got $c"

echo "---- $FAILS failing probe(s) against $B"
exit "$FAILS"
