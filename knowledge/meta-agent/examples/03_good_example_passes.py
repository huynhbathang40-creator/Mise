#!/usr/bin/env python3
# Run: python3 knowledge/meta-agent/examples/03_good_example_passes.py
"""The worked 'what good looks like' agent + skill in fixtures/good pass the linter,
and the agent body has the parts every Mise agent needs."""
import importlib.util, pathlib
here = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("lint", here / "01_lint_team.py")
lint = importlib.util.module_from_spec(spec); spec.loader.exec_module(lint)
assert lint.lint(here / "fixtures/good", "claude-fixture") == []
fm, body = lint.frontmatter(here / "fixtures/good/claude-fixture/agents/csv-reviewer.md")
for part in ("## Before you answer", "knowledge/csv-reviewer/", "## Your job", "## Rules", "Handoff"):
    assert part in body, part
assert "Use when" in fm["description"]
print("PASS: good agent and skill lint clean and contain every required section")
