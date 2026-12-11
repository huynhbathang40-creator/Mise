// The accessible alternative to every chart: the same aggregate rows as a real table. Category cells are buttons, so the
// cross-filter works by keyboard and screen reader too (a bar tap is not the only way to filter).
import type { TableModel } from '../../../charts/table.ts';
import type { DashT } from './strings.ts';

export function DataTable({
  id,
  caption,
  model,
  onFilter,
  t,
}: {
  id: string;
  caption: string;
  model: TableModel;
  /** Called with the row index; the panel turns it into a pick from the row's kind. */
  onFilter?: (row: number) => void;
  t: DashT;
}) {
  return (
    // A scrollable region must be reachable by keyboard (WCAG 2.1.1), so it takes focus itself.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="dash-table-wrap" role="region" aria-labelledby={`${id}-cap`} tabIndex={0}>
      <table className="dash-table">
        <caption id={`${id}-cap`}>{caption}</caption>
        <thead>
          <tr>
            {model.headers.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => {
                const filterable = !!onFilter && c === model.filterColumn && !!model.filterKinds[r];
                return c === 0 ? (
                  <th key={c} scope="row">
                    {filterable ? (
                      <FilterButton cell={cell} onFilter={() => onFilter?.(r)} t={t} />
                    ) : (
                      cell
                    )}
                  </th>
                ) : (
                  <td key={c}>
                    {filterable ? (
                      <FilterButton cell={cell} onFilter={() => onFilter?.(r)} t={t} />
                    ) : (
                      cell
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

function FilterButton({ cell, onFilter, t }: { cell: string; onFilter: () => void; t: DashT }) {
  return (
    <button
      type="button"
      className="btn btn-secondary dash-table-filter"
      aria-label={t('dash.chart.filterTo', { value: cell })}
      onClick={onFilter}
    >
      {cell}
    </button>
  );
}
