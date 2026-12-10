#!/usr/bin/env python3
"""Lint Claude Code subagents and skills against the rules in ../docs (code.claude.com, 2026-12-10).

Usage: python3 knowledge/meta-agent/examples/01_lint_team.py .      # exit 1 on any error
Checks the things Claude Code fails on SILENTLY (unknown fields, missing skills, >32 skills,
non-preloadable skills, YAML errors) plus Mise's own rule: only the orchestrator may spawn.
"""
import pathlib, re, sys, yaml

AGENT_FIELDS = {"name", "description", "tools", "disallowedTools", "model", "permissionMode",
    "maxTurns", "autoCompactWindow", "skills", "mcpServers", "hooks", "memory", "background",
    "omitClaudeMd", "effort", "isolation", "color", "initialPrompt", "experimental"}
SKILL_FIELDS = {"name", "description", "when_to_use", "argument-hint", "arguments",
    "disable-model-invocation", "user-invocable", "allowed-tools", "disallowed-tools", "model",
    "effort", "context", "agent", "background", "hooks", "paths", "shell", "metadata", "license",
    "compatibility"}
MODELS = {"sonnet", "opus", "haiku", "fable", "inherit"}
COLORS = {"red", "blue", "green", "yellow", "purple", "orange", "pink", "cyan"}
MEMORY = {"user", "project", "local"}
SPAWNERS = {"orchestrator"}          # Mise rule: experts hand off through the orchestrator

def frontmatter(path):
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---\n"):
        return None, "opening --- is not the first line (file treated as having no frontmatter)"
    end = text.find("\n---", 4)
    if end < 0:
        return None, "no closing ---"
    try:
        data = yaml.safe_load(text[4:end]) or {}
    except yaml.YAMLError as e:
        return None, f"YAML does not parse: {str(e).splitlines()[0]}"
    if not isinstance(data, dict):
        return None, "frontmatter is not a mapping"
    return data, text[end + 4:].strip()

def as_list(v):
    if v is None: return []
    if isinstance(v, str): return [s.strip() for s in v.split(",") if s.strip()]
    return list(v)

def lint(root, claude_dir=".claude"):
    root = pathlib.Path(root)
    errors, skills = [], {}
    for sk in sorted((root / claude_dir / "skills").glob("*/SKILL.md")):
        where = sk.relative_to(root)
        fm, body = frontmatter(sk)
        if fm is None:
            errors.append(f"{where}: {body}"); continue
        for k in fm.keys() - SKILL_FIELDS:
            errors.append(f"{where}: unknown field '{k}' (ignored silently by Claude Code)")
        name = fm.get("name", sk.parent.name)
        if re.search(r"[<>\x00-\x1f​]", str(name)):
            errors.append(f"{where}: name has a forbidden character")
        if not fm.get("description"):
            errors.append(f"{where}: no description (Claude can't tell when to use it)")
        listing = len(str(fm.get("description", ""))) + len(str(fm.get("when_to_use", "")))
        if listing > 1536:
            errors.append(f"{where}: description + when_to_use = {listing} chars > 1536 (truncated)")
        if not body:
            errors.append(f"{where}: empty body")
        skills[sk.parent.name] = fm
    used = set()
    for ag in sorted((root / claude_dir / "agents").glob("*.md")):
        where = ag.relative_to(root)
        fm, body = frontmatter(ag)
        if fm is None:
            errors.append(f"{where}: {body}"); continue
        for k in fm.keys() - AGENT_FIELDS:
            errors.append(f"{where}: unknown field '{k}' (ignored silently; fields are camelCase)")
        name = fm.get("name")
        if not name:
            errors.append(f"{where}: no name (Claude Code treats it as documentation)"); continue
        if str(name).startswith("-") or ":" in str(name) or len(str(name)) > 256:
            errors.append(f"{where}: invalid name '{name}'")
        if not fm.get("description"):
            errors.append(f"{where}: name but no description (skipped by Claude Code)")
        m = fm.get("model")
        if m and m not in MODELS and not str(m).startswith("claude-"):
            errors.append(f"{where}: unknown model '{m}'")
        if fm.get("color") and fm["color"] not in COLORS:
            errors.append(f"{where}: unknown color '{fm['color']}'")
        if fm.get("memory") and fm["memory"] not in MEMORY:
            errors.append(f"{where}: unknown memory scope '{fm['memory']}'")
        tools = as_list(fm.get("tools"))
        if any(t == "Agent" or t.startswith("Agent(") for t in tools) and name not in SPAWNERS:
            errors.append(f"{where}: has Agent but only {sorted(SPAWNERS)} may spawn (handoff rule)")
        sk_list = as_list(fm.get("skills"))
        if len(set(sk_list)) > 32:
            errors.append(f"{where}: {len(set(sk_list))} skills; only the first 32 are preloaded")
        for s in sk_list:
            used.add(s)
            if s not in skills:
                errors.append(f"{where}: skill '{s}' not found (skipped with only a debug warning)")
            elif str(skills[s].get("disable-model-invocation", "")).lower() in {"true", "yes", "on", "1"}:
                errors.append(f"{where}: skill '{s}' has disable-model-invocation and cannot be preloaded")
        if not body:
            errors.append(f"{where}: empty body = empty system prompt")
    for s in sorted(skills.keys() - used):
        errors.append(f"{claude_dir}/skills/{s}: not preloaded by any agent (orphan)")
    return errors

if __name__ == "__main__":
    errs = lint(sys.argv[1] if len(sys.argv) > 1 else ".")
    print("\n".join(errs) if errs else "OK: no problems")
    sys.exit(1 if errs else 0)
