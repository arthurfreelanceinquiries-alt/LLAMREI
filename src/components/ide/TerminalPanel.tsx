import { Play, Terminal, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import { Control } from '../ui/Control';
import type { IdeRunResult } from './types';

interface TerminalPanelProps {
  workspaceId: string;
}

interface RunHistoryItem {
  id: number;
  commandLine: string;
  result: IdeRunResult;
}

const PRESETS = [
  { label: 'git status', command: 'git', args: ['status', '--short'] },
  { label: 'npm typecheck', command: 'npm', args: ['run', 'typecheck'] },
  { label: 'npm test', command: 'npm', args: ['test'] },
  { label: 'ls -la', command: 'ls', args: ['-la'] },
];

export function TerminalPanel({ workspaceId }: TerminalPanelProps) {
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<RunHistoryItem[]>([]);

  const execute = async (command: string, args: string[], display: string) => {
    if (!workspaceId || !command) return;
    setRunning(true);
    setError(null);
    try {
      const result = await apiRequest<IdeRunResult>('/api/ide/run', {
        method: 'POST',
        body: { workspace: workspaceId, command, args },
      });
      setHistory((prev) => [{ id: Date.now(), commandLine: display, result }, ...prev].slice(0, 12));
    } catch (err) {
      setError(apiErrorMessage(err, 'Perintah tidak dapat dijalankan (periksa allowlist workspace).'));
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parts = input.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return;
    const [cmd, ...args] = parts;
    void execute(cmd, args, input.trim());
    setInput('');
  };

  return (
    <div className="flex h-full min-h-0 flex-col border-t border-[var(--border)] bg-[var(--surface)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <Terminal size={13} className="text-[var(--core)]" aria-hidden="true" />
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Terminal Terbatas (Allowlist)
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={running}
              onClick={() => void execute(preset.command, preset.args, preset.label)}
              className="rounded border border-[var(--border)] bg-[var(--void)] px-2 py-0.5 font-mono-num text-[11px] text-[var(--text-secondary)] hover:bg-[var(--elevated)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
          {history.length > 0 && (
            <button
              type="button"
              aria-label="Bersihkan output terminal"
              onClick={() => setHistory([])}
              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--elevated)] hover:text-[var(--text-primary)]"
            >
              <Trash2 size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Jalankan perintah allowlist (mis. git status, npm run typecheck)…"
          aria-label="Perintah terminal"
          className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--void)] px-2.5 font-mono-num text-xs text-[var(--text-primary)]"
        />
        <Control type="submit" className="ds-control--outline !h-8 !px-2.5 text-xs" disabled={running || !input.trim()}>
          <Play size={12} aria-hidden="true" />
          <span>{running ? 'Berjalan…' : 'Jalankan'}</span>
        </Control>
      </form>

      {error && (
        <p role="alert" className="border-b border-[var(--border)] bg-red-500/10 px-3 py-1.5 text-xs text-[var(--critical)]">
          {error}
        </p>
      )}

      <div className="themed-scroll min-h-0 flex-1 space-y-2 overflow-y-auto bg-[var(--void)] p-2.5 font-mono-num text-xs">
        {history.length === 0 ? (
          <p className="text-[var(--text-secondary)]">
            Siap menjalankan perintah teraudit pada workspace aktif (`shell: false`).
          </p>
        ) : (
          history.map((item) => (
            <div key={item.id} className="rounded-md border border-[var(--border)] bg-[var(--surface)] p-2">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-[var(--core)]">$ {item.commandLine}</span>
                <span className={item.result.ok ? 'text-[var(--success)]' : 'text-[var(--critical)]'}>
                  exit {item.result.exitCode ?? 'null'} · {item.result.durationMs}ms
                  {item.result.timedOut ? ' · timeout' : ''}
                  {item.result.truncated ? ' · truncated' : ''}
                </span>
              </div>
              {item.result.stdout && (
                <pre className="whitespace-pre-wrap break-words text-[11px] text-[var(--text-primary)]">
                  {item.result.stdout}
                </pre>
              )}
              {item.result.stderr && (
                <pre className="mt-1 whitespace-pre-wrap break-words text-[11px] text-[var(--critical)]">
                  {item.result.stderr}
                </pre>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
