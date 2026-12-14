import { AlertTriangle, Eye, EyeOff, Monitor, Play, Power, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTheme } from '../theme/ThemeContext';
import type { OfficeCodeHealth, OfficeEventNotification, ThemeId } from '../types/llamrei';
import { Control } from './ui/Control';

export type OfficePanelWidthPreset = 'compact' | 'balanced' | 'wide';

const WIDTH_PRESET_KEY = 'llamrei_office_panel_width';
const COLLAPSED_KEY = 'llamrei_office_panel_collapsed';
const OFFICECODE_PREFS_KEY = 'officecode.visual-preferences.v1';

const WIDTH_PRESET_PX: Record<OfficePanelWidthPreset, number> = {
  compact: 460,
  balanced: 620,
  wide: 820,
};

interface Props {
  health: OfficeCodeHealth | null;
  recentEvents?: OfficeEventNotification[];
  busyAction?: 'start' | 'stop' | 'retry' | 'health' | null;
  errorMessage?: string | null;
  layoutMode?: 'side' | 'top';
  onCheckHealth: () => Promise<void> | void;
  onStart: () => Promise<void> | void;
  onStop: () => Promise<void> | void;
  onRetry: () => Promise<void> | void;
}

function readStoredPreset(): OfficePanelWidthPreset {
  try {
    const saved = window.localStorage.getItem(WIDTH_PRESET_KEY);
    if (saved === 'compact' || saved === 'balanced' || saved === 'wide') return saved;
  } catch {
    // ignore storage failures
  }
  return 'balanced';
}

function readStoredCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeOfficeCodeThemePreference(officeTheme: 'day' | 'night'): void {
  try {
    const raw = window.localStorage.getItem(OFFICECODE_PREFS_KEY);
    let existing: Record<string, unknown> = {};
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    }
    const nextPrefs = {
      motion: 'full',
      labels: 'normal',
      bubbles: true,
      cat: true,
      ...existing,
      theme: officeTheme,
    };
    window.localStorage.setItem(OFFICECODE_PREFS_KEY, JSON.stringify(nextPrefs));
  } catch {
    // ignore storage errors
  }
}

