import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HttpBadRequestError } from '../lib/http.ts';
import { resolveIdeWorkspace } from './ide-workspace.service.ts';

export const ALLOWED_IDE_COMMANDS = new Set([
  'node',
  'npm',
  'npx',
  'git',
  'tsc',
  'python3',
  'ls',
  'pwd',
  'cat',
  'grep',
  'find',
  'which',
]);

export const DEFAULT_RUN_TIMEOUT_MS = 20_000;
export const MAX_RUN_TIMEOUT_MS = 60_000;
export const MAX_RUN_OUTPUT_BYTES = 64 * 1024;

export interface IdeRunResult {
  ok: boolean;
  command: string;
  args: string[];
  workspace: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
}

function resolveExecutable(cmd: string): string {
  if (cmd === 'node') return process.execPath;
  if (cmd === 'npm' || cmd === 'npx') {
    const sibling = path.join(path.dirname(process.execPath), cmd);
    if (fs.existsSync(sibling)) return sibling;
  }
  return cmd;
}

export async function runWorkspaceCommand(params: {
  workspace?: string;
  command: string;
  args?: string[];
  timeoutMs?: number;
}): Promise<IdeRunResult> {
  const rawCmd = typeof params.command === 'string' ? params.command.trim() : '';
  if (!rawCmd || !ALLOWED_IDE_COMMANDS.has(rawCmd)) {
    throw new HttpBadRequestError(
      403,
      `Perintah "${rawCmd || '(kosong)'}" tidak diizinkan di terminal IDE. Diizinkan: ${[...ALLOWED_IDE_COMMANDS].join(', ')}.`,
    );
  }

  const args = params.args ?? [];
  if (!Array.isArray(args) || args.length > 32 || args.some((a) => typeof a !== 'string' || a.includes('\0'))) {
    throw new HttpBadRequestError(400, 'Argumen perintah tidak valid.');
  }

  const ws = resolveIdeWorkspace(params.workspace);
  const timeoutMs = Math.min(MAX_RUN_TIMEOUT_MS, Math.max(500, Number(params.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS) || DEFAULT_RUN_TIMEOUT_MS));
  const execBin = resolveExecutable(rawCmd);
  const started = performance.now();

  return await new Promise<IdeRunResult>((resolve, reject) => {
    const child = spawn(execBin, args, {
      cwd: ws.path,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ''}`,
      },
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;

    const appendChunk = (target: Buffer[], chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      if (totalBytes >= MAX_RUN_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      const remaining = MAX_RUN_OUTPUT_BYTES - totalBytes;
      if (buf.length > remaining) {
        target.push(buf.subarray(0, remaining));
        totalBytes += remaining;
        truncated = true;
      } else {
        target.push(buf);
        totalBytes += buf.length;
      }
    };

    child.stdout?.on('data', (c: Buffer) => appendChunk(stdoutChunks, c));
    child.stderr?.on('data', (c: Buffer) => appendChunk(stderrChunks, c));

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new HttpBadRequestError(400, `Gagal menjalankan "${rawCmd}": ${err.message}`));
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        ok: code === 0 && !timedOut,
        command: rawCmd,
        args,
        workspace: ws.id,
        exitCode: code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut,
        truncated,
        durationMs: Math.round(performance.now() - started),
      });
    });
  });
}
