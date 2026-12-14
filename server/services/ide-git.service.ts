import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HttpBadRequestError } from '../lib/http.ts';
import { resolveIdeWorkspace, resolveJailedPath } from './ide-workspace.service.ts';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_BUFFER = 2 * 1024 * 1024;

export interface GitFileStatus {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  status: string;
}

export interface GitStatusResult {
  workspace: string;
  branch: string;
  isRepo: boolean;
  files: GitFileStatus[];
}

async function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync('git', args, {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Git command failed';
    throw new HttpBadRequestError(400, `Git error: ${message}`);
  }
}

function validateGitRelPaths(wsPath: string, paths: string[]): string[] {
  const ws = resolveIdeWorkspace(wsPath);
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 50) {
    throw new HttpBadRequestError(400, 'Daftar path git harus berisi 1–50 item.');
  }
  return paths.map((raw) => {
    if (typeof raw !== 'string' || !raw.trim() || raw.trim().startsWith('-')) {
      throw new HttpBadRequestError(400, `Path git tidak valid: "${String(raw)}".`);
    }
    return resolveJailedPath(ws, raw.trim(), { allowSecret: false }).relPath;
  });
}

function parsePorcelainStatus(raw: string): GitFileStatus[] {
  const files: GitFileStatus[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.length < 4) continue;
    const indexStatus = line[0];
    const worktreeStatus = line[1];
    let filePath = line.slice(3).trim();
    const renameIdx = filePath.indexOf(' -> ');
    if (renameIdx !== -1) {
      filePath = filePath.slice(renameIdx + 4).trim();
    }
    let status = 'modified';
    if (indexStatus === '?' && worktreeStatus === '?') status = 'untracked';
    else if (indexStatus === 'A' || worktreeStatus === 'A') status = 'added';
    else if (indexStatus === 'D' || worktreeStatus === 'D') status = 'deleted';
    else if (indexStatus === 'R' || worktreeStatus === 'R') status = 'renamed';
    files.push({ path: filePath, indexStatus, worktreeStatus, status });
  }
  return files;
}

export async function getGitStatus(workspace?: string): Promise<GitStatusResult> {
  const ws = resolveIdeWorkspace(workspace);
  try {
    const inside = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: ws.path,
      timeout: GIT_TIMEOUT_MS,
    });
    if (inside.stdout.trim() !== 'true') {
      return { workspace: ws.id, branch: '', isRepo: false, files: [] };
    }
  } catch {
    return { workspace: ws.id, branch: '', isRepo: false, files: [] };
  }

  let branch = 'HEAD';
  try {
    const br = await runGit(ws.path, ['rev-parse', '--abbrev-ref', 'HEAD']);
    branch = br.stdout.trim() || 'HEAD';
  } catch {
    branch = 'HEAD';
  }

  const st = await runGit(ws.path, ['status', '--porcelain=v1', '-u']);
  return {
    workspace: ws.id,
    branch,
    isRepo: true,
    files: parsePorcelainStatus(st.stdout),
  };
}

export async function getGitDiff(params: {
  workspace?: string;
  relPath?: string;
  staged?: boolean;
}): Promise<{ workspace: string; path?: string; staged: boolean; diff: string }> {
  const ws = resolveIdeWorkspace(params.workspace);
  const args = ['diff'];
  if (params.staged) args.push('--cached');

  let cleanPath: string | undefined;
  if (params.relPath && params.relPath.trim()) {
    if (params.relPath.trim().startsWith('-')) {
      throw new HttpBadRequestError(400, 'Path diff tidak valid.');
    }
    cleanPath = resolveJailedPath(ws, params.relPath.trim()).relPath;
    args.push('--', cleanPath);
  }

  const out = await runGit(ws.path, args);
  return {
    workspace: ws.id,
    ...(cleanPath ? { path: cleanPath } : {}),
    staged: Boolean(params.staged),
    diff: out.stdout,
  };
}

export async function stageGitFiles(params: { workspace?: string; paths: string[] }): Promise<GitStatusResult> {
  const ws = resolveIdeWorkspace(params.workspace);
  const cleanPaths = validateGitRelPaths(ws.path, params.paths);
  await runGit(ws.path, ['add', '--', ...cleanPaths]);
  return getGitStatus(ws.id);
}

export async function unstageGitFiles(params: { workspace?: string; paths: string[] }): Promise<GitStatusResult> {
  const ws = resolveIdeWorkspace(params.workspace);
  const cleanPaths = validateGitRelPaths(ws.path, params.paths);
  await runGit(ws.path, ['restore', '--staged', '--', ...cleanPaths]);
  return getGitStatus(ws.id);
}

export async function commitGitChanges(params: {
  workspace?: string;
  message: string;
}): Promise<{ ok: true; commitHash: string; summary: string }> {
  const message = params.message?.trim() ?? '';
  if (!message || message.length > 500 || message.includes('\0')) {
    throw new HttpBadRequestError(400, 'Pesan commit harus 1–500 karakter.');
  }
  const ws = resolveIdeWorkspace(params.workspace);
  const res = await runGit(ws.path, ['commit', '-m', message]);
  let commitHash = '';
  try {
    const rev = await runGit(ws.path, ['rev-parse', '--short', 'HEAD']);
    commitHash = rev.stdout.trim();
  } catch {
    commitHash = '';
  }
  return {
    ok: true,
    commitHash,
    summary: res.stdout.trim() || res.stderr.trim(),
  };
}
