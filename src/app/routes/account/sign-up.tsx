import { PagePlaceholder } from '../../../ui/components/PagePlaceholder.tsx';
import { useLocale } from '../../../locales/index.ts';

// STUB (wave 0). Owner: supabase-auth-engineer.
export default function SignUpRoute() {
  const { t } = useLocale();
  return (
    <PagePlaceholder title={t('page.account.signUp.title')}>
      <p className="text-secondary">{t('page.soon')}</p>
    </PagePlaceholder>
  );
}
