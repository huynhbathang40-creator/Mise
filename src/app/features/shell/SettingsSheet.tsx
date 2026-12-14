// Settings (docs/ux/03): language, AI switch (the What-we-send panel holds it), account status, install help, and
// "Delete all local data".
import { useEffect, useState } from 'react';
import { LOCALES, useLocale } from '../../../locales/index.ts';
import { Sheet } from '../../../ui/components/Sheet.tsx';
import { SegmentedControl } from '../../../ui/components/SegmentedControl.tsx';
import { AccountStatus } from '../../routes/account/AccountStatus.tsx';
import { useActions } from '../../store/store.tsx';

export function SettingsSheet({ onClose, onOpenSend }: { onClose(): void; onOpenSend(): void }) {
  const { t, locale, setLocale } = useLocale();
  const actions = useActions();
  const [confirm, setConfirm] = useState(false);
  const [used, setUsed] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void navigator.storage
      ?.estimate?.()
      .then((e) => {
        if (live && typeof e.usage === 'number')
          setUsed(
            new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
              maximumFractionDigits: 1,
            }).format(e.usage / (1024 * 1024)),
          );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [locale]);

  return (
    <Sheet title={t('settings.title')} closeLabel={t('settings.close')} onClose={onClose}>
      <section className="stack" aria-labelledby="set-lang">
        <h3 id="set-lang">{t('settings.language')}</h3>
        <SegmentedControl
          label={t('lang.label')}
          value={locale}
          onChange={setLocale}
          options={LOCALES.map((code) => ({
            value: code,
            label: t(code === 'en' ? 'lang.en.full' : 'lang.vi.full'),
          }))}
        />
      </section>
      <section className="stack" aria-labelledby="set-ai">
        <h3 id="set-ai">{t('settings.ai')}</h3>
        <button type="button" className="btn btn-secondary" onClick={onOpenSend}>
          {t('send.sheet.title')}
        </button>
      </section>
      <section className="stack" aria-labelledby="set-acc">
        <h3 id="set-acc">{t('settings.account')}</h3>
        <p className="text-secondary">{t('settings.account.hint')}</p>
        <AccountStatus variant="row" />
      </section>
      <section className="stack" aria-labelledby="set-data">
        <h3 id="set-data">{t('settings.data')}</h3>
        <p className="text-secondary">{t('settings.delete.hint')}</p>
        {used && <p className="text-footnote">{t('settings.storage', { size: used })}</p>}
        {confirm ? (
          <div className="row">
            <span>{t('settings.delete.confirm')}</span>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                void actions.deleteAll();
                onClose();
              }}
            >
              {t('settings.delete.yes')}
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-danger" onClick={() => setConfirm(true)}>
            {t('settings.delete')}
          </button>
        )}
      </section>
    </Sheet>
  );
}
