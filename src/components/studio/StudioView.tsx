import { Bot, Cpu, Layers, PanelRight, PanelTop, Send, ShieldCheck, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MAX_AGENT_PROMPT_CHARS, type AgentProgress, type AgentSource, type DispatchEngine } from '../../../shared/ai-protocol';
import { aiProviderLabels } from '../../lib/ai-provider-options';
import { dispatchStudioAgents, type AgentReply, type AgentRequest, type AgentRequestControls } from '../../lib/agent-client';
import { usePendingAction } from '../../lib/use-pending-action';
import type {
  AgentDispatchResponse,
  AgentRosterEntry,
  AgyAgentId,
  AiProviderCatalogSummary,
  ApprovalCard,
  AuditLogItem,
  ChatMessageItem,
  DomainKey,
  OfficeCodeHealth,
  OfficeEventNotification,
} from '../../types/llamrei';
import { OfficePanel } from '../OfficePanel';
import { TeamRoster } from '../TeamRoster';
import { Control } from '../ui/Control';

interface Props {
  messages: ChatMessageItem[];
  auditLogs: AuditLogItem[];
  aiProviders?: AiProviderCatalogSummary;
  agentRoster: AgentRosterEntry[];
  officeCodeHealth: OfficeCodeHealth | null;
  recentOfficeEvents: OfficeEventNotification[];
  officeBusyAction: 'start' | 'stop' | 'retry' | 'health' | null;
  officeError: string | null;
  onSendPrompt: (request: AgentRequest, controls: AgentRequestControls) => Promise<AgentReply>;
  onDispatchCompleted?: (response: AgentDispatchResponse) => void;
  onApproveAudit: (auditId: string) => Promise<void>;
  onUndoAudit: (auditId: string) => Promise<void>;
  onOpenMemory: (id: string) => void;
  onCheckOfficeHealth: () => Promise<void>;
  onStartOfficeCode: () => Promise<void>;
  onStopOfficeCode: () => Promise<void>;
  onRetryOfficeCode: () => Promise<void>;
}

const DOMAIN_OPTIONS: Array<{ value: DomainKey; label: string }> = [
  { value: 'platform', label: 'Platform / LLAMREI' },
  { value: 'skripsi', label: 'Skripsi S1' },
  { value: 'lk-feb', label: 'LK-FEB + Portal' },
  { value: 'kuliah', label: 'Tugas Kuliah' },
  { value: 'personal', label: 'Personal Command' },
  { value: 'trading', label: 'Trading / Forex (HOLD)' },
];

const UNDO_KINDS = new Set([
  'revert_scheduled_message',
  'delete_task',
  'delete_created_event',
  'restore_task_alarm',
  'restore_schedule',
  'restore_calendar_and_alarms',
]);

const ACTION_STATUS: Record<string, string> = {
  pending_approval: 'Perlu persetujuan',
  executing: 'Sedang diproses',
  approved_executed: 'Dijalankan',
  rejected: 'Ditolak',
  undone: 'Dibatalkan',
  failed: 'Perlu diperiksa',
};

function canUndo(log?: AuditLogItem): boolean {
  if (!log?.undo_payload_json || log.status !== 'approved_executed') return false;
  try {
    return UNDO_KINDS.has(JSON.parse(log.undo_payload_json)?.kind);
  } catch {
    return false;
  }
}

function readApproval(raw: string | null): ApprovalCard | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return typeof value?.auditId === 'string' && typeof value?.title === 'string' && typeof value?.summary === 'string'
      ? (value as ApprovalCard)
      : null;
  } catch {
    return null;
  }
}

