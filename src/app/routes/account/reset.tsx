import { useRef, useState } from 'react';
import { readLinkToken, setNewPassword, verifyRecoveryLink } from '../../api/auth.ts';
import { AccountLink, AccountPage, NewPasswordForm } from './parts.tsx';
import { useAccountText } from './text.ts';

// /account/reset?token_hash=…&type=recovery. The link is verified when the person taps "Save password", never on
// load (docs/11 §2.4); a verified link is not re-used on a retry. Owner: supabase-auth-engineer.
export default function ResetRoute() {
  const { a, t } = useAccountText();
  const [token] = useState(() => readLinkToken(window.location.search, 'recovery'));
  const [expired, setExpired] = useState(!token);
  const verified = useRef(false);

  const save = async (password: string) => {
    if (!verified.current) {
      if (!token) return { ok: false as const, reason: 'link-expired' as const };
      const v = await verifyRecoveryLink(token);
      if (!v.ok) return v;
      verified.current = true;
    }
    return setNewPassword(password);
  };

  return (
    <AccountPage title={t('page.account.reset.title')}>
      {expired ? (
        <div role="alert">
          <h2>{a('account.reset.expiredTitle')}</h2>
          <p>{a('account.reset.expiredBody')}</p>
          <p>
            <AccountLink to="forgot">{a('account.reset.sendNew')}</AccountLink>
          </p>
          <p>
            <AccountLink to="logIn">{a('account.reset.backToLogin')}</AccountLink>
          </p>
        </div>
      ) : (
        <>
          <p className="text-secondary">{a('account.reset.tapNote')}</p>
          <NewPasswordForm save={save} onExpired={() => setExpired(true)} />
        </>
      )}
    </AccountPage>
  );
}
