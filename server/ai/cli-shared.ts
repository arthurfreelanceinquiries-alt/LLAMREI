import crypto from 'node:crypto';
import type { AgyToolEvent, UnifiedMessage, UnifiedToolCall, UnifiedToolDef } from './provider-types.ts';
import { sseBus } from '../lib/sse.ts';
import {
  enqueueMirrorEvent,
  finishMirrorSession,
  mapToolEventToMirrorEvent,
  startMirrorSession,
} from '../services/officecode-bridge.service.ts';

export const MAX_CLI_OUTPUT_CHARS = 512_000;

export const STRIPPED_ENV_KEYS = new Set([
  'TELEGRAM_BOT_TOKEN',
  'OPENCODE_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'COMPOSIO_API_KEY',
  'NOTION_TOKEN',
  'FINNHUB_API_KEY',
  'WA_GATEWAY_TOKEN',
]);

/** Filters sensitive API/gateway tokens before spawning external CLI subprocesses. */
export function sanitizedChildEnv(overrides?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!STRIPPED_ENV_KEYS.has(k)) env[k] = v;
  }
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (!STRIPPED_ENV_KEYS.has(k)) env[k] = v;
    }
  }
  return env;
}

/** Formats multi-turn messages, tool restrictions, and <llamrei_tool_call> schema for CLI runners. */
export function formatLlamreiPromptForCli(
  messages: UnifiedMessage[],
  tools: UnifiedToolDef[],
  options?: { disableInternalCliTools?: boolean; workspaceScopeTag?: string },
): string {
  const disableInternalCliTools = options?.disableInternalCliTools ?? true;
  const scopeTag = options?.workspaceScopeTag ?? ' (--add-dir)';
  const parts: string[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      parts.push(`[SYSTEM INSTRUCTIONS]\n${msg.content}`);
    } else if (msg.role === 'user') {
      parts.push(`[USER]\n${msg.content}`);
    } else if (msg.role === 'assistant') {
      const calls = msg.toolCalls?.length ? `\n[TOOL_CALLS] ${JSON.stringify(msg.toolCalls)}` : '';
      parts.push(`[ASSISTANT]\n${msg.content}${calls}`);
    } else if (msg.role === 'tool') {
      parts.push(`[TOOL_RESULT name=${msg.toolName ?? 'tool'}]\n${msg.content}`);
    }
  }

  parts.push(
    [
      '[HEADLESS BRIDGE RULES]',
      'Anda berjalan secara headless sebagai mesin AI di dalam dashboard LLAMREI.',
      disableInternalCliTools
        ? 'DILARANG memanggil tool CLI internal (seperti run_command, view_file, grep_search, list_dir, write_to_file, search_web, schedule, bash, read, edit, write).'
        : `Anda diizinkan memakai tool CLI internal HANYA di dalam direktori workspace yang diizinkan${scopeTag} dan wajib mematuhi batasan domain.`,
      'Jawab langsung dalam teks yang ringkas dan jelas, atau gunakan kontrak <llamrei_tool_call> di bawah bila tersedia.',
    ].join('\n'),
  );

  if (tools.length > 0) {
    const compactTools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
    parts.push(
      [
        '[LLAMREI DASHBOARD TOOLS CONTRACT]',
        'Jika permintaan user membutuhkan data live dashboard LLAMREI atau aksi yang butuh Approval Card (buat tugas, pasang alarm, auto-schedule, jadwal chat, kontrol HP, atau integrasi Composio), JANGAN pura-pura sudah mengeksekusinya. Keluarkan HANYA blok JSON di dalam tag berikut:',
        '<llamrei_tool_call>{"name":"<nama_tool>","args":{...}}</llamrei_tool_call>',
        `Daftar tool yang tersedia:\n${JSON.stringify(compactTools)}`,
      ].join('\n'),
    );
  }

  return parts.join('\n\n');
}

/** Extracts validated <llamrei_tool_call> blocks while leaving malformed tags readable. */
export function parseLlamreiToolCalls(rawText: string): { text: string; toolCalls: UnifiedToolCall[] } {
  const regex = /<llamrei_tool_call>\s*([\s\S]*?)\s*<\/llamrei_tool_call>/gi;
  const toolCalls: UnifiedToolCall[] = [];
  let stripped = rawText;

  for (const match of rawText.matchAll(regex)) {
    try {
      const parsed = JSON.parse(match[1]) as { name?: unknown; args?: unknown };
      if (
        typeof parsed?.name === 'string' &&
        parsed.name.trim() &&
        parsed.args &&
        typeof parsed.args === 'object' &&
        !Array.isArray(parsed.args)
      ) {
        toolCalls.push({
          id: `agy_${crypto.randomUUID().slice(0, 8)}`,
          name: parsed.name.trim(),
          args: parsed.args as Record<string, unknown>,
        });
        stripped = stripped.replace(match[0], '');
      }
    } catch {
      // Leave malformed tag intact in text
    }
  }

  if (toolCalls.length === 0) {
    return { text: rawText.trim(), toolCalls: [] };
  }
  return { text: stripped.trim(), toolCalls };
}

