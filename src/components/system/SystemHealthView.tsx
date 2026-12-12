import { Activity, Database, HardDriveDownload, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../lib/api-client';
import { formatWibStamp } from '../../lib/calendar-time';
import { Control } from '../ui/Control';

interface SystemHealth {
  checkedAt: string;
  host: {
    platform: string;
    arch: string;
    nodeVersion: string;
    uptimeSeconds: number;
    freeMemoryMb: number;
    totalMemoryMb: number;
    loadAvg1m: number;
  };
  database: {
    path: string;
    inMemory: boolean;
    dbBytes: number;
    walBytes: number;
    migrationsCount: number;
    integrityCheck: string;
    foreignKeyViolations: number;
  };
  privacy: {
    allowCloudChatContext: boolean;
    paidBillingVerified: boolean;
    configuredSecretsCount: number;
    mediaPermissions: Record<string, { optedIn: boolean }>;
  };
  services: {
    tailscaleRunning: boolean;
    tailscaleServeUrl: string | null;
    officeCodeOnline: boolean;
  };
}

interface TrustedDeviceItem {
  id: string;
  deviceName: string;
  platform: string;
  capabilities: string[];
  status: 'active' | 'revoked';
  lastSeenAt: string | null;
  lastAckAt: string | null;
  lastAckStatus: string | null;
  createdAt: string;
  revokedAt: string | null;
}

interface AckItem {
  id: string;
  deviceId: string;
  eventKind: string;
  targetId: string;
  outcome: string;
  detail: string;
  createdAt: string;
}

export function SystemHealthView({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [devices, setDevices] = useState<TrustedDeviceItem[]>([]);
  const [acks, setAcks] = useState<AckItem[]>([]);
  const [newDevName, setNewDevName] = useState('');
  const [issuedPair, setIssuedPair] = useState<{ deviceId: string; pairingToken: string } | null>(null);
  const [backupResult, setBackupResult] = useState<{
    backupFileName: string;
    bytes: number;
    integrityCheck: string;
    foreignKeyViolations: number;
    migrationsCount: number;
  } | null>(null);
  const [redactInput, setRedactInput] = useState('');
  const [redactedOutput, setRedactedOutput] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [h, devState] = await Promise.all([
        apiRequest<SystemHealth>('/api/system/health'),
        apiRequest<{ trustedDevices: TrustedDeviceItem[]; acknowledgements: AckItem[] }>('/api/devices/trusted'),
      ]);
      setHealth(h);
      setDevices(devState.trustedDevices);
      setAcks(devState.acknowledgements);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat status sistem.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function pairDevice(e: FormEvent) {
    e.preventDefault();
    if (!newDevName.trim()) return;
    setError(null);
    try {
      const res = await apiRequest<{ device: TrustedDeviceItem; pairingToken: string }>('/api/devices/pair', {
        method: 'POST',
        body: { deviceName: newDevName.trim(), platform: 'android' },
      });
      setIssuedPair({ deviceId: res.device.id, pairingToken: res.pairingToken });
      setNewDevName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memasangkan perangkat.');
    }
  }

  async function runBackup() {
    setError(null);
    try {
      const res = await apiRequest<{
        backupFileName: string;
        bytes: number;
        integrityCheck: string;
        foreignKeyViolations: number;
        migrationsCount: number;
      }>('/api/system/backup', { method: 'POST', body: {} });
      setBackupResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat cadangan SQLite.');
    }
  }

  async function testRedaction() {
    setError(null);
    try {
      const res = await apiRequest<{ redacted: string }>('/api/system/privacy/redact-preview', {
        method: 'POST',
        body: { text: redactInput },
      });
      setRedactedOutput(res.redacted);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-[92rem] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <p className="text-xs font-mono-num font-semibold text-[var(--accent)]">SYSTEM HEALTH, PRIVACY CENTER & TRUSTED DEVICES</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Kesehatan Host, Privasi & Perangkat Tepercaya</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Control className="ds-control--outline" onClick={() => void load()}><Activity aria-hidden="true" /> Muat Ulang</Control>
          <Control className="ds-control--primary" onClick={() => void runBackup()}><HardDriveDownload aria-hidden="true" /> Backup & Verifikasi SQLite</Control>
        </div>
      </header>

      {error && <p role="alert" className="ds-note">{error}</p>}
      {backupResult && (
        <div role="status" className="ds-note border-[var(--border-accent)] text-sm">
          Backup terverifikasi: <strong className="font-mono-num">{backupResult.backupFileName}</strong> ({Math.round(backupResult.bytes / 1024)} KB) ·
          integrity_check={backupResult.integrityCheck} · FK errors={backupResult.foreignKeyViolations} · migrasi={backupResult.migrationsCount}
        </div>
      )}

      {health && (
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="themed-card space-y-2 p-4 text-xs">
            <h2 className="flex items-center gap-2 text-base font-semibold"><Activity aria-hidden="true" className="size-4 text-[var(--accent)]" /> Host Privat</h2>
            <p className="font-mono-num">Node {health.host.nodeVersion} · {health.host.platform}/{health.host.arch}</p>
            <p className="font-mono-num">RAM Bebas: {health.host.freeMemoryMb} MB / {health.host.totalMemoryMb} MB</p>
            <p className="font-mono-num">Uptime: {health.host.uptimeSeconds}s · Load 1m: {health.host.loadAvg1m}</p>
            <p className="font-mono-num">Tailscale: {health.services.tailscaleRunning ? 'Aktif' : 'Nonaktif'} {health.services.tailscaleServeUrl ?? ''}</p>
            <p className="font-mono-num">OfficeCode Sidecar: {health.services.officeCodeOnline ? 'Online' : 'Offline'}</p>
          </section>

          <section className="themed-card space-y-2 p-4 text-xs">
            <h2 className="flex items-center gap-2 text-base font-semibold"><Database aria-hidden="true" className="size-4 text-[var(--accent)]" /> Integritas SQLite</h2>
            <p className="font-mono-num">Basis data: {health.database.path}</p>
            <p className="font-mono-num">Ukuran DB: {Math.round(health.database.dbBytes / 1024)} KB · WAL: {Math.round(health.database.walBytes / 1024)} KB</p>
            <p className="font-mono-num">Migrasi terpasang: {health.database.migrationsCount}</p>
            <p className={`font-mono-num font-semibold ${health.database.integrityCheck === 'ok' ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
              PRAGMA integrity_check: {health.database.integrityCheck} · FK violations: {health.database.foreignKeyViolations}
            </p>
          </section>

          <section className="themed-card space-y-2 p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck aria-hidden="true" className="size-4 text-[var(--success)]" /> Privacy Center</h2>
              {onOpenSettings && <Control className="ds-control--outline" onClick={onOpenSettings}>Ubah</Control>}
            </div>
            <p>Konteks cloud AI: <strong>{health.privacy.allowCloudChatContext ? 'Diizinkan' : 'Lokal saja (default aman)'}</strong></p>
            <p>Penagihan berbayar: <strong>{health.privacy.paidBillingVerified ? 'Diverifikasi' : 'Mode $0 / belum diverifikasi'}</strong></p>
            <p>Kunci tersimpan terenkripsi: <strong className="font-mono-num">{health.privacy.configuredSecretsCount}</strong></p>
            <p>
              Izin media aktif:{' '}
              {Object.entries(health.privacy.mediaPermissions)
                .filter(([, val]) => val.optedIn)
                .map(([key]) => key)
                .join(', ') || 'Tidak ada (semua nonaktif)'}
            </p>
          </section>
        </div>
      )}

      {/* Privacy PII Redaction Tester */}
      <section className="themed-card space-y-2 p-4 text-xs">
        <h2 className="text-base font-semibold">Uji Penyamaran PII Lokal</h2>
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Contoh teks untuk uji penyamaran PII"
            className="ds-field flex-1"
            placeholder="Masukkan contoh teks berisi nomor telepon atau email..."
            value={redactInput}
            onChange={(e) => setRedactInput(e.target.value)}
          />
          <Control className="ds-control--outline" disabled={!redactInput.trim()} onClick={() => void testRedaction()}>
            Uji Redaksi
          </Control>
        </div>
        {redactedOutput && <p className="ds-note font-mono-num">{redactedOutput}</p>}
      </section>

      {/* Trusted Devices + Remote Acks */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="themed-card space-y-3 p-4 lg:col-span-6">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Smartphone aria-hidden="true" className="size-4 text-[var(--accent)]" /> Perangkat Tepercaya ({devices.length})</h2>
          <form onSubmit={(e) => void pairDevice(e)} className="flex flex-wrap gap-2">
            <input
              aria-label="Nama perangkat baru"
              className="ds-field flex-1"
              placeholder="Contoh: Android Pendamping Utama"
              value={newDevName}
              onChange={(e) => setNewDevName(e.target.value)}
            />
            <Control type="submit" className="ds-control--primary" disabled={!newDevName.trim()}>Pasangkan Perangkat</Control>
          </form>
          {issuedPair && (
            <div role="status" className="ds-note border-[var(--border-accent)] space-y-1 text-xs font-mono-num">
              <p className="font-semibold text-[var(--accent)]">Token Pairing Sekali Tampil (salin ke Android Config):</p>
              <p>Device ID: {issuedPair.deviceId}</p>
              <p className="break-all">Token: {issuedPair.pairingToken}</p>
            </div>
          )}
          <div className="space-y-2 text-xs">
            {devices.map((dev) => (
              <article key={dev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] p-3">
                <div className="min-w-0">
                  <p className="font-semibold">{dev.deviceName} <span className="font-mono-num text-[var(--text-secondary)]">({dev.id})</span></p>
                  <p className="font-mono-num text-[var(--text-secondary)]">
                    Status: <span className={dev.status === 'active' ? 'text-[var(--success)]' : 'text-[var(--danger)]'}>{dev.status.toUpperCase()}</span>
                    {dev.lastAckAt ? ` · Ack terakhir ${formatWibStamp(dev.lastAckAt)} (${dev.lastAckStatus ?? '-'})` : ''}
                  </p>
                </div>
                {dev.status === 'active' && (
                  <Control
                    aria-label={`Cabut perangkat ${dev.deviceName}`}
                    className="ds-control--outline"
                    onClick={async () => {
                      setError(null);
                      try {
                        await apiRequest(`/api/devices/${dev.id}/revoke`, { method: 'POST', body: {} });
                        await load();
                      } catch (err) {
                        setError((err as Error).message);
                      }
                    }}
                  >
                    <Trash2 aria-hidden="true" /> Cabut
                  </Control>
                )}
              </article>
            ))}
          </div>
        </section>

        <section className="themed-card space-y-3 p-4 lg:col-span-6">
          <h2 className="text-base font-semibold">Riwayat Acknowledgement Perangkat ({acks.length})</h2>
          {acks.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">Belum ada remote acknowledgement tercatat.</p>
          ) : (
            <div className="space-y-1.5 text-xs">
              {acks.slice(0, 15).map((ack) => (
                <div key={ack.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] px-3 py-2">
                  <div>
                    <p className="font-mono-num font-semibold">{ack.eventKind} · {ack.deviceId}</p>
                    {ack.detail && <p className="text-[var(--text-secondary)]">{ack.detail}</p>}
                  </div>
                  <div className="text-right font-mono-num">
                    <span className={ack.outcome === 'verified' ? 'text-[var(--success)]' : ack.outcome === 'rejected' ? 'text-[var(--danger)]' : 'text-[var(--warning)]'}>
                      {ack.outcome.toUpperCase()}
                    </span>
                    <p className="text-[var(--text-muted)]">{formatWibStamp(ack.createdAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
