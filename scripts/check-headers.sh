#!/usr/bin/env bash
# Post-deploy header check (docs/07 "Checks to run against a deployed URL"; docs/08 B10). Owner: netlify-engineer.
#
#   scripts/check-headers.sh <base-url> [B|A] [https://<ref>.supabase.co]
#
# Default MODE is B (ADR 0003 path B, what netlify.toml implements). The Supabase origin may also come from
# VITE_SUPABASE_URL. MODE=A (the same-site auth rewrite) is kept from docs/07 for a later switch and is NOT exercised by
# tests/build; RPC=1 and EXACT_AUTH=0 only matter there.
# Exit 0 = every check passed. It sends no token and no cookie. Run it after each deploy, against the production URL.
set -u
set -f # no pathname expansion: routes carry ? and *
BASE="${1:?usage: check-headers.sh <base-url> [B|A] [supabase-origin]}"
BASE="${BASE%/}"
MODE="${2:-B}"
SUPA="${3:-${VITE_SUPABASE_URL:-}}"
RPC="${RPC:-0}"
FAIL=0

if [ "$MODE" = B ] && [ -z "$SUPA" ]; then
  echo "FAIL path B needs the Supabase origin (third argument or VITE_SUPABASE_URL)"
  exit 2
fi

PUBLIC="/ /index.html /clean /clean/ /dashboard /dashboard/ /kit/ /learn/ /how-it-works/ /resources/ /kit /learn /how-it-works /resources /offline.html /manifest.webmanifest /sw.js /registerSW.js /404.html"
ACCT_ROUTES="/account/callback?code=x /account/confirm?token_hash=x&type=email /account/reset?token_hash=x&type=recovery"
AGENT_ROUTES="/agents /agents/ /agents/x /agents/jobs/1 /agents.html"
if [ "$MODE" = A ]; then
  PUBLIC="$PUBLIC $ACCT_ROUTES $AGENT_ROUTES"
  ACCOUNT=""
else
  ACCOUNT="$AGENT_ROUTES /account /account/ /account/log-in /account/log-in/ /account.html $ACCT_ROUTES"
fi

fail() { echo "FAIL $*"; FAIL=1; }
hdr() { curl -s -o /dev/null -D - "$BASE$1" | tr -d '\r'; }
count() { printf '%s\n' "$1" | grep -ic "$2"; }
status() { curl -s -o /dev/null -w '%{http_code}' "${@:2}" "$BASE$1"; }

ASSET=$(curl -s "$BASE/" | grep -o '/assets/[^"]*\.js' | head -1)
[ -n "$ASSET" ] || fail "no /assets/*.js found in $BASE/ (is the site up?)"

# $1 = route, $2 = the connect-src value this route must carry
check() {
  local r="$1" want="$2" H N V d
  H=$(hdr "$r")
  V=$(printf '%s\n' "$H" | grep -i '^content-security-policy:' | head -1)
  N=$(count "$H" '^content-security-policy:')
  [ "$N" -eq 1 ] || fail "$r: $N CSP headers (need exactly 1)"
  [ "$(count "$H" '^content-security-policy-report-only:')" -eq 0 ] || fail "$r: report-only CSP present"
  case "$V" in *"connect-src $want;"*) ;; *) fail "$r: connect-src is not [$want]";; esac
  case "$V" in *,*) fail "$r: comma in the CSP (two policies joined?)";; esac
  for d in "default-src 'self'" "script-src 'self' 'wasm-unsafe-eval'" "font-src 'self'" "form-action 'self'" "frame-ancestors 'none'" "object-src 'none'" "upgrade-insecure-requests"; do
    case "$V" in *"$d"*) ;; *) fail "$r: CSP lacks $d";; esac
  done
  case "$V" in *"unsafe-eval'"*) case "$V" in *"'wasm-unsafe-eval'"*) ;; *) fail "$r: CSP has unsafe-eval";; esac;; esac
  [ "$(count "$H" '^strict-transport-security:')" -ge 1 ] || fail "$r: no HSTS"
  [ "$(count "$H" '^x-content-type-options: *nosniff')" -ge 1 ] || fail "$r: no nosniff"
  [ "$(count "$H" '^referrer-policy:')" -ge 1 ] || fail "$r: no Referrer-Policy"
  [ "$(count "$H" '^permissions-policy:')" -ge 1 ] || fail "$r: no Permissions-Policy"
}

for r in $PUBLIC $ASSET; do check "$r" "'self'"; done
for r in $ACCOUNT; do check "$r" "'self' $SUPA"; done

