import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MODEL_IDS, createAgentClient, createInsightsClient } from '../../../netlify/functions/_lib/anthropic.ts';
import { MissingEnvError } from '../../../netlify/functions/_lib/env.ts';
import { MODEL_IDS as BUILD_MODEL_IDS } from '../../../scripts/build-agents.ts';

const NEVER_SET = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE', 'ANTHROPIC_BASE_URL'];
const TOUCHED = ['ANTHROPIC_INSIGHTS_KEY', 'ANTHROPIC_AGENT_KEY', ...NEVER_SET];
const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const n of TOUCHED) saved[n] = process.env[n];
});
afterEach(() => {
  for (const n of TOUCHED) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
});

let server: Server;
let baseURL = '';
let seen: IncomingHttpHeaders[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(req.headers);
    req.resume();
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('Anthropic clients', () => {
  it('fails with a name-only error when the key is missing, even if the SDK default variable is set', () => {
    delete process.env.ANTHROPIC_INSIGHTS_KEY;
    delete process.env.ANTHROPIC_AGENT_KEY;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-wrong-path';
    expect(() => createInsightsClient()).toThrow(MissingEnvError);
    expect(() => createAgentClient()).toThrow(MissingEnvError);
    try {
      createAgentClient();
    } catch (e) {
      expect((e as MissingEnvError).envName).toBe('ANTHROPIC_AGENT_KEY');
      expect((e as Error).message).not.toContain('wrong-path');
    }
  });

  it('uses only its own key, and ignores the SDK default variables', async () => {
    process.env.ANTHROPIC_INSIGHTS_KEY = 'insights-key-AAA';
    process.env.ANTHROPIC_AGENT_KEY = 'agent-key-BBB';
    process.env.ANTHROPIC_API_KEY = 'wrong-api-key-CCC';
    process.env.ANTHROPIC_AUTH_TOKEN = 'wrong-auth-token-DDD';
    process.env.ANTHROPIC_PROFILE = 'some-profile';
    process.env.ANTHROPIC_BASE_URL = 'http://evil.invalid';
    const insights = createInsightsClient({ baseURL });
    const agent = createAgentClient({ baseURL });
    expect(insights.apiKey).toBe('insights-key-AAA');
    expect(agent.apiKey).toBe('agent-key-BBB');
    expect(insights.authToken).toBeNull();

    seen = [];
    await insights.messages.create({ model: MODEL_IDS.haiku, max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] });
    await agent.messages.create({ model: MODEL_IDS.sonnet, max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] });
    expect(seen).toHaveLength(2);
    const wire = (h: IncomingHttpHeaders) => JSON.stringify(h);
    expect(wire(seen[0] as IncomingHttpHeaders)).toContain('insights-key-AAA');
    expect(wire(seen[1] as IncomingHttpHeaders)).toContain('agent-key-BBB');
    for (const h of seen) for (const bad of ['wrong-api-key-CCC', 'wrong-auth-token-DDD']) expect(wire(h)).not.toContain(bad);
  });

  it('points at api.anthropic.com unless a test passes a baseURL (ANTHROPIC_BASE_URL is ignored)', () => {
    process.env.ANTHROPIC_INSIGHTS_KEY = 'k';
    process.env.ANTHROPIC_BASE_URL = 'http://evil.invalid';
    expect(createInsightsClient().baseURL).toBe('https://api.anthropic.com');
  });

  it('keeps the alias map equal to the one in scripts/build-agents.ts', () => {
    expect({ ...MODEL_IDS }).toEqual({ haiku: BUILD_MODEL_IDS.haiku, sonnet: BUILD_MODEL_IDS.sonnet, opus: BUILD_MODEL_IDS.opus });
    expect(BUILD_MODEL_IDS.inherit).toBe(MODEL_IDS.sonnet);
  });
});
