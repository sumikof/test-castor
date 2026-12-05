#!/usr/bin/env bash
# Black-box security probes for the Void implementation (docs/quality/security-assessment.md).
#
#   tests/security/probe.sh                    # starts its own fresh `vite dev` (temp D1), runs, stops
#   TMS_BASE_URL=http://127.0.0.1:5173 TMS_SETUP_TOKEN=<its SETUP_TOKEN> tests/security/probe.sh
#                                         # against a running FRESH instance (not set up yet)
#
# Each probe prints PASS / FAIL with the SEC-xx id of the finding it guards. Exit code = number of
# FAILs. All findings probed here are fixed (docs/quality/security-assessment.md "Remediation"), so
# every line should PASS. When the script starts its own server it also builds the app and checks the
# production-only headers (HSTS, CSP) on a `vite preview` (this writes .cloudflare/, gitignored).
# Not part of `npm test` (needs a running server, like tests/regression).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
if [ -d /opt/node24/bin ]; then export PATH="/opt/node24/bin:$PATH"; fi

# Initial-setup secret of the instance under test (SETUP_TOKEN, ADR-0012).
TMS_SETUP_TOKEN="${TMS_SETUP_TOKEN:-security-probe-setup-token-0123456789abcdef}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/tms-security.XXXXXX")"
SERVER_PID=""
LOCAL_D1_STATE="$REPO/.void/local-d1.json"
[ -f "$LOCAL_D1_STATE" ] && cp "$LOCAL_D1_STATE" "$TMP/local-d1.json"

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill -TERM -- "-$SERVER_PID" 2>/dev/null || kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -f "$TMP/local-d1.json" ]; then cp "$TMP/local-d1.json" "$LOCAL_D1_STATE"; else rm -f "$LOCAL_D1_STATE"; fi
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
      SETUP_TOKEN="$TMS_SETUP_TOKEN" \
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
# Body-size checks only: retry a 500 up to 3 times. The worker answers 413 before reading the whole
# upload; the local Node->workerd proxy (Miniflare dispatchFetch / undici) then sometimes fails the
# fetch with EPIPE and the dev server turns that into a 500 with no app log (cycle-2 evaluation A.2:
# reproduced with a 3-line worker outside the app). Not a server bug, so it is not fixed in the
# middleware (draining the body would undo SEC-03). Any other status fails at once, and the check
# still requires a 413 in the end. Retries are reported on stderr.
body_code() {
  local c attempt
  for attempt in 0 1 2 3; do
    c="$(code "$@")"
    [ "$c" = "500" ] || break
    [ "$attempt" -lt 3 ] && echo "note: body-size check got 500 (dev-proxy EPIPE), retry $((attempt + 1))/3" >&2
  done
  echo "$c"
}

# --- initial setup secret (C3-01 / SEC-10) + fixture: setup + admin session --------------------------
SETUP_JSON='{"organization_name":"Probe","admin_email":"probe@example.test","admin_password":"Probe-Passw0rd","admin_display_name":"Probe"}'
c="$(code -XPOST "$B/api/v1/setup" -H "$J" -d "$SETUP_JSON")"
[ "$c" = "403" ] && grep -q '"code":"FORBIDDEN"' "$TMP/body" && pass "SEC-10 setup without X-Setup-Token refused (403 FORBIDDEN)" \
  || fail "SEC-10 setup without X-Setup-Token" "got $c: $(head -c 200 "$TMP/body")"
c="$(code -XPOST "$B/api/v1/setup" -H "$J" -H "X-Setup-Token: ${TMS_SETUP_TOKEN}x" -d "$SETUP_JSON")"
[ "$c" = "403" ] && pass "SEC-10 setup with a wrong X-Setup-Token refused (403)" || fail "SEC-10 setup with a wrong token" "got $c"
c="$(code -XPOST "$B/setup?setup" -H "Origin: $B" -H 'content-type: application/x-www-form-urlencoded' \
  --data-urlencode "setup_token=${TMS_SETUP_TOKEN}x" --data-urlencode 'organization_name=Probe' \
  --data-urlencode 'admin_email=page-probe@example.test' --data-urlencode 'admin_password=Probe-Passw0rd' \
  --data-urlencode 'admin_password_confirm=Probe-Passw0rd' --data-urlencode 'admin_display_name=Probe')"
c2="$(curl -s -o /dev/null -w '%{redirect_url}' "$B/")"
[ "$c" = "200" ] && [ "${c2%/setup}" != "$c2" ] && pass "SEC-10 setup page with a wrong token re-renders (200) and sets nothing up" \
  || fail "SEC-10 setup page with a wrong token" "action $c, then / → $c2"
