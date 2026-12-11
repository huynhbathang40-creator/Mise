import { PagePlaceholder } from '../../ui/components/PagePlaceholder.tsx';
import { useLocale } from '../../locales/index.ts';

export default function HomeRoute() {
  const { t } = useLocale();
  return (
    <PagePlaceholder title={t('page.home.title')}>
      <p className="text-secondary">{t('page.soon')}</p>
    </PagePlaceholder>
  );
}
