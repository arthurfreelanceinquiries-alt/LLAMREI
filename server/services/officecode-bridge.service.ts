import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AuditLogRow } from './llamrei-agent.service.ts';
import type { OfficeCodeHealth, OfficeCodeIdeWatcherStatus } from '../../shared/ai-protocol.ts';
import { sseBus } from '../lib/sse.ts';
import { updateAgentRuntimeStatus } from './agent-roster.service.ts';

export const DEFAULT_OFFICECODE_URL = 'http://127.0.0.1:8787';
export const DEFAULT_OFFICECODE_DIR = '/home/arthurreezan/Documents/Proyek-AI/OfficeCode';
export const DEFAULT_BRIDGE_TIMEOUT_MS = 800;
export const DEFAULT_MAX_QUEUE = 100;
export const MIN_OFFICECODE_START_MEMORY_MB = 400;

export type OfficeCodeMirrorState =
  | 'walking'
  | 'thinking'
  | 'acting'
  | 'waiting-approval'
  | 'delivering'
  | 'done'
  | 'blocked';

export type OfficeCodeActivity =
  | 'arriving'
  | 'thinking'
  | 'reading'
  | 'editing'
  | 'web-search'
  | 'code-search'
  | 'terminal'
  | 'delegating'
  | 'working'
  | 'approval'
  | 'done'
  | 'blocked';

export interface OfficeCodeActiveTool {
  id: string;
  name: string;
  activity: OfficeCodeActivity | string;
  detail: string;
}

export interface OfficeCodeToolResult extends OfficeCodeActiveTool {
  outcome: 'completed' | 'error';
  durationMs?: number;
}

export interface OfficeCodeMirrorEvent {
  kind?: 'session' | 'event' | 'finish';
  sessionId: string;
  parentSessionId?: string;
  agent: string;
  role?: string;
  workspace?: string;
  prompt?: string;
  state: OfficeCodeMirrorState;
  activity?: OfficeCodeActivity | string;
  detail?: string;
  message?: string;
  toolName?: string;
  toolStatus?: 'running' | 'ok' | 'blocked' | 'pending' | 'error';
  activeTools?: OfficeCodeActiveTool[];
  toolResult?: OfficeCodeToolResult;
  outcome?: 'done' | 'blocked';
  timestamp: string;
}

export type { OfficeCodeHealth, OfficeCodeIdeWatcherStatus };

interface SessionRegistration {
  sessionId: string;
  parentSessionId?: string;
  role: string;
  agent: string;
  workspace?: string;
  prompt?: string;
}

const VALID_AGENTS = new Set(['llamrei', 'researcher', 'skripsi-specialist', 'independent-auditor']);

let overrideUrl: string | undefined;
let overrideTimeoutMs: number | undefined;
let overrideMaxQueue: number | undefined;
let overrideFetchImpl: typeof fetch | undefined;
let overrideOfficeCodeDir: string | undefined;
let overrideMemAvailableMb: number | undefined;
let ideWatcherStatusReader: (() => OfficeCodeIdeWatcherStatus) | undefined;

export function registerIdeWatcherStatusReader(reader?: () => OfficeCodeIdeWatcherStatus): void {
  ideWatcherStatusReader = reader;
}

const eventQueue: OfficeCodeMirrorEvent[] = [];
const registeredSessions = new Map<string, SessionRegistration>();

let droppedCount = 0;
let online = false;
let lastError: string | null = null;
let lastSuccessAt: string | null = null;
let managedChild: ChildProcess | null = null;
let managedPid: number | null = null;
let flushPromise: Promise<void> | null = null;
let flushScheduled = false;

function getConfiguredUrl(): string {
  if (
    overrideUrl === undefined &&
    overrideFetchImpl === undefined &&
    process.env.OFFICECODE_URL === undefined &&
    Boolean(process.env.NODE_TEST_CONTEXT)
  ) {
    return 'http://127.0.0.1:1';
  }
  const raw = (overrideUrl ?? process.env.OFFICECODE_URL ?? DEFAULT_OFFICECODE_URL).trim();
  return raw.replace(/\/+$/, '') || DEFAULT_OFFICECODE_URL;
}

function getConfiguredPort(baseUrl = getConfiguredUrl()): number {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.port) return Number(parsed.port);
    return parsed.protocol === 'https:' ? 443 : 80;
  } catch {
    return 8787;
  }
}

function getTimeoutMs(): number {
  return overrideTimeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS;
}

function getMaxQueue(): number {
  return overrideMaxQueue ?? DEFAULT_MAX_QUEUE;
}

function getFetchImpl(): typeof fetch {
  return overrideFetchImpl ?? globalThis.fetch;
}

function getOfficeCodeDir(): string {
  return overrideOfficeCodeDir ?? process.env.OFFICECODE_DIR?.trim() ?? DEFAULT_OFFICECODE_DIR;
}

function normalizeAgent(raw: string | undefined): string {
  const cleaned = (raw || 'llamrei').trim().toLowerCase();
  return VALID_AGENTS.has(cleaned) ? cleaned : 'llamrei';
}

function resolveMirrorAgent(raw: string | undefined): string {
  const trimmed = clampStr(raw, 48);
  if (!trimmed) return 'llamrei';
  const lower = trimmed.toLowerCase();
  return VALID_AGENTS.has(lower) ? lower : trimmed;
}

function clampStr(value: string | undefined, maxLen: number, fallback = ''): string {
  const str = (value ?? fallback).replace(/\s+/g, ' ').trim();
  if (!str) return fallback;
  return str.length <= maxLen ? str : `${str.slice(0, Math.max(0, maxLen - 1))}…`;
}

