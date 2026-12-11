"""Check a netlify.toml against Netlify's docs (custom headers, redirects, env vars, functions config;
retrieved 2026-12-10) and Mise's decisions (D2, D15, D17, D19; docs/07 "netlify.toml", VS1/VS2; docs/08 §5.4, §5.9).
Run: python3 knowledge/netlify-engineer/examples/03-check-netlify-toml.py

Rule groups (updated 2026-12-11, task MA3):
  A. functions directory: set, exactly netlify/functions, outside publish
  B. secrets: none in [build.environment] / [context.*.environment]; never VITE_ + secret-like name
  C. headers: ignored header names; CSP content; sw.js no-cache
  D. ONE CSP PER ROUTE: every route below matches exactly one [[headers]] rule that sets
     Content-Security-Policy (two matching rules = two CSP headers, the browser enforces both)
  E. /rest/* GUARD (VS2): `/rest/*` -> local path, status 404, force, always present, before the SPA fallback;
     any other /rest/ rule is an exact path (no *, no :splat); proxies go only to <ref>.supabase.co with to-path == from
     (only the wide /auth/v1/* fallback may use :splat)
  F. DEPLOY PREVIEWS OFF (D2): no [context.deploy-preview] / [context.branch-deploy] / [context."<branch>"] config.
     The real switch is the Netlify UI (docs/07 owner step 2); netlify.toml cannot turn previews off, so the
     checker only refuses config that assumes they run.
"""
import sys, tomllib, pathlib, re

IGNORED = {"accept-ranges", "age", "allow", "alt-svc", "connection", "content-encoding", "content-length",
           "content-range", "date", "location", "server", "set-cookie", "trailer", "transfer-encoding", "upgrade"}
SECRET_HINT = re.compile(r"(KEY|TOKEN|SECRET|PASSWORD)", re.I)
PUBLIC_VITE = {"VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"}       # the only public build values (D17)
FUNCTIONS_DIR = "netlify/functions"
# Every route that serves a page or asset (decisions.md "Routes", ADR 0003, SA1 account routes).
ROUTES = ["/", "/clean", "/dashboard", "/kit", "/learn", "/agents", "/agents/jobs/1",
          "/account/callback", "/account/confirm", "/account/reset", "/assets/index-abc.js", "/sw.js",
          "/manifest.webmanifest", "/zzz-unknown"]
SUPABASE_HOST = re.compile(r"^https://(<PROJECT-REF>|[a-z0-9]{20})\.supabase\.co(/.*)$")

def matches(pattern, path):
    """Netlify `for`/`from` matching, conservative: '/x/*' also matches '/x' (docs/08 §5.9: a /* rule plus an
    /agents/* rule both match /agents); ':name' matches one segment."""
    if pattern.endswith("/*"):
        base = pattern[:-2]
        return path == base or path == base + "/" or path.startswith(base + "/") or base == ""
    rx = "^" + re.sub(r":[A-Za-z]+", "[^/]+", re.escape(pattern).replace(r"\:", ":")) + "/?$"
    return re.match(rx, path) is not None

