---
name: task-decomposition
description: "Plan Mise work: break goals into tasks per expert agent, find what can run in parallel, track dependencies and report status."
when_to_use: "Use when planning a feature, a phase or a release, or when routing work across the Mise agent team."
user-invocable: false
---

# Task decomposition and parallel routing

## Steps
1. Restate the goal and the acceptance criteria (what the owner will see or test).
2. Check `docs/decisions.md` and the matching research doc (01-10). List constraints.
3. Split into tasks that each have **one owner agent** (see the roster table in
   `docs/expert-roster.md`) and a clear output (file, test, doc section).
4. Build a dependency graph. Typical order:
   design contracts (architect, Wren, Sable) → engines (data-profiling, bi, insight) and shell
   (frontend) in parallel → integration (frontend, dataviz) → QA + security review → Netlify deploy.
5. **Launch every task whose inputs are ready in parallel** (one Agent call per expert in the same
   turn). Sequence only true dependencies.
6. Give each agent a self-contained brief: goal, inputs (paths), constraints, output, done-criteria,
   and "end with a Handoff block".
7. Collect handoffs, update the plan, route the "Next" items, repeat.

## Status report to the owner (short)
| Task | Agent | State | Evidence |
|---|---|---|---|
Then: blockers, decisions needed, what ships next. Plain language, no internal jargon.

## Phase leads (from the roster)
Design: Architect, Wren, Sable · Data engine: Data-Profiling · Dashboard: Data-Viz ·
Starter Kit: BI Expert · Insights: Insight Writer · Shell/PWA: Frontend + PWA ·
Agent Console: Agent-Console Engineer · Accounts and auth: Supabase Auth Engineer · Quality: QA · Deploy: Netlify Engineer ·
Gates: Security & Privacy reviews anything touching data flow, Functions, secrets or the console.
