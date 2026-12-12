import { useState, useEffect, useRef } from 'react';
import type { BaileysChatThread, BaileysChatMessage } from '../../types/llamrei';
import { Control } from '../ui/Control';
import { DialogPanel } from '../ui/DialogPanel';

interface Props {
  activeThread: BaileysChatThread | null;
  allThreads: BaileysChatThread[];
  isConnected?: boolean;
  pendingProposal?: { id: string; title: string; time: string; location?: string | null } | null;
  onSelectThread: (chatJid: string) => void;
  onSendMessage: (chatJid: string, text: string) => Promise<void>;
  onClose: () => void;
  onNavigateToQr?: () => void;
  onAcceptProposal?: (mentionId: string) => Promise<void>;
  onDeclineProposal?: (mentionId: string) => Promise<void>;
}

export function FocusedChatModal({
  activeThread,
  allThreads,
  isConnected = false,
  pendingProposal,
  onSelectThread,
  onSendMessage,
  onClose,
  onNavigateToQr,
  onAcceptProposal,
  onDeclineProposal,
}: Props) {
  const [inputText, setInputText] = useState('');
  const [newTargetJid, setNewTargetJid] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendSuccess, setSendSuccess] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThread?.messages]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim() || isSending) return;

    const targetJid = activeThread?.chatJid || newTargetJid.trim();
    if (!targetJid) return;

    const textToSend = inputText.trim();
    setInputText('');
    setSendError(null);
    setIsSending(true);
    try {
      await onSendMessage(targetJid, textToSend);
      setSendSuccess(true);
      setTimeout(() => setSendSuccess(false), 3000);
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'Gagal mengirim pesan');
      setInputText(textToSend);
    } finally {
      setIsSending(false);
    }
  };

  if (!activeThread && allThreads.length === 0) {
    return (
      <DialogPanel
        label="WhatsApp Focused Chat"
        className="workspace-form-dialog max-w-lg"
        onClose={onClose}
      >
        <div className="p-6 text-center space-y-4">
          <div className="flex justify-between items-center w-full pb-2 border-b border-[var(--border-subtle)]">
            <h3 className="text-sm font-bold text-[var(--accent)] font-mono-num">
              WHATSAPP FOCUSED CHAT
            </h3>
            <Control
              onClick={onClose}
              className="ds-control--outline text-xs"
              title="Tutup Modal (Escape)"
            >
              Tutup (Esc)
            </Control>
          </div>

          <div className="py-4 space-y-2.5">
            <div
              className="w-12 h-12 mx-auto rounded-full flex items-center justify-center text-xl border"
              style={{
                background: 'var(--bg-elevated)',
                borderColor: isConnected ? 'var(--border-accent)' : 'var(--border-subtle)',
                color: isConnected ? 'var(--success)' : 'var(--warning)',
              }}
            >
              {isConnected ? '✓' : '!'}
            </div>
            <h4 className="text-base font-bold text-[var(--text-primary)]">
              {isConnected ? 'Belum Ada Pesan Masuk' : 'WhatsApp Belum Terhubung'}
            </h4>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
              {isConnected
                ? 'Sistem terhubung ke WhatsApp Anda. Pesan akan tampil di sini begitu ada chat masuk.'
                : 'Tidak ada data chat tiruan. Untuk memuat pesan WhatsApp dan membalas dari sini, tautkan perangkat via QR Code.'}
            </p>
          </div>

          {sendError && (
            <div className="ds-note text-xs text-left text-[var(--danger)]" role="alert">
              {sendError}
            </div>
          )}

          {!isConnected ? (
            <div className="pt-2 flex flex-col gap-2">
              <Control
                onClick={() => {
                  onClose();
                  onNavigateToQr?.();
                }}
                className="ds-control--primary w-full justify-center text-xs font-bold font-mono-num"
              >
                Buka Scan QR Code di Tab Pusat WhatsApp ↗
              </Control>
              <Control
                onClick={onClose}
                className="ds-control--outline w-full justify-center text-xs font-mono-num"
              >
                Tutup (Esc)
              </Control>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-left space-y-2.5">
              <div className="text-xs font-bold text-[var(--text-primary)] font-mono-num">
                Kirim Chat ke Nomor Tujuan:
              </div>
              <input
                type="text"
                placeholder="Nomor HP WhatsApp (misal: 0812xxxxxx / 62812xxxxxx)..."
                value={newTargetJid}
                onChange={(e) => setNewTargetJid(e.target.value)}
                className="ds-field font-mono-num text-xs"
              />
              <input
                type="text"
                placeholder="Tulis pesan..."
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSend();
                }}
                className="ds-field text-xs"
              />
              <div className="flex gap-2">
                <Control
                  onClick={() => void handleSend()}
                  disabled={!newTargetJid.trim() || !inputText.trim() || isSending}
                  className="ds-control--primary flex-1 justify-center text-xs font-bold font-mono-num"
                >
                  {isSending ? 'Mengirim...' : 'Kirim Pesan via WhatsApp ↗'}
                </Control>
                <Control
                  onClick={onClose}
                  className="ds-control--outline px-4 text-xs font-mono-num"
                >
                  Tutup
                </Control>
              </div>
            </div>
          )}
        </div>
      </DialogPanel>
    );
  }

  const currentThread = activeThread ?? allThreads[0];

  return (
    <DialogPanel
      label={`Chat WhatsApp: ${currentThread.name}`}
      className="workspace-settings-dialog max-w-lg"
      onClose={onClose}
    >
      <div className="flex flex-col h-[min(620px,calc(100dvh-2rem))] overflow-hidden">
        {/* HEADER */}
        <div
          className="p-3.5 border-b flex items-center justify-between gap-2 bg-[var(--bg-elevated)]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-[var(--accent)] tracking-wide font-mono-num truncate">
                  {currentThread.name}
                </h3>
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded border font-mono-num"
                  style={{
                    background: 'var(--bg-card)',
                    borderColor: isConnected ? 'var(--border-accent)' : 'var(--border-subtle)',
                    color: isConnected ? 'var(--success)' : 'var(--warning)',
                  }}
                >
                  {isConnected ? 'WA Connected' : 'Offline / Local'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Focused 1-chat reply · Real-time sync
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {allThreads.length > 1 && (
              <select
                aria-label="Pilih percakapan WhatsApp"
                value={currentThread.chatJid}
                onChange={(e) => onSelectThread(e.target.value)}
                className="ds-field py-1 px-2 min-h-0 text-xs font-mono-num"
              >
                {allThreads.map((t) => (
                  <option key={t.chatJid} value={t.chatJid}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            <Control
              onClick={onClose}
              className="ds-control--outline text-xs"
              title="Tutup Modal (Escape)"
            >
              Tutup (Esc)
            </Control>
          </div>
        </div>

        {/* NOTIFICATION BANNERS */}
        {sendError && (
          <div className="px-3.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs text-[var(--danger)] flex items-center justify-between" role="alert">
            <span>{sendError}</span>
            <Control onClick={() => setSendError(null)} className="ds-control--outline text-xs">Tutup</Control>
          </div>
        )}
        {sendSuccess && (
          <div className="px-3.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs text-[var(--success)] flex items-center justify-between" role="status">
            <span>✓ Pesan berhasil terkirim ke WhatsApp!</span>
            <Control onClick={() => setSendSuccess(false)} className="ds-control--outline text-xs">Tutup</Control>
          </div>
        )}

        {/* PENDING AGENDA PROPOSAL BANNER */}
        {pendingProposal && (
          <div
            className="px-3.5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs bg-[var(--accent-soft)]"
            style={{ borderColor: 'var(--border-accent)' }}
          >
            <div>
              <div className="font-bold text-[var(--accent)] font-mono-num text-[11px]">
                USULAN AGENDA: {pendingProposal.title}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
                {pendingProposal.time} {pendingProposal.location ? `· ${pendingProposal.location}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Control
                onClick={async () => {
                  setSendError(null);
                  try {
                    await onAcceptProposal?.(pendingProposal.id);
                  } catch (err) {
                    setSendError(err instanceof Error ? err.message : 'Gagal menerima usulan agenda');
                  }
                }}
                className="ds-control--primary text-xs font-bold font-mono-num"
              >
                ✓ Accept ke Kalender
              </Control>
              <Control
                onClick={async () => {
                  setSendError(null);
                  try {
                    await onDeclineProposal?.(pendingProposal.id);
                  } catch (err) {
                    setSendError(err instanceof Error ? err.message : 'Gagal menolak usulan agenda');
                  }
                }}
                className="ds-control--outline text-xs font-mono-num"
              >
                Tolak
              </Control>
            </div>
          </div>
        )}

        {/* CHAT MESSAGES STREAM */}
        <div className="flex-1 p-4 overflow-y-auto space-y-3 themed-scroll bg-[var(--bg-void)]">
          {currentThread.messages.map((msg: BaileysChatMessage) => {
            const isMe = msg.isFromMe;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
              >
                <div className="text-[10px] font-mono-num mb-1 px-1 flex items-center gap-1.5 text-[var(--text-muted)]">
                  <span className="font-semibold" style={{ color: isMe ? 'var(--accent)' : 'var(--success)' }}>
                    {msg.senderName}
                  </span>
                  <span>·</span>
                  <span>{msg.timestamp}</span>
                </div>

                <div
                  className={`max-w-[82%] px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed border ${
                    isMe ? 'rounded-tr-xs' : 'rounded-tl-xs'
                  }`}
                  style={
                    isMe
                      ? {
                          background: 'var(--accent-soft)',
                          borderColor: 'var(--border-accent)',
                          color: 'var(--text-primary)',
                        }
                      : {
                          background: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }
                  }
                >
                  <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                </div>
              </div>
            );
          })}
          <div ref={messagesEndRef} />
        </div>

        {/* BOTTOM INPUT & SEND FORM */}
        <form
          onSubmit={handleSend}
          className="p-3 border-t flex items-center gap-2 bg-[var(--bg-panel)]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Ketik balasan... (Enter untuk kirim)"
            className="ds-field flex-1 text-xs"
            disabled={isSending}
            autoFocus
          />
          <Control
            type="submit"
            disabled={!inputText.trim() || isSending}
            className="ds-control--primary font-bold font-mono-num"
          >
            {isSending ? 'Mengirim...' : 'Kirim'}
          </Control>
          <Control
            onClick={onClose}
            className="ds-control--outline font-mono-num"
            title="Tutup Modal (Escape)"
          >
            Tutup
          </Control>
        </form>
      </div>
    </DialogPanel>
  );
}
