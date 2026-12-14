import crypto from 'node:crypto';
import path from 'node:path';
import {
  AGY_AGENT_IDS,
  DISPATCH_ENGINE_IDS,
  MAX_AGENT_PROMPT_CHARS,
  type AgentDispatchRequest,
  type AgentDispatchResponse,
  type AgentDispatchRunSummary,
  type AgyAgentId,
  type DispatchEngine,
  type DomainKey,
} from '../../shared/ai-protocol.ts';
import { redactAiText } from '../ai/agent-context.ts';
import { runAntigravityCli } from '../ai/antigravity-cli.ts';
import { assertAgentsAllowedForDomain, isValidDomainKey, resolveDomainWorkspace } from '../ai/domain-registry.ts';
import { isOpenCodeCliAvailable, normalizeOpenCodeModelId, runOpenCodeCli } from '../ai/opencode-cli.ts';
import type { OpenCodeCliRunner } from '../ai/provider-types.ts';
import { getActiveDbPath, getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { sseBus } from '../lib/sse.ts';
import { updateAgentRuntimeStatus } from './agent-roster.service.ts';
import { fetchLiveOpenCodeFreeModels, getAiSettingsSnapshot } from './ai-provider.service.ts';
import { createMissionId, type ChatMessageRow } from './llamrei-agent.service.ts';
import {
  enqueueMirrorEvent,
  finishMirrorSession,
  readMemAvailableMb,
  startMirrorSession,
} from './officecode-bridge.service.ts';

export const MAX_DISPATCH_ITERATIONS = 3;
export const SAFE_FLOOR_MEMORY_MB = 400;
export const PARALLEL_MIN_MEMORY_MB = 600;
export const MAX_PARALLEL_AGENTS = 2;

const VALID_AGENT_SET = new Set<string>(AGY_AGENT_IDS);
const VALID_ENGINE_SET = new Set<string>(DISPATCH_ENGINE_IDS);
const REQUEST_ID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export interface AgentDispatchDeps {
  cliRunner?: typeof runAntigravityCli;
  opencodeCliRunner?: OpenCodeCliRunner;
  fetchImpl?: typeof fetch;
  getMemoryStats?: () => { availableMb: number };
  domainDirOverrides?: Partial<Record<DomainKey, readonly string[]>>;
}

let testOverrides: AgentDispatchDeps = {};

const dbResponseCache = new WeakMap<object, Map<string, AgentDispatchResponse>>();
const dbInFlightCache = new WeakMap<object, Map<string, Promise<AgentDispatchResponse>>>();

export function configureAgentDispatchForTests(opts: AgentDispatchDeps & { reset?: boolean } = {}): void {
  if (opts.reset || Object.keys(opts).length === 0) {
    testOverrides = {};
  }
  if (opts.cliRunner !== undefined) testOverrides.cliRunner = opts.cliRunner;
  if (opts.opencodeCliRunner !== undefined) testOverrides.opencodeCliRunner = opts.opencodeCliRunner;
  if (opts.fetchImpl !== undefined) testOverrides.fetchImpl = opts.fetchImpl;
  if (opts.getMemoryStats !== undefined) testOverrides.getMemoryStats = opts.getMemoryStats;
  if (opts.domainDirOverrides !== undefined) testOverrides.domainDirOverrides = opts.domainDirOverrides;
}

export function parseAuditVerdict(text: string): 'PASS' | 'REVISE' | 'BLOCK' | null {
  if (!text) return null;
  const matches = [...text.matchAll(/\[AUDIT_VERDICT\]\s*:?\s*(PASS|REVISE|BLOCK)\b/gi)];
  if (matches.length === 0) return null;
  const raw = matches[matches.length - 1][1].toUpperCase();
  if (raw === 'PASS' || raw === 'REVISE' || raw === 'BLOCK') return raw;
  return null;
}

export function computeMemoryConcurrency(params: {
  availableMb: number;
  parallelRequested: boolean;
  agentCount: number;
}): { concurrencyUsed: number; haltedForMemory: boolean; memoryWarning?: string } {
  const { availableMb, parallelRequested, agentCount } = params;
  if (availableMb < SAFE_FLOOR_MEMORY_MB) {
    return {
      concurrencyUsed: 0,
      haltedForMemory: true,
      memoryWarning: `RAM tersedia ${availableMb} MB < batas aman ${SAFE_FLOOR_MEMORY_MB} MB. Eksekusi agen ditunda untuk mencegah OOM.`,
    };
  }
  if (parallelRequested && agentCount >= 2 && availableMb >= PARALLEL_MIN_MEMORY_MB) {
    return {
      concurrencyUsed: Math.min(MAX_PARALLEL_AGENTS, agentCount),
      haltedForMemory: false,
    };
  }
  return {
    concurrencyUsed: 1,
    haltedForMemory: false,
  };
}

async function runWithConcurrency<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]> {
  const limit = Math.max(1, concurrency);
  const results = new Array<T>(tasks.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= tasks.length) break;
      results[idx] = await tasks[idx]();
    }
  }

  const poolSize = Math.min(limit, tasks.length);
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  return results;
}

