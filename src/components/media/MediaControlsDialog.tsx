import { Camera, Globe, Mic, Monitor, ShieldAlert, Square, Trash2, VideoOff, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaCapability, MediaStateSnapshot, SandboxedPreviewResult } from '../../../shared/media';
import {
  captureBoundedFrameFromVideo,
  deleteVisionSnapshotRequest,
  fetchMediaState,
  previewSandboxedWebpageRequest,
  saveVisionSnapshotRequest,
  updateMediaPermission,
} from '../../lib/media-client';
import { formatWibStamp } from '../../lib/calendar-time';
import { isSpeechSynthesisSupported, isVoiceRecognitionSupported } from '../../lib/voice';
import { Control } from '../ui/Control';
import { DialogPanel } from '../ui/DialogPanel';

interface Props {
  open: boolean;
  onClose: () => void;
  onAttachContext: (prompt: string, context: Record<string, unknown>) => void;
  onActiveMediaChange?: (active: { screen: boolean; camera: boolean }) => void;
  onPermissionsChange?: (permissions: MediaStateSnapshot['permissions']) => void;
}

const CAPABILITY_INFO: Array<{
  id: MediaCapability;
  title: string;
  desc: string;
  icon: typeof Mic;
}> = [
  { id: 'microphone', title: 'Mikrofon & Dikte Suara', desc: 'Hanya aktif saat tombol dikte ditekan. Memutus suara asisten secara otomatis.', icon: Mic },
  { id: 'screen', title: 'Berbagi Layar (Opt-in)', desc: 'Ambil tangkapan layar secara eksplisit atas perintah Anda, tanpa perekaman latar.', icon: Monitor },
  { id: 'camera', title: 'Kamera Lokal (Opt-in)', desc: 'Pratinjau dan ambil foto tunggal lokal. Stream berhenti otomatis saat ditutup.', icon: Camera },
  { id: 'computer_use', title: 'Aksi Browser Terisolasi', desc: 'Mengizinkan pratinjau teks HTTPS publik dengan pemblokiran IP privat & Approval Card.', icon: Globe },
];

