import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Control } from './Control';

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

/**
 * Reusable error-state surface with accessible alert semantics and optional retry action.
 */
export function ErrorState({
  title = 'Terjadi kesalahan',
  message,
  onRetry,
  retryLabel = 'Coba lagi',
  className = '',
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={`flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--border)] border-l-4 border-l-[var(--critical)] bg-[var(--surface)] p-5 text-center ${className}`}
    >
      <div className="grid size-11 place-items-center rounded-xl bg-red-500/15 text-[var(--critical)]">
        <AlertTriangle size={20} aria-hidden="true" />
      </div>
      <div className="max-w-md space-y-1">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="text-xs leading-relaxed text-[var(--text-secondary)] [overflow-wrap:anywhere]">{message}</p>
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
