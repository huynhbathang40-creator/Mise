// The only place that imports the Anthropic SDK (build contract §2; checked by scripts/check-boundaries.mjs).
// Owner: netlify-engineer. Rules (D15, docs/07, docs/08 §5.10):
//  - Every client gets an explicit `apiKey` from one of two named keys, so a missing key fails instead of the SDK
//    silently using ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / a profile and skipping a budget counter.
//  - `authToken: null` and a fixed `baseURL` keep ANTHROPIC_AUTH_TOKEN and ANTHROPIC_BASE_URL out of the picture.
//  - ANTHROPIC_INSIGHTS_KEY is for `insights` only; ANTHROPIC_AGENT_KEY for `agents-chat` and `job-background` only.
import Anthropic from '@anthropic-ai/sdk';
import { requireEnv } from './env.ts';

export const INSIGHTS_KEY_NAME = 'ANTHROPIC_INSIGHTS_KEY';
export const AGENT_KEY_NAME = 'ANTHROPIC_AGENT_KEY';
export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com';

/** API model ids (docs/05, docs/08 §1). `scripts/build-agents.ts` holds the same alias map; a test keeps them equal. */
export const MODEL_IDS = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
} as const;
export type ModelAlias = keyof typeof MODEL_IDS;

export interface ClientOptions {
  /** Tests only: a local mock server. Production code never passes it. */
  baseURL?: string;
  /** Default 0: the caller owns retries so a retry never double-counts a reservation. */
  maxRetries?: number;
  /** Milliseconds; default 50 s, under the 60 s Function limit. */
  timeout?: number;
}

function build(keyName: typeof INSIGHTS_KEY_NAME | typeof AGENT_KEY_NAME, opts: ClientOptions): Anthropic {
  return new Anthropic({
    apiKey: requireEnv(keyName),
    authToken: null,
    baseURL: opts.baseURL ?? ANTHROPIC_BASE_URL,
    maxRetries: opts.maxRetries ?? 0,
    timeout: opts.timeout ?? 50_000,
  });
}

/** Client for `/api/insights` (key #1). Throws `MissingEnvError` when ANTHROPIC_INSIGHTS_KEY is unset. */
export function createInsightsClient(opts: ClientOptions = {}): Anthropic {
  return build(INSIGHTS_KEY_NAME, opts);
}

/** Client for `agents-chat` and `job-background` (key #2). Throws `MissingEnvError` when ANTHROPIC_AGENT_KEY is unset. */
export function createAgentClient(opts: ClientOptions = {}): Anthropic {
  return build(AGENT_KEY_NAME, opts);
}

export type { Anthropic };