code -XPOST "$B/api/v1/setup" -H "$J" -H "X-Setup-Token: $TMS_SETUP_TOKEN" -d "$SETUP_JSON" >/dev/null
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

c="$(code -b "$TMP/admin.jar" -XPOST "$B/api/v1/projects" -H "$J" -H $'Authorization: Bearer\tbogus' -d '{"name":"same-origin-tab"}')"
[ "$c" = "401" ] && pass "SEC-01 malformed bearer + cookie (same origin) → 401, no cookie fallback" \
  || fail "SEC-01 malformed bearer + cookie (same origin)" "got $c, expected 401"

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
for i in $(seq 1 40); do
  curl -s -o /dev/null -w '%{http_code}\n' -XPOST "$B/api/v1/auth/login" -H "$J" -H 'cf-connecting-ip: 198.51.100.7' \
    -d "{\"email\":\"probe@example.test\",\"password\":\"wrong-$i\"}" >"$TMP/burst.$i" 2>/dev/null &
  BURST_PIDS+=("$!")
done
wait "${BURST_PIDS[@]}"   # not a bare `wait`: that would also wait for the dev server
EVALUATED="$(cat "$TMP"/burst.* | grep -c '^401$')"
[ "$EVALUATED" -le 5 ] && pass "SEC-02 parallel login burst limited ($EVALUATED of 40 evaluated)" \
  || fail "SEC-02 parallel login burst exceeds limit of 5" "$EVALUATED of 40 passwords evaluated"

# per-account ceiling across addresses: 20 failures from 5 addresses, then a 6th address is refused
for ip in 1 2 3 4 5; do
  for i in 1 2 3 4; do
    curl -s -o /dev/null -XPOST "$B/api/v1/auth/login" -H "$J" -H "cf-connecting-ip: 203.0.113.$ip" \
      -d "{\"email\":\"rotation@example.test\",\"password\":\"wrong-$ip-$i\"}"
  done
done
c="$(code -XPOST "$B/api/v1/auth/login" -H "$J" -H 'cf-connecting-ip: 203.0.113.99' \
  -d '{"email":"rotation@example.test","password":"wrong-new-ip"}')"
[ "$c" = "429" ] && pass "SEC-04 per-account ceiling: 21st failure from a new address → 429" \
  || fail "SEC-04 per-account ceiling" "got $c, expected 429"

# --- body size --------------------------------------------------------------------------------------
node -e "process.stdout.write(JSON.stringify({email:'a@b.cd',password:'x',pad:'y'.repeat(20_000_000)}))" >"$TMP/big.json"
c="$(body_code -XPOST "$B/api/v1/auth/login" -H "$J" --data-binary @"$TMP/big.json")"
[ "$c" = "413" ] && pass "SEC-03 20 MB unauthenticated body rejected (413)" || fail "SEC-03 20 MB unauthenticated body read and parsed" "got $c"
c="$(body_code -XPOST "$B/api/v1/auth/login" -H "$J" -H 'Transfer-Encoding: chunked' --data-binary @"$TMP/big.json")"
[ "$c" = "413" ] && pass "SEC-03 20 MB chunked body (no Content-Length) rejected (413)" || fail "SEC-03 chunked body" "got $c"
grep -q '"code":"VALIDATION_FAILED"' "$TMP/body" && pass "SEC-03 413 uses the error envelope" || fail "SEC-03 413 envelope" "$(head -c 200 "$TMP/body")"
node -e "process.stdout.write('email=a%40b.cd&password=x&pad=' + 'y'.repeat(2 * 1024 * 1024))" >"$TMP/big.form"
c="$(body_code -XPOST "$B/login?login" -H "Origin: $B" -H 'content-type: application/x-www-form-urlencoded' \
  -H 'Transfer-Encoding: chunked' --data-binary @"$TMP/big.form")"
[ "$c" = "413" ] && pass "C1-12 2 MiB chunked page-action body (no Content-Length) rejected (413)" \
  || fail "C1-12 chunked page-action body read and parsed" "got $c"

# --- input bounds -------------------------------------------------------------------------------------
c="$(code -b "$TMP/admin.jar" -XPATCH "$B/api/v1/auth/password" -H "$J" \
  -d "{\"current_password\":\"$LONG\",\"new_password\":\"Never-Applied-1\"}")"