export function OfficePanel({
  health,
  recentEvents = [],
  busyAction = null,
  errorMessage = null,
  layoutMode = 'side',
  onCheckHealth,
  onStart,
  onStop,
  onRetry,
}: Props) {
  const { theme } = useTheme();
  const officeTheme: 'day' | 'night' = theme === 'light' ? 'day' : 'night';
  const colorMode: 'light' | 'dark' = theme === 'light' ? 'light' : 'dark';

  const [collapsed, setCollapsed] = useState<boolean>(readStoredCollapsed);
  const [widthPreset, setWidthPreset] = useState<OfficePanelWidthPreset>(readStoredPreset);
  const [customWidthPx, setCustomWidthPx] = useState<number | null>(null);
  const [iframeKey, setIframeKey] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const iframeLoadedRef = useRef(false);
  const draggingRef = useRef(false);

  const isOnline = health?.online === true;

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSED_KEY, String(collapsed));
    } catch {
      // ignore
    }
  }, [collapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(WIDTH_PRESET_KEY, widthPreset);
    } catch {
      // ignore
    }
  }, [widthPreset]);

  const applyThemeToIframe = useCallback(
    (allowReloadFallback: boolean) => {
      const iframe = iframeRef.current;
      if (!iframe) return;

      let domSynced = false;
      try {
        const doc = iframe.contentDocument;
        if (doc?.documentElement) {
          doc.documentElement.classList.add('llamrei-embed');
          doc.documentElement.setAttribute('data-llamrei-theme', theme);
        }
        const select = doc?.getElementById('pref-theme') as HTMLSelectElement | null;
        if (select) {
          if (select.value !== officeTheme) {
            select.value = officeTheme;
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
          domSynced = true;
        }
      } catch {
        // Same-origin fallback below
      }

      try {
        iframe.contentWindow?.postMessage(
          {
            type: 'llamrei:theme',
            mode: colorMode,
            theme: theme as ThemeId,
            officeTheme,
          },
          window.location.origin,
        );
      } catch {
        // ignore postMessage errors
      }

      if (allowReloadFallback && !domSynced && iframeLoadedRef.current && isOnline && !collapsed) {
        iframeLoadedRef.current = false;
        setIframeKey((k) => k + 1);
      }
    },
    [colorMode, officeTheme, theme, isOnline, collapsed],
  );

  // Sync localStorage before/on mount and whenever LLAMREI theme changes
  useLayoutEffect(() => {
    writeOfficeCodeThemePreference(officeTheme);
    applyThemeToIframe(true);
  }, [officeTheme, applyThemeToIframe]);

  // Drag resize support
  useEffect(() => {
    const onPointerMove = (ev: PointerEvent) => {
      if (!draggingRef.current) return;
      const nextWidth = Math.max(320, Math.min(780, window.innerWidth - ev.clientX - 24));
      setCustomWidthPx(nextWidth);
    };
    const onPointerUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const targetWidthPx = collapsed || layoutMode === 'top' ? undefined : (customWidthPx ?? WIDTH_PRESET_PX[widthPreset]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        iframeRef.current?.contentWindow?.dispatchEvent(new Event('resize'));
      } catch {
        // ignore cross-origin
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [targetWidthPx, layoutMode, collapsed]);

  return (
    <section
      data-testid="office-panel"
      aria-label="OfficeCode Pixel Office"
      className={`themed-card studio-office-panel flex min-h-0 flex-col overflow-hidden ${
        layoutMode === 'top' ? 'studio-office-panel--top' : ''
      }`}
      style={targetWidthPx ? { ['--office-panel-width' as string]: `${targetWidthPx}px` } : undefined}
    >
      {!collapsed && layoutMode !== 'top' && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Ubah lebar panel OfficeCode"
          onPointerDown={() => {
            draggingRef.current = true;
          }}
          className="hidden lg:block studio-office-resizer"
          title="Seret untuk mengubah lebar OfficeCode"
        />
      )}

      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <Monitor size={17} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-sm font-semibold">OfficeCode</h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  isOnline
                    ? 'bg-emerald-500/15 text-[var(--success)]'
                    : 'bg-amber-500/15 text-[var(--warning)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full"
                  style={{ backgroundColor: isOnline ? 'var(--success)' : 'var(--warning)' }}
                />
                {isOnline ? 'Online' : 'Offline'}
              </span>
              {health && (
                <span
                  className={`font-mono-num rounded px-1.5 py-0.5 text-[11px] ${
                    !health.antigravityIdeWatcher?.enabled
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      : !health.antigravityIdeWatcher.dbFound
                        ? 'bg-amber-500/15 text-[var(--attention)]'
                        : health.antigravityIdeWatcher.activeSessions > 0
                          ? 'bg-emerald-500/15 text-[var(--success)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--core)]'
                  }`}
                  title={
                    !health.antigravityIdeWatcher?.enabled
                      ? 'Pengamat Antigravity IDE nonaktif (opt-in di Pengaturan → Privasi)'
                      : !health.antigravityIdeWatcher.dbFound
                        ? 'Pengamat aktif, database state.vscdb Antigravity IDE belum ditemukan'
                        : 'Membaca metadata sesi Antigravity IDE desktop secara read-only dengan redaksi PII'
                  }
                >
                  {!health.antigravityIdeWatcher?.enabled
                    ? 'IDE: Off (Opt-in)'
                    : !health.antigravityIdeWatcher.dbFound
                      ? 'IDE: DB tidak ditemukan'
                      : health.antigravityIdeWatcher.activeSessions > 0
                        ? `IDE: ${health.antigravityIdeWatcher.activeSessions} sesi (RO)`
                        : 'IDE: Siap · 0 sesi'}
                </span>
              )}
              {health && (health.queuedCount > 0 || health.droppedCount > 0) && (
                <span className="font-mono-num rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                  Q:{health.queuedCount}{health.droppedCount > 0 ? ` · Drop:${health.droppedCount}` : ''}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-[var(--text-muted)]">
              Tema tersinkron: {officeTheme === 'day' ? 'Siang (Terang)' : 'Malam (Gelap)'}
              {health?.port ? ` · :${health.port}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {!collapsed && (
            <>
              {layoutMode !== 'top' && (
              <div className="hidden sm:flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-void)] p-0.5">
                {(['compact', 'balanced', 'wide'] as const).map((preset) => {
                  const active = customWidthPx === null && widthPreset === preset;
                  const label = preset === 'compact' ? 'Ringkas' : preset === 'balanced' ? 'Seimbang' : 'Lebar';
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setCustomWidthPx(null);
                        setWidthPreset(preset);
                      }}
                      className={`min-h-8 rounded-md px-2 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              )}

              <Control
                aria-label="Periksa status OfficeCode"
                title="Periksa status OfficeCode"
                disabled={busyAction !== null}
                onClick={() => void onCheckHealth()}
                className="ds-control--outline !h-9 !px-2.5 text-xs"
              >
                <RefreshCw size={14} aria-hidden="true" className={busyAction === 'health' ? 'animate-spin' : ''} />
                <span>Periksa</span>
              </Control>

              {isOnline && (
                <>
                  <Control
                    aria-label="Muat ulang frame OfficeCode"
                    title="Muat ulang tampilan OfficeCode"
                    onClick={() => {
                      writeOfficeCodeThemePreference(officeTheme);
                      iframeLoadedRef.current = false;
                      setIframeKey((k) => k + 1);
                    }}
                    className="!h-9 !min-w-9"
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                  </Control>
                  <Control
                    aria-label="Hentikan OfficeCode"
                    title="Hentikan proses OfficeCode untuk menghemat RAM"
                    disabled={busyAction !== null}
                    onClick={() => void onStop()}
                    className="ds-control--outline !h-9 !px-2 text-xs"
                  >
                    <Power size={14} aria-hidden="true" />
                    <span className="hidden xl:inline">Hentikan</span>
                  </Control>
                </>
              )}
            </>
          )}

          <Control
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((v) => !v)}
            className="ds-control--outline !h-9 !px-2.5 text-xs"
          >
            {collapsed ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
            <span>{collapsed ? 'Tampilkan OfficeCode' : 'Sembunyikan'}</span>
          </Control>
        </div>
      </header>

      {errorMessage && (
        <p role="alert" className="ds-note mx-3 mt-2 text-xs">
          {errorMessage}
        </p>
      )}

      {!collapsed && (
        <div className="flex min-h-0 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-void)] px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck size={13} aria-hidden="true" className="shrink-0 text-[var(--core)]" />
              {health?.antigravityIdeWatcher?.enabled
                ? health.antigravityIdeWatcher.dbFound
                  ? 'Observer IDE aktif (read-only lokal): hanya metadata sesi yang dibaca, PII & kredensial disamarkan.'
                  : 'Observer IDE aktif, tetapi database sesi IDE lokal (state.vscdb) belum terdeteksi.'
                : 'Observer Antigravity IDE nonaktif (opt-in di Pengaturan → Privasi). Hanya event bridge lokal yang ditampilkan.'}
            </span>
          </div>
          {isOnline ? (
            <div
              className="relative w-full bg-[var(--bg-void)]"
              style={{
                height: layoutMode === 'top' ? 'max(580px, calc(100dvh - 16rem))' : 'max(520px, calc(100dvh - 13.5rem))',
              }}
            >
              <iframe
                key={iframeKey}
                ref={iframeRef}
                src="/api/officecode/ui/?embed=llamrei"
                title="OfficeCode Pixel Office"
                onLoad={() => {
                  iframeLoadedRef.current = true;
                  writeOfficeCodeThemePreference(officeTheme);
                  applyThemeToIframe(false);
                }}
                className="block h-full w-full border-0"
              />
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
              <div className="grid size-12 place-items-center rounded-xl bg-amber-500/15 text-[var(--warning)]">
                <AlertTriangle size={24} aria-hidden="true" />
              </div>
              <div className="max-w-sm space-y-1.5">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  OfficeCode tidak aktif
                </h3>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  Visualisasi pixel office sedang offline. Bridge LLAMREI tetap berjalan fail-open
                  sehingga eksekusi agen tidak terganggu.
                </p>
                {health?.lastError && (
                  <p className="font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)] [overflow-wrap:anywhere]">
                    {health.lastError}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2">
                <Control
                  className="ds-control--primary"
                  disabled={busyAction !== null}
                  onClick={() => void onStart()}
                >
                  <Play size={15} aria-hidden="true" />
                  <span>{busyAction === 'start' ? 'Menyalakan…' : 'Nyalakan OfficeCode'}</span>
                </Control>
                <Control
                  className="ds-control--outline"
                  disabled={busyAction !== null}
                  onClick={() => void onRetry()}
                >
                  <RefreshCw size={15} aria-hidden="true" className={busyAction === 'retry' ? 'animate-spin' : ''} />
                  <span>{busyAction === 'retry' ? 'Memeriksa…' : 'Coba lagi'}</span>
                </Control>
              </div>
            </div>
          )}

          {recentEvents.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Aktivitas Bridge Terbaru
              </p>
              <ul className="space-y-1">
                {recentEvents.slice(0, 3).map((ev, index) => (
                  <li
                    key={`${ev.sessionId}-${ev.timestamp}-${index}`}
                    className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]"
                  >
                    <span className="min-w-0 truncate">
                      <strong className="font-mono-num text-[var(--text-primary)]">{ev.agent}</strong>
                      {' · '}
                      <span className="font-mono-num">{ev.toolName}</span>
                      {ev.detail ? ` — ${ev.detail}` : ''}
                    </span>
                    <span className="font-mono-num shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px]">
                      {ev.activity}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
