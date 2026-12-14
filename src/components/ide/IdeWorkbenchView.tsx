import { Code2, FolderTree, GitBranch, PanelBottom, PanelRight, Sparkles, Terminal } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AgentReply, AgentRequest, AgentRequestControls } from '../../lib/agent-client';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import type {
  AgentRosterEntry,
  AuditLogItem,
  ChatMessageItem,
  OfficeCodeHealth,
  OfficeEventNotification,
} from '../../types/llamrei';
import { Control } from '../ui/Control';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { AiAssistantPanel } from './AiAssistantPanel';
import { CodeEditorTabs } from './CodeEditorTabs';
import { FileExplorer } from './FileExplorer';
import { GitPanel } from './GitPanel';
import { TerminalPanel } from './TerminalPanel';
import type { AiEditProposal, EditorTab, IdeFileResponse, IdeSaveResponse, IdeWorkspace } from './types';

interface IdeWorkbenchViewProps {
  messages?: ChatMessageItem[];
  auditLogs?: AuditLogItem[];
  agentRoster?: AgentRosterEntry[];
  officeCodeHealth?: OfficeCodeHealth | null;
  recentOfficeEvents?: OfficeEventNotification[];
  onSendPrompt?: (request: AgentRequest, controls: AgentRequestControls) => Promise<AgentReply>;
  onApproveAudit?: (auditId: string) => Promise<void>;
  onUndoAudit?: (auditId: string) => Promise<void>;
}

