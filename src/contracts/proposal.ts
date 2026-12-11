// Agent Console proposal contract (ADR 0005, docs/08 AC1.3, AC1.4, AC1.6).
// Content owner: agent-console-engineer. Changes need an architect review; deny-listed from the console (ADR 0005).
// Stored in Blobs (store `proposals`, key `<id>`) and re-validated from scratch at Approve. No schema here has a
// field for datasets, attachments, rows, CSV, URLs to fetch or base64 data (AC1.6).
//
// What this file checks: shapes, caps (20 files, 200 KB), path SYNTAX, title rules. What it does not: the allow and
// deny lists, which live only in `netlify/functions/_lib/paths.ts` (ADR 0005), and screening (`_lib/screen.ts`).
import { z } from 'zod';

// The /agents CSP enforces Trusted Types; zod's JIT probe (`new Function`) would be refused there (QA F10).
z.config({ jitless: true });

export const PROPOSAL_MAX_FILES = 20;
export const PROPOSAL_MAX_BYTES = 200 * 1024;

/** UTF-8 byte length without TextEncoder (keeps contracts free of host globals). */
function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (
      c >= 0xd800 &&
      c <= 0xdbff &&
      i + 1 < s.length &&
      (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00
    ) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/**
 * Path syntax (ADR 0005 normalisation): relative, forward slashes, no `..`, no `.` segment, no empty segment,
 * no backslash, no control or NUL character, no trailing space or dot. `_lib/paths.ts` applies allow/deny after this.
 */
export const proposalPathSchema = z
  .string()
  .min(1)
  .max(300)
  .superRefine((p, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
    if (/[\u0000-\u001f\u007f]/.test(p)) bad('path has a control character');
    if (p.includes('\\')) bad('path has a backslash');
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) bad('path is absolute');
    const segs = p.split('/');
    if (segs.some((s) => s === '' || s === '.' || s === '..'))
      bad('path has an empty, "." or ".." segment');
    if (/[ .]$/.test(p)) bad('path ends in a space or a dot');
  });

/** Title: one line, 1-72 printable chars, never a model id or name (ADR 0005, team rule 8). */
export const MODEL_NAME_IN_TITLE = /claude[-\s]?[a-z0-9.]*|\b(opus|sonnet|haiku|fable|mythos)\b/i;
// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const NOT_ONE_PRINTABLE_LINE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
export const proposalTitleSchema = z
  .string()
  .min(1)
  .max(72)
  .refine((t) => !NOT_ONE_PRINTABLE_LINE.test(t), 'title must be one printable line')
  .refine((t) => t.trim() === t && t.length > 0, 'title has leading or trailing space')
  .refine((t) => !MODEL_NAME_IN_TITLE.test(t), 'title must not name a model');

export const agentNameSchema = z.string().regex(/^[a-z][a-z0-9-]{1,63}$/);
export const proposalIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}$/, 'proposal id is 22 base64url characters');
export const gitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const isoTime = z.iso.datetime({ offset: true });
const userId = z.uuid();

const changeFile = z
  .object({
    path: proposalPathSchema,
    action: z.enum(['create', 'update', 'delete']),
    content: z.string().nullable(),
  })
  .strict()
  .refine((f) => (f.action === 'delete') === (f.content === null), {
    message: 'delete has content null; create and update have content',
  });

const capFiles = <T extends { path: string; content: string | null }>(
  files: T[],
  ctx: z.RefinementCtx,
) => {
  const lower = files.map((f) => f.path.toLowerCase());
  if (new Set(lower).size !== lower.length)
    ctx.addIssue({
      code: 'custom',
      path: ['files'],
      message: 'the same path appears twice (case-insensitive)',
    });
  const total = files.reduce((n, f) => n + (f.content === null ? 0 : utf8Bytes(f.content)), 0);
  if (total > PROPOSAL_MAX_BYTES)
    ctx.addIssue({
      code: 'custom',
      path: ['files'],
      message: `proposal is ${total} bytes; the cap is ${PROPOSAL_MAX_BYTES}`,
    });
};

/** `propose_change` tool input (model output, AC1.4). Writes nothing to GitHub. */
export const proposeChangeInputSchema = z
  .object({
    title: proposalTitleSchema,
    rationale: z.string().min(1).max(4000),
    files: z.array(changeFile).min(1).max(PROPOSAL_MAX_FILES),
  })
  .strict()
  .superRefine((p, ctx) => capFiles(p.files, ctx));
export type ProposeChangeInput = z.infer<typeof proposeChangeInputSchema>;

