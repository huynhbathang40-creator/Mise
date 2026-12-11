export interface DataTableProps {
  caption: string;
  columns: readonly string[];
  rows: readonly (readonly (string | number | boolean | null)[])[];
  /** `"row:col"` keys of cells that changed; they get a mark and the word. */
  changed?: ReadonlySet<string>;
  changedLabel?: string;
}

/** A scrollable, keyboard-focusable region (the only place that scrolls sideways). The first column stays in view. */
export function DataTable({ caption, columns, rows, changed, changedLabel }: DataTableProps) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be keyboard focusable (WCAG 2.1.1)
    <div className="data-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className="data-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={`${i}:${c}`} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => {
                const mark = changed?.has(`${r}:${c}`);
                return c === 0 ? (
                  <th key={c} scope="row">
                    {cell === null ? '' : String(cell)}
                  </th>
                ) : (
                  <td key={c} className={mark ? 'is-changed' : undefined}>
                    {cell === null ? <span className="cell-null">∅</span> : String(cell)}
                    {mark && (
                      <span className="changed-mark">
                        <span aria-hidden="true"> ✎</span>
                        <span className="visually-hidden"> {changedLabel}</span>
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