def check(cfg):
    errors = []
    build = cfg.get("build", {})
    pub = build.get("publish", "")
    fdir = cfg.get("functions", {}).get("directory", "")
    # A. functions directory
    if not fdir:
        errors.append(f"[functions] directory must be set to {FUNCTIONS_DIR}")
    elif fdir.rstrip("/") != FUNCTIONS_DIR:
        errors.append(f"functions directory must be {FUNCTIONS_DIR} (deny-listed path, agent-safety), not {fdir}")
    if fdir and pub and (fdir == pub or fdir.startswith(pub.rstrip("/") + "/")):
        errors.append("functions directory must be outside the publish directory")
    # B. secrets
    contexts = cfg.get("context", {})
    for ctx, vals in [("build", build.get("environment", {}))] + \
            [(f"context.{k}", v.get("environment", {})) for k, v in contexts.items()]:
        for k in vals:
            if k in PUBLIC_VITE:
                continue
            if SECRET_HINT.search(k):
                errors.append(f"{ctx}.environment.{k}: secrets must not be in netlify.toml")
            if k.startswith("VITE_") and SECRET_HINT.search(k):
                errors.append(f"{k}: VITE_ vars are bundled into the browser")
    if "rate_limit" in str(cfg.get("functions", {})).lower():
        errors.append("function rate limits cannot be set in netlify.toml; use config.rateLimit")
    # F. deploy previews / branch deploys off
    for k in contexts:
        if k != "production":
            errors.append(f"[context.{k}]: Deploy Previews and branch deploys are off (D2); only production is built")
    # C. headers
    rules = [(h["for"], {k.lower(): v for k, v in h.get("values", {}).items()}) for h in cfg.get("headers", [])]
    for path, vals in rules:
        for k in vals:
            if k in IGNORED:
                errors.append(f"{path}: header {k} is ignored by Netlify")
    csp_rules = [(p, v["content-security-policy"]) for p, v in rules if "content-security-policy" in v]
    for p, csp in csp_rules:
        d = dict((part.strip().split(" ", 1) + [""])[:2] for part in csp.split(";") if part.strip())
        if "'unsafe-eval'" in d.get("script-src", ""):
            errors.append(f"{p}: CSP: use 'wasm-unsafe-eval' for DuckDB-WASM, never 'unsafe-eval'")
        if "'wasm-unsafe-eval'" not in d.get("script-src", ""):
            errors.append(f"{p}: CSP: DuckDB-WASM needs 'wasm-unsafe-eval'")
        if d.get("connect-src", "").strip() != "'self'":
            errors.append(f"{p}: CSP: connect-src must be 'self' (path A: browser talks only to our origin)")
        if "frame-ancestors" not in d:
            errors.append(f"{p}: CSP: add frame-ancestors 'none'")
    # D. exactly one CSP per route
    for route in ROUTES:
        hits = [p for p, _ in csp_rules if matches(p, route)]
        if len(hits) != 1:
            errors.append(f"{route}: matched by {len(hits)} CSP rules {hits}; need exactly one")
    if dict(rules).get("/sw.js", {}).get("cache-control") != "no-cache":
        errors.append("/sw.js must be Cache-Control: no-cache so updates are found")
    # E. redirects: /rest/* guard and proxy shape
    reds = cfg.get("redirects", [])
    def is_guard(r):
        return r.get("from") == "/rest/*" and r.get("status") == 404 and str(r.get("to", "")).startswith("/") \
            and r.get("force") is True
    guard = next((i for i, r in enumerate(reds) if is_guard(r)), None)
    if guard is None:
        errors.append("missing the always-on /rest/* guard: from=/rest/*, to=<local>, status=404, force=true (VS2)")
    spa = next((i for i, r in enumerate(reds) if r.get("from") == "/*"), None)
    if guard is not None and spa is not None and guard > spa:
        errors.append("/rest/* guard must come before the SPA fallback /* (first match wins)")
    for i, r in enumerate(reds):
        frm, to = str(r.get("from", "")), str(r.get("to", ""))
        if "/rest/" in frm and not is_guard(r):
            if "*" in frm or ":splat" in to:
                errors.append(f"redirect {frm}: /rest/ rules must be exact (no *, no :splat); only the 404 guard may use *")
            if guard is not None and i > guard:
                errors.append(f"redirect {frm}: exact /rest/ rule must come before the /rest/* guard")
        if to.startswith("http"):
            m = SUPABASE_HOST.match(to)
            if not m:
                errors.append(f"redirect {frm} -> {to}: proxies may only target https://<ref>.supabase.co")
                continue
            wide = frm == "/auth/v1/*" and m.group(2) == "/auth/v1/:splat"
            if not wide and m.group(2) != frm:
                errors.append(f"redirect {frm} -> {to}: proxied path must equal from (no rewriting, no :splat)")
            if r.get("status") != 200 or r.get("force") is not True:
                errors.append(f"redirect {frm}: proxy must be status 200 with force = true")
            if spa is not None and i > spa:
                errors.append(f"redirect {frm}: proxy rule must come before the SPA fallback")
    return errors

here = pathlib.Path(__file__).parent
good = tomllib.loads((here / "03-netlify.toml").read_text())
bad = tomllib.loads("""
[build]
  publish = "dist"
  [build.environment]
    ANTHROPIC_API_KEY = "sk-ant-oops"
[functions]
  directory = "dist/functions"
[context.deploy-preview]
  command = "npm run build"
[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
[[redirects]]
  from = "/rest/v1/*"
  to = "https://<PROJECT-REF>.supabase.co/rest/v1/:splat"
  status = 200
  force = true
[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self' 'unsafe-eval'; connect-src *"
    Content-Encoding = "gzip"
[[headers]]
  for = "/agents/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'"
""")
e1, e2 = check(good), check(bad)
want = ["functions directory must be netlify/functions",
        "functions directory must be outside the publish directory",
        "build.environment.ANTHROPIC_API_KEY: secrets must not be in netlify.toml",
        "[context.deploy-preview]: Deploy Previews and branch deploys are off (D2)",
        "/*: header content-encoding is ignored by Netlify",
        "/*: CSP: use 'wasm-unsafe-eval' for DuckDB-WASM, never 'unsafe-eval'",
        "/*: CSP: connect-src must be 'self'",
        "/agents: matched by 2 CSP rules",                      # /* and /agents/* overlap
        "/agents/jobs/1: matched by 2 CSP rules",
        "missing the always-on /rest/* guard",
        "redirect /rest/v1/*: /rest/ rules must be exact",
        "proxied path must equal from",
        "redirect /rest/v1/*: proxy rule must come before the SPA fallback"]
missed = [w for w in want if not any(w in e for e in e2)]
# the guard placed after the SPA fallback is caught on its own
late = tomllib.loads((here / "03-netlify.toml").read_text())
late["redirects"] = [r for r in late["redirects"] if r["from"] != "/rest/*"] + \
    [{"from": "/rest/*", "to": "/api-not-found", "status": 404, "force": True}]
e3 = check(late)
ok = e1 == [] and not missed and any("must come before the SPA fallback /*" in e for e in e3)
print({"good_errors": e1, "bad_errors": e2, "missed": missed, "late_guard_errors": e3, "pass": ok})
sys.exit(0 if ok else 1)
