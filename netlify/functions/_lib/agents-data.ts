// The bundled agent index (ADR 0004). Owner: agent-console-engineer.
// Imported ONLY by the console Function entry files, so the bundler inlines `_generated/agents.json` (written by
// scripts/build-agents.ts, git-ignored, never in dist/). Route logic in _lib/ takes the index as a parameter, so tests
// never need the generated file.
import raw from '../_generated/agents.json' with { type: 'json' };
import { createAgentsIndex } from './agents.ts';
import type { AgentsIndex } from './agents.ts';

let cached: AgentsIndex | null = null;

/** Parsed once per cold start. Throws if the file is malformed (the Function answers 503). */
export function bundledAgents(): AgentsIndex {
  cached ??= createAgentsIndex(raw);
  return cached;
}
