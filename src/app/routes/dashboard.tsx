import { useMemo } from 'react';
import { buildDashboardSpec } from '../../charts/autopick.ts';
import { EmptyState } from '../../ui/components/EmptyState.tsx';
import { PrivacyBadge } from '../../ui/components/PrivacyBadge.tsx';
import { useLocale } from '../../locales/index.ts';
import { DashboardView } from '../features/dashboard/DashboardView.tsx';
import {
  DashboardSourceContext,
  useDashboardSource,
  type DashboardSource,
} from '../features/dashboard/source.ts';
import { useDashT } from '../features/dashboard/strings.ts';
import { InsightsPanel } from '../features/insights/InsightsPanel.tsx';
import { useShell } from '../features/shell/ShellContext.tsx';
import { engine } from '../engine-client.ts';
import { useActions, useSession } from '../store/store.tsx';

/**
 * Provides the dashboard source from the session store (cleaned columns, the spec saved in the recipe, a key that changes
 * with the data) and mounts the dashboard, the insights and the sticky Starter Kit button (docs/ux/03 section 4).
 */
export default function DashboardRoute() {
  const s = useSession();
  const actions = useActions();
  const source = useMemo<DashboardSource | null>(
    () =>
      s.stage === 'cleaned' && s.cleanProfile && s.recipe
        ? {
            engine,
            columns: s.cleanProfile.columns,
            spec: s.recipe.dashboard ?? null,
            dataKey: s.dataKey,
            onSpec: actions.setDashboardSpec,
          }
        : null,
    [s.stage, s.cleanProfile, s.recipe, s.dataKey, actions],
  );
  return (
    <DashboardSourceContext value={source}>
      <DashboardScreen />
    </DashboardSourceContext>
  );
}

function DashboardScreen() {
  const source = useDashboardSource();
  const { t: dt } = useDashT();
  const { t } = useLocale();
  const shell = useShell();
  const spec = useMemo(
    () => (source ? (source.spec ?? buildDashboardSpec(source.columns)) : null),
    [source],
  );
  if (!source || !spec)
    return (
      <EmptyState title={dt('dash.empty.title')} body={dt('dash.empty.body')}>
        <shell.Link to="/" className="btn btn-primary">
          {dt('dash.empty.cta')}
        </shell.Link>
      </EmptyState>
    );
  return (
    <div className="stack">
      <div className="row">
        <PrivacyBadge
          label={t('badge.privacy')}
          openLabel={t('badge.privacy.open')}
          onOpen={shell.openSend}
        />
        <button type="button" className="btn btn-secondary" onClick={shell.openRecipe}>
          {t('dashboard.cta.recipe')}
        </button>
      </div>
      <DashboardView
        engine={source.engine}
        columns={source.columns}
        spec={source.spec}
        dataKey={source.dataKey}
        onSpec={source.onSpec}
      />
      <InsightsPanel
        engine={engine}
        spec={spec}
        columns={source.columns}
        dataKey={source.dataKey}
      />
      <div className="sticky-cta">
        <shell.Link to="/kit" className="btn btn-primary">
          {t('dashboard.cta.kit')}
        </shell.Link>
      </div>
    </div>
  );
}