# Agents console: Trusted Types required (review L7), and only there
for r in /agents /agents/x /agents.html; do
  hdr "$r" | grep -i '^content-security-policy:' | grep -q "require-trusted-types-for 'script'" || fail "$r: no Trusted Types requirement"
done
hdr /clean | grep -i '^content-security-policy:' | grep -q 'trusted-types' && fail "/clean: Trusted Types must be agents-only"

# Static files with no script carry the baseline (review L2): samples, icons, the JSON 404, an unknown path
for r in /samples/sales-messy-demo.csv /icons/192.png /api-not-found.json /zzz-unknown; do
  H=$(hdr "$r")
  [ "$(count "$H" '^x-content-type-options: *nosniff')" -ge 1 ] || fail "$r: no nosniff"
  [ "$(count "$H" '^strict-transport-security:')" -ge 1 ] || fail "$r: no HSTS"
  [ "$(count "$H" '^content-security-policy:')" -le 1 ] || fail "$r: two CSP headers"
done

# Cache and content types
hdr /sw.js | grep -qi '^cache-control:.*no-cache' || fail "sw.js is cacheable"
hdr /registerSW.js | grep -qi '^cache-control:.*no-cache' || fail "registerSW.js is cacheable"
hdr /manifest.webmanifest | grep -qi '^content-type: *application/manifest+json' || fail "manifest content type"
hdr "$ASSET" | grep -qi '^cache-control:.*immutable' || fail "hashed asset is not immutable"
for r in $ACCT_ROUTES; do
  hdr "$r" | grep -qi '^cache-control:.*no-store' || fail "$r: not no-store (the link carries a one-time token)"
done

# Every /rest/* path is a real 404 (always-on guard); never proxied, never HTML
for p in /rest/v1/profiles /rest/v1/ /rest/v1/rpc/handle_new_user /rest/v1/rpc/delete_my_account /rest/anything; do
  for m in GET POST; do
    C=$(status "$p" -X "$m" -H 'content-type: application/json' -d '{}')
    [ "$C" = 404 ] || fail "$m $p: $C (expected 404 from the /rest/* guard)"
  done
done
if [ "$MODE" = A ] && [ "$RPC" = 1 ]; then
  echo "note: RPC=1 (path A account-deletion rewrite) is not implemented by this toml; /rest/v1/rpc/delete_my_account stays 404"
fi

# /auth/v1/*: path B has no proxy, so every path is a JSON 404; path A must never answer text/html (T9)
for p in /auth/v1/health /auth/v1/nope /auth/v1/settings /auth/v1/token /auth/v1/user "/auth/v1/verify?type=x"; do
  A=$(hdr "$p")
  [ "$(count "$A" '^content-type: *text/html')" -eq 0 ] || fail "$p returned HTML (T9)"
  [ "$(count "$A" '^content-security-policy:')" -le 1 ] || fail "$p: two CSP headers"
  [ "$(count "$A" '^cache-control:.*public')" -eq 0 ] || fail "$p is publicly cacheable"
  [ "$(count "$A" '^age: *[1-9]')" -eq 0 ] || fail "$p has Age > 0 (a shared-cache hit)"
  if [ "$MODE" = B ]; then
    [ "$(status "$p")" = 404 ] || fail "$p is not 404 in path B (no auth proxy exists)"
  fi
done

# /api/*: never the app shell
for p in /api/insights /api/worldbank /api/agents/list /api/agents/chat /api/agents/jobs /api/agents/proposals /api/agents/approve /api/nope; do
  CT=$(curl -s -o /dev/null -w '%{content_type}' -X POST "$BASE$p" -H 'content-type: application/json' -d '{}')
  case "$CT" in text/html*) fail "$p returned HTML ($CT)";; esac
done
[ "$(status /api/nope)" = 404 ] || fail "/api/nope is not 404"

# Path B has no SPA catch-all: an unknown path is a 404, not index.html
if [ "$MODE" = B ]; then
  [ "$(status /zzz-unknown)" = 404 ] || fail "path B: /zzz-unknown is not 404"
fi

# The three account routes and the console entry are HTML pages (not the JSON 404)
for r in /agents /account/log-in; do
  CT=$(curl -s -o /dev/null -w '%{content_type}' "$BASE$r")
  case "$CT" in text/html*) ;; *) fail "$r is not an HTML page ($CT): is account.html / agents.html in dist/?";; esac
done

# T6's two-token test needs two real tokens and is manual or in Playwright; this script never holds a token.
# A duplicated HSTS (Netlify's own plus ours) is not caught by the -ge 1 test: read the output once by eye on the first deploy [U].
if [ "$FAIL" -eq 0 ]; then echo "check-headers: all checks passed ($MODE, $BASE)"; fi
exit "$FAIL"
