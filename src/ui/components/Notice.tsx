import type { ReactNode } from 'react';

export interface NoticeProps {
  children: ReactNode;
  actionLabel?: string;
  onAction?(): void;
  dismissLabel: string;
  onDismiss(): void;
}

/** A persistent message (no timeout) with an optional Undo, in a polite live region. */
export function Notice({ children, actionLabel, onAction, dismissLabel, onDismiss }: NoticeProps) {
  return (
    <div className="notice glass-card" role="status" aria-live="polite">
      <p>{children}</p>
      <div className="notice-actions">
        {actionLabel && onAction && (
          <button type="button" className="btn btn-secondary" onClick={onAction}>
            {actionLabel}
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={onDismiss}>
          {dismissLabel}
        </button>
      </div>
    </div>
  );
}
