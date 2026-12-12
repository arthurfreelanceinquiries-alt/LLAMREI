import type { JarvisOrbState } from '../../../shared/media';

const STATE_META: Record<JarvisOrbState, { label: string; colorVar: string }> = {
  idle: { label: 'Siaga', colorVar: 'var(--text-muted)' },
  listening: { label: 'Mendengarkan', colorVar: 'var(--success)' },
  thinking: { label: 'Berpikir', colorVar: 'var(--intelligence)' },
  acting: { label: 'Menjalankan alat', colorVar: 'var(--accent-2)' },
  speaking: { label: 'Berbicara', colorVar: 'var(--agent)' },
  error: { label: 'Perlu diperiksa', colorVar: 'var(--danger)' },
};

export function JarvisOrb({
  state,
  compact = false,
}: {
  state: JarvisOrbState;
  compact?: boolean;
}) {
  const meta = STATE_META[state];
  const active = state !== 'idle';
  const sizeClass = compact ? 'size-9' : 'size-16';

  return (
    <div
      role="status"
      aria-label={`Status JARVIS: ${meta.label}`}
      className={`inline-flex items-center gap-2.5 ${compact ? '' : 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2'}`}
    >
      <span className={`relative grid ${sizeClass} shrink-0 place-items-center`}>
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full border-2 ${active ? 'motion-safe:animate-pulse' : ''}`}
          style={{
            borderColor: meta.colorVar,
            background: `color-mix(in srgb, ${meta.colorVar} 16%, transparent)`,
          }}
        />
        <span
          aria-hidden="true"
          className={`${compact ? 'size-3' : 'size-5'} rounded-full`}
          style={{ backgroundColor: meta.colorVar }}
        />
      </span>
      {!compact && (
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[var(--text-primary)]">Orb JARVIS · {meta.label}</p>
          <p className="text-xs text-[var(--text-secondary)]">
            {state === 'idle' ? 'Mode opsional siap menerima perintah' : `Status aktif: ${meta.label}`}
          </p>
        </div>
      )}
    </div>
  );
}
