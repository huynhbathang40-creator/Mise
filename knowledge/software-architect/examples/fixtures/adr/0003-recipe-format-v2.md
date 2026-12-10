# 0003: Cleaning Recipe steps carry column ids, not names (mise_recipe: 2)

Status: accepted
Date: 2026-12-10

## Context
ADR 0002 keyed steps by column name; renamed columns next month broke replay.

## Decision
We will key steps by a stable column id plus the original name, and migrate version 1 recipes on load.

## Consequences
Replay survives renames. The migration code must stay until no version 1 recipe is in use.

## Alternatives considered
Asking users to rename columns back was rejected as error-prone.
