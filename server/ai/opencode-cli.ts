import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveAgyAgentName } from './antigravity-cli.ts';
import {
  createSafeDeltaFlusher,
  emitCliMirrorFinish,
  emitCliMirrorStart,
  emitCliMirrorToolEvent,
  formatLlamreiPromptForCli,
  MAX_CLI_OUTPUT_CHARS,
  parseLlamreiToolCalls,
  sanitizedChildEnv,
  summarizeCliToolDetail,
} from './cli-shared.ts';
import { ModelTransportError } from './openai-compatible.ts';
import type { AgyToolEvent, CliRunnerParams, CliRunnerResult } from './provider-types.ts';

const execFileAsync = promisify(execFile);

export const DEFAULT_OPENCODE_BIN =
  process.env.OPENCODE_BIN?.trim() ||
  (fs.existsSync('/home/arthurreezan/.local/bin/opencode') ? '/home/arthurreezan/.local/bin/opencode' : 'opencode');

const BARE_OPENCODE_MODEL_RE = /^[a-zA-Z0-9._:-]+$/;

/**
 * Restricts CLI model strings to bare IDs or `opencode/<bareId>` so third-party/paid routers
 * (e.g., `9router/...`, `openai/...`) can never slip through the $0 OpenCode CLI path.
 */
export function normalizeOpenCodeModelId(raw: string | undefined): { bareId: string; cliModel: string } | null {
  const cleaned = (raw ?? 'big-pickle').trim();
  if (!cleaned || cleaned.length > 128 || /\s/.test(cleaned)) return null;

  let bareId = cleaned;
  if (cleaned.includes('/')) {
    if (!cleaned.startsWith('opencode/')) return null;
    bareId = cleaned.slice('opencode/'.length);
  }
  if (!bareId || !BARE_OPENCODE_MODEL_RE.test(bareId)) return null;
  return { bareId, cliModel: `opencode/${bareId}` };
}

/** Uses read-only `plan` agent for Chat bridge & audits; `build` only for authorized Dispatch tasks. */
export function resolveOpenCodeAgentMode(agentName: string | undefined, disableInternalCliTools: boolean): 'plan' | 'build' {
  if (disableInternalCliTools || agentName === 'independent-auditor') {
    return 'plan';
  }
  return 'build';
}

