import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import { Control } from '../ui/Control';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import type { IdeSearchMatch, IdeTreeEntry, IdeTreeResponse } from './types';

interface FileExplorerProps {
  workspaceId: string;
  activeFilePath: string | null;
  onOpenFile: (relPath: string) => void;
  onFileDeleted?: (relPath: string) => void;
}

export function FileExplorer({ workspaceId, activeFilePath, onOpenFile, onFileDeleted }: FileExplorerProps) {
  const [rootEntries, setRootEntries] = useState<IdeTreeEntry[]>([]);
  const [expanded, setExpanded] = useState<Record<string, IdeTreeEntry[]>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<IdeSearchMatch[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [createMode, setCreateMode] = useState<'file' | 'dir' | null>(null);
  const [createPath, setCreatePath] = useState('');
  const [creating, setCreating] = useState(false);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const loadDir = useCallback(
    async (relPath: string) => {
      const qs = new URLSearchParams({ workspace: workspaceId, path: relPath, depth: '1' });
      const res = await apiRequest<IdeTreeResponse>(`/api/ide/tree?${qs.toString()}`);
      return res.entries;
    },
    [workspaceId],
  );

  const refreshRoot = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const entries = await loadDir('');
      setRootEntries(entries);
      setExpanded({});
    } catch (err) {
      setError(apiErrorMessage(err, 'Gagal memuat daftar file workspace.'));
    } finally {
      setLoading(false);
    }
  }, [loadDir, workspaceId]);

  useEffect(() => {
    void refreshRoot();
    setCreateMode(null);
    setCreatePath('');
    setConfirmDeletePath(null);
  }, [refreshRoot]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setMatches(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      const qs = new URLSearchParams({ workspace: workspaceId, q: trimmed, limit: '40' });
      void apiRequest<{ matches: IdeSearchMatch[] }>(`/api/ide/search?${qs.toString()}`, {
        signal: controller.signal,
      })
        .then((res) => {
          if (!controller.signal.aborted) setMatches(res.matches);
        })
        .catch(() => {
          if (!controller.signal.aborted) setMatches([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, workspaceId]);

  const toggleDir = async (dirPath: string) => {
    if (expanded[dirPath]) {
      setExpanded((prev) => {
        const next = { ...prev };
        delete next[dirPath];
        return next;
      });
      return;
    }
    try {
      const entries = await loadDir(dirPath);
      setExpanded((prev) => ({ ...prev, [dirPath]: entries }));
    } catch (err) {
      setError(apiErrorMessage(err, `Gagal membuka folder ${dirPath}.`));
    }
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const target = createPath.trim().replace(/^\/+/, '');
    if (!target || !workspaceId || !createMode) return;
    setCreating(true);
    setError(null);
    try {
      if (createMode === 'file') {
        await apiRequest('/api/ide/file', {
          method: 'POST',
          body: { workspace: workspaceId, path: target, content: '' },
        });
        setCreateMode(null);
        setCreatePath('');
        await refreshRoot();
        onOpenFile(target);
      } else {
        await apiRequest('/api/ide/mkdir', {
          method: 'POST',
          body: { workspace: workspaceId, path: target },
        });
        setCreateMode(null);
        setCreatePath('');
        await refreshRoot();
      }
    } catch (err) {
      setError(apiErrorMessage(err, `Gagal membuat ${createMode === 'file' ? 'file' : 'folder'} ${target}.`));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (relPath: string) => {
    if (!workspaceId) return;
    setError(null);
    try {
      const qs = new URLSearchParams({ workspace: workspaceId, path: relPath });
      await apiRequest(`/api/ide/file?${qs.toString()}`, { method: 'DELETE' });
      setConfirmDeletePath(null);
      await refreshRoot();
      onFileDeleted?.(relPath);
    } catch (err) {
      setError(apiErrorMessage(err, `Gagal menghapus ${relPath}.`));
    }
  };

  const renderEntries = (entries: IdeTreeEntry[], depth = 0) =>
    entries.map((entry) => {
      const isDir = entry.type === 'dir';
      const isOpen = Boolean(expanded[entry.path]);
      const isActive = !isDir && activeFilePath === entry.path;
      const isConfirming = confirmDeletePath === entry.path;

      return (
        <li key={entry.path}>
          <div
            className={`group flex min-h-8 items-center gap-1 rounded-md pr-1 text-xs transition-colors ${
              isActive
                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--elevated)] hover:text-[var(--text-primary)]'
            }`}
          >
            <button
              type="button"
              onClick={() => (isDir ? void toggleDir(entry.path) : onOpenFile(entry.path))}
              style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
              className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 text-left"
              title={entry.path}
            >
              {isDir ? (
                <>
                  {isOpen ? <ChevronDown size={13} className="shrink-0" /> : <ChevronRight size={13} className="shrink-0" />}
                  {isOpen ? (
                    <FolderOpen size={14} className="shrink-0 text-[var(--core)]" />
                  ) : (
                    <Folder size={14} className="shrink-0 text-[var(--core)]" />
                  )}
                </>
              ) : (
                <>
                  <span className="w-[13px] shrink-0" aria-hidden="true" />
                  <FileCode2 size={14} className="shrink-0 text-[var(--intelligence)]" />
                </>
              )}
              <span className="min-w-0 truncate">{entry.name}</span>
            </button>

            {isConfirming ? (
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  aria-label={`Konfirmasi hapus ${entry.name}`}
                  title="Konfirmasi hapus"
                  onClick={() => void handleDelete(entry.path)}
                  className="rounded p-1 text-[var(--critical)] hover:bg-red-500/15"
                >
                  <Check size={12} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Batal hapus ${entry.name}`}
                  title="Batal"
                  onClick={() => setConfirmDeletePath(null)}
                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--surface)]"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label={`Hapus ${entry.name}`}
                title={`Hapus ${entry.name}`}
                onClick={() => setConfirmDeletePath(entry.path)}
                className="shrink-0 rounded p-1 text-[var(--text-secondary)] opacity-0 transition-opacity hover:bg-[var(--surface)] hover:text-[var(--critical)] focus:opacity-100 group-hover:opacity-100"
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            )}
          </div>
          {isDir && isOpen && expanded[entry.path] && (
            <ul>{renderEntries(expanded[entry.path], depth + 1)}</ul>
          )}
        </li>
      );
    });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-1 border-b border-[var(--border)] px-2.5 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          Explorer
        </span>
        <div className="flex items-center gap-0.5">
          <Control
            aria-label="Buat file baru"
            title="File baru"
            className="!h-7 !min-w-7 !px-1.5"
            onClick={() => {
              setCreateMode((m) => (m === 'file' ? null : 'file'));
              setCreatePath('');
            }}
          >
            <FilePlus size={13} aria-hidden="true" />
          </Control>
          <Control
            aria-label="Buat folder baru"
            title="Folder baru"
            className="!h-7 !min-w-7 !px-1.5"
            onClick={() => {
              setCreateMode((m) => (m === 'dir' ? null : 'dir'));
              setCreatePath('');
            }}
          >
            <FolderPlus size={13} aria-hidden="true" />
          </Control>
          <Control
            aria-label="Muat ulang file explorer"
            title="Muat ulang"
            className="!h-7 !min-w-7 !px-1.5"
            disabled={loading}
            onClick={() => void refreshRoot()}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </Control>
        </div>
      </div>

      {createMode && (
        <form onSubmit={(e) => void handleCreate(e)} className="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--void)] p-2">
          <input
            autoFocus
            value={createPath}
            onChange={(e) => setCreatePath(e.target.value)}
            placeholder={createMode === 'file' ? 'hello.ts atau src/baru.ts' : 'nama-folder'}
            aria-label={createMode === 'file' ? 'Nama file baru' : 'Nama folder baru'}
            className="h-7 min-w-0 flex-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 font-mono-num text-xs text-[var(--text-primary)]"
          />
          <button
            type="submit"
            disabled={creating || !createPath.trim()}
            aria-label="Buat"
            className="rounded bg-[var(--accent)] px-2 py-1 text-[11px] font-semibold text-[var(--accent-fg)] disabled:opacity-50"
          >
            Buat
          </button>
          <button
            type="button"
            aria-label="Tutup form buat"
            onClick={() => setCreateMode(null)}
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--elevated)]"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </form>
      )}

      <div className="border-b border-[var(--border)] p-2">
        <div className="relative flex items-center">
          <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--text-secondary)]" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari teks di file…"
            aria-label="Cari teks di workspace"
            className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--void)] pl-7 pr-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
          />
          {query && (
            <button
              type="button"
              aria-label="Hapus pencarian"
              onClick={() => setQuery('')}
              className="absolute right-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="themed-scroll min-h-0 flex-1 overflow-y-auto p-1.5">
        {error ? (
          <ErrorState message={error} onRetry={() => void refreshRoot()} />
        ) : matches !== null ? (
          searching ? (
            <p role="status" className="p-2 text-xs text-[var(--text-secondary)]">Mencari…</p>
          ) : matches.length === 0 ? (
            <EmptyState title="Tidak ada kecocokan" description={`Tidak ditemukan "${query.trim()}" di workspace ini.`} />
          ) : (
            <ul className="space-y-1">
              {matches.map((m, idx) => (
                <li key={`${m.path}:${m.line}:${idx}`}>
                  <button
                    type="button"
                    onClick={() => onOpenFile(m.path)}
                    className="w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-[var(--elevated)]"
                  >
                    <div className="flex items-center justify-between gap-1 font-mono-num text-[11px] text-[var(--core)]">
                      <span className="truncate">{m.path}</span>
                      <span className="shrink-0">:{m.line}</span>
                    </div>
                    <p className="truncate font-mono-num text-[11px] text-[var(--text-secondary)]">{m.text.trim()}</p>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : rootEntries.length === 0 && !loading ? (
          <EmptyState title="Folder kosong" description="Belum ada file yang dapat ditampilkan di workspace ini." />
        ) : (
          <ul className="space-y-0.5">{renderEntries(rootEntries)}</ul>
        )}
      </div>
    </div>
  );
}
