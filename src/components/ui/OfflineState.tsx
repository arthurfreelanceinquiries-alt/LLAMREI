import { RefreshCw, WifiOff } from 'lucide-react';
import { Control } from './Control';

interface OfflineStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
  retryLabel?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Reusable offline/disconnected-state indicator with optional reconnect action.
 */
export function OfflineState({
  title = 'Koneksi terputus',
  description = 'Pembaruan real-time sedang offline. Data lokal tetap aman dan Anda dapat memuat ulang kapan saja.',
  onRetry,
  retryLabel = 'Muat ulang data',
  compact = false,
  className = '',
}: OfflineStateProps) {
  if (compact) {
    return (
      <div
        role="status"
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 ${className}`}
      >
        <span className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <WifiOff size={14} aria-hidden="true" className="shrink-0 text-[var(--attention)]" />
          <span>{title}</span>
        </span>
        {onRetry && (
          <Control className="!h-8 !px-2.5 text-xs ds-control--outline" onClick={onRetry}>
            <RefreshCw size={13} aria-hidden="true" />
            <span>{retryLabel}</span>
          </Control>
        )}
      </div>
    );
  }

  return (
    <div
      role="status"
      className={`flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center ${className}`}
    >
      <div className="grid size-11 place-items-center rounded-xl bg-amber-500/15 text-[var(--attention)]">
        <WifiOff size={20} aria-hidden="true" />
      </div>
      <div className="max-w-sm space-y-1">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{description}</p>
      </div>
      {onRetry && (
        <Control className="ds-control--outline" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" />
          <span>{retryLabel}</span>
        </Control>
      )}
    </div>
  );
}
