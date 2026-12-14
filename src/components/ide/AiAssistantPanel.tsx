import { Bot, Check, Send, ShieldCheck, Sparkles, Undo2, Wand2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { AgentReply, AgentRequest, AgentRequestControls } from '../../lib/agent-client';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import type {
  AgentRosterEntry,
  AgyAgentId,
  AuditLogItem,
  ChatMessageItem,
  DomainKey,
  OfficeCodeHealth,
  OfficeEventNotification,
} from '../../types/llamrei';
import { Control } from '../ui/Control';
import type { AiEditProposal } from './types';

interface AiAssistantPanelProps {
  workspaceId: string;
  activeFilePath: string | null;
  messages: ChatMessageItem[];
  auditLogs: AuditLogItem[];
  agentRoster: AgentRosterEntry[];
  officeCodeHealth: OfficeCodeHealth | null;
  recentOfficeEvents: OfficeEventNotification[];
  onSendPrompt?: (request: AgentRequest, controls: AgentRequestControls) => Promise<AgentReply>;
  onApproveAudit?: (auditId: string) => Promise<void>;
  onUndoAudit?: (auditId: string) => Promise<void>;
  onProposeEdit: (proposal: AiEditProposal) => void;
}

const AGENT_OPTIONS: Array<{ id: AgyAgentId; label: string }> = [
  { id: 'llamrei', label: 'LLAMREI' },
  { id: 'researcher', label: 'Researcher' },
  { id: 'independent-auditor', label: 'Auditor' },
  { id: 'skripsi-specialist', label: 'Skripsi' },
];

export function AiAssistantPanel({
  workspaceId,
  activeFilePath,
  messages,
  auditLogs,
  agentRoster,
  officeCodeHealth,
  recentOfficeEvents,
  onSendPrompt,
  onApproveAudit,
  onUndoAudit,
  onProposeEdit,
}: AiAssistantPanelProps) {
  const [selectedAgent, setSelectedAgent] = useState<AgyAgentId>('llamrei');
  const [domain, setDomain] = useState<DomainKey>('platform');
  const [prompt, setPrompt] = useState('');
  const [editInstruction, setEditInstruction] = useState('');
  const [busy, setBusy] = useState<'chat' | 'propose' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendingApprovals = auditLogs.filter((l) => l.status === 'pending_approval');
  const recentMessages = messages.slice(-8);

  const handleChatSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || !onSendPrompt) return;
    setBusy('chat');
    setError(null);
    const controller = new AbortController();
    try {
      await onSendPrompt(
        {
          prompt: text,
          requestId: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `ide-${Date.now()}`,
          contextAttachment: {
            workspaceId,
            domain,
            agent: selectedAgent,
            ...(activeFilePath ? { activeFilePath } : {}),
          },
          providerOverride: 'auto',
        },
        { signal: controller.signal, onProgress: () => undefined },
      );
      setPrompt('');
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal mengirim perintah ke LLAMREI Core.'));
    } finally {
      setBusy(null);
    }
  };

  const handleProposeFileEdit = async () => {
    if (!workspaceId || !activeFilePath) return;
    const instruction = editInstruction.trim() || 'Perbaiki atau rapikan file ini dengan aman.';
    setBusy('propose');
    setError(null);
    try {
      const proposal = await apiRequest<AiEditProposal>('/api/ide/ai/propose-edit', {
        method: 'POST',
        body: {
          workspace: workspaceId,
          path: activeFilePath,
          instruction,
          agent: selectedAgent,
        },
      });
      onProposeEdit({ ...proposal, instruction });
      setEditInstruction('');
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal membuat usulan edit AI untuk file aktif.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--surface)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Sparkles size={14} className="text-[var(--intelligence)]" aria-hidden="true" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">AI Workspace</span>
        </div>
        <span className="font-mono-num rounded bg-[var(--elevated)] px-1.5 py-0.5 text-[10px] text-[var(--core)]">
          {officeCodeHealth?.online ? 'OfficeCode ON' : 'Core Harness'}
        </span>
      </div>

      {/* Agent & Domain Controls */}
      <div className="grid grid-cols-2 gap-1.5 border-b border-[var(--border)] p-2">
        <select
          aria-label="Pilih agen AI"
          value={selectedAgent}
          onChange={(e) => setSelectedAgent(e.target.value as AgyAgentId)}
          className="h-8 rounded-md border border-[var(--border)] bg-[var(--void)] px-2 text-xs text-[var(--text-primary)]"
        >
          {AGENT_OPTIONS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Pilih domain konteks"
          value={domain}
          onChange={(e) => setDomain(e.target.value as DomainKey)}
          className="h-8 rounded-md border border-[var(--border)] bg-[var(--void)] px-2 text-xs text-[var(--text-primary)]"
        >
          <option value="platform">Platform</option>
          <option value="skripsi">Skripsi</option>
          <option value="lk-feb">LK-FEB</option>
          <option value="kuliah">Kuliah</option>
          <option value="personal">Personal</option>
          <option value="trading">Trading (HOLD)</option>
        </select>
      </div>

      {/* Modify Active File with AI */}
      <div className="space-y-1.5 border-b border-[var(--border)] bg-[var(--void)] p-2.5">
        <div className="flex items-center justify-between gap-1 text-[11px]">
          <span className="font-semibold text-[var(--agent)]">Modify active file with AI</span>
          <span className="truncate font-mono-num text-[var(--text-secondary)]">
            {activeFilePath ? activeFilePath.split('/').pop() : 'Belum ada file'}
          </span>
        </div>
        <div className="flex gap-1.5">
          <input
            value={editInstruction}
            onChange={(e) => setEditInstruction(e.target.value)}
            placeholder={activeFilePath ? 'Instruksi edit (mis. tambah log)…' : 'Buka file dulu'}
            disabled={!activeFilePath || busy !== null}
            aria-label="Instruksi edit file dengan AI"
            className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--text-primary)] disabled:opacity-50"
          />
          <Control
            className="ds-control--primary !h-8 !px-2.5 text-xs"
            disabled={!activeFilePath || busy !== null}
            onClick={() => void handleProposeFileEdit()}
            title="Buat diff usulan AI untuk ditinjau sebelum disimpan"
          >
            <Wand2 size={12} aria-hidden="true" />
            <span>{busy === 'propose' ? 'Membuat…' : 'Propose'}</span>
          </Control>
        </div>
      </div>

      {error && (
        <p role="alert" className="border-b border-[var(--border)] bg-red-500/10 px-3 py-1.5 text-xs text-[var(--critical)]">
          {error}
        </p>
      )}

      {/* Pending Approvals + Agent Roster + Chat Feed */}
      <div className="themed-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
        {pendingApprovals.length > 0 && (
          <div className="space-y-1.5">
            <p className="flex items-center gap-1 text-[11px] font-semibold text-[var(--attention)]">
              <ShieldCheck size={12} aria-hidden="true" />
              <span>Perlu Persetujuan ({pendingApprovals.length})</span>
            </p>
            {pendingApprovals.slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-md border border-[var(--border)] bg-[var(--void)] p-2 text-xs">
                <p className="font-mono-num font-semibold text-[var(--text-primary)]">{item.tool_name}</p>
                <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                  {item.user_command}
                </p>
                <div className="mt-1.5 flex gap-1.5">
                  {onApproveAudit && (
                    <Control className="ds-control--primary !h-7 !px-2 text-[11px]" onClick={() => void onApproveAudit(item.id)}>
                      <Check size={11} aria-hidden="true" />
                      <span>Setujui</span>
                    </Control>
                  )}
                  {onUndoAudit && (
                    <Control className="ds-control--outline !h-7 !px-2 text-[11px]" onClick={() => void onUndoAudit(item.id)}>
                      <Undo2 size={11} aria-hidden="true" />
                      <span>Batal</span>
                    </Control>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {agentRoster.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {agentRoster.map((ag) => (
              <span
                key={ag.id}
                className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--void)] px-1.5 py-0.5 font-mono-num text-[10px] text-[var(--text-secondary)]"
              >
                <span
                  className="size-1.5 rounded-full"
                  style={{
                    backgroundColor:
                      ag.status === 'working'
                        ? 'var(--core)'
                        : ag.status === 'waiting-approval'
                          ? 'var(--attention)'
                          : 'var(--success)',
                  }}
                />
                {ag.id}
              </span>
            ))}
          </div>
        )}

        {recentOfficeEvents.length > 0 && (
          <div className="rounded-md border border-[var(--border)] bg-[var(--void)] p-2">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Tool Activity
            </p>
            <ul className="space-y-1">
              {recentOfficeEvents.slice(0, 3).map((ev, i) => (
                <li key={`${ev.sessionId}-${i}`} className="truncate font-mono-num text-[11px] text-[var(--text-secondary)]">
                  <span className="text-[var(--agent)]">{ev.agent}</span> · {ev.toolName}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2">
          {recentMessages.length === 0 ? (
            <div className="rounded-md border border-dashed border-[var(--border)] p-3 text-center text-xs text-[var(--text-secondary)]">
              <Bot size={16} className="mx-auto mb-1 text-[var(--intelligence)]" aria-hidden="true" />
              Kirim prompt ke LLAMREI atau gunakan <strong>Propose</strong> untuk mengedit file aktif.
            </div>
          ) : (
            recentMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-lg border p-2 text-xs ${
                  msg.role === 'user'
                    ? 'ml-4 border-[var(--border-accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'mr-2 border-[var(--border)] bg-[var(--void)] text-[var(--text-primary)]'
                }`}
              >
                <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {msg.role === 'user' ? 'Anda' : 'LLAMREI'}
                </p>
                <p className="whitespace-pre-wrap break-words leading-relaxed">{msg.content}</p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Chat Input */}
      <form onSubmit={(e) => void handleChatSubmit(e)} className="flex items-center gap-1.5 border-t border-[var(--border)] p-2">
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Tanya / instruksi agen…"
          disabled={busy !== null || !onSendPrompt}
          aria-label="Prompt AI Workspace"
          className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--void)] px-2.5 text-xs text-[var(--text-primary)]"
        />
        <Control type="submit" className="ds-control--primary !h-8 !px-2.5 text-xs" disabled={busy !== null || !prompt.trim() || !onSendPrompt}>
          <Send size={12} aria-hidden="true" />
        </Control>
      </form>
    </div>
  );
}
