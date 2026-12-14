import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { OfficeCodeIdeWatcherStatus } from '../../shared/ai-protocol.ts';
import { redactAiText } from '../ai/agent-context.ts';
import { getDb } from '../db/connection.ts';
import {
  enqueueMirrorEvent,
  finishMirrorSession,
  mapToolEventToMirrorEvent,
  registerIdeWatcherStatusReader,
  startMirrorSession,
} from './officecode-bridge.service.ts';

export const DEFAULT_IDE_POLL_INTERVAL_MS = 1000;
export const DEFAULT_ACTIVE_TRANSCRIPT_WINDOW_MS = 30_000;
export const DEFAULT_SUBAGENT_IDLE_CONFIRM_MS = 12_000;
export const DEFAULT_STALE_SESSION_TIMEOUT_MS = 90_000;
export const DEFAULT_ACTIVE_TOOL_TIMEOUT_MS = 600_000;
export const IDE_WATCHER_SETTING_KEY = 'antigravity_ide_watcher_enabled';

interface ConversationSummaryRow {
  conversation_id: string;
  title: string;
  last_modified_time: string;
  workspace_uris: string;
  status: string;
  source: string;
  agent_name: string;
  parent_conversation_id: string;
  not_fully_idle: number;
  killed: number;
}

interface RawTranscriptToolCall {
  name?: string;
  args?: Record<string, unknown>;
}

interface RawTranscriptStep {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  content?: unknown;
  tool_calls?: RawTranscriptToolCall[];
}

interface TrackedTool {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  detail: string;
  startedAtMs: number;
}

interface TrackedIdeSession {
  conversationId: string;
  mirrorSessionId: string;
  parentMirrorSessionId?: string;
  role: string;
  workspace?: string;
  prompt: string;
  offset: number;
  partialLine: string;
  initialized: boolean;
  turnActive: boolean;
  turnFinished: boolean;
  finalOutcome: 'done' | 'blocked';
  waitingApproval: boolean;
  pendingTools: TrackedTool[];
  lastStepStatus: string;
  lastSignature: string;
  lastTranscriptMtimeMs: number;
  lastActivityAtMs: number;
  mirrorOpen: boolean;
  stepCounter: number;
}

export interface AntigravityIdeWatcherDeps {
  dbPath?: string;
  brainDir?: string;
  pollIntervalMs?: number;
  nowMs?: () => number;
}

let testOverrides: AntigravityIdeWatcherDeps = {};
let pollTimer: NodeJS.Timeout | null = null;
let lastScanAt: string | null = null;
let lastDbFound = false;
const trackedSessions = new Map<string, TrackedIdeSession>();
const ignoredCliIds = new Set<string>();

function getDbPath(override?: string): string {
  return override ?? testOverrides.dbPath ?? process.env.ANTIGRAVITY_SUMMARIES_DB ?? path.join(os.homedir(), '.gemini', 'antigravity', 'conversation_summaries.db');
}

