export const AI_PROVIDER_IDS = [
  'auto', 'antigravity_cli', 'opencode_zen', 'opencode_cli', 'openrouter', 'groq', 'ollama', 'gemini', 'local',
] as const;

export type AiProviderId = typeof AI_PROVIDER_IDS[number];
export type ModelProvider = Exclude<AiProviderId, 'auto' | 'local'>;

export type ProviderOutcome = 'success' | 'cancelled' | 'rate_limited' | 'timeout' |
  'transport_error' | 'provider_error' | 'invalid_response' | 'empty_response' | 'unexpected_cost';

export type RouteDecision = ProviderOutcome | 'privacy' | 'credentials' | 'unverified_price' |
  'unsupported_tool' | 'context_limit' | 'circuit_open';

export interface ProviderAttempt {
  provider: ModelProvider;
  model: string;
  ok: boolean;
  code: RouteDecision;
  reason?: string;
}

export interface ModelLatency {
  provider: ModelProvider;
  model: string;
  attempts: number;
  successes: number;
  streamedSamples: number;
  firstTokenP50Ms: number | null;
  firstTokenP95Ms: number | null;
}

export const MAX_AGENT_PROMPT_CHARS = 8_000;

export interface AgentSource {
  id: string;
  label: string;
  memoryId?: string;
}

export type AgentProgress =
  | { type: 'state'; stage: 'routing' }
  | { type: 'state'; stage: 'answering'; provider: ModelProvider; model: string }
  | { type: 'state'; stage: 'tools'; label: string }
  | { type: 'delta'; text: string };

export type AgentFrame<T> = AgentProgress | { type: 'complete'; result: T } | { type: 'error'; message: string };

export const AGY_AGENT_IDS = ['llamrei', 'researcher', 'skripsi-specialist', 'independent-auditor'] as const;
export type AgyAgentId = typeof AGY_AGENT_IDS[number];

export type AgentRuntimeStatus = 'idle' | 'working' | 'waiting-approval';

export interface AgentRosterEntry {
  id: AgyAgentId;
  name: string;
  role: string;
  status: AgentRuntimeStatus;
  activeTask: string | null;
  currentTool: string | null;
  lastAuditAt: string | null;
  updatedAt: string | null;
  skills: string[];
  domainBadges?: string[];
}

export interface AgentStatusEvent {
  agent: AgyAgentId;
  status: AgentRuntimeStatus;
  activeTask: string | null;
  currentTool: string | null;
  updatedAt: string;
}

export interface OfficeCodeIdeWatcherStatus {
  enabled: boolean;
  dbFound: boolean;
  activeSessions: number;
  lastScanAt: string | null;
}

export interface OfficeCodeHealth {
  ok: true;
  online: boolean;
  url: string;
  port: number;
  managedPid: number | null;
  queuedCount: number;
  droppedCount: number;
  lastError: string | null;
  lastSuccessAt: string | null;
  antigravityIdeWatcher?: OfficeCodeIdeWatcherStatus;
}

export interface OfficeEventNotification {
  sessionId: string;
  agent: AgyAgentId | string;
  toolName: string;
  status: string;
  activity: string;
  detail: string;
  timestamp: string;
}

export type DomainKey = 'personal' | 'skripsi' | 'lk-feb' | 'kuliah' | 'platform' | 'trading';

export const DISPATCH_ENGINE_IDS = ['auto', 'antigravity_cli', 'opencode_cli'] as const;
export type DispatchEngine = typeof DISPATCH_ENGINE_IDS[number];

export interface AgentDispatchRunSummary {
  agent: AgyAgentId;
  status: 'ok' | 'error' | 'blocked';
  text: string;
  durationMs: number;
  toolCount?: number;
  iteration?: number;
  auditVerdict?: 'PASS' | 'REVISE' | 'BLOCK' | null;
  engine?: ModelProvider;
  missionId?: string;
}

export interface AgentDispatchRequest {
  goal: string;
  agents?: AgyAgentId[];
  domain?: DomainKey;
  workspace?: string;
  parallel?: boolean;
  sessionId?: string;
  requestId?: string;
  missionId?: string;
  requireAudit?: boolean;
  engine?: DispatchEngine;
  confirmTradingHold?: boolean;
}

export interface AgentDispatchResponse {
  userMessage: {
    id: string;
    role: 'user' | 'assistant' | 'system' | 'tool';
    content: string;
    approval_card_json: string | null;
    source_refs_json?: string | null;
    model_used: string | null;
    created_at: string;
  };
  assistantMessage: {
    id: string;
    role: 'user' | 'assistant' | 'system' | 'tool';
    content: string;
    approval_card_json: string | null;
    source_refs_json?: string | null;
    model_used: string | null;
    created_at: string;
  };
  runs: AgentDispatchRunSummary[];
  iterations: number;
  circuitBreakerTripped: boolean;
  memoryAvailableMb: number;
  concurrencyUsed: number;
  engineUsed?: DispatchEngine;
  missionId?: string;
}