const screeningHit = z
  .object({
    path: proposalPathSchema,
    line: z.number().int().positive(),
    rule: z.string().min(1).max(64),
  })
  .strict();

export const PROPOSAL_STATUSES = [
  'pending',
  'approving',
  'committed',
  'stale',
  'rejected',
] as const;
export const proposalStatusSchema = z.enum(PROPOSAL_STATUSES);
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;

/** The stored record (AC1.3). */
export const proposalSchema = z
  .object({
    id: proposalIdSchema,
    status: proposalStatusSchema,
    source: z
      .object({ kind: z.enum(['chat', 'job', 'revert']), id: z.string().min(1).max(64) })
      .strict(),
    agent: z.union([agentNameSchema, z.literal('owner')]),
    /** Stored for audit; never enters a commit message. Null for owner reverts. */
    modelId: z.string().min(1).max(64).nullable(),
    title: proposalTitleSchema,
    rationale: z.string().min(1).max(4000),
    baseSha: gitShaSchema,
    files: z
      .array(
        z
          .object({
            path: proposalPathSchema,
            action: z.enum(['create', 'update', 'delete']),
            content: z.string().nullable(),
            bytes: z.number().int().nonnegative(),
            sha256: sha256Hex.nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(PROPOSAL_MAX_FILES),
    screening: z
      .object({ blocked: z.array(screeningHit).max(0), flags: z.array(screeningHit).max(500) })
      .strict(),
    usage: z
      .object({
        input_tokens: z.number().int().nonnegative(),
        output_tokens: z.number().int().nonnegative(),
        cache_creation_input_tokens: z.number().int().nonnegative(),
        cache_read_input_tokens: z.number().int().nonnegative(),
      })
      .strict(),
    createdAt: isoTime,
    createdBy: userId,
    approvingSince: isoTime.optional(),
    pendingCommitSha: gitShaSchema.optional(),
    commitSha: gitShaSchema.optional(),
    committedAt: isoTime.optional(),
    approverSub: userId.optional(),
    reason: z.string().max(500).optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    capFiles(p.files, ctx);
    p.files.forEach((f, i) => {
      if ((f.action === 'delete') !== (f.content === null))
        ctx.addIssue({
          code: 'custom',
          path: ['files', i],
          message: 'delete has content null; create and update have content',
        });
      if ((f.content === null) !== (f.sha256 === null))
        ctx.addIssue({
          code: 'custom',
          path: ['files', i, 'sha256'],
          message: 'sha256 is set exactly when content is',
        });
      if (f.bytes !== (f.content === null ? 0 : utf8Bytes(f.content)))
        ctx.addIssue({
          code: 'custom',
          path: ['files', i, 'bytes'],
          message: 'bytes does not match the content',
        });
    });
    if (p.status === 'approving' && !p.approvingSince)
      ctx.addIssue({
        code: 'custom',
        path: ['approvingSince'],
        message: 'approving needs approvingSince',
      });
    if (p.status === 'committed' && (!p.commitSha || !p.committedAt || !p.approverSub))
      ctx.addIssue({
        code: 'custom',
        path: ['commitSha'],
        message: 'committed needs commitSha, committedAt and approverSub',
      });
    if (p.status !== 'committed' && (p.commitSha || p.committedAt))
      ctx.addIssue({
        code: 'custom',
        path: ['commitSha'],
        message: 'only a committed proposal has commitSha or committedAt',
      });
    if ((p.source.kind === 'revert') !== (p.agent === 'owner'))
      ctx.addIssue({
        code: 'custom',
        path: ['agent'],
        message: 'revert proposals are authored by "owner", and only they are',
      });
  });
export type Proposal = z.infer<typeof proposalSchema>;

/** `POST /api/agents/approve` body (AC1.6, cap 1 KB). */
export const approveRequestSchema = z
  .object({
    proposalId: proposalIdSchema,
    expectedBaseSha: gitShaSchema,
    acknowledgedFlags: z.boolean(),
  })
  .strict();
export type ApproveRequest = z.infer<typeof approveRequestSchema>;

/** List view (allow list: no content, no rationale). */
export const proposalSummarySchema = z
  .object({
    id: proposalIdSchema,
    status: proposalStatusSchema,
    agent: z.union([agentNameSchema, z.literal('owner')]),
    title: proposalTitleSchema,
    createdAt: isoTime,
    fileCount: z.number().int().min(1).max(PROPOSAL_MAX_FILES),
    flagCount: z.number().int().nonnegative(),
  })
  .strict();
export type ProposalSummary = z.infer<typeof proposalSummarySchema>;

// ---------------------------------------------------------------------------------------------------------------
// Console request and response shapes (AC1.6). Requests are strict (unknown keys -> 400) and have no field that can
// carry a file, dataset, attachment, rows, URL or base64 data. Responses are allow lists: a test asserts that `prompt`,
// `knowledgeText`, `runTokenHash` and conversation keys never appear.

// Response caps (architect finding 4, build contract §1 follow-up): every string and array a console response carries
// is bounded, so a corrupt record or generated file fails the server-side parse instead of shipping an unbounded body.
export const RESPONSE_TEXT_MAX = 4000;
export const AGENTS_MAX = 64;
export const PROPOSAL_LIST_MAX = 200;
export const JOB_EVENTS_PAGE = 50;
export const JOB_PROPOSALS_MAX = 200;
/** Base content of one file in the proposal view (the existing file may be larger than a proposal may be). */
export const PROPOSAL_VIEW_BASE_MAX_BYTES = 1024 * 1024;
/** All base contents of one proposal view together (Functions buffer at most 6 MB). */
export const PROPOSAL_VIEW_BASE_TOTAL_BYTES = 4 * 1024 * 1024;
const modelIdText = z.string().min(1).max(64);
const shortText = z.string().max(64);

export const sessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const jobIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const CHAT_TEXT_MAX = 8000;

/** `POST /api/agents/chat` (16 KB cap). History lives on the server; the browser sends only the new text. */
export const chatTurnRequestSchema = z
  .object({
    agent: agentNameSchema,
    sessionId: sessionIdSchema.nullable(),
    expectedTurn: z.number().int().min(0).max(10_000),
    text: z.string().min(1).max(CHAT_TEXT_MAX),
  })
  .strict();
export type ChatTurnRequest = z.infer<typeof chatTurnRequestSchema>;

/** `POST /api/agents/jobs` (16 KB cap). */
export const jobCreateRequestSchema = z
  .object({
    agent: agentNameSchema,
    task: z.string().min(1).max(CHAT_TEXT_MAX),
    sessionId: sessionIdSchema.nullable(),
  })
  .strict();
export type JobCreateRequest = z.infer<typeof jobCreateRequestSchema>;

/** Body of the internal `job-background` call (docs/08 §3.1, 1 KB cap). Nothing else is trusted from it. */
export const jobBackgroundBodySchema = z
  .object({ jobId: jobIdSchema, runToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
  .strict();

/** reject / cancel bodies (256 B cap). */
export const emptyBodySchema = z.object({}).strict();

export const knowledgeNoteSchema = z
  .object({
    path: z.string().max(300),
    bytes: z.number().int().nonnegative(),
    title: z.string().max(300).nullable(),
    retrieved: z.string().max(32).nullable(),
  })
  .strict();

/** One agent in `GET /api/agents/list`. Never the prompt (ADR 0004). */
export const agentSummarySchema = z
  .object({
    name: agentNameSchema,
    description: z.string().max(2000),
    personality: z.string().max(2000),
    modelAlias: z.string().max(32),
    modelId: z.string().max(64),
    skills: z.array(z.string().max(64)).max(64),
    promptSha: z.string().max(64),
    promptTokensEstimate: z.number().int().nonnegative(),
    knowledge: z.array(knowledgeNoteSchema).max(200),
  })
  .strict();
export type AgentSummary = z.infer<typeof agentSummarySchema>;

export const spendSchema = z
  .object({
    todayTokens: z.number().int().nonnegative().nullable(),
    todayBudget: z.number().int().positive(),
    monthTokens: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type Spend = z.infer<typeof spendSchema>;

export const listResponseSchema = z
  .object({
    agents: z.array(agentSummarySchema).max(AGENTS_MAX),
    spend: spendSchema,
    githubTokenDaysLeft: z.number().int().nullable(),
    pendingProposals: z.number().int().nonnegative(),
  })
  .strict();
export type ListResponse = z.infer<typeof listResponseSchema>;

/** Server-sent events of a chat turn (`text/event-stream`, read with fetch because EventSource cannot send a token).
 * The browser validates every event with this schema and drops the ones that fail (src/app/api/agents.ts). */
const turnNumber = z.number().int().min(0).max(10_000);
const tokenCount = z.number().int().nonnegative();
export const CHAT_DELTA_MAX = 16_000;
export const chatStreamEventSchema = z.discriminatedUnion('event', [
  z
    .object({
      event: z.literal('meta'),
      data: z
        .object({ sessionId: sessionIdSchema, turn: turnNumber, modelId: modelIdText, promptSha: shortText })
        .strict(),
    })
    .strict(),
  z
    .object({ event: z.literal('thinking'), data: z.object({ text: z.string().max(CHAT_DELTA_MAX) }).strict() })
    .strict(),
  z
    .object({ event: z.literal('text'), data: z.object({ delta: z.string().max(CHAT_DELTA_MAX) }).strict() })
    .strict(),
  z
    .object({
      event: z.literal('tool'),
      data: z.object({ name: shortText.min(1), target: z.string().max(512) }).strict(),
    })
    .strict(),
  z
    .object({
      event: z.literal('proposal'),
      data: z
        .object({
          id: proposalIdSchema,
          title: proposalTitleSchema,
          paths: z.array(proposalPathSchema).min(1).max(PROPOSAL_MAX_FILES),
          flags: z.number().int().nonnegative().max(500),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      event: z.literal('usage'),
      data: z.object({ input: tokenCount, output: tokenCount, cacheRead: tokenCount, cacheWrite: tokenCount }).strict(),
    })
    .strict(),
  z
    .object({
      event: z.literal('done'),
      data: z.object({ stopReason: shortText.min(1), turn: turnNumber }).strict(),
    })
    .strict(),
  z.object({ event: z.literal('error'), data: z.object({ code: shortText.min(1) }).strict() }).strict(),
]);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;

export const JOB_STATUSES = [
  'queued',
  'running',
  'done',
  'failed',
  'cancelled',
  'budget_exhausted',
  'cap_reached',
  'refused',
] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const jobEventSchema = z
  .object({
    n: z.number().int().nonnegative(),
    at: isoTime,
    kind: z.enum(['text', 'tool', 'proposal', 'status']),
    text: z.string().max(4000),
  })
  .strict();

/** `GET /api/agents/jobs/:id` (AC1.6): never `runTokenHash`, never the conversation. */
export const jobViewSchema = z
  .object({
    id: jobIdSchema,
    agent: agentNameSchema,
    status: jobStatusSchema,
    createdAt: isoTime,
    turns: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    proposals: z.array(proposalIdSchema).max(JOB_PROPOSALS_MAX),
    events: z.array(jobEventSchema).max(JOB_EVENTS_PAGE),
    cancelRequested: z.boolean(),
    error: z.string().max(64).nullable(),
  })
  .strict();
export type JobView = z.infer<typeof jobViewSchema>;

/** `GET /api/agents/proposals/:id`: the files with their base content at `baseSha`, for the client-side diff. */
export const proposalViewSchema = z
  .object({
    id: proposalIdSchema,
    status: proposalStatusSchema,
    agent: z.union([agentNameSchema, z.literal('owner')]),
    modelId: modelIdText.nullable(),
    title: proposalTitleSchema,
    rationale: z.string().max(RESPONSE_TEXT_MAX),
    baseSha: gitShaSchema,
    createdAt: isoTime,
    files: z
      .array(
        z
          .object({
            path: proposalPathSchema,
            action: z.enum(['create', 'update', 'delete']),
            content: z.string().max(PROPOSAL_MAX_BYTES).nullable(),
            baseContent: z.string().max(PROPOSAL_VIEW_BASE_MAX_BYTES).nullable(),
            bytes: z.number().int().nonnegative().max(PROPOSAL_MAX_BYTES),
          })
          .strict(),
      )
      .max(PROPOSAL_MAX_FILES),
    flags: z.array(screeningHit).max(500),
    /** Re-run at view time: deny-list or validation problems (Approve is disabled when non-empty). */
    problems: z.array(z.string().max(500)).max(100),
    usage: proposalSchema.shape.usage,
    commitSha: gitShaSchema.nullable(),
    reason: z.string().max(500).nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const total = v.files.reduce((n, f) => n + (f.baseContent === null ? 0 : utf8Bytes(f.baseContent)), 0);
    if (total > PROPOSAL_VIEW_BASE_TOTAL_BYTES)
      ctx.addIssue({ code: 'custom', path: ['files'], message: 'base contents exceed the view cap' });
  });
export type ProposalView = z.infer<typeof proposalViewSchema>;

/** `POST /api/agents/approve` answer. */
export const approveResponseSchema = z
  .object({
    status: z.enum(['committed']),
    commitSha: gitShaSchema,
    rollback: z.array(z.string().min(1).max(500)).max(10),
  })
  .strict();

/** `GET /api/agents/proposals` answer (newest first, at most PROPOSAL_LIST_MAX). */
export const proposalListResponseSchema = z
  .object({ proposals: z.array(proposalSummarySchema).max(PROPOSAL_LIST_MAX) })
  .strict();