function getBrainDir(override?: string): string {
  return override ?? testOverrides.brainDir ?? process.env.ANTIGRAVITY_BRAIN_DIR ?? path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

function getNowMs(override?: () => number): number {
  return (override ?? testOverrides.nowMs)?.() ?? Date.now();
}

export function isAntigravityIdeWatcherEnabled(): boolean {
  if (process.env.LLAMREI_DISABLE_IDE_WATCHER === '1') return false;
  try {
    const db = getDb();
    const row = db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(IDE_WATCHER_SETTING_KEY) as { value_json: string } | undefined;
    if (!row) return false;
    return JSON.parse(row.value_json) === true;
  } catch {
    return false;
  }
}

export function isAntigravityIdeWatcherRunning(): boolean {
  return pollTimer !== null;
}

export function setAntigravityIdeWatcherEnabled(
  enabled: boolean,
  deps?: AntigravityIdeWatcherDeps,
): OfficeCodeIdeWatcherStatus {
  const db = getDb();
  const normalized = Boolean(enabled);
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`,
  ).run(IDE_WATCHER_SETTING_KEY, JSON.stringify(normalized));

  if (normalized && process.env.LLAMREI_DISABLE_IDE_WATCHER !== '1') {
    startAntigravityIdeWatcher(deps);
  } else {
    stopAntigravityIdeWatcher();
  }
  return getAntigravityIdeWatcherStatus();
}

export function getAntigravityIdeWatcherStatus(): OfficeCodeIdeWatcherStatus {
  let activeCount = 0;
  for (const s of trackedSessions.values()) {
    if (s.mirrorOpen) activeCount += 1;
  }
  return {
    enabled: isAntigravityIdeWatcherEnabled(),
    dbFound: lastDbFound,
    activeSessions: activeCount,
    lastScanAt,
  };
}

registerIdeWatcherStatusReader(() => getAntigravityIdeWatcherStatus());

export function configureAntigravityIdeWatcherForTests(opts: AntigravityIdeWatcherDeps & { reset?: boolean } = {}): void {
  if (opts.reset || Object.keys(opts).length === 0) {
    stopAntigravityIdeWatcher();
    testOverrides = {};
    trackedSessions.clear();
    ignoredCliIds.clear();
    lastScanAt = null;
    lastDbFound = false;
  }
  if (opts.dbPath !== undefined) testOverrides.dbPath = opts.dbPath;
  if (opts.brainDir !== undefined) testOverrides.brainDir = opts.brainDir;
  if (opts.pollIntervalMs !== undefined) testOverrides.pollIntervalMs = opts.pollIntervalMs;
  if (opts.nowMs !== undefined) testOverrides.nowMs = opts.nowMs;
}

function clampClean(value: string, maxLen: number): string {
  const scrubbed = redactAiText(value).replace(/\s+/g, ' ').trim();
  if (!scrubbed) return '';
  return scrubbed.length <= maxLen ? scrubbed : `${scrubbed.slice(0, Math.max(0, maxLen - 1))}…`;
}

export function extractSanitizedIdePrompt(rawContent: string, fallback = 'Antigravity IDE session'): string {
  const tagMatch = rawContent.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  const candidate = tagMatch ? tagMatch[1] : rawContent;
  const cleaned = clampClean(candidate, 140);
  return cleaned || clampClean(fallback, 140) || 'Antigravity IDE session';
}

function extractWorkspacePath(rawUrisJson: string | undefined): string | undefined {
  if (!rawUrisJson) return undefined;
  try {
    const parsed = JSON.parse(rawUrisJson) as unknown;
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') return undefined;
    const rawUri = parsed[0];
    if (rawUri.startsWith('file://')) {
      const parsedUrl = new URL(rawUri);
      return decodeURIComponent(parsedUrl.pathname) || undefined;
    }
    return clampClean(rawUri, 260) || undefined;
  } catch {
    return undefined;
  }
}

function unwrapArgString(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed === 'string') return parsed.trim();
    } catch {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed.replace(/^["']|["']$/g, '').trim();
}

function summarizeIdeToolArgs(toolName: string, rawArgs: Record<string, unknown> | undefined): string {
  if (!rawArgs) return toolName;
  for (const key of ['Path', 'TargetFile', 'file_path', 'path', 'AbsolutePath']) {
    const val = rawArgs[key];
    if (typeof val === 'string' && val.trim()) {
      const cleaned = unwrapArgString(val);
      const base = path.basename(cleaned);
      if (base && base !== '/' && base !== '.') {
        return clampClean(base, 120) || toolName;
      }
    }
  }
  for (const key of ['toolSummary', 'Role', 'TypeName', 'Query', 'domain']) {
    const val = rawArgs[key];
    if (typeof val === 'string' && val.trim()) {
      return clampClean(unwrapArgString(val), 120) || toolName;
    }
  }
  const cmd = rawArgs.CommandLine;
  if (typeof cmd === 'string' && cmd.trim()) {
    const firstLine = redactAiText(unwrapArgString(cmd)).split(/\r?\n/)[0] ?? '';
    const tokens = firstLine.trim().split(/\s+/).slice(0, 3).join(' ');
    if (tokens) return clampClean(tokens, 100) || toolName;
  }
  if (typeof rawArgs.Url === 'string' && rawArgs.Url.trim()) {
    try {
      const u = new URL(unwrapArgString(rawArgs.Url));
      return clampClean(u.hostname, 80) || toolName;
    } catch {
      // ignore invalid URL
    }
  }
  return toolName;
}

function toMirrorSessionId(conversationId: string): string {
  const safe = conversationId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
  return `agy_ide_${safe || 'session'}`;
}

function readNewTranscriptLines(session: TrackedIdeSession, transcriptPath: string): RawTranscriptStep[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(transcriptPath);
  } catch {
    return [];
  }

  if (stat.size < session.offset) {
    // Log rotated or truncated
    session.offset = 0;
    session.partialLine = '';
    session.initialized = false;
  }

  let readStart = session.offset;
  const INITIAL_TAIL_BYTES = 524_288; // 512 KB tail window locates current <USER_REQUEST> on attach
  if (!session.initialized) {
    readStart = Math.max(0, stat.size - INITIAL_TAIL_BYTES);
    session.initialized = true;
  }

  if (stat.size === readStart && session.offset === stat.size) {
    return [];
  }

  const bytesToRead = stat.size - readStart;
  if (bytesToRead <= 0) {
    session.offset = stat.size;
    return [];
  }

  const buf = Buffer.allocUnsafe(bytesToRead);
  let bytesRead = 0;
  const fd = fs.openSync(transcriptPath, 'r');
  try {
    bytesRead = fs.readSync(fd, buf, 0, bytesToRead, readStart);
  } finally {
    fs.closeSync(fd);
  }
  session.offset = readStart + bytesRead;

  const text = session.partialLine + buf.subarray(0, bytesRead).toString('utf8');
  const lines = text.split('\n');
  session.partialLine = lines.pop() ?? '';

  // If we jumped into the middle of the file, discard the truncated first partial line
  if (readStart > 0 && readStart === Math.max(0, stat.size - INITIAL_TAIL_BYTES) && lines.length > 0 && !lines[0].trimStart().startsWith('{')) {
    lines.shift();
  }

  const steps: RawTranscriptStep[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      steps.push(JSON.parse(trimmed) as RawTranscriptStep);
    } catch {
      // Ignore partial/malformed line safely
    }
  }
  return steps;
}

function emitCompletedPendingTools(session: TrackedIdeSession, ok: boolean, nowIso: string): void {
  if (session.pendingTools.length === 0) return;
  for (const tool of session.pendingTools) {
    enqueueMirrorEvent(
      mapToolEventToMirrorEvent({
        sessionId: session.mirrorSessionId,
        agent: session.role,
        role: session.role,
        workspace: session.workspace,
        prompt: session.prompt,
        toolId: tool.id,
        toolName: tool.toolName,
        args: tool.args,
        status: ok ? 'ok' : 'error',
        detail: tool.detail,
        durationMs: Math.max(0, Date.now() - tool.startedAtMs),
        timestamp: nowIso,
      }),
    );
  }
  session.pendingTools = [];
}

function ensureMirrorStarted(session: TrackedIdeSession): void {
  if (session.mirrorOpen) return;
  startMirrorSession({
    sessionId: session.mirrorSessionId,
    parentSessionId: session.parentMirrorSessionId,
    agent: session.role,
    role: session.role,
    workspace: session.workspace,
    prompt: session.prompt,
  });
  session.mirrorOpen = true;
}

function closeIdeMirrorSession(session: TrackedIdeSession, outcome: 'done' | 'blocked', message?: string): void {
  if (!session.mirrorOpen) return;
  emitCompletedPendingTools(session, outcome === 'done', new Date().toISOString());
  finishMirrorSession({
    sessionId: session.mirrorSessionId,
    agent: session.role,
    role: session.role,
    outcome,
    message,
    workspace: session.workspace,
  });
  session.mirrorOpen = false;
  session.turnActive = false;
  session.lastSignature = `closed:${outcome}`;
}

function readConversationRows(dbPath: string): Map<string, ConversationSummaryRow> {
  const result = new Map<string, ConversationSummaryRow>();
  if (!fs.existsSync(dbPath)) {
    lastDbFound = false;
    return result;
  }
  lastDbFound = true;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare(
        `SELECT conversation_id, title, last_modified_time, workspace_uris,
                status, source, agent_name, parent_conversation_id,
                not_fully_idle, killed
         FROM conversation_summaries
         ORDER BY last_modified_time DESC
         LIMIT 50`,
      )
      .all() as unknown as ConversationSummaryRow[];
    for (const row of rows) {
      result.set(row.conversation_id, row);
    }
  } catch {
    // Fail-open if SQLite is momentarily busy or schema unavailable
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
  return result;
}

function collectCandidateIds(
  dbRows: ReadonlyMap<string, ConversationSummaryRow>,
  brainDir: string,
  nowMs: number,
): Set<string> {
  const candidates = new Set<string>();

  for (const [id, row] of dbRows) {
    if (row.source === 'CORTEX_TRAJECTORY_SOURCE_CLI') {
      ignoredCliIds.add(id);
      continue;
    }
    if ((row.status === 'CASCADE_RUN_STATUS_RUNNING' || row.not_fully_idle === 1) && row.killed === 0) {
      candidates.add(id);
    }
  }

  for (const id of trackedSessions.keys()) {
    if (!ignoredCliIds.has(id)) candidates.add(id);
  }

  try {
    if (fs.existsSync(brainDir)) {
      for (const entry of fs.readdirSync(brainDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const convId = entry.name;
        if (ignoredCliIds.has(convId)) continue;
        const dbRow = dbRows.get(convId);
        if (dbRow?.source === 'CORTEX_TRAJECTORY_SOURCE_CLI') {
          ignoredCliIds.add(convId);
          continue;
        }
        const tPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          const stat = fs.statSync(tPath);
          if (nowMs - stat.mtimeMs <= DEFAULT_ACTIVE_TRANSCRIPT_WINDOW_MS) {
            candidates.add(convId);
          }
        } catch {
          // transcript does not exist
        }
      }
    }
  } catch {
    // ignore fs traversal failures
  }

  return candidates;
}

function processTranscriptSteps(session: TrackedIdeSession, steps: readonly RawTranscriptStep[], nowMs: number): boolean {
  let stateUpdated = false;
  const nowIso = new Date(nowMs).toISOString();

  for (const step of steps) {
    session.lastActivityAtMs = nowMs;
    const src = step.source ?? '';
    const type = step.type ?? '';
    const status = step.status ?? '';
    const stepTimeMs = step.created_at && Number.isFinite(Date.parse(step.created_at)) ? Date.parse(step.created_at) : nowMs;

    if (src === 'USER_EXPLICIT' && type === 'USER_INPUT') {
      session.prompt = extractSanitizedIdePrompt(typeof step.content === 'string' ? step.content : '', session.prompt);
      session.turnActive = true;
      session.turnFinished = false;
      session.finalOutcome = 'done';
      session.waitingApproval = false;
      session.pendingTools = [];
      session.lastStepStatus = 'USER_INPUT';
      stateUpdated = true;
      continue;
    }

    if (src === 'MODEL' && type === 'PLANNER_RESPONSE') {
      const toolCalls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      if (toolCalls.length > 0) {
        session.turnActive = true;
        session.turnFinished = false;
        session.lastStepStatus = 'TOOL_CALL';
        emitCompletedPendingTools(session, true, nowIso);
        ensureMirrorStarted(session);

        const nextPending: TrackedTool[] = [];
        for (const tc of toolCalls) {
          const toolName = (tc.name || 'tool').trim() || 'tool';
          const args = tc.args && typeof tc.args === 'object' && !Array.isArray(tc.args) ? tc.args : {};
          const detail = summarizeIdeToolArgs(toolName, args);
          session.stepCounter += 1;
          const toolId = `ide_${session.conversationId.slice(0, 8)}_${session.stepCounter}`;
          const isApprovalTool = toolName === 'ask_question';
          if (isApprovalTool) session.waitingApproval = true;

          nextPending.push({
            id: toolId,
            toolName,
            args,
            detail,
            startedAtMs: stepTimeMs,
          });

          enqueueMirrorEvent(
            mapToolEventToMirrorEvent({
              sessionId: session.mirrorSessionId,
              agent: session.role,
              role: session.role,
              workspace: session.workspace,
              prompt: session.prompt,
              toolId,
              toolName,
              args,
              status: isApprovalTool ? 'pending' : 'running',
              detail,
              timestamp: nowIso,
            }),
          );
          session.lastSignature = `tool:${toolName}:${detail}:${isApprovalTool ? 'pending' : 'running'}`;
        }
        session.pendingTools = nextPending;
        stateUpdated = true;
        continue;
      }

      const contentStr = typeof step.content === 'string' ? step.content.trim() : '';
      if ((status === 'DONE' && contentStr.length > 0) || status === 'ERROR') {
        session.turnActive = false;
        session.turnFinished = true;
        session.finalOutcome = status === 'ERROR' ? 'blocked' : 'done';
        session.waitingApproval = false;
        session.lastStepStatus = `PLANNER_${status}`;
        stateUpdated = true;
        continue;
      }
    }

    if (src === 'MODEL' && type === 'GENERIC') {
      if (status === 'RUNNING') {
        session.turnActive = true;
        session.turnFinished = false;
        session.lastStepStatus = 'GENERIC_RUNNING';
        stateUpdated = true;
      } else if (status === 'DONE' || status === 'ERROR') {
        emitCompletedPendingTools(session, status !== 'ERROR', nowIso);
        session.waitingApproval = false;
        session.lastStepStatus = `GENERIC_${status}`;
        stateUpdated = true;
      }
    }
  }

  return stateUpdated;
}

export function pollAntigravityIdeOnce(deps?: AntigravityIdeWatcherDeps): OfficeCodeIdeWatcherStatus {
  if (!isAntigravityIdeWatcherEnabled()) {
    return getAntigravityIdeWatcherStatus();
  }
  const dbPath = getDbPath(deps?.dbPath);
  const brainDir = getBrainDir(deps?.brainDir);
  const nowMs = getNowMs(deps?.nowMs);
  lastScanAt = new Date(nowMs).toISOString();

  const dbRows = readConversationRows(dbPath);
  const candidates = collectCandidateIds(dbRows, brainDir, nowMs);

  for (const convId of candidates) {
    const dbRow = dbRows.get(convId);
    const tPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');

    let transcriptMtimeMs = 0;
    try {
      transcriptMtimeMs = fs.statSync(tPath).mtimeMs;
    } catch {
      transcriptMtimeMs = 0;
    }

    let session = trackedSessions.get(convId);
    if (!session) {
      const role = clampClean(dbRow?.agent_name || '', 48) || 'antigravity';
      const parentMirrorSessionId = dbRow?.parent_conversation_id
        ? toMirrorSessionId(dbRow.parent_conversation_id)
        : undefined;
      session = {
        conversationId: convId,
        mirrorSessionId: toMirrorSessionId(convId),
        parentMirrorSessionId,
        role,
        workspace: extractWorkspacePath(dbRow?.workspace_uris),
        prompt: clampClean(dbRow?.title || '', 140) || 'Antigravity IDE session',
        offset: 0,
        partialLine: '',
        initialized: false,
        turnActive: false,
        turnFinished: false,
        finalOutcome: 'done',
        waitingApproval: false,
        pendingTools: [],
        lastStepStatus: '',
        lastSignature: '',
        lastTranscriptMtimeMs: transcriptMtimeMs,
        lastActivityAtMs: transcriptMtimeMs || nowMs,
        mirrorOpen: false,
        stepCounter: 0,
      };
      trackedSessions.set(convId, session);
    } else {
      if (dbRow?.agent_name) session.role = clampClean(dbRow.agent_name, 48) || session.role;
      if (dbRow?.workspace_uris && !session.workspace) {
        session.workspace = extractWorkspacePath(dbRow.workspace_uris);
      }
      if (dbRow?.parent_conversation_id && !session.parentMirrorSessionId) {
        session.parentMirrorSessionId = toMirrorSessionId(dbRow.parent_conversation_id);
      }
    }

    if (transcriptMtimeMs > 0) {
      session.lastTranscriptMtimeMs = Math.max(session.lastTranscriptMtimeMs, transcriptMtimeMs);
      const steps = readNewTranscriptLines(session, tPath);
      if (steps.length > 0) {
        processTranscriptSteps(session, steps, nowMs);
      }
    }

    const dbIsKilled = dbRow?.killed === 1;
    const dbIsRunning = Boolean(
      dbRow && (dbRow.status === 'CASCADE_RUN_STATUS_RUNNING' || dbRow.not_fully_idle === 1) && !dbIsKilled,
    );
    const dbIsIdle = Boolean(dbRow && dbRow.status === 'CASCADE_RUN_STATUS_IDLE' && dbRow.not_fully_idle === 0);
    const dbModifiedMs =
      dbRow?.last_modified_time && Number.isFinite(Date.parse(dbRow.last_modified_time))
        ? Date.parse(dbRow.last_modified_time)
        : 0;
    const transcriptFreshAfterDb = transcriptMtimeMs > dbModifiedMs + 2_000 && nowMs - transcriptMtimeMs <= DEFAULT_ACTIVE_TRANSCRIPT_WINDOW_MS;

    // 1. Immediate close if killed, turn finished cleanly, or DB settled idle
    if (dbIsKilled) {
      closeIdeMirrorSession(session, 'blocked', 'Antigravity session stopped');
      if (!dbIsRunning) session.turnActive = false;
      continue;
    }

    if (session.turnFinished) {
      closeIdeMirrorSession(session, session.finalOutcome, 'Response complete');
      continue;
    }

    if (
      dbIsIdle &&
      (!transcriptFreshAfterDb || nowMs - transcriptMtimeMs > DEFAULT_SUBAGENT_IDLE_CONFIRM_MS)
    ) {
      closeIdeMirrorSession(session, 'done', 'Session idle');
      session.turnActive = false;
      if (nowMs - session.lastTranscriptMtimeMs > DEFAULT_ACTIVE_TRANSCRIPT_WINDOW_MS) {
        trackedSessions.delete(convId);
      }
      continue;
    }

    const hasActiveToolWait = session.pendingTools.length > 0 || session.lastStepStatus === 'GENERIC_RUNNING' || session.waitingApproval;
    const staleCapMs = hasActiveToolWait && dbIsRunning ? DEFAULT_ACTIVE_TOOL_TIMEOUT_MS : DEFAULT_STALE_SESSION_TIMEOUT_MS;

    if (
      session.mirrorOpen &&
      !session.waitingApproval &&
      session.lastStepStatus !== 'GENERIC_RUNNING' &&
      nowMs - session.lastActivityAtMs > staleCapMs
    ) {
      closeIdeMirrorSession(session, 'done', 'Session settled');
      trackedSessions.delete(convId);
      continue;
    }

    // 2. Otherwise keep active session mirrored accurately (never open already-idle finished turns)
    const shouldBeOpen =
      (session.turnActive && !dbIsIdle) ||
      (session.turnActive && transcriptFreshAfterDb) ||
      (dbIsRunning && !session.turnFinished && (!transcriptMtimeMs || nowMs - transcriptMtimeMs <= staleCapMs));

    if (shouldBeOpen && !session.turnFinished) {
      ensureMirrorStarted(session);
      if (session.pendingTools.length === 0 && !session.waitingApproval) {
        const thinkingSig = `thinking:${session.prompt}`;
        if (session.lastSignature !== thinkingSig) {
          enqueueMirrorEvent({
            kind: 'event',
            sessionId: session.mirrorSessionId,
            parentSessionId: session.parentMirrorSessionId,
            agent: session.role,
            role: session.role,
            workspace: session.workspace,
            prompt: session.prompt,
            state: 'thinking',
            activity: 'thinking',
            detail: session.prompt,
            toolName: 'thinking',
            toolStatus: 'running',
            timestamp: new Date(nowMs).toISOString(),
          });
          session.lastSignature = thinkingSig;
        }
      }
    }
  }

  return getAntigravityIdeWatcherStatus();
}

export function startAntigravityIdeWatcher(deps?: AntigravityIdeWatcherDeps): void {
  if (!isAntigravityIdeWatcherEnabled()) return;
  if (pollTimer) return;
  const intervalMs = Math.max(250, deps?.pollIntervalMs ?? testOverrides.pollIntervalMs ?? DEFAULT_IDE_POLL_INTERVAL_MS);
  try {
    pollAntigravityIdeOnce(deps);
  } catch {
    // Fail-open
  }
  pollTimer = setInterval(() => {
    if (!isAntigravityIdeWatcherEnabled()) {
      stopAntigravityIdeWatcher();
      return;
    }
    try {
      pollAntigravityIdeOnce(deps);
    } catch {
      // Fail-open
    }
  }, intervalMs);
  pollTimer.unref();
}

export function stopAntigravityIdeWatcher(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  for (const session of trackedSessions.values()) {
    if (session.mirrorOpen) {
      try {
        closeIdeMirrorSession(session, 'done', 'Watcher stopped');
      } catch {
        // ignore
      }
    }
  }
  trackedSessions.clear();
  lastDbFound = false;
}
