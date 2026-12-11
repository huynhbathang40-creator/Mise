// Text diff of one proposed file against its content at baseSha (computed in the browser, rendered as text).
// +/- lines are marked with symbols and words, not colour alone (docs/ux/03-screens.md §10). Owner: agent-console-engineer.
import { useMemo, useState } from 'react';
import { at } from './strings.ts';
import { lineDiff, withContext } from './diff.ts';

export interface DiffFile {
  path: string;
  action: 'create' | 'update' | 'delete';
  content: string | null;
  baseContent: string | null;
}

export function DiffView({ file, flaggedLines }: { file: DiffFile; flaggedLines: Set<number> }) {
  const [full, setFull] = useState(false);
  const lines = useMemo(() => lineDiff(file.baseContent, file.content), [file.baseContent, file.content]);
  const shown = useMemo(() => (lines === null ? null : full ? lines : withContext(lines)), [lines, full]);
  return (
    <section className="card" aria-label={file.path}>
      <h3>
        <code>{file.path}</code> <span className="badge">{file.action}</span>
      </h3>
      {file.action === 'delete' && <p>{at('agents.diff.deleted')}</p>}
      {shown === null ? (
        <>
          <p className="text-secondary">{at('agents.diff.tooBig')}</p>
          <pre className="diff">{file.content}</pre>
        </>
      ) : (
        <pre className="diff">
          {shown.map((l, i) =>
            l === null ? (
              <span key={i} className="diff-gap">
                {'⋯\n'}
              </span>
            ) : (
              <span
                key={i}
                className={`diff-${l.kind}${l.newNo !== null && flaggedLines.has(l.newNo) ? ' diff-flagged' : ''}`}
                title={l.kind === 'add' ? at('agents.diff.added') : l.kind === 'del' ? at('agents.diff.removed') : undefined}
              >
                {`${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '} ${String(l.newNo ?? l.oldNo ?? '').padStart(4)} ${l.text}${
                  l.newNo !== null && flaggedLines.has(l.newNo) ? '   ⚑' : ''
                }\n`}
              </span>
            ),
          )}
        </pre>
      )}
      {!full && lines !== null && (
        <button className="btn btn-secondary" type="button" onClick={() => setFull(true)}>
          {at('agents.diff.full')}
        </button>
      )}
    </section>
  );
}
