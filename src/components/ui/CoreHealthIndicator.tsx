import { Activity } from 'lucide-react';

export type CoreHealthStatus = 'healthy' | 'degraded' | 'offline';

interface CoreHealthIndicatorProps {
  status: CoreHealthStatus;
  label?: string;
  detail?: string;
  onClick?: () => void;
  className?: string;
}

const STATUS_META: Record<CoreHealthStatus, { dotColor: string; defaultLabel: string; badgeClass: string }> = {
  healthy: {
    dotColor: 'var(--success)',
    defaultLabel: 'Core Aktif',
    badgeClass: 'text-[var(--success)]',
  },
  degraded: {
    dotColor: 'var(--attention)',
    defaultLabel: 'Core Terbatas',
    badgeClass: 'text-[var(--attention)]',
  },
  offline: {
    dotColor: 'var(--critical)',
    defaultLabel: 'Core Offline',
    badgeClass: 'text-[var(--critical)]',
  },
};

/**
 * Compact status pill indicating LLAMREI Core daemon/SSE health.
 */
export function CoreHealthIndicator({
  status,
  label,
  detail,
  onClick,
  className = '',
}: CoreHealthIndicatorProps) {
  const meta = STATUS_META[status];
  const text = label ?? meta.defaultLabel;
  const title = detail ? `${text} · ${detail}` : text;

  const content = (
    <>
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: meta.dotColor }}
      />
      <Activity size={13} aria-hidden="true" className="shrink-0 text-[var(--core)]" />
      <span className="hidden md:inline font-mono-num text-[11px] font-medium text-[var(--text-secondary)]">
        {text}
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title}
        aria-label={title}
        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs transition-colors hover:bg-[var(--elevated)] ${meta.badgeClass} ${className}`}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      role="status"
      title={title}
      aria-label={title}
      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs ${meta.badgeClass} ${className}`}
    >
      {content}
    </span>
  );
}
