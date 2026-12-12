import {
  AGY_AGENT_IDS,
  type AgentRosterEntry,
  type AgentRuntimeStatus,
  type AgentStatusEvent,
  type AgyAgentId,
} from '../../shared/ai-protocol.ts';
import { getDb } from '../db/connection.ts';
import { sseBus } from '../lib/sse.ts';

export const AGENCY_SKILLS_ALL = [
  'agency-ai-engineer',
  'agency-ai-generated-code-security-auditor',
  'agency-api-tester',
  'agency-application-security-engineer',
  'agency-backend-architect',
  'agency-code-reviewer',
  'agency-codebase-onboarding-engineer',
  'agency-database-optimizer',
  'agency-desktop-app-engineer',
  'agency-developer-tooling-engineer',
  'agency-devops-automator',
  'agency-frontend-developer',
  'agency-minimal-change-engineer',
  'agency-multi-agent-systems-architect',
  'agency-rapid-prototyper',
  'agency-realtime-collaboration-engineer',
  'agency-senior-developer',
  'agency-software-architect',
  'agency-test-automation-engineer',
  'agency-workflow-architect',
] as const;

interface AgentDefinition {
  id: AgyAgentId;
  name: string;
  role: string;
  skills: string[];
  domainBadges: string[];
}

const AGENT_DEFINITIONS: readonly AgentDefinition[] = [
  {
    id: 'llamrei',
    name: 'Llamrei',
    role: 'Orchestrator & Personal Command',
    skills: [],
    domainBadges: ['studio-fleet-router', 'arthur-personal-hub', 'whatsapp-gate'],
  },
  {
    id: 'researcher',
    name: 'Researcher',
    role: 'Lead Systems Coder & Intelligence Scout',
    skills: [
      'agency-software-architect',
      'agency-backend-architect',
      'agency-frontend-developer',
      'agency-senior-developer',
      'agency-ai-engineer',
      'agency-multi-agent-systems-architect',
      'agency-realtime-collaboration-engineer',
      'agency-database-optimizer',
      'agency-desktop-app-engineer',
      'agency-developer-tooling-engineer',
      'agency-devops-automator',
      'agency-rapid-prototyper',
      'agency-minimal-change-engineer',
      'agency-codebase-onboarding-engineer',
      'agency-workflow-architect',
    ],
    domainBadges: ['studio-fleet-router'],
  },
  {
    id: 'skripsi-specialist',
    name: 'Skripsi Specialist',
    role: 'Undergraduate Thesis & Academic Specialist',
    skills: ['agency-code-reviewer'],
    domainBadges: [
      'thesis-orchestration',
      'paper-audit',
      'humanizer-id',
      'gdocs-citation-linker',
      'obsidian-second-brain',
    ],
  },
  {
    id: 'independent-auditor',
    name: 'Independent Auditor',
    role: 'Adversarial Quality & Security Gatekeeper',
    skills: [
      'agency-application-security-engineer',
      'agency-ai-generated-code-security-auditor',
      'agency-api-tester',
      'agency-test-automation-engineer',
      'agency-code-reviewer',
    ],
    domainBadges: ['3-iteration-circuit-breaker'],
  },
];

interface RuntimeState {
  status: AgentRuntimeStatus;
  activeTask: string | null;
  currentTool: string | null;
  updatedAt: string | null;
}

const VALID_AGENT_SET = new Set<string>(AGY_AGENT_IDS);

function createInitialRuntimeMap(): Map<AgyAgentId, RuntimeState> {
  const map = new Map<AgyAgentId, RuntimeState>();
  for (const id of AGY_AGENT_IDS) {
    map.set(id, {
      status: 'idle',
      activeTask: null,
      currentTool: null,
      updatedAt: null,
    });
  }
  return map;
}

const runtimeStates = createInitialRuntimeMap();

export function normalizeAgyAgentId(raw: string | undefined): AgyAgentId {
  const cleaned = (raw || 'llamrei').trim().toLowerCase();
  return VALID_AGENT_SET.has(cleaned) ? (cleaned as AgyAgentId) : 'llamrei';
}

