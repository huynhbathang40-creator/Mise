// Type fallback for the git-ignored, build-time `_generated/agents.json` (ADR 0004), so `tsc` passes on a fresh clone
// before `scripts/build-agents.ts` has run. The value is validated with zod in _lib/agents.ts.
declare module '*/_generated/agents.json' {
  const value: unknown;
  export default value;
}
