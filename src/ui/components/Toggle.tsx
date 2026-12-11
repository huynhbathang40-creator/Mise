import { useId } from 'react';

export interface ToggleProps {
  label: string;
  hint?: string;
  checked: boolean;
  onChange(next: boolean): void;
  /** State in words, e.g. "On" / "Off". */
  stateText: string;
}

/** A switch (`role="switch"`) whose state is also written out. */
export function Toggle({ label, hint, checked, onChange, stateText }: ToggleProps) {
  const id = useId();
  return (
    <div className="toggle">
      <div>
        <span id={`${id}-l`} className="toggle-label">
          {label}
        </span>
        {hint && (
          <span id={`${id}-h`} className="field-hint toggle-hint">
            {hint}
          </span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={hint ? `${id}-h` : undefined}
        className="btn btn-secondary toggle-btn"
        onClick={() => onChange(!checked)}
      >
        <span className="toggle-track" aria-hidden="true">
          <span className="toggle-thumb" />
        </span>
        <span>{stateText}</span>
      </button>
    </div>
  );
}