export function updateAgentRuntimeStatus(
  update: {
    agent: string;
    status: AgentRuntimeStatus;
    activeTask?: string | null;
    currentTool?: string | null;
    updatedAt?: string;
  },
  options?: { emitSse?: boolean },
): AgentStatusEvent {
  const agent = normalizeAgyAgentId(update.agent);
  const updatedAt = update.updatedAt || new Date().toISOString();
  const isIdle = update.status === 'idle';
  const nextState: RuntimeState = {
    status: update.status,
    activeTask: isIdle ? null : (update.activeTask ?? null),
    currentTool: isIdle ? null : (update.currentTool ?? null),
    updatedAt,
  };
  runtimeStates.set(agent, nextState);

  const eventPayload: AgentStatusEvent = {
    agent,
    status: nextState.status,
    activeTask: nextState.activeTask,
    currentTool: nextState.currentTool,
    updatedAt,
  };

  if (options?.emitSse) {
    try {
      sseBus.emit('agent:status', eventPayload);
    } catch {
      // Fail-open
    }
  }

  return eventPayload;
}

export function resetAgentRosterForTests(): void {
  const fresh = createInitialRuntimeMap();
  for (const [id, state] of fresh.entries()) {
    runtimeStates.set(id, state);
  }
}

interface AuditSnapshotRow {
  tool_name: string;
  tool_args_json: string;
  status: string;
  user_command: string;
  executed_at: string | null;
  created_at: string;
}

function resolveAuditAgent(row: AuditSnapshotRow): AgyAgentId {
  try {
    const parsed = JSON.parse(row.tool_args_json) as { agent?: unknown };
    if (typeof parsed?.agent === 'string' && VALID_AGENT_SET.has(parsed.agent.trim().toLowerCase())) {
      return parsed.agent.trim().toLowerCase() as AgyAgentId;
    }
  } catch {
    // ignore malformed json
  }
  return 'llamrei';
}

function readAuditRosterSummary(): Map<
  AgyAgentId,
  { lastAuditAt: string | null; pendingApproval: { userCommand: string; toolName: string; createdAt: string } | null }
> {
  const summary = new Map<
    AgyAgentId,
    { lastAuditAt: string | null; pendingApproval: { userCommand: string; toolName: string; createdAt: string } | null }
  >();
  for (const id of AGY_AGENT_IDS) {
    summary.set(id, { lastAuditAt: null, pendingApproval: null });
  }

  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT tool_name, tool_args_json, status, user_command, executed_at, created_at
         FROM agent_audit_logs
         ORDER BY created_at DESC, rowid DESC
         LIMIT 100`,
      )
      .all() as unknown as AuditSnapshotRow[];

    for (const row of rows) {
      const agent = resolveAuditAgent(row);
      const entry = summary.get(agent);
      if (!entry) continue;
      const timestamp = row.executed_at || row.created_at || null;
      if (!entry.lastAuditAt && timestamp) {
        entry.lastAuditAt = timestamp;
      }
      if (!entry.pendingApproval && row.status === 'pending_approval') {
        entry.pendingApproval = {
          userCommand: row.user_command,
          toolName: row.tool_name,
          createdAt: row.created_at,
        };
      }
    }
  } catch {
    // Database may not be initialized in pure unit tests
  }

  return summary;
}

export function getAgentRoster(): AgentRosterEntry[] {
  const auditSummary = readAuditRosterSummary();

  return AGENT_DEFINITIONS.map((def) => {
    const runtime = runtimeStates.get(def.id) ?? {
      status: 'idle' as const,
      activeTask: null,
      currentTool: null,
      updatedAt: null,
    };
    const audit = auditSummary.get(def.id);
    const pending = audit?.pendingApproval ?? null;

    let effectiveStatus: AgentRuntimeStatus = runtime.status;
    let activeTask = runtime.activeTask;
    let currentTool = runtime.currentTool;
    let updatedAt = runtime.updatedAt;

    if (runtime.status === 'idle' && pending) {
      effectiveStatus = 'waiting-approval';
      activeTask = pending.userCommand;
      currentTool = pending.toolName;
      updatedAt = updatedAt ?? pending.createdAt;
    }

    return {
      id: def.id,
      name: def.name,
      role: def.role,
      status: effectiveStatus,
      activeTask,
      currentTool,
      lastAuditAt: audit?.lastAuditAt ?? null,
      updatedAt,
      skills: [...def.skills],
      domainBadges: [...def.domainBadges],
    };
  });
}