export function MediaControlsDialog({ open, onClose, onAttachContext, onActiveMediaChange, onPermissionsChange }: Props) {
  const [state, setState] = useState<MediaStateSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeSource, setActiveSource] = useState<'screen' | 'camera' | null>(null);
  const [snapTitle, setSnapTitle] = useState('');
  const [snapNotes, setSnapNotes] = useState('');
  const [saveToVault, setSaveToVault] = useState(false);
  const [sandboxUrl, setSandboxUrl] = useState('');
  const [previewResult, setPreviewResult] = useState<SandboxedPreviewResult | null>(null);
  const [busy, setBusy] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const permissionsCbRef = useRef(onPermissionsChange);
  permissionsCbRef.current = onPermissionsChange;

  const stopActiveStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setActiveSource(null);
    onActiveMediaChange?.({ screen: false, camera: false });
  }, [onActiveMediaChange]);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchMediaState();
      setState(next);
      permissionsCbRef.current?.(next.permissions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat status media.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopActiveStream();
      return;
    }
    void loadState();
    return () => stopActiveStream();
  }, [open, loadState, stopActiveStream]);

  if (!open) return null;

  async function togglePermission(cap: MediaCapability, next: boolean) {
    setError(null);
    setNotice(null);
    if (!next && activeSource === cap) {
      stopActiveStream();
    }
    try {
      const permissions = await updateMediaPermission(cap, next);
      setState((current) => (current ? { ...current, permissions } : current));
      permissionsCbRef.current?.(permissions);
      setNotice(`${next ? 'Mengaktifkan' : 'Mencabut'} izin ${cap}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah izin media.');
    }
  }

  async function startCapture(source: 'screen' | 'camera') {
    if (!state?.permissions[source]?.optedIn) {
      setError(`Aktifkan izin opt-in ${source === 'screen' ? 'Berbagi Layar' : 'Kamera'} terlebih dahulu.`);
      return;
    }
    if (!navigator.mediaDevices) {
      setError('Peramban tidak mendukung MediaDevices API di konteks ini.');
      return;
    }
    stopActiveStream();
    setError(null);
    try {
      const media = source === 'screen'
        ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        : await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = media;
      for (const track of media.getTracks()) {
        track.onended = () => stopActiveStream();
      }
      setActiveSource(source);
      onActiveMediaChange?.({ screen: source === 'screen', camera: source === 'camera' });
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = media;
          void videoRef.current.play().catch(() => undefined);
        }
      });
    } catch (err) {
      setError(err instanceof Error ? `Izin media dibatalkan atau gagal: ${err.message}` : 'Gagal membuka stream media.');
      stopActiveStream();
    }
  }

  async function takeSnapshot() {
    if (!activeSource || !videoRef.current) return;
    const frame = captureBoundedFrameFromVideo(videoRef.current);
    if (!frame) {
      setError('Frame video belum siap. Tunggu 1 detik lalu coba lagi.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await saveVisionSnapshotRequest({
        source: activeSource,
        title: snapTitle.trim() || `Snapshot ${activeSource === 'screen' ? 'Layar' : 'Kamera'}`,
        width: frame.width,
        height: frame.height,
        mimeType: frame.mimeType,
        dataUrl: frame.dataUrl,
        summaryText: snapNotes.trim(),
        saveToVault,
      });
      setSnapTitle('');
      setSnapNotes('');
      setNotice(`Snapshot "${saved.title}" disimpan (${saved.width}×${saved.height}px).`);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan snapshot.');
    } finally {
      setBusy(false);
    }
  }

  async function runSandboxedPreview() {
    if (!sandboxUrl.trim()) return;
    setBusy(true);
    setError(null);
    setPreviewResult(null);
    try {
      const res = await previewSandboxedWebpageRequest(sandboxUrl.trim());
      setPreviewResult(res);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pratinjau URL ditolak oleh sandbox.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogPanel label="Kontrol Suara, Visi & Sandbox" className="workspace-settings-dialog" onClose={() => { stopActiveStream(); onClose(); }}>
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3">
        <div>
          <h2 className="text-base font-semibold">Suara, Visi & Computer Use</h2>
          <p className="text-xs text-[var(--text-secondary)]">Semua izin default-deny · Indikator aktif terlihat · Konten web diisolasi</p>
        </div>
        <Control aria-label="Tutup kontrol media" onClick={() => { stopActiveStream(); onClose(); }}>
          <X aria-hidden="true" />
        </Control>
      </header>

      <div className="space-y-4 p-4">
        {error && <p className="ds-note" role="alert">{error}</p>}
        {notice && <p className="ds-note text-[var(--success)]" role="status">{notice}</p>}

        {activeSource && (
          <section aria-label="Indikator tangkapan aktif" className="rounded-xl border border-[var(--border-accent)] bg-[var(--accent-soft)] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span role="status" className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <span className="size-2.5 rounded-full bg-[var(--danger)] motion-safe:animate-pulse" aria-hidden="true" />
                {activeSource === 'screen' ? 'Berbagi layar aktif' : 'Kamera lokal aktif'}
              </span>
              <Control className="ds-control--outline" onClick={stopActiveStream}>
                <Square aria-hidden="true" /> Hentikan segera
              </Control>
            </div>
            <video ref={videoRef} muted playsInline className="max-h-56 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-void)] object-contain" />
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="ds-label">
                Judul snapshot
                <input className="ds-field" value={snapTitle} onChange={(e) => setSnapTitle(e.target.value)} placeholder="Contoh: Grafik sesi London" />
              </label>
              <label className="ds-label">
                Catatan visi (opsional)
                <input className="ds-field" value={snapNotes} onChange={(e) => setSnapNotes(e.target.value)} placeholder="Konteks untuk JARVIS..." />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex min-h-11 items-center gap-2 text-xs text-[var(--text-primary)]">
                <input type="checkbox" checked={saveToVault} onChange={(e) => setSaveToVault(e.target.checked)} />
                Simpan catatan snapshot ke Knowledge Vault
              </label>
              <Control className="ds-control--primary" disabled={busy} onClick={() => void takeSnapshot()}>
                <Camera aria-hidden="true" /> {busy ? 'Menyimpan…' : 'Ambil Snapshot Lokal'}
              </Control>
            </div>
          </section>
        )}

        {/* Explicit Opt-In Permissions */}
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Izin Kapabilitas Eksplisit (Opt-in)</h3>
          {loading && !state ? (
            <p role="status" className="text-sm text-[var(--text-secondary)]">Memuat izin…</p>
          ) : state && (
            <div className="grid gap-2 sm:grid-cols-2">
              {CAPABILITY_INFO.map(({ id, title, desc, icon: Icon }) => {
                const perm = state.permissions[id];
                return (
                  <div key={id} className="themed-card flex flex-col justify-between gap-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--accent)]" />
                        <div>
                          <p className="text-sm font-semibold">{title}</p>
                          <p className="text-xs text-[var(--text-secondary)]">{desc}</p>
                        </div>
                      </div>
                      <label className="flex min-h-11 items-center gap-1.5 text-xs font-semibold">
                        <input
                          type="checkbox"
                          checked={perm.optedIn}
                          onChange={(e) => void togglePermission(id, e.target.checked)}
                        />
                        {perm.optedIn ? 'Aktif' : 'Nonaktif'}
                      </label>
                    </div>
                    {id === 'screen' && (
                      <Control className="ds-control--outline" disabled={!perm.optedIn} onClick={() => void startCapture('screen')}>
                        <Monitor aria-hidden="true" /> {activeSource === 'screen' ? 'Mulai ulang layar' : 'Buka pratinjau layar'}
                      </Control>
                    )}
                    {id === 'camera' && (
                      <Control className="ds-control--outline" disabled={!perm.optedIn} onClick={() => void startCapture('camera')}>
                        <Camera aria-hidden="true" /> {activeSource === 'camera' ? 'Mulai ulang kamera' : 'Nyalakan kamera lokal'}
                      </Control>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Sandboxed Browser Preview */}
        <section className="themed-card space-y-2 p-3">
          <div className="flex items-center gap-2">
            <ShieldAlert aria-hidden="true" className="size-4 text-[var(--warning)]" />
            <h3 className="text-sm font-semibold">Pratinjau Web Terisolasi (Sandboxed Read)</h3>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Hanya URL HTTPS publik (localhost/IP privat/file diblokir). Hasil diberi label data tidak tepercaya.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="url"
              aria-label="URL HTTPS publik untuk pratinjau sandbox"
              className="ds-field flex-1"
              placeholder="https://example.org/artikel"
              value={sandboxUrl}
              onChange={(e) => setSandboxUrl(e.target.value)}
            />
            <Control
              className="ds-control--primary"
              disabled={busy || !state?.permissions.computer_use.optedIn || !sandboxUrl.trim()}
              onClick={() => void runSandboxedPreview()}
            >
              <Globe aria-hidden="true" /> Pratinjau Aman
            </Control>
          </div>
          {previewResult && (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">{previewResult.title}</span>
                <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent)]">UNTRUSTED EXTERNAL DATA</span>
              </div>
              <p className="whitespace-pre-wrap text-[var(--text-secondary)]">{previewResult.excerpt}</p>
              <Control
                className="ds-control--outline"
                onClick={() => {
                  onAttachContext(`Rangkum halaman ini secara objektif: ${previewResult.title}`, {
                    title: previewResult.title,
                    url: previewResult.url,
                    summary_raw: previewResult.excerpt,
                    untrustedExternalContent: true,
                  });
                  onClose();
                }}
              >
                Lampirkan ke JARVIS
              </Control>
            </div>
          )}
        </section>

        {/* Voice Telemetry */}
        {state && (
          <section className="themed-card space-y-2 p-3">
            <h3 className="text-sm font-semibold">Telemetri Suara & Ketersediaan Engine</h3>
            <div className="grid gap-2 text-xs sm:grid-cols-3">
              <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                <p className="text-[var(--text-secondary)]">STT (Dikte)</p>
                <p className="font-mono-num font-semibold">
                  {state.telemetry.stt.samples} sampel · p50 {state.telemetry.stt.p50Ms ?? '-'} ms · p95 {state.telemetry.stt.p95Ms ?? '-'} ms
                </p>
              </div>
              <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                <p className="text-[var(--text-secondary)]">TTS (Bicara)</p>
                <p className="font-mono-num font-semibold">
                  {state.telemetry.tts.samples} sampel · p50 {state.telemetry.tts.p50Ms ?? '-'} ms · Interupsi {state.telemetry.tts.interruptedCount}x
                </p>
              </div>
              <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                <p className="text-[var(--text-secondary)]">Engine Lokal</p>
                <p className="text-[var(--text-primary)]">
                  Web Speech: {isVoiceRecognitionSupported() && isSpeechSynthesisSupported() ? 'Tersedia' : 'Sebagian/Tidak'} ·
                  Whisper: {state.engines.localWhisperAvailable ? 'Terpasang' : 'Tidak ada'} ·
                  Piper: {state.engines.localPiperAvailable ? 'Terpasang' : 'Tidak ada'}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Saved Vision Snapshots */}
        {state && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Snapshot Visi Tersimpan ({state.snapshots.length})</h3>
            {state.snapshots.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
                <VideoOff aria-hidden="true" className="size-4" /> Belum ada snapshot layar atau kamera yang diambil.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {state.snapshots.map((snap) => (
                  <article key={snap.id} className="themed-card space-y-2 p-2.5 text-xs">
                    <img src={snap.dataUrl} alt={snap.title} className="max-h-36 w-full rounded object-cover" />
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{snap.title}</p>
                        <p className="text-[var(--text-secondary)]">
                          {snap.source.toUpperCase()} · {snap.width}×{snap.height} · {formatWibStamp(snap.createdAt)}
                        </p>
                      </div>
                      <Control
                        aria-label={`Hapus snapshot ${snap.title}`}
                        onClick={async () => {
                          setError(null);
                          try {
                            await deleteVisionSnapshotRequest(snap.id);
                            await loadState();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Gagal menghapus snapshot.');
                          }
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Control>
                    </div>
                    <Control
                      className="ds-control--outline w-full"
                      onClick={() => {
                        onAttachContext(`Bahas snapshot ${snap.source} "${snap.title}"`, {
                          title: snap.title,
                          source: `vision:${snap.source}`,
                          summary_raw: snap.summaryText || `Snapshot ${snap.source} (${snap.width}x${snap.height}) diambil ${snap.createdAt}`,
                        });
                        onClose();
                      }}
                    >
                      Lampirkan ke JARVIS
                    </Control>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </DialogPanel>
  );
}
