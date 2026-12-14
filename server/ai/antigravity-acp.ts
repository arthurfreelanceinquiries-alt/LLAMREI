import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export interface AcpInitializeResult {
  protocolVersion: number;
  agentInfo?: { name?: string; version?: string };
  agentCapabilities?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AcpNewSessionResult {
  sessionId: string;
  modes?: unknown;
  models?: unknown;
  [key: string]: unknown;
}

export interface AcpPermissionRequest {
  requestId: string | number;
  sessionId?: string;
  toolCall?: Record<string, unknown>;
  options?: Array<Record<string, unknown>>;
  rawParams: Record<string, unknown>;
}

export interface AntigravityAcpOptions {
  binPath?: string;
  agent?: string;
  addDirs?: string[];
  sandbox?: boolean;
  disableTelemetry?: boolean;
  spawnImpl?: typeof spawn;
  onPermissionRequest?: (req: AcpPermissionRequest) => void;
  onNotification?: (method: string, params: Record<string, unknown>) => void;
}

export function resolveAgyBinaryPath(explicit?: string): string {
  if (explicit) return explicit;
  if (process.env.ANTIGRAVITY_CLI_BIN) return process.env.ANTIGRAVITY_CLI_BIN;
  const homeBin = path.join(os.homedir(), '.gemini', 'bin', 'agy');
  if (fs.existsSync(homeBin)) return homeBin;
  return 'agy';
}

export function buildAntigravityAcpArgs(opts: {
  agent?: string;
  addDirs?: string[];
  sandbox?: boolean;
  disableTelemetry?: boolean;
} = {}): string[] {
  const args = ['acp', '--stdio'];
  if (opts.sandbox !== false) {
    args.push('--sandbox');
  }
  if (opts.disableTelemetry !== false) {
    args.push('--disable-telemetry');
  }
  if (opts.agent && opts.agent.trim()) {
    args.push('--agent', opts.agent.trim());
  }
  for (const dir of opts.addDirs ?? []) {
    if (dir && dir.trim()) {
      args.push('--add-dir', dir.trim());
    }
  }
  return args;
}

export class AntigravityAcpClient {
  private readonly opts: AntigravityAcpOptions;
  private child: ChildProcess | null = null;
  private nextId = 1;
  private pending = new Map<number | string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private rl: readline.Interface | null = null;
  private closed = false;

  constructor(opts: AntigravityAcpOptions = {}) {
    this.opts = opts;
  }

  start(): void {
    if (this.child) return;
    const bin = resolveAgyBinaryPath(this.opts.binPath);
    const args = buildAntigravityAcpArgs(this.opts);
    const spawnFn = this.opts.spawnImpl ?? spawn;

    this.child = spawnFn(bin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });
    this.closed = false;

    if (this.child.stdout) {
      this.rl = readline.createInterface({ input: this.child.stdout });
      this.rl.on('line', (line) => this.handleLine(line));
    }

    this.child.on('exit', (code, signal) => {
      this.closed = true;
      for (const [, waiter] of this.pending) {
        waiter.reject(new Error(`Antigravity ACP exited (code=${String(code)}, signal=${String(signal)})`));
      }
      this.pending.clear();
    });

    this.child.on('error', (err) => {
      this.closed = true;
      for (const [, waiter] of this.pending) {
        waiter.reject(err);
      }
      this.pending.clear();
    });
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    // Response to our request
    if ('id' in msg && msg.id !== undefined && !('method' in msg)) {
      const waiter = this.pending.get(msg.id as number | string);
      if (!waiter) return;
      this.pending.delete(msg.id as number | string);
      if ('error' in msg && msg.error) {
        const errObj = msg.error as { message?: string; code?: number };
        waiter.reject(new Error(errObj.message ?? `ACP error ${String(errObj.code ?? '')}`));
      } else {
        waiter.resolve(msg.result);
      }
      return;
    }

    // Incoming server request (e.g. session/request_permission)
    if ('id' in msg && msg.id !== undefined && typeof msg.method === 'string') {
      const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;
      if (msg.method === 'session/request_permission') {
        this.opts.onPermissionRequest?.({
          requestId: msg.id as string | number,
          sessionId: typeof params.sessionId === 'string' ? params.sessionId : undefined,
          toolCall: (params.toolCall && typeof params.toolCall === 'object' ? params.toolCall : undefined) as Record<string, unknown> | undefined,
          options: Array.isArray(params.options) ? (params.options as Array<Record<string, unknown>>) : undefined,
          rawParams: params,
        });
      }
      return;
    }

    // Incoming notification
    if (typeof msg.method === 'string') {
      const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;
      this.opts.onNotification?.(msg.method, params);
    }
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (!this.child?.stdin || this.closed) {
      throw new Error('Antigravity ACP process is not running.');
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  request<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    this.start();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ACP request "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        this.sendRaw({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    this.start();
    this.sendRaw({ jsonrpc: '2.0', method, params });
  }

  respondPermission(requestId: string | number, outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' }): void {
    this.sendRaw({
      jsonrpc: '2.0',
      id: requestId,
      result: { outcome },
    });
  }

  async initialize(): Promise<AcpInitializeResult> {
    return this.request<AcpInitializeResult>('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'llamrei-core', version: '0.1.0' },
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
    });
  }

  async newSession(params: {
    cwd: string;
    mcpServers?: unknown[];
    additionalDirectories?: string[];
  }): Promise<AcpNewSessionResult> {
    return this.request<AcpNewSessionResult>('session/new', {
      cwd: params.cwd,
      mcpServers: params.mcpServers ?? [],
      ...(params.additionalDirectories?.length ? { additionalDirectories: params.additionalDirectories } : {}),
    });
  }

  cancelSession(sessionId: string): void {
    this.notify('session/cancel', { sessionId });
  }

  async close(): Promise<void> {
    if (!this.child) return;
    const proc = this.child;
    this.rl?.close();
    this.rl = null;
    if (proc.stdin && !proc.stdin.destroyed) {
      proc.stdin.end();
    }
    await new Promise<void>((resolve) => {
      if (this.closed) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        resolve();
      }, 1500);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    this.child = null;
  }
}

export function createAntigravityAcpClient(opts?: AntigravityAcpOptions): AntigravityAcpClient {
  return new AntigravityAcpClient(opts);
}