function validateAndNormalizeRequest(raw: AgentDispatchRequest & { signal?: AbortSignal }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpBadRequestError(400, 'Permintaan dispatch tidak valid.');
  }
  if (typeof raw.goal !== 'string' || !raw.goal.trim() || raw.goal.trim().length > MAX_AGENT_PROMPT_CHARS) {
    throw new HttpBadRequestError(400, `Masukkan tujuan tugas dengan panjang 1–${MAX_AGENT_PROMPT_CHARS} karakter.`);
  }
  const goal = raw.goal.trim();

  const sessionId = raw.sessionId ?? 'sess_main';
  if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) {
    throw new HttpBadRequestError(400, 'Sesi asisten tidak valid.');
  }
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM chat_sessions WHERE id = ?').get(sessionId)) {
    throw new HttpBadRequestError(404, 'Sesi asisten tidak ditemukan.');
  }

  if (raw.requestId !== undefined && (typeof raw.requestId !== 'string' || !REQUEST_ID_RE.test(raw.requestId))) {
    throw new HttpBadRequestError(400, 'ID permintaan tidak valid.');
  }
  if (raw.missionId !== undefined && (typeof raw.missionId !== 'string' || !SESSION_ID_RE.test(raw.missionId))) {
    throw new HttpBadRequestError(400, 'ID misi tidak valid.');
  }

  const domainRaw = raw.domain ?? 'platform';
  if (!isValidDomainKey(domainRaw)) {
    throw new HttpBadRequestError(400, `Domain "${String(domainRaw)}" tidak dikenal.`);
  }
  const domain: DomainKey = domainRaw;

  let agents: AgyAgentId[];
  if (raw.agents === undefined) {
    agents = ['researcher'];
  } else {
    if (!Array.isArray(raw.agents) || raw.agents.length === 0) {
      throw new HttpBadRequestError(400, 'Daftar agen harus berupa array non-kosong.');
    }
    const deduped: AgyAgentId[] = [];
    for (const item of raw.agents) {
      if (typeof item !== 'string' || !VALID_AGENT_SET.has(item)) {
        throw new HttpBadRequestError(400, `Agen "${String(item)}" tidak dikenal.`);
      }
      const typed = item as AgyAgentId;
      if (!deduped.includes(typed)) deduped.push(typed);
    }
    agents = deduped;
  }
  assertAgentsAllowedForDomain(domain, agents);

  if (raw.parallel !== undefined && typeof raw.parallel !== 'boolean') {
    throw new HttpBadRequestError(400, 'Opsi paralel tidak valid.');
  }
  if (raw.requireAudit !== undefined && typeof raw.requireAudit !== 'boolean') {
    throw new HttpBadRequestError(400, 'Opsi audit tidak valid.');
  }
  if (raw.workspace !== undefined && typeof raw.workspace !== 'string') {
    throw new HttpBadRequestError(400, 'Path workspace harus berupa string.');
  }
  if (raw.confirmTradingHold !== undefined && typeof raw.confirmTradingHold !== 'boolean') {
    throw new HttpBadRequestError(400, 'Konfirmasi domain trading tidak valid.');
  }
  if (domain === 'trading' && raw.confirmTradingHold !== true) {
    throw new HttpBadRequestError(
      400,
      'Domain trading berstatus HOLD (45/45 gagal, holdout belum dibuka). Aktifkan konfirmasi eksplisit jika tetap ingin dispatch.',
    );
  }
  const engineRaw = raw.engine ?? 'auto';
  if (typeof engineRaw !== 'string' || !VALID_ENGINE_SET.has(engineRaw)) {
    throw new HttpBadRequestError(400, `Engine "${String(engineRaw)}" tidak dikenal.`);
  }
  const engine = engineRaw as DispatchEngine;

  return {
    goal,
    agents,
    domain,
    workspace: raw.workspace,
    parallel: raw.parallel === true,
    requireAudit: raw.requireAudit === true,
    confirmTradingHold: raw.confirmTradingHold === true,
    engine,
    sessionId,
    requestId: raw.requestId,
    missionId: raw.missionId,
    signal: raw.signal,
  };
}