export function summarizeCliToolDetail(args: Record<string, unknown>, output: unknown): string | undefined {
  for (const key of ['Path', 'AbsolutePath', 'TargetFile', 'file_path', 'path', 'CommandLine', 'command', 'Query', 'pattern', 'Url', 'url', 'SearchPath']) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim().slice(0, 160);
    }
  }
  if (typeof output === 'string' && output.trim()) {
    return output.trim().slice(0, 160);
  }
  return undefined;
}

/** Holds back partial `<llamrei_tool_call>` XML tags while forwarding prose deltas cleanly. */
export function createSafeDeltaFlusher(onDelta?: (delta: string) => void): {
  push: (delta: string) => void;
  flushRemaining: () => void;
} {
  let streamHoldBuffer = '';
  let suppressStreaming = false;
  const TOOL_TAG = '<llamrei_tool_call>';

  return {
    push(delta: string) {
      if (!onDelta || suppressStreaming || !delta) return;
      streamHoldBuffer += delta;
      const tagStart = streamHoldBuffer.indexOf('<');
      if (tagStart === -1) {
        onDelta(streamHoldBuffer);
        streamHoldBuffer = '';
        return;
      }
      if (tagStart > 0) {
        onDelta(streamHoldBuffer.slice(0, tagStart));
        streamHoldBuffer = streamHoldBuffer.slice(tagStart);
      }
      if (streamHoldBuffer.startsWith(TOOL_TAG) || streamHoldBuffer.includes('<llamrei_tool_call')) {
        suppressStreaming = true;
        streamHoldBuffer = '';
      } else if (!TOOL_TAG.startsWith(streamHoldBuffer) && streamHoldBuffer.length > 0) {
        onDelta(streamHoldBuffer);
        streamHoldBuffer = '';
      }
    },
    flushRemaining() {
      if (streamHoldBuffer && onDelta && !suppressStreaming) {
        onDelta(streamHoldBuffer);
        streamHoldBuffer = '';
      }
    },
  };
}

export function emitCliMirrorStart(input: {
  sessionId: string;
  agentName: string;
  workspace?: string;
  prompt?: string;
  parentSessionId?: string;
}): void {
  try {
    startMirrorSession({
      sessionId: input.sessionId,
      agent: input.agentName,
      role: input.agentName,
      workspace: input.workspace,
      prompt: input.prompt,
      parentSessionId: input.parentSessionId,
    });
    enqueueMirrorEvent({
      kind: 'event',
      sessionId: input.sessionId,
      agent: input.agentName,
      role: input.agentName,
      workspace: input.workspace,
      prompt: input.prompt,
      state: 'thinking',
      activity: 'thinking',
      detail: 'Planning task in meeting room',
      toolName: 'planning',
      toolStatus: 'running',
      timestamp: new Date().toISOString(),
    });
  } catch {
    // Fail-open
  }
}

export function emitCliMirrorToolEvent(input: {
  sessionId: string;
  agentName: string;
  workspace?: string;
  prompt?: string;
  toolEv: AgyToolEvent;
  onToolEvent?: (ev: AgyToolEvent) => void;
}): void {
  try {
    input.onToolEvent?.(input.toolEv);
  } catch {
    // Fail-open
  }
  try {
    enqueueMirrorEvent(
      mapToolEventToMirrorEvent({
        sessionId: input.sessionId,
        agent: input.agentName,
        role: input.agentName,
        workspace: input.workspace,
        prompt: input.prompt,
        toolId: input.toolEv.id,
        toolName: input.toolEv.toolName,
        args: input.toolEv.args,
        status: input.toolEv.status,
        detail: input.toolEv.detail,
        durationMs: input.toolEv.durationMs,
        timestamp: input.toolEv.timestamp,
      }),
    );
  } catch {
    // Fail-open
  }
}

export function emitCliMirrorFinish(input: {
  sessionId: string;
  agentName: string;
  outcome: 'done' | 'blocked';
  message?: string;
  workspace?: string;
}): void {
  try {
    finishMirrorSession({
      sessionId: input.sessionId,
      agent: input.agentName,
      outcome: input.outcome,
      message: input.message,
      workspace: input.workspace,
    });
  } catch {
    // Fail-open
  }
  try {
    sseBus.emit('agent:status', {
      agent: input.agentName,
      status: 'idle',
      activeTask: null,
      currentTool: null,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // Fail-open
  }
}
