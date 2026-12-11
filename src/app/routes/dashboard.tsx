import { PagePlaceholder } from '../../ui/components/PagePlaceholder.tsx';
import { useLocale } from '../../locales/index.ts';

export default function DashboardRoute() {
  const { t } = useLocale();
  return (
    <PagePlaceholder title={t('page.dashboard.title')}>
      <p className="text-secondary">{t('page.soon')}</p>
    </PagePlaceholder>
  );
}
