"""Check a netlify.toml against Netlify's docs (custom headers, env vars, functions config;
retrieved 2026-12-10) and Mise's decisions. Run: python3 knowledge/netlify-engineer/examples/03-check-netlify-toml.py"""
import sys, tomllib, pathlib, re

IGNORED = {"accept-ranges", "age", "allow", "alt-svc", "connection", "content-encoding", "content-length",
           "content-range", "date", "location", "server", "set-cookie", "trailer", "transfer-encoding", "upgrade"}
SECRET_HINT = re.compile(r"(KEY|TOKEN|SECRET|PASSWORD)", re.I)

def check(cfg):
    errors = []
    pub = cfg.get("build", {}).get("publish", "")
    fdir = cfg.get("functions", {}).get("directory", "")
    if fdir and pub and (fdir == pub or fdir.startswith(pub.rstrip("/") + "/")):
        errors.append("functions directory must be outside the publish directory")
    for ctx, vals in [("build", cfg.get("build", {}).get("environment", {}))] + \
            [(f"context.{k}", v.get("environment", {})) for k, v in cfg.get("context", {}).items()]:
        for k in vals:
            if SECRET_HINT.search(k):
                errors.append(f"{ctx}.environment.{k}: secrets must not be in netlify.toml")
            if k.startswith("VITE_") and SECRET_HINT.search(k):
                errors.append(f"{k}: VITE_ vars are bundled into the browser")
    if "rate_limit" in str(cfg.get("functions", {})).lower():
        errors.append("function rate limits cannot be set in netlify.toml; use config.rateLimit")
    headers = {h["for"]: {k.lower(): v for k, v in h.get("values", {}).items()} for h in cfg.get("headers", [])}
    for path, vals in headers.items():
        for k in vals:
            if k in IGNORED:
                errors.append(f"{path}: header {k} is ignored by Netlify")
    root = headers.get("/*", {})
    csp = root.get("content-security-policy", "")
    if not csp:
        errors.append("/*: missing Content-Security-Policy")
    else:
        d = dict((p.strip().split(" ", 1) + [""])[:2] for p in csp.split(";") if p.strip())
        if "'unsafe-eval'" in d.get("script-src", ""):
            errors.append("CSP: use 'wasm-unsafe-eval' for DuckDB-WASM, never 'unsafe-eval'")
        if "'wasm-unsafe-eval'" not in d.get("script-src", ""):
            errors.append("CSP: DuckDB-WASM needs 'wasm-unsafe-eval'")
        if d.get("connect-src", "").strip() != "'self'":
            errors.append("CSP: connect-src must be 'self' (browser talks only to our Functions)")
        if "frame-ancestors" not in d:
            errors.append("CSP: add frame-ancestors 'none'")
    if headers.get("/sw.js", {}).get("cache-control") != "no-cache":
        errors.append("/sw.js must be Cache-Control: no-cache so updates are found")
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
[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "default-src 'self'; script-src 'self' 'unsafe-eval'; connect-src *"
    Content-Encoding = "gzip"
""")
e1, e2 = check(good), check(bad)
want = ["functions directory must be outside the publish directory",
        "build.environment.ANTHROPIC_API_KEY: secrets must not be in netlify.toml",
        "/*: header content-encoding is ignored by Netlify",
        "CSP: use 'wasm-unsafe-eval' for DuckDB-WASM, never 'unsafe-eval'",
        "CSP: connect-src must be 'self' (browser talks only to our Functions)"]
ok = e1 == [] and all(w in e2 for w in want)
print({"good_errors": e1, "bad_errors": e2, "pass": ok})
sys.exit(0 if ok else 1)
