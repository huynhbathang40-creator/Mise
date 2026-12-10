# 0002: Cleaning Recipe stored as versioned JSON (mise_recipe: 1)

Status: superseded by 0003
Date: 2026-12-10

## Context
Recipes must replay next month and export to Power Query M.

## Decision
We will store recipes as JSON with `mise_recipe: 1` and a list of typed steps.

## Consequences
Old recipes need a migration when the format changes.

## Alternatives considered
Storing raw SQL was rejected because it cannot be translated to M reliably.
