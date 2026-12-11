import type { FilterState } from '../../../contracts/dashboard.ts';
import { chipsOf, removeChip, setDateRange } from './filters.ts';
import type { Chip } from './filters.ts';
import type { DashT } from './strings.ts';

export function chipLabel(chip: Chip, t: DashT): string {
  if (chip.kind === 'category') {
    const { pick } = chip;
    const value =
      pick.kind === 'blank'
        ? t('dash.label.blank')
        : pick.kind === 'other'
          ? t('dash.label.other')
          : pick.value;
    return t('dash.filter.chip.category', { column: chip.column, value });
  }
  if (chip.from && chip.to) return t('dash.filter.chip.date', { from: chip.from, to: chip.to });
  return chip.from
    ? t('dash.filter.chip.dateFrom', { from: chip.from })
    : t('dash.filter.chip.dateTo', { to: chip.to ?? '' });
}

export function FilterBar({
  filters,
  hasDate,
  onChange,
  t,
}: {
  filters: FilterState;
  hasDate: boolean;
  onChange: (f: FilterState) => void;
  t: DashT;
}) {
  const chips = chipsOf(filters);
  return (
    <section className="dash-filters" aria-labelledby="dash-filters-h">
      <h2 id="dash-filters-h" className="dash-h2">
        {t('dash.filter.region')}
      </h2>
      {hasDate && (
        <div className="dash-daterange" role="group" aria-label={t('dash.filter.date')}>
          <label>
            <span>{t('dash.filter.from')}</span>
            <input
              type="date"
              value={filters.date_from ?? ''}
              max={filters.date_to ?? undefined}
              onChange={(e) =>
                onChange(setDateRange(filters, e.target.value || null, filters.date_to))
              }
            />
          </label>
          <label>
            <span>{t('dash.filter.to')}</span>
            <input
              type="date"
              value={filters.date_to ?? ''}
              min={filters.date_from ?? undefined}
              onChange={(e) =>
                onChange(setDateRange(filters, filters.date_from, e.target.value || null))
              }
            />
          </label>
        </div>
      )}
      {chips.length > 0 ? (
        <ul className="dash-chips" aria-label={t('dash.filter.active')}>
          {chips.map((c, i) => {
            const label = chipLabel(c, t);
            return (
              <li key={i}>
                <button
                  type="button"
                  className="btn btn-secondary dash-chip"
                  aria-label={t('dash.filter.remove', { label })}
                  onClick={() => onChange(removeChip(filters, c))}
                >
                  <span>{label}</span>
                  <span aria-hidden="true"> {'×'}</span>
                </button>
              </li>
            );
          })}
          {chips.length > 1 && (
            <li>
              <button
                type="button"
                className="btn btn-secondary dash-chip"
                onClick={() => onChange({ date_from: null, date_to: null, categories: [] })}
              >
                {t('dash.filter.clear')}
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="dash-hint">{t('dash.filter.none')}</p>
      )}
    </section>
  );
}