export function IdeWorkbenchView({
  messages = [],
  auditLogs = [],
  agentRoster = [],
  officeCodeHealth = null,
  recentOfficeEvents = [],
  onSendPrompt,
  onApproveAudit,
  onUndoAudit,
}: IdeWorkbenchViewProps) {
  const [workspaces, setWorkspaces] = useState<IdeWorkspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string>('');
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [savingPath, setSavingPath] = useState<string | null>(null);

  const [aiProposal, setAiProposal] = useState<AiEditProposal | null>(null);
  const [applyingProposal, setApplyingProposal] = useState(false);

  const [sidePanel, setSidePanel] = useState<'explorer' | 'git'>('explorer');
  const [showTerminal, setShowTerminal] = useState(true);
  const [showAiPanel, setShowAiPanel] = useState(true);
  const [mobilePane, setMobilePane] = useState<'explorer' | 'editor' | 'ai' | 'git' | 'terminal'>('editor');

  const loadWorkspaces = useCallback(async () => {
    setLoadingWorkspaces(true);
    setError(null);
    try {
      const res = await apiRequest<{ workspaces: IdeWorkspace[] }>('/api/ide/workspaces');
      setWorkspaces(res.workspaces);
      const firstValid = res.workspaces.find((w) => w.exists) ?? res.workspaces[0];
      setWorkspaceId((current) => current || firstValid?.id || '');
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal memuat daftar workspace LLAMREI IDE.'));
    } finally {
      setLoadingWorkspaces(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const openFile = useCallback(
    async (relPath: string, reloadIfOpen = false) => {
      if (!workspaceId) return;
      const existing = tabs.find((t) => t.path === relPath);
      if (existing && !reloadIfOpen) {
        setActivePath(relPath);
        setMobilePane('editor');
        return;
      }
      setError(null);
      try {
        const qs = new URLSearchParams({ workspace: workspaceId, path: relPath });
        const file = await apiRequest<IdeFileResponse>(`/api/ide/file?${qs.toString()}`);
        const nextTab: EditorTab = {
          path: file.path,
          content: file.content,
          savedContent: file.content,
          sha256: file.sha256,
          mtimeMs: file.mtimeMs,
          language: file.language,
          dirty: false,
          conflict: false,
        };
        setTabs((prev) => {
          const idx = prev.findIndex((t) => t.path === file.path);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = nextTab;
            return copy;
          }
          return [...prev, nextTab];
        });
        setActivePath(file.path);
        setMobilePane('editor');
      } catch (err) {
        setError(apiErrorMessage(err, `Gagal membuka file ${relPath}.`));
      }
    },
    [tabs, workspaceId],
  );

  const handleSaveTab = useCallback(
    async (path: string, forceOverwrite = false) => {
      const tab = tabs.find((t) => t.path === path);
      if (!tab || !workspaceId) return;
      setSavingPath(path);
      setError(null);
      try {
        const body: Record<string, unknown> = {
          workspace: workspaceId,
          path: tab.path,
          content: tab.content,
        };
        if (!forceOverwrite) {
          body.expectedSha256 = tab.sha256;
          body.expectedMtimeMs = tab.mtimeMs;
        }
        const saved = await apiRequest<IdeSaveResponse>('/api/ide/file', {
          method: 'POST',
          body,
        });
        setTabs((prev) =>
          prev.map((t) =>
            t.path === path
              ? {
                  ...t,
                  savedContent: t.content,
                  sha256: saved.sha256,
                  mtimeMs: saved.mtimeMs,
                  dirty: false,
                  conflict: false,
                }
              : t,
          ),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('409') || msg.toLowerCase().includes('conflict')) {
          setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, conflict: true } : t)));
        } else {
          setError(apiErrorMessage(err, `Gagal menyimpan ${path}.`));
        }
      } finally {
        setSavingPath(null);
      }
    },
    [tabs, workspaceId],
  );

  const handleAcceptProposal = async () => {
    if (!aiProposal || !workspaceId) return;
    setApplyingProposal(true);
    setError(null);
    try {
      const res = await apiRequest<IdeSaveResponse & { auditId?: string }>('/api/ide/ai/apply-edit', {
        method: 'POST',
        body: {
          workspace: workspaceId,
          path: aiProposal.path,
          proposalId: aiProposal.proposalId,
          afterContent: aiProposal.afterContent,
          expectedSha256: aiProposal.expectedSha256,
        },
      });
      setTabs((prev) =>
        prev.map((t) =>
          t.path === aiProposal.path
            ? {
                ...t,
                content: aiProposal.afterContent,
                savedContent: aiProposal.afterContent,
                sha256: res.sha256,
                mtimeMs: res.mtimeMs,
                dirty: false,
                conflict: false,
              }
            : t,
        ),
      );
      setAiProposal(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('409') || msg.toLowerCase().includes('conflict')) {
        setTabs((prev) => prev.map((t) => (t.path === aiProposal.path ? { ...t, conflict: true } : t)));
      }
      setError(apiErrorMessage(err, 'Gagal menerapkan edit AI ke file.'));
    } finally {
      setApplyingProposal(false);
    }
  };

  const handleFileDeleted = (deletedPath: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== deletedPath && !t.path.startsWith(`${deletedPath}/`));
      if (activePath && (activePath === deletedPath || activePath.startsWith(`${deletedPath}/`))) {
        setActivePath(next[next.length - 1]?.path ?? null);
      }
      return next;
    });
    if (aiProposal?.path === deletedPath) setAiProposal(null);
  };

  const handleWorkspaceChange = (nextId: string) => {
    setWorkspaceId(nextId);
    setTabs([]);
    setActivePath(null);
    setAiProposal(null);
    setError(null);
  };

  if (loadingWorkspaces) {
    return <p role="status" className="text-sm text-[var(--text-secondary)]">Memuat LLAMREI IDE…</p>;
  }

  if (error && workspaces.length === 0) {
    return <ErrorState title="LLAMREI IDE belum siap" message={error} onRetry={() => void loadWorkspaces()} />;
  }

  if (workspaces.length === 0) {
    return (
      <EmptyState
        icon={Code2}
        title="Belum ada workspace terdaftar"
        description="Periksa konfigurasi domain workspace di LLAMREI Core."
      />
    );
  }

  return (
    <section
      aria-label="Unified LLAMREI IDE"
      className="flex h-[calc(100dvh-6.5rem)] min-h-[34rem] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Code2 size={16} className="text-[var(--core)]" aria-hidden="true" />
            <span>LLAMREI IDE</span>
          </span>
          <select
            aria-label="Pilih workspace IDE"
            value={workspaceId}
            onChange={(e) => handleWorkspaceChange(e.target.value)}
            className="h-9 max-w-[16rem] rounded-lg border border-[var(--border)] bg-[var(--void)] px-2.5 text-xs text-[var(--text-primary)]"
          >
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id} disabled={!ws.exists}>
                {ws.name} {ws.exists ? '' : '(tidak ditemukan)'}
              </option>
            ))}
          </select>
          {activePath && (
            <span className="hidden md:inline truncate font-mono-num text-xs text-[var(--text-secondary)]">
              {activePath}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Control
            aria-pressed={showTerminal}
            className="hidden lg:inline-flex !h-8 !px-2.5 text-xs ds-control--outline"
            onClick={() => setShowTerminal((v) => !v)}
          >
            <PanelBottom size={13} aria-hidden="true" />
            <span>Terminal</span>
          </Control>
          <Control
            aria-pressed={showAiPanel}
            className="hidden lg:inline-flex !h-8 !px-2.5 text-xs ds-control--outline"
            onClick={() => setShowAiPanel((v) => !v)}
          >
            <PanelRight size={13} className="text-[var(--intelligence)]" aria-hidden="true" />
            <span>AI</span>
          </Control>
        </div>
      </header>

      {error && (
        <p role="alert" className="border-b border-[var(--border)] bg-red-500/10 px-3 py-1.5 text-xs text-[var(--critical)]">
          {error}
        </p>
      )}

      {/* Mobile / Tablet Pane Switcher */}
      <div role="group" aria-label="Panel IDE" className="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--void)] p-1.5 lg:hidden">
        {(
          [
            { id: 'explorer', label: 'Files', icon: FolderTree },
            { id: 'editor', label: 'Editor', icon: Code2 },
            { id: 'ai', label: 'AI', icon: Sparkles },
            { id: 'git', label: 'Git', icon: GitBranch },
            { id: 'terminal', label: 'Term', icon: Terminal },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={mobilePane === id}
            onClick={() => setMobilePane(id)}
            className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 text-xs font-medium ${
              mobilePane === id
                ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Icon size={13} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* 4-Pane Layout */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* LEFT PANE: Explorer / Search / Git */}
        <aside
          aria-label="Explorer dan Git"
          className={`min-h-0 flex-col border-[var(--border)] bg-[var(--surface)] lg:flex lg:w-60 xl:w-64 lg:shrink-0 lg:border-r ${
            mobilePane === 'explorer' || mobilePane === 'git' ? 'flex flex-1 lg:flex-none' : 'hidden'
          }`}
        >
          <div className="hidden lg:flex border-b border-[var(--border)] p-1 gap-1">
            <button
              type="button"
              aria-pressed={sidePanel === 'explorer'}
              onClick={() => setSidePanel('explorer')}
              className={`flex flex-1 items-center justify-center gap-1 rounded py-1 text-xs font-medium ${
                sidePanel === 'explorer' ? 'bg-[var(--elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <FolderTree size={13} aria-hidden="true" />
              <span>Files</span>
            </button>
            <button
              type="button"
              aria-pressed={sidePanel === 'git'}
              onClick={() => setSidePanel('git')}
              className={`flex flex-1 items-center justify-center gap-1 rounded py-1 text-xs font-medium ${
                sidePanel === 'git' ? 'bg-[var(--elevated)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <GitBranch size={13} aria-hidden="true" />
              <span>Git</span>
            </button>
          </div>

          <div className="min-h-0 flex-1">
            {mobilePane === 'git' || (mobilePane !== 'explorer' && sidePanel === 'git') ? (
              <GitPanel workspaceId={workspaceId} onOpenFile={(p) => void openFile(p)} />
            ) : (
              <FileExplorer
                workspaceId={workspaceId}
                activeFilePath={activePath}
                onOpenFile={(p) => void openFile(p)}
                onFileDeleted={handleFileDeleted}
              />
            )}
          </div>
        </aside>

        {/* CENTER PANE + BOTTOM TERMINAL */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className={`min-h-0 flex-1 ${mobilePane === 'editor' ? 'block' : 'hidden lg:block'}`}>
            <CodeEditorTabs
              tabs={tabs}
              activePath={activePath}
              savingPath={savingPath}
              aiProposal={aiProposal}
              applyingProposal={applyingProposal}
              onSelectTab={setActivePath}
              onCloseTab={(path) => {
                setTabs((prev) => {
                  const next = prev.filter((t) => t.path !== path);
                  if (activePath === path) {
                    setActivePath(next[next.length - 1]?.path ?? null);
                  }
                  return next;
                });
              }}
              onChangeContent={(path, nextContent) => {
                setTabs((prev) =>
                  prev.map((t) =>
                    t.path === path ? { ...t, content: nextContent, dirty: nextContent !== t.savedContent } : t,
                  ),
                );
              }}
              onSaveTab={handleSaveTab}
              onReloadTab={(path) => openFile(path, true)}
              onAcceptProposal={handleAcceptProposal}
              onRejectProposal={() => setAiProposal(null)}
            />
          </div>

          <div
            className={`${
              mobilePane === 'terminal'
                ? 'flex flex-1 min-h-0'
                : showTerminal
                  ? 'hidden lg:flex lg:h-52 lg:shrink-0'
                  : 'hidden'
            }`}
          >
            <div className="min-h-0 flex-1">
              <TerminalPanel workspaceId={workspaceId} />
            </div>
          </div>
        </div>

        {/* RIGHT PANE: Integrated AI Workspace */}
        <aside
          aria-label="Integrated AI Workspace"
          className={`min-h-0 flex-col border-[var(--border)] bg-[var(--surface)] lg:w-72 xl:w-80 lg:shrink-0 lg:border-l ${
            mobilePane === 'ai'
              ? 'flex flex-1 lg:flex-none'
              : showAiPanel
                ? 'hidden lg:flex'
                : 'hidden'
          }`}
        >
          <AiAssistantPanel
            workspaceId={workspaceId}
            activeFilePath={activePath}
            messages={messages}
            auditLogs={auditLogs}
            agentRoster={agentRoster}
            officeCodeHealth={officeCodeHealth}
            recentOfficeEvents={recentOfficeEvents}
            onSendPrompt={onSendPrompt}
            onApproveAudit={onApproveAudit}
            onUndoAudit={onUndoAudit}
            onProposeEdit={(proposal) => {
              setAiProposal(proposal);
              setMobilePane('editor');
              void openFile(proposal.path);
            }}
          />
        </aside>
      </div>
    </section>
  );
}