function formatConsolidatedReply(params: {
  goal: string;
  domain: DomainKey;
  workspaceCwd: string;
  runs: AgentDispatchRunSummary[];
  iterations: number;
  circuitBreakerTripped: boolean;
  memoryAvailableMb: number;
  concurrencyUsed: number;
  missionId: string;
  haltedWarning?: string;
}): string {
  const {
    goal,
    domain,
    workspaceCwd,
    runs,
    iterations,
    circuitBreakerTripped,
    memoryAvailableMb,
    concurrencyUsed,
    missionId,
    haltedWarning,
  } = params;

  const lines: string[] = [
    `[DISPATCH @llamrei · domain=${domain} · mission=${missionId} · iterasi=${iterations} · konkurensi=${concurrencyUsed} · RAM=${memoryAvailableMb} MB]`,
    `Workspace: ${workspaceCwd}`,
    `Tujuan: ${goal}`,
  ];

  if (haltedWarning) {
    lines.push('', `⚠️ **Peringatan Memori:** ${haltedWarning}`);
  }

  if (circuitBreakerTripped) {
    lines.push(
      '',
      `🛑 **CIRCUIT BREAKER 3 ITERASI AKTIF (Consolidated Failure Report)**`,
      `Audit tidak mencapai [AUDIT_VERDICT] PASS setelah ${MAX_DISPATCH_ITERATIONS} iterasi. Eskalasi ke Arthur untuk keputusan.`,
    );
  }

  lines.push('', '**Ringkasan Agen:**');
  for (const run of runs) {
    const meta = [
      run.engine,
      run.status,
      run.iteration ? `iter ${run.iteration}` : null,
      run.auditVerdict ? `verdict ${run.auditVerdict}` : null,
      typeof run.toolCount === 'number' ? `${run.toolCount} tools` : null,
      `${run.durationMs}ms`,
    ]
      .filter(Boolean)
      .join(', ');
    lines.push(`- **${run.agent}** (${meta}): ${run.text.trim()}`);
  }

  return lines.join('\n');
}

function resolveDispatchModelLabel(runs: AgentDispatchRunSummary[], haltedForMemory = false): string {
  if (haltedForMemory) return 'local/ram-gate';
  const engines = new Set(runs.map((r) => r.engine).filter((e): e is NonNullable<AgentDispatchRunSummary['engine']> => Boolean(e)));
  if (engines.size === 1 && engines.has('opencode_cli')) return 'opencode_cli/llamrei';
  if (engines.size > 1) return 'hybrid_cli/llamrei';
  return 'antigravity_cli/llamrei';
}

function persistDispatchMessages(params: {
  sessionId: string;
  userId: string;
  assistantId: string;
  goal: string;
  assistantContent: string;
  modelUsed: string;
}): { userMessage: ChatMessageRow; assistantMessage: ChatMessageRow } {
  const db = getDb();
  const findMsg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND session_id = ?');
  db.exec('SAVEPOINT dispatch_turn');
  try {
    const insMsg = db.prepare(
      `INSERT INTO chat_messages (id, session_id, role, content, model_used)
       VALUES (?, ?, ?, ?, ?)`,
    );
    insMsg.run(params.userId, params.sessionId, 'user', params.goal, null);
    insMsg.run(params.assistantId, params.sessionId, 'assistant', params.assistantContent, params.modelUsed);
    db.exec('RELEASE SAVEPOINT dispatch_turn');
  } catch (err) {
    db.exec('ROLLBACK TO SAVEPOINT dispatch_turn');
    db.exec('RELEASE SAVEPOINT dispatch_turn');
    throw err;
  }

  const userMessage = findMsg.get(params.userId, params.sessionId) as unknown as ChatMessageRow;
  const assistantMessage = findMsg.get(params.assistantId, params.sessionId) as unknown as ChatMessageRow;
  sseBus.emit('agent:message', assistantMessage);
  return { userMessage, assistantMessage };
}