[ "$c" = "422" ] && pass "SEC-05 current_password > 128 rejected (422)" || fail "SEC-05 current_password > 128" "got $c"
code -b "$TMP/admin.jar" -XPOST "$B/api/v1/projects" -H "$J" -d '{"name":"probe-bounds"}' >/dev/null
PID="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).id ?? "")' "$TMP/body" 2>/dev/null)"
LONG_ID="$(head -c 65 /dev/zero | tr '\0' i)"
c="$(code -b "$TMP/admin.jar" -XPOST "$B/api/v1/projects/$PID/testcases/bulk" -H "$J" \
  -d "{\"ids\":[\"$LONG_ID\"],\"action\":\"approve\"}")"
[ "$c" = "422" ] && pass "SEC-05 bulk id > 64 chars rejected (422, not echoed)" || fail "SEC-05 bulk id length" "got $c (pid=$PID)"

# --- headers ----------------------------------------------------------------------------------------
curl -s -D "$TMP/hdr" -o /dev/null -b "$TMP/admin.jar" "$B/api/v1/auth/me"
grep -qi '^x-powered-by' "$TMP/hdr" && fail "OK-HDR x-powered-by removed" "present" || pass "OK-HDR x-powered-by absent"
grep -qi '^cache-control: private, no-store' "$TMP/hdr" && pass "OK-HDR API Cache-Control private, no-store" || fail "OK-HDR API Cache-Control" "missing"
grep -qi '^x-content-type-options: nosniff' "$TMP/hdr" && pass "OK-HDR nosniff" || fail "OK-HDR nosniff" "missing"
grep -qi '^x-frame-options: DENY' "$TMP/hdr" && pass "OK-HDR X-Frame-Options DENY" || fail "OK-HDR X-Frame-Options" "missing"
HSTS_VALUE='strict-transport-security: max-age=31536000; includeSubDomains'
if grep -qi '^content-security-policy' "$TMP/hdr"; then
  # Production build: HSTS must be there.
  grep -qi "^$HSTS_VALUE" "$TMP/hdr" && pass "SEC-06 HSTS present" || fail "SEC-06 HSTS header" "absent"
else
  # Dev server: CSP and HSTS are production-only (middleware/01.security.ts); checked on a production
  # build below when this script started its own server.
  grep -qi '^strict-transport-security' "$TMP/hdr" && fail "SEC-06 HSTS on the dev server" "present (prod-only)" \
    || pass "SEC-06 dev server sends no HSTS (prod-only header)"
fi

# --- logout invalidates server-side -----------------------------------------------------------------
code -b "$TMP/admin.jar" -XPOST "$B/api/v1/auth/logout" >/dev/null
c="$(code -H "Cookie: session=$COOKIE" "$B/api/v1/auth/me")"
[ "$c" = "401" ] && pass "OK-AUTH old cookie rejected after logout" || fail "OK-AUTH logout invalidation" "got $c"

# --- production headers (SEC-06): build + `vite preview`, own server only ------------------------
# The preview has no migrated D1, so only headers are checked (health needs no database; a page
# answers 500 there, and the security middleware still wraps it).
if [ -n "$SERVER_PID" ]; then
  kill -TERM -- "-$SERVER_PID" 2>/dev/null || kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  SERVER_PID=""
  if (cd "$REPO" && npx vite build) >"$TMP/build.log" 2>&1; then
    mkdir -p "$TMP/preview-state"
    (
      cd "$REPO"
      VOID_PERSIST_TO="$TMP/preview-state" \
        SESSION_SIGNING_KEYS='{"probe":"security-probe-signing-key-0123456789abcdef"}' \
        exec setsid npx vite preview --host 127.0.0.1 --port "$PORT" --strictPort
    ) >"$TMP/preview.log" 2>&1 &
    SERVER_PID=$!
    for _ in $(seq 1 240); do
      [ "$(curl -s -o /dev/null -w '%{http_code}' "$B/api/v1/health")" = "200" ] && break
      sleep 0.25
    done
    for path in /api/v1/health /login; do
      curl -s -D "$TMP/hdr" -o /dev/null "$B$path"
      if grep -qi '^content-security-policy' "$TMP/hdr" && grep -qi "^$HSTS_VALUE" "$TMP/hdr"; then
        pass "SEC-06 production build sends HSTS + CSP ($path)"
      else
        fail "SEC-06 production build HSTS ($path)" "$(grep -i 'strict-transport' "$TMP/hdr" || echo absent)"
      fi
    done
  else
    fail "SEC-06 production build" "vite build failed: $(tail -3 "$TMP/build.log")"
  fi
fi

echo "---- $FAILS failing probe(s) against $B"
exit "$FAILS"
