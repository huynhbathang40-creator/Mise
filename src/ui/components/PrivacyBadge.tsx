export interface PrivacyBadgeProps {
  label: string;
  /** Accessible name that also says it opens the "What we send" sheet. */
  openLabel: string;
  onOpen(): void;
}

export function PrivacyBadge({ label, openLabel, onOpen }: PrivacyBadgeProps) {
  return (
    <button
      type="button"
      className="badge badge-privacy privacy-badge"
      aria-label={openLabel}
      onClick={onOpen}
    >
      <span aria-hidden="true">🔒</span> {label}
    </button>
  );
}