function emitOfficeStatus(): void {
  const status = getBridgeStatus();
  try {
    sseBus.emit('office:status', {
      online: status.online,
      managedPid: status.managedPid,
      queuedCount: status.queuedCount,
      droppedCount: status.droppedCount,
      url: status.url,
      port: status.port,
      lastError: status.lastError,
      lastSuccessAt: status.lastSuccessAt,
    });
  } catch {
    // Fail-open: never allow SSE listener error to break callers
  }
}

function emitAgentStatusFromEvent(ev: OfficeCodeMirrorEvent): void {
  const agent = normalizeAgent(ev.agent);
  const status =
    ev.state === 'waiting-approval'
      ? 'waiting-approval'
      : ev.state === 'done' || ev.state === 'blocked' || ev.kind === 'finish'
        ? 'idle'
        : 'working';
  const activeTask = status === 'idle' ? null : clampStr(ev.prompt || ev.detail, 120) || null;
  const currentTool = status === 'idle' ? null : ev.toolName || ev.activeTools?.[0]?.name || null;
  const updatedAt = ev.timestamp || new Date().toISOString();
  try {
    updateAgentRuntimeStatus({
      agent,
      status,
      activeTask,
      currentTool,
      updatedAt,
    });
  } catch {
    // Fail-open
  }
  try {
    sseBus.emit('agent:status', {
      agent,
      status,
      activeTask,
      currentTool,
      updatedAt,
    });
  } catch {
    // Fail-open
  }
}

export function mapToolNameToActivity(toolName: string): OfficeCodeActivity {
  const lower = toolName.trim().toLowerCase();
  if (!lower) return 'working';
  if (
    lower.includes('grep') ||
    lower.includes('glob') ||
    lower.includes('find_by_name') ||
    lower.includes('list_dir') ||
    lower.includes('search_marketplace') ||
    (lower.startsWith('composio__') && (lower.includes('list') || lower.includes('get') || lower.includes('search')))
  ) {
    return 'code-search';
  }
  if (lower.includes('read_url') || lower.includes('web') || lower.includes('url') || lower.includes('browser')) {
    return 'web-search';
  }
  if (
    lower === 'list' ||
    lower.includes('read') ||
    lower.includes('view') ||
    lower.includes('list_') ||
    lower.includes('get_') ||
    lower.includes('briefing')
  ) {
    return 'reading';
  }
  if (
    lower.includes('write') ||
    lower.includes('replace') ||
    lower.includes('edit') ||
    lower.includes('patch') ||
    lower.includes('sed_') ||
    lower.includes('delete') ||
    lower.includes('move')
  ) {
    return 'editing';
  }
  if (
    lower === 'bash' ||
    lower.includes('run_command') ||
    lower.includes('command') ||
    lower.includes('terminal') ||
    lower.includes('test') ||
    lower.includes('notebook_execution')
  ) {
    return 'terminal';
  }
  if (
    lower.includes('approval') ||
    lower.includes('ask_question') ||
    lower.includes('schedule') ||
    lower.includes('alarm') ||
    lower.includes('create_clickup') ||
    lower.includes('control_paired_phone') ||
    lower.includes('composio_execute') ||
    lower.includes('permission')
  ) {
    return 'approval';
  }
  if (lower.includes('subagent') || lower.includes('send_message') || lower.includes('delegate')) {
    return 'delegating';
  }
  return 'working';
}

function summarizeArgs(args?: Record<string, unknown>): string {
  if (!args) return '';
  for (const key of ['Path', 'AbsolutePath', 'TargetFile', 'file_path', 'path', 'CommandLine', 'Query', 'Url', 'title', 'toolSlug', 'action']) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) {
      return clampStr(val, 140);
    }
  }
  try {
    const json = JSON.stringify(args);
    return json === '{}' ? '' : clampStr(json, 140);
  } catch {
    return '';
  }
}

export function mapAuditToMirrorEvent(
  row: Pick<AuditLogRow, 'id' | 'session_id' | 'user_command' | 'tool_name' | 'tool_args_json' | 'status' | 'executed_at' | 'created_at'>,
  agent = 'llamrei',
  workspace?: string,
): OfficeCodeMirrorEvent {
  const normalizedAgent = normalizeAgent(agent);
  const activity = mapToolNameToActivity(row.tool_name);
  let parsedArgs: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.tool_args_json) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      parsedArgs = parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed args json
  }

  const argDetail = summarizeArgs(parsedArgs) || clampStr(row.user_command, 120) || row.tool_name;
  const toolId = clampStr(row.id, 180, `aud_${crypto.randomUUID().slice(0, 8)}`);
  const toolName = clampStr(row.tool_name, 180, 'audit_action');
  const detail = clampStr(`${row.tool_name}: ${argDetail}`, 160);
  const timestamp = row.executed_at || row.created_at || new Date().toISOString();
  const sessionId = clampStr(row.session_id ?? undefined, 160, 'sess_main');
  const prompt = clampStr(row.user_command, 200, 'LLAMREI session');

  if (row.status === 'pending_approval') {
    return {
      kind: 'event',
      sessionId,
      agent: normalizedAgent,
      role: normalizedAgent,
      workspace,
      prompt,
      state: 'waiting-approval',
      activity: 'approval',
      detail,
      toolName,
      toolStatus: 'pending',
      activeTools: [
        {
          id: toolId,
          name: toolName,
          activity: 'approval',
          detail: clampStr(argDetail, 200, toolName),
        },
      ],
      timestamp,
    };
  }

  if (row.status === 'failed' || row.status === 'rejected') {
    return {
      kind: 'event',
      sessionId,
      agent: normalizedAgent,
      role: normalizedAgent,
      workspace,
      prompt,
      state: 'blocked',
      activity: 'blocked',
      detail,
      toolName,
      toolStatus: 'blocked',
      activeTools: [],
      toolResult: {
        id: toolId,
        name: toolName,
        activity,
        detail: clampStr(argDetail, 200, toolName),
        outcome: 'error',
      },
      timestamp,
    };
  }

  if (row.status === 'undone') {
    return {
      kind: 'event',
      sessionId,
      agent: normalizedAgent,
      role: normalizedAgent,
      workspace,
      prompt,
      state: 'done',
      activity: 'done',
      detail: clampStr(`Undone ${row.tool_name}`, 160),
      toolName,
      toolStatus: 'ok',
      activeTools: [],
      toolResult: {
        id: toolId,
        name: toolName,
        activity,
        detail: clampStr(`Undone: ${argDetail}`, 200, toolName),
        outcome: 'completed',
      },
      timestamp,
    };
  }

  return {
    kind: 'event',
    sessionId,
    agent: normalizedAgent,
    role: normalizedAgent,
    workspace,
    prompt,
    state: 'acting',
    activity,
    detail,
    toolName,
    toolStatus: 'ok',
    activeTools: [],
    toolResult: {
      id: toolId,
      name: toolName,
      activity,
      detail: clampStr(argDetail, 200, toolName),
      outcome: 'completed',
    },
    timestamp,
  };
}

