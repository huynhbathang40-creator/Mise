#!/usr/bin/env python3
# Run: python3 knowledge/meta-agent/examples/02_lint_catches_mistakes.py
"""Fixtures live in claude-fixture/, not .claude/, so Claude Code never loads the broken ones as real skills.
Prove 01_lint_team.py catches each silent mistake in fixtures/bad and passes the real repo."""
import importlib.util, pathlib, sys
here = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("lint", here / "01_lint_team.py")
lint = importlib.util.module_from_spec(spec); spec.loader.exec_module(lint)

bad = "\n".join(lint.lint(here / "fixtures/bad", "claude-fixture"))
expected = [
    "unknown field 'max_turns'",            # snake_case instead of maxTurns
    "unknown model 'sonet'",
    "has Agent but only",                    # experts must not spawn
    "skill 'missing-skill' not found",
    "cannot be preloaded",                   # disable-model-invocation
    "unknown field 'allowedTools'",          # skills use allowed-tools
    "invalid name 're:viewer'",
    "name but no description",
]
missing = [e for e in expected if e not in bad]
assert not missing, f"linter missed: {missing}\n{bad}"
real = lint.lint(here.parents[2])            # the Mise repo itself
assert real == [], "real repo has problems:\n" + "\n".join(real)
print(f"PASS: caught {len(expected)} planted mistakes; real .claude/ is clean")
