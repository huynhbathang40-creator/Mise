import { useId, useRef, useState } from 'react';

export interface DropZoneProps {
  hint: string;
  cta: string;
  or: string;
  inputLabel: string;
  disabled?: boolean;
  onFile(file: File): void;
}

/** Drag-and-drop with a visible button as the keyboard and touch alternative (WCAG 2.5.7). */
export function DropZone({ hint, cta, or, inputLabel, disabled, onFile }: DropZoneProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const id = useId();
  return (
    <div
      className={`drop-zone card${over ? ' is-over is-dragover' : ''}`}
      data-dragover={over ? 'true' : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file && !disabled) onFile(file);
      }}
    >
      <p id={`${id}-hint`} className="drop-zone-hint">
        {hint}
      </p>
      <p className="text-secondary text-footnote" aria-hidden="true">
        {or}
      </p>
      <input
        ref={input}
        id={id}
        type="file"
        className="visually-hidden"
        accept=".csv,.tsv,.txt,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        aria-label={inputLabel}
        tabIndex={-1}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
      <button
        type="button"
        className="btn btn-primary"
        aria-describedby={`${id}-hint`}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {cta}
      </button>
    </div>
  );
}
