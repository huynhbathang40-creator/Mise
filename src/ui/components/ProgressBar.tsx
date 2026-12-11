export interface ProgressBarProps {
  /** The named step ("Reading your file"), announced politely. */
  label: string;
  done?: number;
  total?: number | null;
  cancelLabel?: string;
  onCancel?(): void;
}

/** Determinate when `total` is known, otherwise indeterminate with a named step. */
export function ProgressBar({
  label,
  done = 0,
  total = null,
  cancelLabel,
  onCancel,
}: ProgressBarProps) {
  const known = total !== null && total > 0;
  return (
    <div className="progress">
      <p role="status" aria-live="polite" className="progress-label">
        {label}
      </p>
      <progress
        aria-label={label}
        max={known ? total : undefined}
        value={known ? Math.min(done, total) : undefined}
      />
      {onCancel && cancelLabel && (
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {cancelLabel}
        </button>
      )}
    </div>
  );
}