export function mapToolEventToMirrorEvent(input: {
  sessionId?: string;
  agent: string;
  role?: string;
  workspace?: string;
  prompt?: string;
  toolId?: string;
  toolName: string;
  args?: Record<string, unknown>;
  status: 'running' | 'ok' | 'blocked' | 'pending' | 'error';
  detail?: string;
  durationMs?: number;
  timestamp?: string;
}): OfficeCodeMirrorEvent {
  const agent = resolveMirrorAgent(input.agent);
  const role = clampStr(input.role || agent, 48, agent);
  const activity = mapToolNameToActivity(input.toolName);
  const toolId = clampStr(input.toolId, 180, `tool_${crypto.randomUUID().slice(0, 8)}`);
  const toolName = clampStr(input.toolName, 180, 'tool');
  const argDetail = clampStr(input.detail || summarizeArgs(input.args) || toolName, 160, toolName);
  const timestamp = input.timestamp || new Date().toISOString();
  const sessionId = clampStr(input.sessionId, 160, 'sess_main');

  if (input.status === 'pending') {
    return {
      kind: 'event',
      sessionId,
      agent,
      role,
      workspace: input.workspace,
      prompt: input.prompt ? clampStr(input.prompt, 200) : undefined,
      state: 'waiting-approval',
      activity: 'approval',
      detail: argDetail,
      toolName,
      toolStatus: 'pending',
      activeTools: [{ id: toolId, name: toolName, activity: 'approval', detail: clampStr(argDetail, 200, toolName) }],
      timestamp,
    };
  }

  if (input.status === 'running') {
    return {
      kind: 'event',
      sessionId,
      agent,
      role,
      workspace: input.workspace,
      prompt: input.prompt ? clampStr(input.prompt, 200) : undefined,
      state: 'acting',
      activity,
      detail: argDetail,
      toolName,
      toolStatus: 'running',
      activeTools: [{ id: toolId, name: toolName, activity, detail: clampStr(argDetail, 200, toolName) }],
      timestamp,
    };
  }

  if (input.status === 'blocked' || input.status === 'error') {
    return {
      kind: 'event',
      sessionId,
      agent,
      role,
      workspace: input.workspace,
      prompt: input.prompt ? clampStr(input.prompt, 200) : undefined,
      state: 'blocked',
      activity: 'blocked',
      detail: argDetail,
      toolName,
      toolStatus: input.status,
      activeTools: [],
      toolResult: {
        id: toolId,
        name: toolName,
        activity,
        detail: clampStr(argDetail, 200, toolName),
        outcome: 'error',
        ...(typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0
          ? { durationMs: Math.round(input.durationMs) }
          : {}),
      },
      timestamp,
    };
  }

  return {
    kind: 'event',
    sessionId,
    agent,
    role,
    workspace: input.workspace,
    prompt: input.prompt ? clampStr(input.prompt, 200) : undefined,
    state: 'acting',
    activity,
    detail: argDetail,
    toolName,
    toolStatus: 'ok',
    activeTools: [],
    toolResult: {
      id: toolId,
      name: toolName,
      activity,
      detail: clampStr(argDetail, 200, toolName),
      outcome: 'completed',
      ...(typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0
        ? { durationMs: Math.round(input.durationMs) }
        : {}),
    },
    timestamp,
  };
}