function readSources(raw?: string | null): AgentSource[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is AgentSource =>
            typeof entry?.id === 'string' && /^S\d+$/.test(entry.id) && typeof entry.label === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

function stageLabel(stage: Extract<AgentProgress, { type: 'state' }>): string {
  if (stage.stage === 'tools') return `Membaca ${stage.label}…`;
  if (stage.stage === 'answering') return `Menyusun balasan · ${aiProviderLabels[stage.provider]}`;
  return 'Menyiapkan balasan…';
}

export function StudioView({
  messages,
  auditLogs,
  aiProviders,
  agentRoster,
  officeCodeHealth,
  recentOfficeEvents,
  officeBusyAction,
  officeError,
  onSendPrompt,
  onDispatchCompleted,
  onApproveAudit,
  onUndoAudit,
  onOpenMemory,
  onCheckOfficeHealth,
  onStartOfficeCode,
  onStopOfficeCode,
  onRetryOfficeCode,
}: Props) {
  const [mode, setMode] = useState<'chat' | 'dispatch'>('chat');
  const [studioLayout, setStudioLayout] = useState<'side' | 'top'>(() => {
    try {
      return window.localStorage.getItem('llamrei_studio_layout') === 'top' ? 'top' : 'side';
    } catch {
      return 'side';
    }
  });
  const [input, setInput] = useState('');
  const [selectedAgents, setSelectedAgents] = useState<AgyAgentId[]>(['researcher']);
  const [domain, setDomain] = useState<DomainKey>('platform');
  const [dispatchEngine, setDispatchEngine] = useState<DispatchEngine>('auto');
  const [parallel, setParallel] = useState(false);
  const [requireAudit, setRequireAudit] = useState(false);
  const [confirmTradingHold, setConfirmTradingHold] = useState(false);
  const [pending, setPending] = useState<{ prompt: string; text: string; label: string }>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [lastDispatch, setLastDispatch] = useState<AgentDispatchResponse | null>(null);

  const activeRequest = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const audit = usePendingAction();

  const assistantName = aiProviders?.assistantPersona === 'llamrei' ? 'LLAMREI' : 'JARVIS';
  const lastMessageId = messages.at(-1)?.id;

  useEffect(() => {
    if (scroller.current && followLatest.current) {
      scroller.current.scrollTop = scroller.current.scrollHeight;
    }
  }, [lastMessageId, pending]);

  useEffect(
    () => () => {
      activeRequest.current?.abort();
    },
    [],
  );

  function toggleAgent(agentId: AgyAgentId) {
    setSelectedAgents((prev) => {
      if (prev.includes(agentId)) {
        const next = prev.filter((id) => id !== agentId);
        return next.length > 0 ? next : prev;
      }
      return [...prev, agentId];
    });
  }

  async function submitStudioInput() {
    const prompt = input.trim();
    if (!prompt || activeRequest.current) return;
    if (prompt.length > MAX_AGENT_PROMPT_CHARS) {
      setFeedback({ error: true, text: `Perintah maksimal ${MAX_AGENT_PROMPT_CHARS} karakter.` });
      return;
    }
    if (mode === 'dispatch' && domain === 'trading' && !confirmTradingHold) {
      setFeedback({
        error: true,
        text: 'Domain trading berstatus HOLD. Centang konfirmasi eksplisit terlebih dahulu sebelum dispatch.',
      });
      return;
    }

    const controller = new AbortController();
    const requestId = crypto.randomUUID();
    activeRequest.current = controller;
    followLatest.current = true;
    setFeedback(undefined);

    if (mode === 'dispatch') {
      setPending({
        prompt,
        text: '',
        label: `Mengirim tugas ke ${selectedAgents.join(', ')} (${domain})…`,
      });
      try {
        const result = await dispatchStudioAgents(
          {
            goal: prompt,
            agents: selectedAgents,
            domain,
            engine: dispatchEngine,
            parallel,
            requestId,
            requireAudit,
            ...(domain === 'trading' ? { confirmTradingHold } : {}),
          },
          controller.signal,
        );
        setLastDispatch(result);
        setInput('');
        onDispatchCompleted?.(result);
        if (result.circuitBreakerTripped) {
          setFeedback({
            error: true,
            text: `Circuit breaker 3 iterasi aktif (RAM tersedia ${result.memoryAvailableMb} MB). Periksa laporan eskalasi.`,
          });
        } else {
          setFeedback({
            text: `Selesai (${result.iterations} iterasi · konkurensi ${result.concurrencyUsed} · RAM tersedia ${result.memoryAvailableMb} MB).`,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) {
          setFeedback({ text: 'Dispatch dibatalkan.' });
        } else {
          const msg = err instanceof Error ? err.message : 'Gagal menjalankan dispatch multi-agen.';
          setFeedback({ error: true, text: msg });
        }
      } finally {
        activeRequest.current = null;
        setPending(undefined);
      }
      return;
    }

    setPending({ prompt, text: '', label: 'Menyiapkan balasan…' });
    try {
      await onSendPrompt(
        {
          prompt,
          requestId,
          contextAttachment: { studioDomain: domain, selectedAgents },
          providerOverride: aiProviders?.activeProvider ?? 'auto',
        },
        {
          signal: controller.signal,
          onProgress(progress) {
            if (controller.signal.aborted) return;
            setPending((current) => {
              if (!current) return current;
              return progress.type === 'delta'
                ? { ...current, text: current.text + progress.text }
                : { ...current, text: '', label: stageLabel(progress) };
            });
          },
        },
      );
      setInput('');
    } catch (err) {
      setFeedback(
        controller.signal.aborted
          ? { text: 'Balasan dihentikan.' }
          : {
              error: true,
              text: err instanceof Error ? err.message : 'Balasan terhenti. Periksa koneksi dan coba lagi.',
            },
      );
    } finally {
      activeRequest.current = null;
      setPending(undefined);
    }
  }

  return (
    <div
      data-testid="studio-view"
      className={`studio-layout ${studioLayout === 'top' ? 'studio-layout--top' : ''}`}
    >
      <div className="studio-main-column min-w-0 space-y-4">
        <section aria-label="Konsol Antigravity Studio" className="themed-card flex flex-col overflow-hidden">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2.5 sm:px-4">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <Bot size={19} aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-base font-semibold text-[var(--text-primary)]">Antigravity Studio</h1>
                <p className="text-xs text-[var(--text-secondary)]">
                  Orkestrasi agen agy terhubung ke OfficeCode &amp; Roster Langsung
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <Control
                className="ds-control--outline !h-9 !px-2.5 text-xs"
                title={studioLayout === 'top' ? 'Kembalikan ke tata letak bersebelahan' : 'Tampilkan OfficeCode lebar penuh di atas'}
                onClick={() => {
                  const next = studioLayout === 'top' ? 'side' : 'top';
                  setStudioLayout(next);
                  try {
                    window.localStorage.setItem('llamrei_studio_layout', next);
                  } catch {
                    // ignore
                  }
                }}
              >
                {studioLayout === 'top' ? <PanelRight size={14} aria-hidden="true" /> : <PanelTop size={14} aria-hidden="true" />}
                <span>{studioLayout === 'top' ? 'Samping' : 'Stage Lebar'}</span>
              </Control>
              <Control
                className="ds-segment !h-9"
                aria-pressed={mode === 'chat'}
                onClick={() => setMode('chat')}
              >
                <Bot size={15} aria-hidden="true" />
                <span>Chat @llamrei</span>
              </Control>
              <Control
                className="ds-segment !h-9"
                aria-pressed={mode === 'dispatch'}
                onClick={() => setMode('dispatch')}
              >
                <Layers size={15} aria-hidden="true" />
                <span>Dispatch Tim</span>
              </Control>
            </div>
          </header>

          {mode === 'dispatch' && (
            <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 text-xs sm:px-4">
              <label className="flex items-center gap-2 font-medium text-[var(--text-secondary)]">
                <span>Domain</span>
                <select
                  aria-label="Domain workspace"
                  value={domain}
                  onChange={(ev) => {
                    setDomain(ev.target.value as DomainKey);
                    setConfirmTradingHold(false);
                  }}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-void)] px-2 py-1 text-xs text-[var(--text-primary)]"
                >
                  {DOMAIN_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 font-medium text-[var(--text-secondary)]">
                <span>Engine</span>
                <select
                  aria-label="Engine eksekusi tim"
                  value={dispatchEngine}
                  onChange={(ev) => setDispatchEngine(ev.target.value as DispatchEngine)}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-void)] px-2 py-1 text-xs text-[var(--text-primary)]"
                >
                  <option value="auto">Otomatis (AGY → OpenCode)</option>
                  <option value="antigravity_cli">Antigravity (agy)</option>
                  <option value="opencode_cli">OpenCode CLI ($0 Gratis)</option>
                </select>
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-[var(--text-secondary)]">Agen:</span>
                {agentRoster.map((ag) => {
                  const active = selectedAgents.includes(ag.id);
                  return (
                    <button
                      key={ag.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleAgent(ag.id)}
                      className={`min-h-7 rounded-md px-2 font-mono-num text-[11px] transition-colors ${
                        active
                          ? 'bg-[var(--accent)] font-semibold text-[var(--accent-fg)]'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {ag.id}
                    </button>
                  );
                })}
              </div>

              <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={parallel}
                  onChange={(ev) => setParallel(ev.target.checked)}
                />
                <Cpu size={13} aria-hidden="true" />
                <span>Paralel (maks 2 jika RAM ≥ 600 MB)</span>
              </label>

              <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={requireAudit}
                  onChange={(ev) => setRequireAudit(ev.target.checked)}
                />
                <ShieldCheck size={13} aria-hidden="true" />
                <span>Audit 3-iterasi</span>
              </label>

              {domain === 'trading' && (
                <label className="flex items-center gap-1.5 font-medium text-[var(--warning)]">
                  <input
                    type="checkbox"
                    checked={confirmTradingHold}
                    onChange={(ev) => setConfirmTradingHold(ev.target.checked)}
                  />
                  <span>Konfirmasi eksplisit override HOLD Trading</span>
                </label>
              )}
            </div>
          )}

          {audit.error && (
            <p className="ds-note mx-3 mt-2" role="alert">
              {audit.error}
            </p>
          )}

          <div
            ref={scroller}
            role="region"
            aria-label="Percakapan Antigravity Studio"
            tabIndex={0}
            onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
              followLatest.current = scrollHeight - scrollTop - clientHeight < 64;
            }}
            className="themed-scroll max-h-[340px] min-h-[220px] space-y-3 overflow-y-auto px-3 py-3 sm:px-4"
          >
            {!messages.length && !pending && (
              <p className="py-6 text-center text-sm text-[var(--text-secondary)]">
                Belum ada percakapan. Ketik perintah untuk @llamrei atau pilih Dispatch Tim.
              </p>
            )}

            {messages.slice(-24).map((message) => {
              const card = readApproval(message.approval_card_json);
              const sources = readSources(message.source_refs_json);
              const fromUser = message.role === 'user';

              return (
                <div key={message.id} className="space-y-2">
                  <article
                    className={`space-y-1 rounded-lg px-3 py-2 [overflow-wrap:anywhere] ${
                      fromUser
                        ? 'ml-6 bg-[var(--accent-soft)]'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-card)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--text-muted)]">
                      <span className="font-semibold text-[var(--text-secondary)]">
                        {fromUser ? 'Anda' : message.role === 'assistant' ? assistantName : 'Sistem'}
                      </span>
                      {message.model_used && <span className="font-mono-num">{message.model_used}</span>}
                    </div>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
                    {!!sources.length && (
                      <ul aria-label="Sumber balasan" className="flex flex-wrap gap-1 pt-1">
                        {sources.map(({ id, label, memoryId }) => (
                          <li
                            key={id}
                            className="min-w-0 rounded-md bg-[var(--bg-elevated)] px-2 py-1 text-xs text-[var(--text-secondary)]"
                          >
                            {typeof memoryId === 'string' && /^mem_[a-f\d-]{36}$/.test(memoryId) ? (
                              <button
                                type="button"
                                className="min-h-8 rounded text-left hover:underline"
                                onClick={() => onOpenMemory(memoryId)}
                              >
                                {id} · {label}
                              </button>
                            ) : (
                              <>
                                {id} · {label}
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </article>

                  {card && (
                    <section aria-label={card.title} className="themed-card space-y-2 p-3 [overflow-wrap:anywhere]">
                      <p
                        className={`text-xs font-semibold ${
                          card.status === 'pending_approval' ? 'text-[var(--warning)]' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {ACTION_STATUS[card.status] ?? card.status}
                      </p>
                      <h3 className="text-sm font-semibold">{card.title}</h3>
                      <p className="whitespace-pre-wrap text-sm text-[var(--text-secondary)]">{card.summary}</p>
                      {card.status === 'pending_approval' && (
                        <Control
                          className="ds-control--primary"
                          disabled={!!audit.pending}
                          onClick={() =>
                            void audit.run(
                              card.auditId,
                              () => onApproveAudit(card.auditId),
                              'Persetujuan gagal dijalankan.',
                            )
                          }
                        >
                          {audit.pending === card.auditId ? 'Memproses…' : 'Setujui dan jalankan'}
                        </Control>
                      )}
                      {canUndo(auditLogs.find(({ id }) => id === card.auditId)) && (
                        <Control
                          className="ds-control--outline"
                          disabled={!!audit.pending}
                          onClick={() =>
                            void audit.run(
                              card.auditId,
                              () => onUndoAudit(card.auditId),
                              'Pembatalan gagal dijalankan.',
                            )
                          }
                        >
                          Batalkan aksi
                        </Control>
                      )}
                    </section>
                  )}
                </div>
              );
            })}

            {pending && (
              <div className="space-y-2 [overflow-wrap:anywhere]">
                <article className="ml-6 space-y-1 rounded-lg bg-[var(--accent-soft)] px-3 py-2">
                  <p className="text-xs font-semibold text-[var(--text-secondary)]">Anda</p>
                  <p className="whitespace-pre-wrap text-sm">{pending.prompt}</p>
                </article>
                <article
                  aria-label="Balasan sementara Studio"
                  className="space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2"
                >
                  <p role="status" className="text-xs font-medium text-[var(--text-secondary)]">
                    {pending.label}
                  </p>
                  {pending.text && <p className="whitespace-pre-wrap text-sm leading-relaxed">{pending.text}</p>}
                </article>
              </div>
            )}
          </div>

          {lastDispatch && (
            <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-secondary)] sm:px-4">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-[var(--text-primary)]">Ringkasan Dispatch:</strong>
                {lastDispatch.runs.map((run, idx) => (
                  <span
                    key={`${run.agent}-${idx}`}
                    className="font-mono-num rounded bg-[var(--bg-panel)] px-1.5 py-0.5 text-[11px]"
                  >
                    {run.agent}:{run.status}
                    {run.auditVerdict ? ` (${run.auditVerdict})` : ''}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3 sm:px-4">
            {feedback && (
              <p className="ds-note" role={feedback.error ? 'alert' : 'status'}>
                {feedback.text}
              </p>
            )}
            <form
              data-testid="studio-chat-form"
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void submitStudioInput();
              }}
            >
              <textarea
                data-testid="studio-chat-input"
                aria-label={mode === 'dispatch' ? 'Instruksi dispatch multi-agen' : 'Pesan ke Studio LLAMREI'}
                className="ds-field min-h-16 resize-y"
                rows={2}
                maxLength={MAX_AGENT_PROMPT_CHARS}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                    event.preventDefault();
                    void submitStudioInput();
                  }
                }}
                placeholder={
                  mode === 'dispatch'
                    ? `Kirim tugas ke ${selectedAgents.join(', ')} di domain ${domain}…`
                    : `Ketik perintah untuk ${assistantName} di Antigravity Studio…`
                }
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--text-muted)]">
                  {mode === 'dispatch'
                    ? `Target: ${selectedAgents.join(', ')} · Domain: ${domain}`
                    : 'Mode Chat langsung terhubung ke bridge OfficeCode'}
                </span>
                {pending ? (
                  <Control
                    key="stop-studio"
                    className="ds-control--outline"
                    onClick={() => activeRequest.current?.abort()}
                  >
                    <Square size={14} aria-hidden="true" />
                    <span>Hentikan</span>
                  </Control>
                ) : (
                  <Control
                    key="send-studio"
                    type="button"
                    className="ds-control--primary"
                    disabled={!input.trim()}
                    onClick={() => void submitStudioInput()}
                  >
                    <Send size={14} aria-hidden="true" />
                    <span>{mode === 'dispatch' ? 'Jalankan Dispatch' : 'Kirim'}</span>
                  </Control>
                )}
              </div>
            </form>
          </div>
        </section>

        <TeamRoster
          agents={agentRoster}
          selectedAgents={selectedAgents}
          onToggleSelectAgent={toggleAgent}
        />
      </div>

      <div className="studio-office-column">
        <OfficePanel
          health={officeCodeHealth}
          recentEvents={recentOfficeEvents}
          busyAction={officeBusyAction}
          errorMessage={officeError}
          layoutMode={studioLayout}
          onCheckHealth={onCheckOfficeHealth}
          onStart={onStartOfficeCode}
          onStop={onStopOfficeCode}
          onRetry={onRetryOfficeCode}
        />
      </div>
    </div>
  );
}
