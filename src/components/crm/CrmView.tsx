import { Check, MessageSquare, Users } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { CrmDirection, CrmSnapshot } from '../../../shared/domains';
import { apiRequest } from '../../lib/api-client';
import { formatWibStamp } from '../../lib/calendar-time';
import { Control } from '../ui/Control';

export function CrmView({ onPrepareDraft }: { onPrepareDraft?: (prompt: string, context?: Record<string, unknown>) => void }) {
  const [snap, setSnap] = useState<CrmSnapshot | null>(null);
  const [contactId, setContactId] = useState('');
  const [direction, setDirection] = useState<CrmDirection>('meeting');
  const [summary, setSummary] = useState('');
  const [commitment, setCommitment] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await apiRequest<CrmSnapshot>('/api/crm');
      setSnap(next);
      if (!contactId && next.contacts[0]) setContactId(next.contacts[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data CRM.');
    }
  }, [contactId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitInteraction(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/crm/interactions', {
        method: 'POST',
        body: {
          contactId: contactId || snap?.contacts[0]?.id,
          direction,
          summary: summary.trim(),
          commitment: commitment.trim(),
          followUpAt: followUpAt ? new Date(followUpAt).toISOString() : null,
        },
      });
      setSummary('');
      setCommitment('');
      setFollowUpAt('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat interaksi.');
    }
  }

  return (
    <div className="mx-auto max-w-[92rem] space-y-4">
      <header className="border-b border-[var(--border-subtle)] pb-3">
        <p className="text-xs font-mono-num font-semibold text-[var(--accent)]">PERSONAL CRM · KOMITMEN & TINDAK LANJUT</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Kontak & Komitmen Pribadi</h1>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Menjaga rekam jejak interaksi & janji tindak lanjut. Draf pesan selalu masuk antrean persetujuan terlebih dahulu.
        </p>
      </header>

      {error && <p role="alert" className="ds-note">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-12">
        <form onSubmit={(e) => void submitInteraction(e)} className="themed-card space-y-3 p-4 lg:col-span-5">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Users aria-hidden="true" className="size-4 text-[var(--accent)]" /> Catat Interaksi / Komitmen</h2>
          <label className="ds-label">Kontak
            <select className="ds-field" value={contactId} onChange={(e) => setContactId(e.target.value)}>
              {(snap?.contacts ?? []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.preferredChannel})</option>)}
            </select>
          </label>
          <label className="ds-label">Jenis Interaksi
            <select className="ds-field" value={direction} onChange={(e) => setDirection(e.target.value as CrmDirection)}>
              <option value="meeting">Pertemuan / Bimbingan</option>
              <option value="outbound">Pesan Keluar</option>
              <option value="inbound">Pesan Masuk</option>
              <option value="note">Catatan Pribadi</option>
            </select>
          </label>
          <label className="ds-label">Ringkasan<textarea rows={2} className="ds-field" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Poin pembahasan..." /></label>
          <label className="ds-label">Komitmen / Janji (Opsional)<input className="ds-field" value={commitment} onChange={(e) => setCommitment(e.target.value)} placeholder="Contoh: Kirim draft revisi" /></label>
          <label className="ds-label">Jadwal Follow-up (Opsional)<input className="ds-field" type="datetime-local" value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} /></label>
          <Control type="submit" className="ds-control--primary" disabled={!snap?.contacts.length || !summary.trim()}>Simpan Catatan</Control>
        </form>

        <section className="space-y-4 lg:col-span-7">
          <div className="themed-card space-y-2 p-4">
            <h2 className="text-base font-semibold">Follow-up Terbuka ({snap?.openFollowUps.length ?? 0})</h2>
            {(snap?.openFollowUps ?? []).length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">Tidak ada tindak lanjut tertunda.</p>
            ) : (snap?.openFollowUps ?? []).map((item) => {
              const contact = snap?.contacts.find((c) => c.id === item.contactId);
              return (
                <article key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] p-3 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-semibold">{contact?.name ?? item.contactId} · {item.commitment || item.summary}</p>
                    <p className="text-[var(--text-secondary)]">{item.followUpAt ? `Target: ${formatWibStamp(item.followUpAt)}` : item.summary}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {onPrepareDraft && contact && (
                      <Control className="ds-control--outline" onClick={() => onPrepareDraft(`Jadwalkan chat ke ${contact.name} jam 19:00 soal ${item.commitment || item.summary}`)}>
                        <MessageSquare aria-hidden="true" /> Draf
                      </Control>
                    )}
                    <Control
                      className="ds-control--primary"
                      onClick={async () => {
                        setError(null);
                        try {
                          await apiRequest(`/api/crm/interactions/${item.id}`, { method: 'PATCH', body: { status: 'done' } });
                          await load();
                        } catch (err) {
                          setError((err as Error).message);
                        }
                      }}
                    >
                      <Check aria-hidden="true" /> Selesai
                    </Control>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="space-y-2">
            {(snap?.contacts ?? []).map((c) => (
              <article key={c.id} className="themed-card space-y-1.5 p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{c.name}</h3>
                    <p className="font-mono-num text-xs text-[var(--text-secondary)]">{c.preferredChannel} · {c.activeHoursNote ?? 'Jam aktif belum dicatat'}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs font-mono-num">
                    <span className="rounded bg-[var(--bg-elevated)] px-2 py-1">{c.openCommitmentsCount} komitmen</span>
                    <span className="rounded bg-[var(--bg-elevated)] px-2 py-1">{c.scheduledCount} terjadwal</span>
                  </div>
                </div>
                {c.lastInteractionAt && <p className="text-xs text-[var(--text-muted)]">Interaksi terakhir: {formatWibStamp(c.lastInteractionAt)}</p>}
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
