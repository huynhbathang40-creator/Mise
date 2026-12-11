// "What we send" (docs/ux/03 global patterns): opened from the privacy badge. Shows the exact text that would be sent when AI
// is on, built from the same facts and payload builder the insights use, and posts nothing itself.
import { useEffect, useState } from 'react';
import { buildInsightPayload, sha256Hex } from '../../../insights/payload/index.ts';
import { selectFacts } from '../../../insights/select.ts';
import { useLocale } from '../../../locales/index.ts';
import { Sheet } from '../../../ui/components/Sheet.tsx';
import { buildDashboardSpec } from '../../../charts/autopick.ts';
import { engine } from '../../engine-client.ts';
import { getAlias, useAiOn, useAlias } from '../insights/aiSetting.ts';
import { WhatWeSend } from '../insights/WhatWeSend.tsx';
import type { SendView } from '../insights/useInsights.ts';
import { useSession } from '../../store/store.tsx';

export function WhatWeSendSheet({ onClose }: { onClose(): void }) {
  const { t } = useLocale();
  const s = useSession();
  const ai = useAiOn();
  const alias = useAlias();
  const [send, setSend] = useState<{ key: string; view: SendView | null } | null>(null);
  const columns = s.cleanProfile?.columns;
  const spec = s.recipe?.dashboard;
  const key = `${s.dataKey}|${ai}|${alias}|${spec ? 1 : 0}`;

  useEffect(() => {
    if (!ai || !columns || s.stage !== 'cleaned') return;
    let live = true;
    void (async () => {
      try {
        const useSpec = spec ?? buildDashboardSpec(columns);
        const { facts } = await engine.insightFacts({ spec: useSpec });
        const built = buildInsightPayload(selectFacts(facts), columns, { alias: getAlias() });
        const sha = built.ok ? await sha256Hex(built.body) : null;
        if (live) setSend({ key, view: { built, sha } });
      } catch {
        if (live) setSend({ key, view: null });
      }
    })();
    return () => {
      live = false;
    };
  }, [ai, columns, spec, s.stage, key]);

  const view = send && send.key === key ? send.view : null;
  return (
    <Sheet title={t('send.sheet.title')} closeLabel={t('send.sheet.close')} onClose={onClose}>
      <ul className="stack">
        <li>{t('send.sheet.stays')}</li>
        <li>{t('send.sheet.sent')}</li>
        <li>{t('send.sheet.never')}</li>
      </ul>
      {s.stage !== 'cleaned' && <p className="text-secondary">{t('send.sheet.noData')}</p>}
      <WhatWeSend ai={ai} alias={alias} send={view} />
    </Sheet>
  );
}
