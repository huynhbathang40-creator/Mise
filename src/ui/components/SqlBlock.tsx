import { useState } from 'react';

export interface SqlBlockProps {
  code: string;
  copyLabel: string;
  copiedLabel: string;
  hint?: string;
}

/** Code shown in a labelled, focusable box with a copy button. Code is data, so it carries `lang="en"`-neutral `translate=no`. */
export function SqlBlock({ code, copyLabel, copiedLabel, hint }: SqlBlockProps) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="sql-block">
      {hint && <p className="field-hint">{hint}</p>}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable code must be keyboard focusable (WCAG 2.1.1) */}
      <pre tabIndex={0} translate="no">
        <code>{code}</code>
      </pre>
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(code)
            .then(() => setCopied(true))
            .catch(() => setCopied(false));
        }}
      >
        {copied ? copiedLabel : copyLabel}
      </button>
      <span role="status" className="visually-hidden">
        {copied ? copiedLabel : ''}
      </span>
    </div>
  );
}
