import { ACCOUNT_PATHS, isAuthConfigured, useAccount } from '../../api/auth.ts';
import { useAccountText } from './text.ts';

/**
 * Account entry for the header or the Settings sheet (UX S1/S10 entry row): a round avatar with the email's first
 * letter when signed in (the email shows on hover and to screen readers), a person icon when signed out. Display
 * only: it reads the stored session from localStorage and loads no supabase-js, so data pages stay at
 * connect-src 'self' (ADR 0003). Renders nothing when accounts are not configured. Never shows a role.
 */
export function AccountStatus({ variant = 'avatar' }: { variant?: 'avatar' | 'row' }) {
  const { a } = useAccountText();
  const account = useAccount();
  if (!isAuthConfigured()) return null;
  const label = account ? account.email : a('account.entry.signedOut');
  const initial = account?.email.trim().charAt(0).toUpperCase() ?? '';
  if (variant === 'row') {
    return (
      <p className="account-status text-footnote">
        <a href={ACCOUNT_PATHS.logIn} aria-label={`${a('account.entry.row')}: ${label}`}>
          {label}
        </a>
      </p>
    );
  }
  return (
    <p className="account-status text-footnote">
      <a
        href={ACCOUNT_PATHS.logIn}
        className={account ? 'avatar avatar-in' : 'avatar avatar-out'}
        title={label}
        aria-label={`${a('account.entry.row')}: ${label}`}
      >
        {account ? (
          <span aria-hidden="true">{initial}</span>
        ) : (
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
            <circle cx="12" cy="8.5" r="4" fill="currentColor" />
            <path d="M4 20.5c.9-4 4.2-6.3 8-6.3s7.1 2.3 8 6.3" fill="currentColor" />
          </svg>
        )}
        <span className="visually-hidden">{label}</span>
      </a>
    </p>
  );
}