export async function dispatchAgents(
  rawInput: AgentDispatchRequest & { signal?: AbortSignal },
  deps?: AgentDispatchDeps,
): Promise<AgentDispatchResponse> {
  const input = validateAndNormalizeRequest(rawInput);
  const db = getDb();

  const cliRunner = deps?.cliRunner ?? testOverrides.cliRunner ?? runAntigravityCli;
  const opencodeRunner = deps?.opencodeCliRunner ?? testOverrides.opencodeCliRunner ?? runOpenCodeCli;
  const fetchImpl = deps?.fetchImpl ?? testOverrides.fetchImpl ?? globalThis.fetch;
  const getMemoryStats = deps?.getMemoryStats ?? testOverrides.getMemoryStats ?? (() => ({ availableMb: readMemAvailableMb() }));
  const domainOverrides = deps?.domainDirOverrides ?? testOverrides.domainDirOverrides;

  const resolved = resolveDomainWorkspace(input.domain, input.workspace, domainOverrides);

  const turnId = input.requestId
    ? crypto
        .createHash('sha256')
        .update(
          JSON.stringify([
            input.sessionId,
            'dispatch',
            input.requestId,
            input.goal,
            input.domain,
            input.workspace ?? null,
            input.agents,
            input.parallel,
            input.requireAudit,
            input.confirmTradingHold,
            input.engine,
          ]),
        )
        .digest('hex')
    : crypto.randomUUID();
  const missionId = input.missionId ?? createMissionId(turnId);

  let responseCache = dbResponseCache.get(db);
  if (!responseCache) {
    responseCache = new Map<string, AgentDispatchResponse>();
    dbResponseCache.set(db, responseCache);
  }
  let inFlightMap = dbInFlightCache.get(db);
  if (!inFlightMap) {
    inFlightMap = new Map<string, Promise<AgentDispatchResponse>>();
    dbInFlightCache.set(db, inFlightMap);
  }

  if (input.requestId) {
    const cached = responseCache.get(turnId);
    if (cached) return cached;

    const existingPromise = inFlightMap.get(turnId);
    if (existingPromise) return await existingPromise;

    const userId = `cmsg_d_${turnId}`;
    const assistantId = `cmsg_d_reply_${turnId}`;
    const findMsg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND session_id = ?');
    const existingUser = findMsg.get(userId, input.sessionId) as unknown as ChatMessageRow | undefined;
    const existingAssistant = findMsg.get(assistantId, input.sessionId) as unknown as ChatMessageRow | undefined;
    if (existingUser && existingAssistant) {
      const reconstructed: AgentDispatchResponse = {
        userMessage: existingUser,
        assistantMessage: existingAssistant,
        runs: [],
        iterations: 1,
        circuitBreakerTripped: false,
        memoryAvailableMb: getMemoryStats().availableMb,
        concurrencyUsed: 1,
        missionId,
      };
      responseCache.set(turnId, reconstructed);
      return reconstructed;
    }
  }

  const executePromise = (async (): Promise<AgentDispatchResponse> => {
    const userId = `cmsg_d_${turnId}`;
    const assistantId = `cmsg_d_reply_${turnId}`;
    const timeLimit = AbortSignal.timeout(300_000);
    const signal = input.signal ? AbortSignal.any([input.signal, timeLimit]) : timeLimit;
    signal.throwIfAborted();

    const { availableMb } = getMemoryStats();
    const workerPoolSource = input.requireAudit
      ? input.agents.filter((id) => id !== 'independent-auditor')
      : input.agents;
    const effectiveWorkers: AgyAgentId[] =
      workerPoolSource.length > 0 ? workerPoolSource : ['independent-auditor'];
    const useAuditLoop = input.requireAudit && workerPoolSource.length > 0;

    const memDecision = computeMemoryConcurrency({
      availableMb,
      parallelRequested: input.parallel,
      agentCount: effectiveWorkers.length,
    });

    if (memDecision.haltedForMemory) {
      const blockedRuns: AgentDispatchRunSummary[] = input.agents.map((agent) => ({
        agent,
        status: 'blocked',
        text: memDecision.memoryWarning ?? 'RAM di bawah batas aman.',
        durationMs: 0,
        toolCount: 0,
        missionId,
      }));
      const assistantContent = formatConsolidatedReply({
        goal: input.goal,
        domain: resolved.domain,
        workspaceCwd: resolved.cwd,
        runs: blockedRuns,
        iterations: 0,
        circuitBreakerTripped: false,
        memoryAvailableMb: availableMb,
        concurrencyUsed: 0,
        missionId,
        haltedWarning: memDecision.memoryWarning,
      });
      const persisted = persistDispatchMessages({
        sessionId: input.sessionId,
        userId,
        assistantId,
        goal: input.goal,
        assistantContent,
        modelUsed: resolveDispatchModelLabel(blockedRuns, true),
      });
      const result: AgentDispatchResponse = {
        ...persisted,
        runs: blockedRuns,
        iterations: 0,
        circuitBreakerTripped: false,
        memoryAvailableMb: availableMb,
        concurrencyUsed: 0,
        missionId,
      };
      if (input.requestId) responseCache.set(turnId, result);
      return result;
    }

    const activeDbPath = getActiveDbPath() ?? process.env.LLAMREI_DB_PATH ?? '';
    const recentRows = db
      .prepare(
        `SELECT role, content FROM chat_messages
         WHERE session_id = ? AND role IN ('user', 'assistant')
         ORDER BY created_at DESC, rowid DESC LIMIT 4`,
      )
      .all(input.sessionId) as Array<{ role: string; content: string }>;
    const recentContextBlock = recentRows.length
      ? [
          '[RECENT STUDIO CONTEXT]',
          ...recentRows
            .reverse()
            .map((r) => `- ${r.role.toUpperCase()}: ${redactAiText(r.content).replace(/\s+/g, ' ').trim().slice(0, 350)}`),
        ].join('\n')
      : '';

    const hasDelegatedWorker = effectiveWorkers.some((a) => a !== 'llamrei') || useAuditLoop;
    const coordSessionId = hasDelegatedWorker ? `dispatch_${turnId.slice(0, 12)}_coordinator` : undefined;
    if (coordSessionId) {
      try {
        startMirrorSession({
          sessionId: coordSessionId,
          agent: 'llamrei',
          role: 'planner',
          workspace: resolved.cwd,
          prompt: input.goal,
        });
        enqueueMirrorEvent({
          kind: 'event',
          sessionId: coordSessionId,
          agent: 'llamrei',
          role: 'planner',
          workspace: resolved.cwd,
          prompt: input.goal,
          state: 'acting',
          activity: 'delegating',
          detail: `Coordinating ${effectiveWorkers.join(', ')}`,
          toolName: 'delegate_team',
          toolStatus: 'running',
          activeTools: [
            {
              id: `coord_${turnId.slice(0, 8)}`,
              name: 'delegate_team',
              activity: 'delegating',
              detail: effectiveWorkers.join(', '),
            },
          ],
          timestamp: new Date().toISOString(),
        });
      } catch {
        // Fail-open
      }
    }

    const runs: AgentDispatchRunSummary[] = [];
    let iterations = 0;
    let circuitBreakerTripped = false;
    let maxConcurrencyUsed = memDecision.concurrencyUsed;

    const executeSingleAgent = async (
      agent: AgyAgentId,
      promptText: string,
      iteration: number,
    ): Promise<AgentDispatchRunSummary> => {
      signal.throwIfAborted();
      const started = performance.now();
      const seenTools = new Set<string>();
      let fallbackToolCount = 0;
      const runSessionId = `dispatch_${turnId.slice(0, 12)}_${agent}_i${iteration}`;

      updateAgentRuntimeStatus(
        {
          agent,
          status: 'working',
          activeTask: input.goal.slice(0, 120),
          currentTool: 'dispatch',
        },
        { emitSse: true },
      );

      const envOverrides: Record<string, string> = {
        LLAMREI_AGENT: agent,
        LLAMREI_DOMAIN: resolved.domain,
        LLAMREI_ALLOWED_DIRS: resolved.allowedDirs.join(path.delimiter),
        LLAMREI_SESSION_ID: input.sessionId,
      };
      if (activeDbPath && activeDbPath !== ':memory:') {
        envOverrides.LLAMREI_DB_PATH = activeDbPath;
      }

      const aiCfg = getAiSettingsSnapshot();
      const canFallbackOpenCode = aiCfg.allowCliFallback || Boolean(deps?.opencodeCliRunner ?? testOverrides.opencodeCliRunner);

      const resolveVerifiedOpenCodeModel = async (): Promise<string> => {
        const normalized = normalizeOpenCodeModelId(aiCfg.opencodeModel);
        if (!normalized) {
          throw new Error(`Model OpenCode "${aiCfg.opencodeModel}" tidak valid untuk eksekusi $0.`);
        }
        const customRunner = deps?.opencodeCliRunner ?? testOverrides.opencodeCliRunner;
        if (!customRunner && !(await isOpenCodeCliAvailable())) {
          throw new Error('OpenCode CLI tidak tersedia di sistem.');
        }
        const catalogRes = await fetchLiveOpenCodeFreeModels(false, fetchImpl, signal);
        signal.throwIfAborted();
        const verified = catalogRes.liveFetched
          ? catalogRes.models.find((m) => m.isFree && m.id === normalized.bareId)
          : undefined;
        if (!verified) {
          throw new Error(`Model OpenCode "${normalized.bareId}" belum terverifikasi $0 di katalog.`);
        }
        return normalized.cliModel;
      };

      const runWithEngine = async (selectedEngine: 'antigravity_cli' | 'opencode_cli', engineSessionId: string) => {
        const domainNotice = resolved.statusNote ? `\n[DOMAIN NOTICE]\n${resolved.statusNote}` : '';
        const contextSection = recentContextBlock ? `\n\n${recentContextBlock}` : '';
        const userMessageContent = `${promptText}${contextSection}\n\n[DISPATCH SCOPE]\nDomain: ${resolved.domain} (${resolved.label})\nAuthorized workspace: ${resolved.addDirs.join(', ') || resolved.cwd}\nGunakan tool secara hemat dan terarah agar selesai tepat waktu.${domainNotice}`;
        const sharedParams = {
          agent,
          messages: [{ role: 'user' as const, content: userMessageContent }],
          tools: [],
          signal,
          cwd: resolved.cwd,
          addDirs: resolved.addDirs,
          disableInternalCliTools: false,
          sessionId: engineSessionId,
          parentSessionId: agent === 'llamrei' ? undefined : coordSessionId,
          envOverrides,
          onToolEvent: (ev: { id?: string; toolName: string }) => {
            if (ev.id) seenTools.add(ev.id);
            else fallbackToolCount += 1;
            updateAgentRuntimeStatus(
              {
                agent,
                status: 'working',
                activeTask: input.goal.slice(0, 120),
                currentTool: ev.toolName,
              },
              { emitSse: true },
            );
          },
        };
        if (selectedEngine === 'opencode_cli') {
          const model = await resolveVerifiedOpenCodeModel();
          const out = await opencodeRunner({ ...sharedParams, model });
          if (out.costUsd && out.costUsd > 0) {
            throw new Error(`OpenCode melaporkan biaya non-nol ($${out.costUsd}); eksekusi dihentikan.`);
          }
          return out;
        }
        return await cliRunner({ ...sharedParams, printTimeout: '150s' });
      };

      try {
        let usedEngine: 'antigravity_cli' | 'opencode_cli' =
          input.engine === 'opencode_cli' ? 'opencode_cli' : 'antigravity_cli';
        let out;
        try {
          out = await runWithEngine(usedEngine, runSessionId);
        } catch (primaryErr) {
          if (signal.aborted || (primaryErr instanceof Error && primaryErr.name === 'AbortError')) {
            throw primaryErr;
          }
          if (input.engine === 'auto' && usedEngine === 'antigravity_cli' && canFallbackOpenCode) {
            usedEngine = 'opencode_cli';
            out = await runWithEngine('opencode_cli', `${runSessionId}_oc`);
          } else {
            throw primaryErr;
          }
        }
        return {
          agent,
          status: 'ok',
          text: out.text,
          durationMs: Math.round(performance.now() - started),
          toolCount: seenTools.size + fallbackToolCount,
          iteration,
          engine: usedEngine,
          missionId,
        };
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err;
        }
        const message = err instanceof Error ? err.message : 'Eksekusi agen gagal.';
        return {
          agent,
          status: 'error',
          text: message,
          durationMs: Math.round(performance.now() - started),
          toolCount: seenTools.size + fallbackToolCount,
          iteration,
          missionId,
        };
      } finally {
        updateAgentRuntimeStatus(
          {
            agent,
            status: 'idle',
            activeTask: null,
            currentTool: null,
          },
          { emitSse: true },
        );
      }
    };

    try {
      if (!useAuditLoop) {
        iterations = 1;
        const tasks = effectiveWorkers.map((agent) => () => executeSingleAgent(agent, input.goal, 1));
        const batch = await runWithConcurrency(tasks, memDecision.concurrencyUsed);
        runs.push(...batch);
      } else {
        let priorAuditFeedback = '';
        for (let iter = 1; iter <= MAX_DISPATCH_ITERATIONS; iter += 1) {
          iterations = iter;
          const iterMem = computeMemoryConcurrency({
            availableMb: getMemoryStats().availableMb,
            parallelRequested: input.parallel,
            agentCount: effectiveWorkers.length,
          });
          if (iterMem.haltedForMemory) {
            runs.push({
              agent: 'llamrei',
              status: 'blocked',
              text: iterMem.memoryWarning ?? 'RAM di bawah batas aman.',
              durationMs: 0,
              toolCount: 0,
              iteration: iter,
              missionId,
            });
            circuitBreakerTripped = true;
            break;
          }
          maxConcurrencyUsed = Math.max(maxConcurrencyUsed, iterMem.concurrencyUsed);

          const workerPrompt = priorAuditFeedback
            ? `${input.goal}\n\n[REVISION FEEDBACK FROM ITERATION ${iter - 1}]\n${priorAuditFeedback}`
            : input.goal;
          const workerTasks = effectiveWorkers.map((agent) => () => executeSingleAgent(agent, workerPrompt, iter));
          const workerRuns = await runWithConcurrency(workerTasks, iterMem.concurrencyUsed);
          runs.push(...workerRuns);

          const auditPrompt = [
            `Audit hasil kerja untuk tujuan berikut (Iterasi ${iter}/${MAX_DISPATCH_ITERATIONS}):`,
            `Tujuan: ${input.goal}`,
            '',
            ...workerRuns.map((r) => `### Output ${r.agent} (${r.status}):\n${r.text}`),
            '',
            'Berikan ringkasan audit objektif dan WAJIB akhiri dengan baris persis: [AUDIT_VERDICT] PASS atau [AUDIT_VERDICT] REVISE atau [AUDIT_VERDICT] BLOCK.',
          ].join('\n');

          const auditRun = await executeSingleAgent('independent-auditor', auditPrompt, iter);
          const parsedVerdict = auditRun.status === 'ok' ? parseAuditVerdict(auditRun.text) : null;
          const effectiveVerdict: 'PASS' | 'REVISE' | 'BLOCK' = parsedVerdict ?? 'REVISE';
          auditRun.auditVerdict = effectiveVerdict;
          runs.push(auditRun);

          if (effectiveVerdict === 'PASS') {
            circuitBreakerTripped = false;
            break;
          }
          if (iter === MAX_DISPATCH_ITERATIONS) {
            circuitBreakerTripped = true;
            break;
          }
          priorAuditFeedback = auditRun.text;
        }
      }
    } finally {
      if (coordSessionId) {
        try {
          finishMirrorSession({
            sessionId: coordSessionId,
            agent: 'llamrei',
            outcome: circuitBreakerTripped ? 'blocked' : 'done',
            workspace: resolved.cwd,
          });
        } catch {
          // Fail-open
        }
      }
    }

    const assistantContent = formatConsolidatedReply({
      goal: input.goal,
      domain: resolved.domain,
      workspaceCwd: resolved.cwd,
      runs,
      iterations,
      circuitBreakerTripped,
      memoryAvailableMb: availableMb,
      concurrencyUsed: maxConcurrencyUsed,
      missionId,
    });

    const persisted = persistDispatchMessages({
      sessionId: input.sessionId,
      userId,
      assistantId,
      goal: input.goal,
      assistantContent,
      modelUsed: resolveDispatchModelLabel(runs, false),
    });

    const response: AgentDispatchResponse = {
      ...persisted,
      runs,
      iterations,
      circuitBreakerTripped,
      memoryAvailableMb: availableMb,
      concurrencyUsed: maxConcurrencyUsed,
      engineUsed: input.engine,
      missionId,
    };
    if (input.requestId) responseCache.set(turnId, response);
    return response;
  })();

  if (input.requestId) {
    inFlightMap.set(turnId, executePromise);
  }
  try {
    return await executePromise;
  } finally {
    if (input.requestId) {
      inFlightMap.delete(turnId);
    }
  }
}
