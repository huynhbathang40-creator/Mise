import { DashboardView } from '../features/dashboard/DashboardView.tsx';
import { useDashboardSource } from '../features/dashboard/source.ts';
import { useDashT } from '../features/dashboard/strings.ts';

/**
 * Reads the current dataset from the dashboard source (see features/dashboard/source.ts). Until frontend-engineer provides it
 * from the app store, the route shows the "Clean a file first" state.
 */
export default function DashboardRoute() {
  const source = useDashboardSource();
  const { t } = useDashT();
  if (!source) {
    return (
      <section className="card" aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1} data-route-heading>{t('dash.empty.title')}</h1>
        <p className="text-secondary">{t('dash.empty.body')}</p>
        <a className="btn btn-primary" href="/">{t('dash.empty.cta')}</a>
      </section>
    );
  }
  return <DashboardView engine={source.engine} columns={source.columns} spec={source.spec} dataKey={source.dataKey} onSpec={source.onSpec} />;
}
