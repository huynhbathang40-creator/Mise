export type Band = 'green' | 'amber' | 'red';

export interface ScoreRingProps {
  score: number;
  band: Band;
  /** The band in words (never colour alone). */
  bandLabel: string;
  /** `role="img"` text, e.g. "Health score 86.1 of 100, needs a little prep". */
  label: string;
  valueText: string;
}

const ICON: Record<Band, string> = { green: '✓', amber: '!', red: '✕' };
const R = 52;
const C = 2 * Math.PI * R;

export function ScoreRing({ score, band, bandLabel, label, valueText }: ScoreRingProps) {
  const filled = (Math.max(0, Math.min(100, score)) / 100) * C;
  return (
    <div className="score-ring" data-band={band} style={{ '--score': score } as React.CSSProperties} role="img" aria-label={label}>
      <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <circle className="score-ring-track" cx="60" cy="60" r={R} />
        <circle
          className={`score-ring-fill score-ring-${band}`}
          cx="60"
          cy="60"
          r={R}
          strokeDasharray={`${filled} ${C - filled}`}
          transform="rotate(-90 60 60)"
        />
      </svg>
      <span className="score-ring-value" aria-hidden="true">
        {valueText}
      </span>
      <span className={`badge badge-${band} score-ring-band`} aria-hidden="true">
        <span>{ICON[band]}</span> {bandLabel}
      </span>
    </div>
  );
}
