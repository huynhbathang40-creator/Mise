import { PagePlaceholder } from '../../ui/components/PagePlaceholder.tsx';
import { useLocale } from '../../locales/index.ts';

export default function NotFoundRoute() {
  const { t } = useLocale();
  return (
    <PagePlaceholder title={t('page.notFound.title')}>
      <p className="text-secondary">{t('page.notFound.body')}</p>
    </PagePlaceholder>
  );
}
