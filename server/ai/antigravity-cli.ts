import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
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
import type {
  AgyToolEvent,
  CliRunnerParams,
  CliRunnerResult,
  UnifiedMessage,
  UnifiedToolCall,
  UnifiedToolDef,
} from './provider-types.ts';

const execFileAsync = promisify(execFile);

export const DEFAULT_AGY_BIN = process.env.AGY_BIN?.trim() || '/home/arthurreezan/.gemini/bin/agy';
export const VALID_AGY_AGENTS = new Set(['llamrei', 'researcher', 'skripsi-specialist', 'independent-auditor']);

export function resolveAgyAgentName(raw: string | undefined): string {
  const cleaned = (raw || 'llamrei').trim().toLowerCase();
  return VALID_AGY_AGENTS.has(cleaned) ? cleaned : 'llamrei';
}

export async function isAntigravityCliAvailable(agyBin = DEFAULT_AGY_BIN): Promise<boolean> {
  if (process.env.LLAMREI_DISABLE_CLI_AI === '1') return false;
  if (!fs.existsSync(agyBin)) return false;
  try {
    await execFileAsync(agyBin, ['--version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export function formatLlamreiPromptForAgy(
  messages: UnifiedMessage[],
  tools: UnifiedToolDef[],
  options?: { disableInternalCliTools?: boolean },
): string {
  return formatLlamreiPromptForCli(messages, tools, options);
}

export function parseAgyToolCall(rawText: string): { text: string; toolCalls: UnifiedToolCall[] } {
  return parseLlamreiToolCalls(rawText);
}

export interface AgyStreamEventSummary {
  text: string;
  promptTokens: number;
  completionTokens: number;
  status: string;
  error?: string;
  toolEvents: AgyToolEvent[];
}

interface RawStepUpdate {
  conversation_id?: string;
  step_index?: number;
  state?: string;
  step_type?: string;
  text_delta?: string;
  tool_name?: string;
  name?: string;
  tool_call_id?: string;
  id?: string;
  duration_seconds?: number;
  duration_ms?: number;
  parameters?: Record<string, unknown>;
  args?: Record<string, unknown>;
  tool_info?: {
    name?: string;
    parameters?: Record<string, unknown>;
    args?: Record<string, unknown>;
    output?: unknown;
    error?: unknown;
  };
}

interface RawAgyStreamEvent {
  event?: string;
  conversation_id?: string;
  step_update?: RawStepUpdate;
  tool_call?: {
    id?: string;
    name?: string;
    tool_name?: string;
    args?: Record<string, unknown>;
    parameters?: Record<string, unknown>;
    status?: string;
    state?: string;
    error?: unknown;
  };
  result?: {
    status?: string;
    response?: string;
    error?: string;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
}

function mapRawToolStatus(rawState: string | undefined, stepType: string | undefined, hasError: boolean): AgyToolEvent['status'] {
  if (hasError) return 'error';
  const upper = (rawState || '').trim().toUpperCase();
  if (upper === 'BLOCKED' || upper === 'DENIED') return 'blocked';
  if (upper === 'ERROR' || upper === 'FAILED') return 'error';
  if (upper === 'DONE' || upper === 'COMPLETED' || upper === 'SUCCESS' || stepType === 'tool_result') return 'ok';
  return 'running';
}

export function parseAgyStreamEventLine(
  line: string,
  context: { sessionId?: string; agent?: string } = {},
): {
  textDelta?: string;
  toolEvent?: AgyToolEvent;
  result?: {
    status: string;
    response?: string;
    error?: string;
    promptTokens?: number;
    completionTokens?: number;
  };
} | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;

  let ev: RawAgyStreamEvent;
  try {
    ev = JSON.parse(trimmed) as RawAgyStreamEvent;
  } catch {
    return null;
  }

  const sessionId = context.sessionId || ev.conversation_id || ev.step_update?.conversation_id || 'agy_session';
  const agent = resolveAgyAgentName(context.agent);

  if (ev.event === 'step_update' && ev.step_update) {
    const su = ev.step_update;
    if (su.step_type === 'agent_response' && su.text_delta) {
      return { textDelta: su.text_delta };
    }

    if (
      su.step_type === 'tool' ||
      su.step_type === 'tool_call' ||
      su.step_type === 'tool_use' ||
      su.step_type === 'function_call' ||
      su.step_type === 'tool_result' ||
      Boolean(su.tool_name) ||
      Boolean(su.tool_info?.name)
    ) {
      const toolName = (su.tool_name || su.tool_info?.name || su.name || 'tool').trim();
      const rawArgs = su.tool_info?.parameters ?? su.tool_info?.args ?? su.parameters ?? su.args;
      const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
      const hasError = Boolean(su.tool_info?.error);
      const status = mapRawToolStatus(su.state, su.step_type, hasError);
      const id =
        su.tool_call_id ||
        su.id ||
        (su.step_index !== undefined ? `step_${su.step_index}` : `tool_${crypto.randomUUID().slice(0, 8)}`);
      const durationMs =
        typeof su.duration_seconds === 'number' && Number.isFinite(su.duration_seconds)
          ? Math.round(su.duration_seconds * 1000)
          : typeof su.duration_ms === 'number' && Number.isFinite(su.duration_ms)
            ? Math.round(su.duration_ms)
            : undefined;
      const detail = summarizeCliToolDetail(args, su.tool_info?.error ?? su.tool_info?.output);
      return {
        toolEvent: {
          id,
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
  }

  if (ev.tool_call && (ev.tool_call.name || ev.tool_call.tool_name)) {
    const tc = ev.tool_call;
    const toolName = (tc.tool_name || tc.name || 'tool').trim();
    const rawArgs = tc.parameters ?? tc.args;
    const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
    const status = mapRawToolStatus(tc.status || tc.state, ev.event, Boolean(tc.error));
    const detail = summarizeCliToolDetail(args, tc.error);
    return {
      toolEvent: {
        id: tc.id || `tool_${crypto.randomUUID().slice(0, 8)}`,
        sessionId,
        agent,
        toolName,
        args,
        status,
        ...(detail ? { detail } : {}),
        timestamp: new Date().toISOString(),
      },
    };
  }

  if (ev.event === 'result' && ev.result) {
    return {
      result: {
        status: String(ev.result.status || 'UNKNOWN'),
        ...(typeof ev.result.response === 'string' ? { response: ev.result.response } : {}),
        ...(typeof ev.result.error === 'string' && ev.result.error ? { error: ev.result.error } : {}),
        ...(typeof ev.result.usage?.input_tokens === 'number' ? { promptTokens: ev.result.usage.input_tokens } : {}),
        ...(typeof ev.result.usage?.output_tokens === 'number' ? { completionTokens: ev.result.usage.output_tokens } : {}),
      },
    };
  }

  return null;
}

export function parseAgyStreamJsonLines(
  stdout: string,
  context?: { sessionId?: string; agent?: string },
): AgyStreamEventSummary {
  const deltas: string[] = [];
  const toolEvents: AgyToolEvent[] = [];
  let finalResponse = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let status = 'UNKNOWN';
  let error: string | undefined;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const parsed = parseAgyStreamEventLine(rawLine, context);
    if (!parsed) continue;
    if (parsed.textDelta) deltas.push(parsed.textDelta);
    if (parsed.toolEvent) toolEvents.push(parsed.toolEvent);
    if (parsed.result) {
      status = parsed.result.status;
      if (parsed.result.response !== undefined) finalResponse = parsed.result.response;
      if (parsed.result.error !== undefined) error = parsed.result.error;
      if (parsed.result.promptTokens !== undefined) promptTokens = parsed.result.promptTokens;
      if (parsed.result.completionTokens !== undefined) completionTokens = parsed.result.completionTokens;
    }
  }

  return {
    text: (finalResponse || deltas.join('')).trim(),
    promptTokens,
    completionTokens,
    status,
    error,
    toolEvents,
  };
}

export function buildAntigravityCliArgs(params: {
  promptText: string;
  agentName: string;
  addDirs?: string[];
  printTimeout?: string;
}): string[] {
  const args = [
    '-p',
    params.promptText,
    '--agent',
    params.agentName,
    '--output-format',
    'stream-json',
    '--disable-slash-commands',
    '--print-timeout',
    params.printTimeout ?? '50s',
  ];

  for (const dir of params.addDirs ?? []) {
    const trimmed = dir.trim();
    if (trimmed) {
      args.push('--add-dir', trimmed);
    }
  }

  if (args.includes('--dangerously-skip-permissions')) {
    throw new Error('--dangerously-skip-permissions is strictly forbidden in LLAMREI');
  }
  return args;
}

export async function runAntigravityCli(
  params: CliRunnerParams & { agyBin?: string },
): Promise<CliRunnerResult> {
  params.signal.throwIfAborted();

  const agyBin = params.agyBin || DEFAULT_AGY_BIN;
  if (!fs.existsSync(agyBin)) {
    throw new ModelTransportError('transport_error');
  }

  const agentName = resolveAgyAgentName(params.agent);
  const sessionId = params.sessionId || `agy_${crypto.randomUUID().slice(0, 8)}`;
  const workspace = params.cwd || params.addDirs?.[0];
  const promptText = formatLlamreiPromptForAgy(params.messages, params.tools, {
    disableInternalCliTools: params.disableInternalCliTools ?? true,
  });
  const args = buildAntigravityCliArgs({
    promptText,
    agentName,
    addDirs: params.addDirs,
    printTimeout: params.printTimeout,
  });

  const lastUserMessage = [...params.messages].reverse().find((m) => m.role === 'user')?.content;
  const manageMirror = params.manageMirrorLifecycle !== false;
  const emitFinishIfOwned = (outcome: 'done' | 'blocked', message?: string) => {
    if (manageMirror) emitCliMirrorFinish({ sessionId, agentName, outcome, message, workspace });
  };

  if (manageMirror) {
    emitCliMirrorStart({
      sessionId,
      agentName,
      workspace,
      prompt: lastUserMessage,
      parentSessionId: params.parentSessionId,
    });
  }

  return new Promise((resolve, reject) => {
    const child = spawn(agyBin, args, {
      cwd: params.cwd || os.tmpdir(),
      env: sanitizedChildEnv(params.envOverrides),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stderr?.resume();

    let stdoutBuffer = '';
    let allStdout = '';
    let settled = false;
    let killTimer: NodeJS.Timeout | null = null;
    const flusher = createSafeDeltaFlusher(params.onDelta);

    const cleanup = () => {
      params.signal.removeEventListener('abort', onAbort);
      if (killTimer) clearTimeout(killTimer);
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
        const parsedLine = parseAgyStreamEventLine(line, { sessionId, agent: agentName });
        if (!parsedLine) continue;
        if (parsedLine.textDelta) {
          flusher.push(parsedLine.textDelta);
        }
        if (parsedLine.toolEvent) {
          emitCliMirrorToolEvent({
            sessionId,
            agentName,
            workspace,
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
      emitFinishIfOwned('blocked', 'CLI transport error');
      reject(new ModelTransportError('transport_error'));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (params.signal.aborted) {
        emitCliMirrorFinish({ sessionId, agentName, outcome: 'blocked', message: 'Aborted', workspace });
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }

      flusher.flushRemaining();

      const summary = parseAgyStreamJsonLines(allStdout, { sessionId, agent: agentName });
      if (code !== 0 || summary.status === 'ERROR') {
        const outcome = summary.error?.toLowerCase().includes('timeout') ? 'timeout' : 'provider_error';
        emitFinishIfOwned('blocked', summary.error || `exit ${code ?? 'unknown'}`);
        reject(new ModelTransportError(outcome));
        return;
      }

      const parsed = parseAgyToolCall(summary.text);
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
      });
    });
  });
}
