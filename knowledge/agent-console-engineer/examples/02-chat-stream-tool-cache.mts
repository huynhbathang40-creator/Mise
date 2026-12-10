// Agent Console chat turn with the official TypeScript SDK (@anthropic-ai/sdk), per the Claude API
// reference (claude-api skill, models cached 2026-11-03): streaming + finalMessage(), a strict
// `propose_change` tool (propose only: nothing is written), and prompt caching on the frozen
// prefix (tools -> system). It runs against a LOCAL mock that speaks the SSE event sequence
// (message_start, content_block_*, message_delta, message_stop), so no key or money is used.
// Run: (cd knowledge && node_modules/.bin/tsx agent-console-engineer/examples/02-chat-stream-tool-cache.mts)
import Anthropic from '@anthropic-ai/sdk';
import { createServer } from 'node:http';
import { z } from 'zod';

// Each agent's model comes from its .claude/agents/<name>.md frontmatter (decision D5).
const MODEL_BY_ALIAS: Record<string, string> = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };

export const proposeChange: Anthropic.Tool = {
  name: 'propose_change',
  description: 'Propose edits to repository files for a human to review. Does not write anything. ' +
    'Only paths under src/, tests/, docs/ or public/locales/ are accepted.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'files'],
    properties: {
      summary: { type: 'string' },
      files: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['path', 'content'],
        properties: { path: { type: 'string' }, content: { type: 'string' } } } },
    },
  },
};
const ProposeInput = z.object({ summary: z.string().min(1), files: z.array(z.object({ path: z.string(), content: z.string() })).min(1).max(20) });

export function buildRequest(agent: { model: string; systemPrompt: string }, history: Anthropic.MessageParam[]): Anthropic.MessageStreamParams {
  return {
    model: MODEL_BY_ALIAS[agent.model] ?? agent.model,
    max_tokens: 16000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    tools: [proposeChange],                                   // deterministic order: part of the cached prefix
    system: [{ type: 'text', text: agent.systemPrompt, cache_control: { type: 'ephemeral' } }],
    messages: history,                                        // volatile part after the breakpoint
  };
}

// ---- local mock of POST /v1/messages (stream: true) ------------------------------------
function sse(events: [string, unknown][]) { return events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(''); }
let seenBody: any = null; let seenKey = '';
const server = createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
    seenBody = JSON.parse(raw);
    // Observed by running this: @anthropic-ai/sdk 1.20.0 sends apiKey as `authorization: Bearer ...`
    // (older SDKs used `x-api-key`). Log scrubbing must redact BOTH headers.
    seenKey = String(req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, ''));
    const input = JSON.stringify({ summary: 'Fix VI label', files: [{ path: 'public/locales/vi.json', content: '{"health":"Điểm sức khỏe"}' }] });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(sse([
      ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: seenBody.model, content: [], stop_reason: null, stop_sequence: null,
        usage: { input_tokens: 40, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 1800 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'I will propose ' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'one change.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'propose_change', input: {} } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: input.slice(0, 30) } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: input.slice(30) } }],
      ['content_block_stop', { type: 'content_block_stop', index: 1 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 60 } }],
      ['message_stop', { type: 'message_stop' }],
    ]));
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const port = (server.address() as any).port;

try {
  const client = new Anthropic({ apiKey: 'sk-ant-test-not-real', baseURL: `http://127.0.0.1:${port}`, maxRetries: 0 });
  const req = buildRequest({ model: 'sonnet', systemPrompt: 'You are Wren...' }, [{ role: 'user', content: 'Fix the Vietnamese health label.' }]);
  const stream = client.messages.stream(req);
  let streamed = '';
  stream.on('text', (d) => { streamed += d; });                  // what the Function forwards to the browser
  const msg = await stream.finalMessage();

  const proposals = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === 'propose_change')
    .map((b) => ProposeInput.safeParse(b.input));
  const out = {
    sentModel: seenBody.model, sentStream: seenBody.stream, sentCache: seenBody.system[0].cache_control,
    sentStrict: seenBody.tools[0].strict, keyHeader: seenKey === 'sk-ant-test-not-real',
    streamed, stopReason: msg.stop_reason, cacheRead: msg.usage.cache_read_input_tokens,
    proposalValid: proposals.length === 1 && proposals[0].success,
    proposal: proposals[0]?.success ? proposals[0].data : null,
  };
  const pass = out.sentModel === 'claude-sonnet-5-5' && out.sentStream === true && out.sentCache?.type === 'ephemeral'
    && out.sentStrict === true && out.keyHeader && out.streamed === 'I will propose one change.'
    && out.stopReason === 'tool_use' && out.cacheRead === 1800 && out.proposalValid
    && out.proposal!.files[0].content.includes('Điểm sức khỏe');
  console.log(JSON.stringify({ ...out, pass }, null, 2));
  if (!pass) process.exitCode = 1;
} finally { server.close(); }
