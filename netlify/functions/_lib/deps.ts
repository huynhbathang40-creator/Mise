// Production wiring for the console Functions (docs/08 AC1.0). Owner: agent-console-engineer.
// Built per request; stores, the GitHub client and the Anthropic client are created lazily, so a missing secret only
// fails the routes that need it (503), and nothing is read at module load.
import type { Context } from '@netlify/functions';
import { createAgentClient } from './anthropic.ts';
import type { Anthropic } from './anthropic.ts';
import { bundledAgents } from './agents-data.ts';
import type { ConsoleDeps } from './console.ts';
import { productionStores } from './console-store.ts';
import { readEnv } from './env.ts';
import { createGh } from './github.ts';
import type { Gh } from './github.ts';
import { backgroundStarter } from './routes/jobs.ts';

export function productionDeps(context?: Pick<Context, 'waitUntil'>): ConsoleDeps {
  let gh: Gh | null = null;
  let client: Anthropic | null = null;
  const starter = backgroundStarter(readEnv('URL'));
  return {
    stores: productionStores(),
    agents: bundledAgents(),
    github: () => (gh ??= createGh()),
    anthropic: () => (client ??= createAgentClient({ timeout: 55_000 })),
    now: () => new Date(),
    ...(context?.waitUntil ? { waitUntil: (p: Promise<unknown>) => context.waitUntil(p) } : {}),
    ...(starter ? { startBackground: starter } : {}),
  };
}