export async function isOpenCodeCliAvailable(bin = DEFAULT_OPENCODE_BIN): Promise<boolean> {
  if (process.env.LLAMREI_DISABLE_CLI_AI === '1') return false;
  if (path.isAbsolute(bin) && !fs.existsSync(bin)) return false;
  try {
    await execFileAsync(bin, ['--version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export function buildOpenCodeCliArgs(params: {
  promptText: string;
  cliModel: string;
  agentMode: 'plan' | 'build';
}): string[] {
  const args = [
    'run',
    '--format',
    'json',
    '--model',
    params.cliModel,
    '--agent',
    params.agentMode,
    '--archived',
    params.promptText,
  ];
  if (args.includes('--dangerously-skip-permissions') || args.includes('--auto')) {
    throw new Error('Unsafe permission flags are strictly forbidden in LLAMREI');
  }
  return args;
}

export interface OpenCodeStreamEventSummary {
  text: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  status: string;
  error?: string;
  toolEvents: AgyToolEvent[];
}

interface RawOpenCodeEvent {
  type?: string;
  sessionID?: string;
  error?: string | { message?: string; name?: string };
  part?: {
    id?: string;
    partID?: string;
    type?: string;
    text?: string;
    tool?: string;
    name?: string;
    reason?: string;
    cost?: number;
    tokens?: { input?: number; output?: number; reasoning?: number };
    state?: {
      status?: string;
      input?: Record<string, unknown>;
      output?: unknown;
      error?: unknown;
      time?: { start?: number; end?: number };
    };
  };
}

function mapOpenCodeToolStatus(raw: string | undefined, hasError: boolean): AgyToolEvent['status'] {
  if (hasError) return 'error';
  const lower = (raw || '').trim().toLowerCase();
  if (lower === 'completed' || lower === 'done' || lower === 'success') return 'ok';
  if (lower === 'error' || lower === 'failed') return 'error';
  if (lower === 'denied' || lower === 'blocked') return 'blocked';
  return 'running';
}

export function parseOpenCodeStreamEventLine(
  line: string,
  context: { sessionId?: string; agent?: string } = {},
): {
  textDelta?: string;
  toolEvent?: AgyToolEvent;
  stepFinish?: {
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
    reason?: string;
  };
  error?: string;
} | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;

  let ev: RawOpenCodeEvent;
  try {
    ev = JSON.parse(trimmed) as RawOpenCodeEvent;
  } catch {
    return null;
  }

  const sessionId = context.sessionId || ev.sessionID || 'opencode_session';
  const agent = resolveAgyAgentName(context.agent);

  if (ev.type === 'text' && typeof ev.part?.text === 'string') {
    return { textDelta: ev.part.text };
  }

  if (ev.type === 'tool_use' && ev.part && (ev.part.tool || ev.part.name)) {
    const p = ev.part;
    const toolName = (p.tool || p.name || 'tool').trim();
    const rawArgs = p.state?.input;
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    const hasError = Boolean(p.state?.error);
    const status = mapOpenCodeToolStatus(p.state?.status, hasError);
    const start = p.state?.time?.start;
    const end = p.state?.time?.end;
    const durationMs =
      typeof start === 'number' && typeof end === 'number' && Number.isFinite(end - start) && end >= start
        ? Math.round(end - start)
        : undefined;
    const detail = summarizeCliToolDetail(args, p.state?.error ?? p.state?.output);

    return {
      toolEvent: {
        id: p.id || p.partID || `oc_${crypto.randomUUID().slice(0, 8)}`,
        sessionId,
        agent,
        toolName,
        args,
        status,
        ...(detail ? { detail } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        timestamp: new Date().toISOString(),
      },
    };
  }

  if (ev.type === 'step_finish' && ev.part) {
    const tokens = ev.part.tokens;
    const promptTokens = typeof tokens?.input === 'number' && Number.isFinite(tokens.input) ? Math.max(0, tokens.input) : 0;
    const output = typeof tokens?.output === 'number' && Number.isFinite(tokens.output) ? Math.max(0, tokens.output) : 0;
    const reasoning = typeof tokens?.reasoning === 'number' && Number.isFinite(tokens.reasoning) ? Math.max(0, tokens.reasoning) : 0;
    const costUsd = typeof ev.part.cost === 'number' && Number.isFinite(ev.part.cost) ? Math.max(0, ev.part.cost) : 0;
    return {
      stepFinish: {
        promptTokens,
        completionTokens: output + reasoning,
        costUsd,
        reason: ev.part.reason,
      },
    };
  }

  if (ev.type === 'error' || ev.error) {
    const message =
      typeof ev.error === 'string'
        ? ev.error
        : typeof ev.error?.message === 'string'
          ? ev.error.message
          : 'OpenCode CLI error';
    return { error: message };
  }

  return null;
}

export function parseOpenCodeStreamJsonLines(
  stdout: string,
  context?: { sessionId?: string; agent?: string },
): OpenCodeStreamEventSummary {
  const texts: string[] = [];
  const toolEvents: AgyToolEvent[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let costUsd = 0;
  let status = 'UNKNOWN';
  let error: string | undefined;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const parsed = parseOpenCodeStreamEventLine(rawLine, context);
    if (!parsed) continue;
    if (parsed.textDelta) texts.push(parsed.textDelta);
    if (parsed.toolEvent) toolEvents.push(parsed.toolEvent);
    if (parsed.stepFinish) {
      promptTokens += parsed.stepFinish.promptTokens;
      completionTokens += parsed.stepFinish.completionTokens;
      costUsd += parsed.stepFinish.costUsd;
      status = parsed.stepFinish.reason === 'stop' ? 'COMPLETED' : status;
    }
    if (parsed.error) {
      error = parsed.error;
      status = 'ERROR';
    }
  }

  return {
    text: texts.join('').trim(),
    promptTokens,
    completionTokens,
    costUsd,
    status,
    error,
    toolEvents,
  };
}

/**
 * Invokes `opencode run --format json` for a strictly $0-verified `opencode/*` model,
 * streaming text deltas + OfficeCode mirror choreography safely within LLAMREI's workspace rules.
 */
export async function runOpenCodeCli(
  params: CliRunnerParams & { model?: string; opencodeBin?: string },
): Promise<CliRunnerResult> {
  params.signal.throwIfAborted();

  const bin = params.opencodeBin || DEFAULT_OPENCODE_BIN;
  if (path.isAbsolute(bin) && !fs.existsSync(bin)) {
    throw new ModelTransportError('transport_error');
  }

  const normalized = normalizeOpenCodeModelId(params.model);
  if (!normalized) {
    throw new ModelTransportError('unexpected_cost');
  }

  const agentName = resolveAgyAgentName(params.agent);
  const disableTools = params.disableInternalCliTools ?? true;
  const agentMode = resolveOpenCodeAgentMode(agentName, disableTools);
  const sessionId = params.sessionId || `oc_${crypto.randomUUID().slice(0, 8)}`;
  const isolatedSandboxCwd = disableTools ? fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-oc-chat-')) : undefined;
  const effectiveCwd = isolatedSandboxCwd || params.cwd || params.addDirs?.[0] || os.tmpdir();
  const mirrorWorkspace = disableTools ? undefined : (params.cwd || params.addDirs?.[0]);

  const promptText = formatLlamreiPromptForCli(params.messages, params.tools, {
    disableInternalCliTools: disableTools,
    workspaceScopeTag: ' (cwd)',
  });
  const args = buildOpenCodeCliArgs({
    promptText,
    cliModel: normalized.cliModel,
    agentMode,
  });

  const lastUserMessage = [...params.messages].reverse().find((m) => m.role === 'user')?.content;
  const manageMirror = params.manageMirrorLifecycle !== false;
  const emitFinishIfOwned = (outcome: 'done' | 'blocked', message?: string) => {
    if (manageMirror) {
      emitCliMirrorFinish({ sessionId, agentName, outcome, message, workspace: mirrorWorkspace });
    }
  };

  if (manageMirror) {
    emitCliMirrorStart({
      sessionId,
      agentName,
      workspace: mirrorWorkspace,
      prompt: lastUserMessage,
      parentSessionId: params.parentSessionId,
    });
  }

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: effectiveCwd,
      env: sanitizedChildEnv(params.envOverrides),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
    });

    let stdoutBuffer = '';
    let allStdout = '';
    let settled = false;
    let killTimer: NodeJS.Timeout | null = null;
    const flusher = createSafeDeltaFlusher(params.onDelta);

    const cleanup = () => {
      params.signal.removeEventListener('abort', onAbort);
      if (killTimer) clearTimeout(killTimer);
      if (isolatedSandboxCwd) {
        try {
          fs.rmSync(isolatedSandboxCwd, { recursive: true, force: true });
        } catch {
          // best-effort temp cleanup
        }
      }
    };

    const terminateChild = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        return;
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // already exited
        }
      }, 2000);
    };

    const onAbort = () => {
      terminateChild();
      if (!settled) {
        settled = true;
        cleanup();
        emitFinishIfOwned('blocked', 'Aborted');
        reject(new DOMException('Aborted', 'AbortError'));
      }
    };

    params.signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      const str = chunk.toString('utf8');
      if (allStdout.length < MAX_CLI_OUTPUT_CHARS) {
        allStdout += str.slice(0, MAX_CLI_OUTPUT_CHARS - allStdout.length);
      }
      stdoutBuffer += str;
      let idx: number;
      while ((idx = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, idx).trim();
        stdoutBuffer = stdoutBuffer.slice(idx + 1);
        const parsedLine = parseOpenCodeStreamEventLine(line, { sessionId, agent: agentName });
        if (!parsedLine) continue;
        if (parsedLine.textDelta) {
          flusher.push(parsedLine.textDelta);
        }
        if (parsedLine.toolEvent) {
          emitCliMirrorToolEvent({
            sessionId,
            agentName,
            workspace: mirrorWorkspace,
            prompt: lastUserMessage,
            toolEv: parsedLine.toolEvent,
            onToolEvent: params.onToolEvent,
          });
        }
      }
    });

    child.on('error', () => {
      if (settled) return;
      settled = true;
      cleanup();
      emitFinishIfOwned('blocked', 'OpenCode transport error');
      reject(new ModelTransportError('transport_error'));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (params.signal.aborted) {
        emitFinishIfOwned('blocked', 'Aborted');
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }

      flusher.flushRemaining();

      const summary = parseOpenCodeStreamJsonLines(allStdout, { sessionId, agent: agentName });
      if (summary.costUsd > 0) {
        emitFinishIfOwned('blocked', 'Unexpected non-zero cost');
        reject(new ModelTransportError('unexpected_cost'));
        return;
      }
      if (code !== 0 || summary.status === 'ERROR') {
        const errMsg = summary.error || stderrTail.trim() || `exit ${code ?? 'unknown'}`;
        const lower = errMsg.toLowerCase();
        const outcome = lower.includes('rate') || lower.includes('429')
          ? 'rate_limited'
          : lower.includes('timeout')
            ? 'timeout'
            : 'provider_error';
        emitFinishIfOwned('blocked', errMsg.slice(0, 160));
        reject(new ModelTransportError(outcome));
        return;
      }

      const parsed = parseLlamreiToolCalls(summary.text);
      if (!parsed.text && parsed.toolCalls.length === 0) {
        emitFinishIfOwned('blocked', 'Empty response');
        reject(new ModelTransportError('empty_response'));
        return;
      }

      emitFinishIfOwned('done');
      resolve({
        text: parsed.text,
        toolCalls: parsed.toolCalls,
        promptTokens: summary.promptTokens,
        completionTokens: summary.completionTokens,
        costUsd: summary.costUsd,
      });
    });
  });
}
