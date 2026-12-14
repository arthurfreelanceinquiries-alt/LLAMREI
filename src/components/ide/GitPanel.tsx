import { Check, GitBranch, Minus, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import { Control } from '../ui/Control';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import type { IdeGitStatusResponse } from './types';

interface GitPanelProps {
  workspaceId: string;
  onOpenFile?: (relPath: string) => void;
}

export function GitPanel({ workspaceId, onOpenFile }: GitPanelProps) {
  const [status, setStatus] = useState<IdeGitStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDiff, setSelectedDiff] = useState<{ path: string; diff: string } | null>(null);
  const [commitMsg, setCommitMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ workspace: workspaceId });
      const res = await apiRequest<IdeGitStatusResponse>(`/api/ide/git/status?${qs.toString()}`);
      setStatus(res);
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal memuat status Git.'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void loadStatus();
    setSelectedDiff(null);
  }, [loadStatus]);

  const loadDiff = async (filePath: string, staged: boolean) => {
    try {
      const qs = new URLSearchParams({
        workspace: workspaceId,
        path: filePath,
        staged: staged ? '1' : '0',
      });
      const res = await apiRequest<{ diff: string }>(`/api/ide/git/diff?${qs.toString()}`);
      setSelectedDiff({ path: filePath, diff: res.diff || '(Tidak ada perubahan diff)' });
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal memuat diff file.'));
    }
  };

  const toggleStage = async (filePath: string, stage: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      await apiRequest(stage ? '/api/ide/git/stage' : '/api/ide/git/unstage', {
        method: 'POST',
        body: { workspace: workspaceId, path: filePath },
      });
      await loadStatus();
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal memperbarui staging Git.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    const message = commitMsg.trim();
    if (!message) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: true; commitHash: string }>('/api/ide/git/commit', {
        method: 'POST',
        body: { workspace: workspaceId, message },
      });
      setCommitMsg('');
      setNotice(`Commit ${res.commitHash.slice(0, 7)} berhasil.`);
      setSelectedDiff(null);
      await loadStatus();
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal melakukan commit.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <GitBranch size={13} className="shrink-0 text-[var(--core)]" aria-hidden="true" />
          <span className="truncate font-mono-num text-xs font-semibold text-[var(--text-primary)]">
            {status?.branch || 'Git'}
          </span>
        </div>
        <Control
          aria-label="Muat ulang status Git"
          className="!h-7 !min-w-7 !px-1.5"
          disabled={loading}
          onClick={() => void loadStatus()}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
        </Control>
      </div>

      <div className="themed-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-2.5">
        {error && <ErrorState message={error} onRetry={() => void loadStatus()} />}
        {notice && <p role="status" className="text-xs text-[var(--success)]">{notice}</p>}

        {status && !status.isRepo ? (
          <EmptyState icon={GitBranch} title="Bukan repositori Git" description="Workspace ini belum memiliki repositori Git." />
        ) : (
          <>
            <div className="space-y-1.5">
              <input
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                placeholder="Pesan commit…"
                aria-label="Pesan commit Git"
                className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--void)] px-2.5 text-xs text-[var(--text-primary)]"
              />
              <Control
                className="ds-control--primary !h-8 w-full text-xs"
                disabled={busy || !commitMsg.trim()}
                onClick={() => void handleCommit()}
              >
                <Check size={13} aria-hidden="true" />
                <span>Commit perubahan staged</span>
              </Control>
            </div>

            {status && status.files.length === 0 ? (
              <EmptyState icon={GitBranch} title="Working tree bersih" description="Tidak ada perubahan yang belum di-commit." />
            ) : (
              <ul className="space-y-1">
                {status?.files.map((file) => {
                  const isStaged = file.indexStatus !== ' ' && file.indexStatus !== '?';
                  return (
                    <li
                      key={`${file.path}-${file.indexStatus}-${file.worktreeStatus}`}
                      className="flex items-center justify-between gap-1.5 rounded-md border border-[var(--border)] bg-[var(--void)] px-2 py-1 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => void loadDiff(file.path, isStaged)}
                        onDoubleClick={() => onOpenFile?.(file.path)}
                        className="min-w-0 flex-1 truncate text-left font-mono-num text-[var(--text-primary)] hover:text-[var(--core)]"
                        title={`${file.path} (${file.status})`}
                      >
                        {file.path}
                      </button>
                      <span className="font-mono-num shrink-0 rounded bg-[var(--elevated)] px-1 text-[10px] text-[var(--attention)]">
                        {file.status}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={isStaged ? `Unstage ${file.path}` : `Stage ${file.path}`}
                        title={isStaged ? 'Unstage' : 'Stage'}
                        onClick={() => void toggleStage(file.path, !isStaged)}
                        className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--elevated)] hover:text-[var(--text-primary)]"
                      >
                        {isStaged ? <Minus size={12} /> : <Plus size={12} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {selectedDiff && (
              <div className="rounded-md border border-[var(--border)] bg-[var(--void)] p-2">
                <p className="mb-1 truncate font-mono-num text-[11px] font-semibold text-[var(--core)]">
                  Diff: {selectedDiff.path}
                </p>
                <pre className="themed-scroll max-h-56 overflow-auto font-mono-num text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {selectedDiff.diff}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