async function postJson(
  urlPath: string,
  body: Record<string, unknown>,
  fetchImpl = getFetchImpl(),
): Promise<{ ok: boolean; status: number; errorText?: string }> {
  const url = `${getConfiguredUrl()}${urlPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs());
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.ok) {
      online = true;
      lastError = null;
      lastSuccessAt = new Date().toISOString();
      return { ok: true, status: res.status };
    }
    const errText = await res.text().catch(() => '');
    const msg = `HTTP ${res.status}${errText ? `: ${clampStr(errText, 120)}` : ''}`;
    if (res.status >= 500) {
      online = false;
    }
    lastError = msg;
    return { ok: false, status: res.status, errorText: msg };
  } catch (err) {
    online = false;
    const msg = err instanceof Error ? clampStr(err.message || err.name, 140) : 'OfficeCode bridge error';
    lastError = msg;
    return { ok: false, status: 0, errorText: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function registerMirrorSessionRemote(
  reg: SessionRegistration,
  fetchImpl = getFetchImpl(),
): Promise<boolean> {
  // IMPORTANT: Omit `runtime` (OfficeCode only accepts 'opencode' | 'hermes' or omitted; 'agy' returns HTTP 400).
  const payload: Record<string, unknown> = {
    sessionId: reg.sessionId,
    role: clampStr(reg.role, 48, reg.agent),
    agent: clampStr(reg.agent, 48, 'llamrei'),
  };
  if (reg.workspace) payload.workspace = clampStr(reg.workspace, 4096);
  if (reg.prompt) payload.prompt = clampStr(reg.prompt, 200);
  if (reg.parentSessionId && reg.parentSessionId !== reg.sessionId) {
    payload.parentSessionId = clampStr(reg.parentSessionId, 200);
  }

  const res = await postJson('/api/mirror/session', payload, fetchImpl);
  if (res.ok) {
    registeredSessions.set(reg.sessionId, reg);
    return true;
  }
  return false;
}

function buildMirrorEventBody(payload: OfficeCodeMirrorEvent): Record<string, unknown> {
  const body: Record<string, unknown> = {
    sessionId: payload.sessionId,
    state: payload.state,
  };
  if (payload.activity) body.activity = payload.activity;
  if (payload.detail !== undefined) body.detail = clampStr(payload.detail, 160);
  if (payload.message !== undefined) body.message = clampStr(payload.message, 400);
  if (payload.role) body.role = clampStr(payload.role, 48);
  if (payload.prompt) body.prompt = clampStr(payload.prompt, 200);
  if (payload.activeTools) {
    body.activeTools = payload.activeTools.slice(0, 64).map((t) => ({
      id: clampStr(t.id, 200, 'tool'),
      name: clampStr(t.name, 200, 'tool'),
      activity: clampStr(t.activity, 200, 'working'),
      detail: clampStr(t.detail, 200, t.name),
    }));
  }
  if (payload.toolResult) {
    body.toolResult = {
      id: clampStr(payload.toolResult.id, 200, 'tool'),
      name: clampStr(payload.toolResult.name, 200, 'tool'),
      activity: clampStr(payload.toolResult.activity, 200, 'working'),
      detail: clampStr(payload.toolResult.detail, 200, payload.toolResult.name),
      outcome: payload.toolResult.outcome,
      ...(typeof payload.toolResult.durationMs === 'number' && Number.isFinite(payload.toolResult.durationMs) && payload.toolResult.durationMs >= 0
        ? { durationMs: Math.round(payload.toolResult.durationMs) }
        : {}),
    };
  }
  return body;
}

export async function postMirrorEvent(
  payload: OfficeCodeMirrorEvent,
  fetchImpl = getFetchImpl(),
): Promise<boolean> {
  try {
    const reg: SessionRegistration = {
      sessionId: payload.sessionId,
      parentSessionId: payload.parentSessionId,
      role: clampStr(payload.role || payload.agent, 48, 'llamrei'),
      agent: resolveMirrorAgent(payload.agent),
      workspace: payload.workspace,
      prompt: payload.prompt,
    };

    if (payload.kind === 'session') {
      return await registerMirrorSessionRemote(reg, fetchImpl);
    }

    if (payload.kind === 'finish') {
      const finishBody: Record<string, unknown> = {
        sessionId: payload.sessionId,
        outcome: payload.outcome ?? (payload.state === 'blocked' ? 'blocked' : 'done'),
      };
      if (payload.message) finishBody.message = clampStr(payload.message, 300);

      let res = await postJson('/api/mirror/finish', finishBody, fetchImpl);
      if (res.status === 404) {
        const reRegistered = await registerMirrorSessionRemote(reg, fetchImpl);
        if (reRegistered) {
          res = await postJson('/api/mirror/finish', finishBody, fetchImpl);
        }
      }
      if (res.ok) {
        registeredSessions.delete(payload.sessionId);
        return true;
      }
      return false;
    }

    if (!registeredSessions.has(payload.sessionId)) {
      const ok = await registerMirrorSessionRemote(reg, fetchImpl);
      if (!ok) return false;
    }

    const eventBody = buildMirrorEventBody(payload);
    let res = await postJson('/api/mirror/event', eventBody, fetchImpl);
    if (res.status === 404) {
      registeredSessions.delete(payload.sessionId);
      const reRegistered = await registerMirrorSessionRemote(reg, fetchImpl);
      if (reRegistered) {
        res = await postJson('/api/mirror/event', eventBody, fetchImpl);
      }
    }
    return res.ok;
  } catch {
    return false;
  }
}

function scheduleFlush(): void {
  if (flushScheduled) return;
  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    void flushMirrorQueue().catch(() => {
      // Fail-open
    });
  });
}

function isTransientMirrorEvent(ev: OfficeCodeMirrorEvent): boolean {
  return (
    ev.kind === 'event' &&
    !ev.toolResult &&
    ev.state !== 'waiting-approval' &&
    ev.activity !== 'thinking' &&
    ev.activity !== 'delegating'
  );
}

export function enqueueMirrorEvent(event: OfficeCodeMirrorEvent): void {
  try {
    const maxQueue = Math.max(1, getMaxQueue());

    if (event.kind === 'finish') {
      // Never splice index 0 if flushMirrorQueue is awaiting it, because flushMirrorQueue shifts index 0 on resolution.
      const minPurgeIdx = flushPromise ? 1 : 0;
      for (let i = eventQueue.length - 1; i >= minPurgeIdx; i -= 1) {
        if (eventQueue[i].sessionId === event.sessionId && isTransientMirrorEvent(eventQueue[i])) {
          eventQueue.splice(i, 1);
        }
      }
      eventQueue.push(event);
    } else {
      eventQueue.push(event);
    }

    while (eventQueue.length > maxQueue) {
      eventQueue.shift();
      droppedCount += 1;
    }

    const toolName =
      event.toolName ||
      event.toolResult?.name ||
      event.activeTools?.[0]?.name ||
      (event.kind === 'finish' ? 'session_finish' : event.kind === 'session' ? 'session_start' : event.state);

    try {
      sseBus.emit('office:event', {
        sessionId: event.sessionId,
        agent: resolveMirrorAgent(event.agent),
        toolName,
        status: event.toolStatus || event.state,
        activity: event.activity || event.state,
        detail: event.detail || event.message || '',
        timestamp: event.timestamp || new Date().toISOString(),
      });
    } catch {
      // Fail-open
    }

    emitAgentStatusFromEvent(event);
    scheduleFlush();
  } catch {
    // Strictly fail-open
  }
}

export function startMirrorSession(input: {
  sessionId: string;
  parentSessionId?: string;
  agent: string;
  role?: string;
  workspace?: string;
  prompt?: string;
}): void {
  enqueueMirrorEvent({
    kind: 'session',
    sessionId: clampStr(input.sessionId, 160, `sess_${crypto.randomUUID().slice(0, 8)}`),
    parentSessionId: input.parentSessionId ? clampStr(input.parentSessionId, 200) : undefined,
    agent: resolveMirrorAgent(input.agent),
    role: clampStr(input.role || input.agent, 48, 'llamrei'),
    workspace: input.workspace,
    prompt: input.prompt ? clampStr(input.prompt, 200) : undefined,
    state: 'walking',
    activity: 'arriving',
    detail: input.prompt ? clampStr(input.prompt, 160) : 'Starting session',
    toolName: 'session_start',
    toolStatus: 'running',
    timestamp: new Date().toISOString(),
  });
}

export function finishMirrorSession(input: {
  sessionId: string;
  agent: string;
  role?: string;
  outcome: 'done' | 'blocked';
  message?: string;
  workspace?: string;
}): void {
  const resolvedAgent = resolveMirrorAgent(input.agent);
  enqueueMirrorEvent({
    kind: 'finish',
    sessionId: clampStr(input.sessionId, 160, 'sess_main'),
    agent: resolvedAgent,
    role: clampStr(input.role || resolvedAgent, 48, 'llamrei'),
    workspace: input.workspace,
    state: input.outcome === 'done' ? 'done' : 'blocked',
    activity: input.outcome,
    outcome: input.outcome,
    message: input.message,
    detail: input.message ? clampStr(input.message, 160) : `Session ${input.outcome}`,
    toolName: 'session_finish',
    toolStatus: input.outcome === 'done' ? 'ok' : 'blocked',
    timestamp: new Date().toISOString(),
  });
}

export async function flushMirrorQueue(fetchImpl = getFetchImpl()): Promise<number> {
  if (flushPromise) {
    await flushPromise;
    return 0;
  }

  let sent = 0;
  flushPromise = (async () => {
    const prevOnline = online;
    const prevQueued = eventQueue.length;
    while (eventQueue.length > 0) {
      const head = eventQueue[0];
      const ok = await postMirrorEvent(head, fetchImpl);
      if (!ok) {
        break;
      }
      eventQueue.shift();
      sent += 1;
    }
    if (prevOnline !== online || prevQueued !== eventQueue.length) {
      emitOfficeStatus();
    }
  })();

  try {
    await flushPromise;
    return sent;
  } finally {
    flushPromise = null;
  }
}

export function getBridgeStatus(): OfficeCodeHealth {
  const url = getConfiguredUrl();
  const pid = managedChild && managedChild.exitCode === null && !managedChild.killed ? managedPid : null;
  let antigravityIdeWatcher: OfficeCodeIdeWatcherStatus | undefined;
  try {
    antigravityIdeWatcher = ideWatcherStatusReader?.();
  } catch {
    // Fail-open
  }
  return {
    ok: true,
    online,
    url,
    port: getConfiguredPort(url),
    managedPid: pid,
    queuedCount: eventQueue.length,
    droppedCount,
    lastError,
    lastSuccessAt,
    ...(antigravityIdeWatcher ? { antigravityIdeWatcher } : {}),
  };
}

export async function checkOfficeCodeHealth(fetchImpl = getFetchImpl()): Promise<OfficeCodeHealth> {
  const url = `${getConfiguredUrl()}/api/health`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs());
  const prevOnline = online;
  try {
    const res = await fetchImpl(url, { method: 'GET', signal: controller.signal });
    if (res.ok) {
      online = true;
      lastError = null;
      lastSuccessAt = new Date().toISOString();
    } else {
      online = false;
      lastError = `HTTP ${res.status}`;
    }
  } catch (err) {
    online = false;
    lastError = err instanceof Error ? clampStr(err.message || err.name, 140) : 'OfficeCode offline';
  } finally {
    clearTimeout(timer);
  }
  if (prevOnline !== online) {
    emitOfficeStatus();
  }
  return getBridgeStatus();
}

export function readMemAvailableMb(): number {
  if (typeof overrideMemAvailableMb === 'number') {
    return overrideMemAvailableMb;
  }
  try {
    const content = fs.readFileSync('/proc/meminfo', 'utf8');
    const match = content.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
    if (match) {
      return Math.floor(Number(match[1]) / 1024);
    }
  } catch {
    // Fallback below on non-Linux
  }
  return Math.floor(os.freemem() / (1024 * 1024));
}

export async function startOfficeCodeProcess(): Promise<OfficeCodeHealth> {
  const current = await checkOfficeCodeHealth();
  if (current.online) {
    return current;
  }

  const availableMb = readMemAvailableMb();
  if (availableMb < MIN_OFFICECODE_START_MEMORY_MB) {
    lastError = `RAM tersedia ${availableMb} MB < batas aman ${MIN_OFFICECODE_START_MEMORY_MB} MB`;
    emitOfficeStatus();
    return getBridgeStatus();
  }

  if (managedChild && managedChild.exitCode === null && !managedChild.killed) {
    return await checkOfficeCodeHealth();
  }

  const officeCodeDir = getOfficeCodeDir();
  const entryFile = path.join(officeCodeDir, 'dist', 'src', 'sidecar', 'index.js');
  if (!fs.existsSync(entryFile)) {
    lastError = `OfficeCode build tidak ditemukan di ${entryFile}`;
    emitOfficeStatus();
    return getBridgeStatus();
  }

  const port = getConfiguredPort();
  try {
    const child = spawn(process.execPath, [entryFile], {
      cwd: officeCodeDir,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        OFFICECODE_MIRROR_ONLY: '1',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    managedChild = child;
    managedPid = child.pid ?? null;

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrTail.length < 500) {
        stderrTail += chunk.toString('utf8');
      }
    });
    child.on('exit', (code) => {
      if (managedChild === child) {
        managedChild = null;
        managedPid = null;
      }
      if (code && code !== 0) {
        online = false;
        lastError = clampStr(stderrTail || `OfficeCode exited with code ${code}`, 160);
      }
      emitOfficeStatus();
    });
    child.on('error', (err) => {
      if (managedChild === child) {
        managedChild = null;
        managedPid = null;
      }
      online = false;
      lastError = clampStr(err.message, 160);
      emitOfficeStatus();
    });

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if (!managedChild || managedChild.exitCode !== null) break;
      const probed = await checkOfficeCodeHealth();
      if (probed.online) {
        await flushMirrorQueue();
        emitOfficeStatus();
        return getBridgeStatus();
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  } catch (err) {
    online = false;
    lastError = err instanceof Error ? clampStr(err.message, 160) : 'Gagal menjalankan OfficeCode';
  }

  emitOfficeStatus();
  return getBridgeStatus();
}

export async function stopOfficeCodeProcess(): Promise<OfficeCodeHealth> {
  const child = managedChild;
  if (child && child.exitCode === null && !child.killed) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      child.once('exit', finish);
      try {
        child.kill('SIGTERM');
      } catch {
        finish();
        return;
      }
      setTimeout(() => {
        if (!settled && child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          finish();
        }
      }, 1500).unref();
    });
  }
  managedChild = null;
  managedPid = null;
  const health = await checkOfficeCodeHealth();
  emitOfficeStatus();
  return health;
}

export async function retryOfficeCodeBridge(): Promise<OfficeCodeHealth> {
  const health = await checkOfficeCodeHealth();
  if (health.online) {
    await flushMirrorQueue();
  }
  emitOfficeStatus();
  return getBridgeStatus();
}

const VALID_LLAMREI_THEMES = new Set(['tactical', 'hybrid', 'obsidian', 'bento', 'light']);

const LLAMREI_EMBED_CSS = `<style id="llamrei-officecode-embed">
html.llamrei-embed,
html.llamrei-embed body {
  height: 100%;
  margin: 0;
  overflow: hidden !important;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif !important;
  -webkit-font-smoothing: antialiased;
}
html.llamrei-embed .app {
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) !important;
  grid-template-rows: minmax(0, 1fr) auto !important;
  height: 100dvh !important;
  min-height: 0 !important;
  overflow: hidden !important;
}
html.llamrei-embed .activity-divider {
  display: none !important;
}
html.llamrei-embed .app:not(.activity-collapsed) {
  grid-template-columns: minmax(0, 1fr) minmax(250px, 38%) !important;
  grid-template-rows: minmax(0, 1fr) auto !important;
}
html.llamrei-embed .app:not(.activity-collapsed) .floor-panel {
  grid-column: 1 !important;
  grid-row: 1 !important;
}
html.llamrei-embed .app:not(.activity-collapsed) .command-center {
  grid-column: 2 !important;
  grid-row: 1 !important;
  min-width: 0 !important;
  min-height: 0 !important;
  overflow: hidden !important;
}
@media (max-width: 760px) {
  html.llamrei-embed .app:not(.activity-collapsed) {
    grid-template-columns: minmax(0, 1fr) !important;
    grid-template-rows: minmax(250px, 1fr) minmax(190px, 42%) auto !important;
  }
  html.llamrei-embed .app:not(.activity-collapsed) .floor-panel {
    grid-column: 1 !important;
    grid-row: 1 !important;
  }
  html.llamrei-embed .app:not(.activity-collapsed) .command-center {
    grid-column: 1 !important;
    grid-row: 2 !important;
    border-left: 0 !important;
    border-top: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.18)) !important;
  }
  html.llamrei-embed .app:not(.activity-collapsed) .crew {
    grid-column: 1 !important;
    grid-row: 3 !important;
  }
}
html.llamrei-embed .floor-header,
html.llamrei-embed .floor-footer,
html.llamrei-embed .guide,
html.llamrei-embed .metrics,
html.llamrei-embed .crew-heading,
html.llamrei-embed #resetLayout,
html.llamrei-embed .studio-toolbar > span:last-of-type {
  display: none !important;
}
html.llamrei-embed .floor-panel {
  min-width: 0 !important;
  min-height: 0 !important;
  background: var(--llamrei-stage-bg, #0b0d14) !important;
}
html.llamrei-embed .studio-toolbar {
  padding: 6px 10px !important;
  gap: 5px !important;
  background: var(--llamrei-toolbar-bg, #111420) !important;
  border-bottom: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.16)) !important;
}
html.llamrei-embed .studio-toolbar button {
  min-height: 28px !important;
  min-width: 28px !important;
  padding: 4px 9px !important;
  border-radius: 7px !important;
  border: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.18)) !important;
  background: var(--llamrei-btn-bg, #191d2e) !important;
  color: var(--llamrei-ink, #e5e7eb) !important;
  font: 600 11px/1.2 Inter, ui-sans-serif, system-ui, sans-serif !important;
  transition: background 120ms ease, border-color 120ms ease;
}
html.llamrei-embed .studio-toolbar button:hover:not(:disabled) {
  border-color: var(--llamrei-accent, #818cf8) !important;
}
html.llamrei-embed .studio-toolbar button[aria-pressed="true"] {
  background: var(--llamrei-accent-soft, rgba(99, 102, 241, 0.22)) !important;
  border-color: var(--llamrei-accent, #818cf8) !important;
  color: var(--llamrei-ink, #f8fafc) !important;
}
html.llamrei-embed .studio-toolbar span {
  font: 600 11px ui-monospace, SFMono-Regular, Menlo, monospace !important;
  color: var(--llamrei-muted, #94a3b8) !important;
}
html.llamrei-embed .room-controls {
  display: flex !important;
  flex-wrap: wrap !important;
  overflow-x: visible !important;
  padding: 5px 10px !important;
  gap: 5px !important;
  background: var(--llamrei-toolbar-bg, #111420) !important;
  border-bottom: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.16)) !important;
}
html.llamrei-embed .attention-item,
html.llamrei-embed .activity-prompt,
html.llamrei-embed .activity-detail,
html.llamrei-embed .focus-task,
html.llamrei-embed .focus-detail,
html.llamrei-embed .team-parent {
  overflow-wrap: break-word !important;
  word-break: normal !important;
}
html.llamrei-embed .room-controls button {
  padding: 4px 8px !important;
  border-radius: 6px !important;
  border: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.18)) !important;
  background: var(--llamrei-btn-bg, #191d2e) !important;
  color: var(--llamrei-muted, #94a3b8) !important;
  font: 600 10px/1.2 Inter, ui-sans-serif, system-ui, sans-serif !important;
}
html.llamrei-embed .room-controls button[aria-pressed="true"] {
  border-color: var(--llamrei-accent, #818cf8) !important;
  background: var(--llamrei-accent-soft, rgba(99, 102, 241, 0.22)) !important;
  color: var(--llamrei-ink, #f8fafc) !important;
}
html.llamrei-embed .floor-stage {
  height: auto !important;
  min-height: 0 !important;
  flex: 1 !important;
  display: grid !important;
  place-items: center !important;
  padding: 10px !important;
  overflow: auto !important;
  background: radial-gradient(circle at 50% 35%, var(--llamrei-stage-glow, rgba(99, 102, 241, 0.12)) 0%, var(--llamrei-stage-bg, #090b10) 78%) !important;
}
html.llamrei-embed #floor {
  border-radius: 10px !important;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.34) !important;
}
html.llamrei-embed .crew {
  grid-column: 1 / -1 !important;
  min-height: 0 !important;
  background: var(--llamrei-toolbar-bg, #111420) !important;
  border-top: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.16)) !important;
}
html.llamrei-embed .crew-list {
  padding: 6px 10px !important;
  gap: 8px !important;
}
html.llamrei-embed .crew-card {
  flex: 0 0 auto !important;
  min-width: 148px !important;
  max-width: 196px !important;
  padding: 6px 8px !important;
  border-radius: 9px !important;
  background: var(--llamrei-btn-bg, #181c2c) !important;
  border: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.18)) !important;
  box-shadow: none !important;
}
html.llamrei-embed .crew-card::after {
  height: 2px !important;
}
html.llamrei-embed .crew-avatar {
  width: 30px !important;
  height: 36px !important;
  border-radius: 6px !important;
}
html.llamrei-embed .crew-name,
html.llamrei-embed .crew-meta,
html.llamrei-embed .crew-status {
  font-family: Inter, ui-sans-serif, system-ui, sans-serif !important;
}
html.llamrei-embed .crew-name { font-size: 11px !important; margin-bottom: 2px !important; }
html.llamrei-embed .crew-status { font-size: 10px !important; margin-top: 3px !important; }
html.llamrei-embed .command-center {
  background: var(--llamrei-toolbar-bg, #111420) !important;
  border-left: 1px solid var(--llamrei-border, rgba(148, 163, 184, 0.18)) !important;
  box-shadow: none !important;
}
html.llamrei-embed .command-header,
html.llamrei-embed .focus-card,
html.llamrei-embed .activity-tracker {
  background: var(--llamrei-btn-bg, #181c2c) !important;
}
html.llamrei-embed[data-llamrei-theme="tactical"] {
  --llamrei-stage-bg: #050507;
  --llamrei-stage-glow: rgba(0, 217, 146, 0.11);
  --llamrei-toolbar-bg: #0a0d12;
  --llamrei-btn-bg: #121720;
  --llamrei-border: rgba(0, 217, 146, 0.22);
  --llamrei-accent: #00d992;
  --llamrei-accent-soft: rgba(0, 217, 146, 0.18);
  --llamrei-ink: #ecfdf5;
  --llamrei-muted: #94a3b8;
}
html.llamrei-embed[data-llamrei-theme="light"] {
  --llamrei-stage-bg: #f1f5f9;
  --llamrei-stage-glow: rgba(99, 102, 241, 0.08);
  --llamrei-toolbar-bg: #ffffff;
  --llamrei-btn-bg: #f8fafc;
  --llamrei-border: rgba(15, 23, 42, 0.14);
  --llamrei-accent: #4f46e5;
  --llamrei-accent-soft: rgba(79, 70, 229, 0.12);
  --llamrei-ink: #0f172a;
  --llamrei-muted: #475569;
}
html.llamrei-embed[data-llamrei-theme="light"] #floor {
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12) !important;
}
</style>`;

export function rewriteOfficeCodeHtml(
  html: string,
  options?: { embed?: boolean; theme?: string },
): string {
  let out = html
    .replaceAll('"/app.js"', '"/api/officecode/ui/app.js"')
    .replaceAll("'/app.js'", "'/api/officecode/ui/app.js'");

  if (options?.embed) {
    const safeTheme = options.theme && VALID_LLAMREI_THEMES.has(options.theme) ? options.theme : 'obsidian';
    const bootScript = `<script id="llamrei-embed-boot">(function(){try{var r=document.documentElement;r.classList.add('llamrei-embed');r.setAttribute('data-llamrei-theme',${JSON.stringify(safeTheme)});if(window.sessionStorage.getItem('llamrei_oc_collapsed_init')!=='1'){window.localStorage.setItem('officecode.layout.v1',JSON.stringify({ratio:0.32,collapsed:true}));window.sessionStorage.setItem('llamrei_oc_collapsed_init','1');}}catch(e){}})();</script>`;
    const injection = `${bootScript}\n${LLAMREI_EMBED_CSS}`;
    if (out.includes('</head>')) {
      out = out.replace('</head>', `${injection}\n</head>`);
    } else {
      out = `${injection}\n${out}`;
    }
  }
  return out;
}

export function rewriteOfficeCodeJs(js: string): string {
  let out = js
    .replaceAll('"/api/', '"/api/officecode/ui/api/')
    .replaceAll("'/api/", "'/api/officecode/ui/api/")
    .replaceAll('`/api/', '`/api/officecode/ui/api/');

  // Speed up hallway travel & catch up smoothly after browser frame pauses so sprites finish with the task
  out = out.replaceAll(
    'return advanceRoute(point, route, Math.max(0, Math.min(80, elapsedMs)) * 0.12);',
    'return advanceRoute(point, route, Math.max(0, Math.min(500, elapsedMs)) * 0.85);',
  );
  // Active tasks start directly at their workspace station rather than crawling across the lobby first
  out = out.replaceAll(
    'const entrance = prior?.point ?? arrivalPoint(feet);',
    'const entrance = prior?.point ?? (station !== "arrival" && station !== "approval" ? feet : arrivalPoint(feet));',
  );
  return out;
}

export async function proxyOfficeCodeUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  subpath: string,
): Promise<void> {
  const normalizedSubpath = subpath.startsWith('/') ? subpath : `/${subpath}`;
  const reqUrl = new URL(req.url ?? normalizedSubpath, 'http://127.0.0.1');
  const targetUrl = `${getConfiguredUrl()}${normalizedSubpath}${reqUrl.search}`;
  const fetchImpl = getFetchImpl();

  if (normalizedSubpath === '/api/events') {
    const controller = new AbortController();
    const onClose = () => controller.abort();
    req.once('close', onClose);
    try {
      const upstream = await fetchImpl(targetUrl, {
        method: 'GET',
        headers: { accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!upstream.ok || !upstream.body) {
        if (!res.headersSent) {
          res.writeHead(upstream.status || 502, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'OfficeCode event stream unavailable' }));
        }
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.flushHeaders();

      const reader = upstream.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done || res.destroyed || res.writableEnded) break;
        if (value) {
          res.write(Buffer.from(value));
        }
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    } catch {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'OfficeCode offline' }));
      } else if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    } finally {
      req.off('close', onClose);
    }
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(getTimeoutMs(), 4000));
  try {
    const method = req.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (typeof req.headers['content-type'] === 'string') {
      headers['content-type'] = req.headers['content-type'];
    }
    if (typeof req.headers.accept === 'string') {
      headers.accept = req.headers.accept;
    }

    let body: Buffer | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      if (chunks.length > 0) {
        body = Buffer.concat(chunks);
      }
    }

    const upstream = await fetchImpl(targetUrl, {
      method,
      headers,
      body: body ? new Uint8Array(body) : undefined,
      signal: controller.signal,
    });

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    if (contentType.includes('text/html') || normalizedSubpath === '/' || normalizedSubpath.endsWith('.html')) {
      const embed = reqUrl.searchParams.get('embed') === 'llamrei';
      const themeParam = reqUrl.searchParams.get('theme') ?? undefined;
      const html = rewriteOfficeCodeHtml(await upstream.text(), { embed, theme: themeParam });
      res.writeHead(upstream.status, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }
    if (contentType.includes('javascript') || normalizedSubpath.endsWith('.js')) {
      const js = rewriteOfficeCodeJs(await upstream.text());
      res.writeHead(upstream.status, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
      });
      res.end(js);
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  } catch {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'OfficeCode offline' }));
    }
  } finally {
    clearTimeout(timer);
  }
}

export function configureOfficeCodeBridgeForTests(opts: {
  baseUrl?: string;
  timeoutMs?: number;
  maxQueue?: number;
  fetchImpl?: typeof fetch;
  officeCodeDir?: string;
  memAvailableMb?: number;
  reset?: boolean;
} = {}): void {
  if (opts.reset || Object.keys(opts).length === 0) {
    overrideUrl = undefined;
    overrideTimeoutMs = undefined;
    overrideMaxQueue = undefined;
    overrideFetchImpl = undefined;
    overrideOfficeCodeDir = undefined;
    overrideMemAvailableMb = undefined;
    eventQueue.length = 0;
    registeredSessions.clear();
    droppedCount = 0;
    online = false;
    lastError = null;
    lastSuccessAt = null;
    flushScheduled = false;
    flushPromise = null;
  }
  if (opts.baseUrl !== undefined) overrideUrl = opts.baseUrl.replace(/\/+$/, '');
  if (opts.timeoutMs !== undefined) overrideTimeoutMs = opts.timeoutMs;
  if (opts.maxQueue !== undefined) overrideMaxQueue = opts.maxQueue;
  if (opts.fetchImpl !== undefined) overrideFetchImpl = opts.fetchImpl;
  if (opts.officeCodeDir !== undefined) overrideOfficeCodeDir = opts.officeCodeDir;
  if (opts.memAvailableMb !== undefined) overrideMemAvailableMb = opts.memAvailableMb;
}
