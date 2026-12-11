// Agent Console proposal contract (ADR 0005, docs/08 AC1.3, AC1.4, AC1.6).
// Content owner: agent-console-engineer. Changes need an architect review; deny-listed from the console (ADR 0005).
// Stored in Blobs (store `proposals`, key `<id>`) and re-validated from scratch at Approve. No schema here has a
// field for datasets, attachments, rows, CSV, URLs to fetch or base64 data (AC1.6).
//
// What this file checks: shapes, caps (20 files, 200 KB), path SYNTAX, title rules. What it does not: the allow and
// deny lists, which live only in `netlify/functions/_lib/paths.ts` (ADR 0005), and screening (`_lib/screen.ts`).
import { z } from 'zod';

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
