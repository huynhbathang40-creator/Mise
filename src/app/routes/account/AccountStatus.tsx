import { ACCOUNT_PATHS, isAuthConfigured, useAccount } from '../../api/auth.ts';
import { useAccountText } from './text.ts';

/**
 * Small account status for the header or the Settings sheet (UX S1/S10 entry row). Display only: it reads the
 * stored session from localStorage and loads no supabase-js, so data pages stay at connect-src 'self' (ADR 0003).
 * Renders nothing when accounts are not configured. Never shows a role.
 */
export function AccountStatus() {
  const { a } = useAccountText();
  const account = useAccount();
  if (!isAuthConfigured()) return null;
  return (
    <p className="account-status text-footnote">
      <a
        href={ACCOUNT_PATHS.logIn}
        aria-label={`${a('account.entry.row')}: ${account ? account.email : a('account.entry.signedOut')}`}
      >
        {account ? account.email : a('account.entry.signedOut')}
      </a>
    </p>
  );
}
