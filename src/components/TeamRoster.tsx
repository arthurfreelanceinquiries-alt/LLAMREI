import { Activity, Bot, ShieldAlert, Sparkles, Wrench } from 'lucide-react';
import { formatWibStamp } from '../lib/calendar-time';
import type { AgentRosterEntry, AgentRuntimeStatus, AgyAgentId } from '../types/llamrei';

interface Props {
  agents: AgentRosterEntry[];
  selectedAgents?: AgyAgentId[];
  onToggleSelectAgent?: (agentId: AgyAgentId) => void;
}

const STATUS_META: Record<AgentRuntimeStatus, { label: string; dotColor: string; pillClass: string }> = {
  idle: {
    label: 'idle · Siaga',
    dotColor: 'var(--text-muted)',
    pillClass: 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]',
  },
  working: {
    label: 'working · Bekerja',
    dotColor: 'var(--success)',
    pillClass: 'bg-emerald-500/15 text-[var(--success)]',
  },
  'waiting-approval': {
    label: 'waiting-approval · Menunggu Persetujuan',
    dotColor: 'var(--warning)',
    pillClass: 'bg-amber-500/15 text-[var(--warning)]',
  },
};

export function TeamRoster({ agents, selectedAgents = [], onToggleSelectAgent }: Props) {
  const totalUniqueSkills = new Set(agents.flatMap((agent) => agent.skills)).size;
  const workingCount = agents.filter((agent) => agent.status === 'working').length;

  return (
    <section
      data-testid="team-roster"
      aria-label="Roster Tim Agen Antigravity"
      className="themed-card space-y-3 p-3 sm:p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <Bot size={17} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Tim Agen Antigravity
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {agents.length} agen nyata · {totalUniqueSkills} keahlian <span className="font-mono-num">agency-*</span>
            </p>
          </div>
        </div>
        <span className="font-mono-num rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)]">
          {workingCount > 0 ? `${workingCount} aktif bekerja` : 'Semua siaga'}
        </span>
      </header>

      <div className="grid gap-3 md:grid-cols-2">
        {agents.map((agent) => {
          const statusMeta = STATUS_META[agent.status] ?? STATUS_META.idle;
          const isSelected = selectedAgents.includes(agent.id);

          return (
            <article
              key={agent.id}
              data-testid={`agent-card-${agent.id}`}
              data-agent-id={agent.id}
              data-status={agent.status}
              className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3 transition-colors [overflow-wrap:anywhere] ${
                isSelected
                  ? 'border-[var(--border-accent)] bg-[var(--accent-soft)]/30'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-panel)]'
              }`}
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{agent.name}</h3>
                      <span className="font-mono-num rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                        {agent.id}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{agent.role}</p>
                  </div>

                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusMeta.pillClass}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${agent.status === 'working' ? 'animate-pulse' : ''}`}
                      style={{ backgroundColor: statusMeta.dotColor }}
                    />
                    <span>{statusMeta.label}</span>
                  </span>
                </div>

                {(agent.activeTask || agent.currentTool) && (
                  <div className="space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs">
                    {agent.activeTask && (
                      <p className="flex items-start gap-1.5 text-[var(--text-primary)]">
                        <Activity size={13} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--accent)]" />
                        <span className="min-w-0">{agent.activeTask}</span>
                      </p>
                    )}
                    {agent.currentTool && (
                      <p className="flex items-center gap-1.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                        <Wrench size={12} aria-hidden="true" className="shrink-0" />
                        <span>{agent.currentTool}</span>
                      </p>
                    )}
                  </div>
                )}

                {agent.skills.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-[var(--text-muted)]">
                      Keahlian teknis ({agent.skills.length})
                    </p>
                    <ul aria-label={`Keahlian ${agent.name}`} className="flex flex-wrap gap-1">
                      {agent.skills.map((skill) => (
                        <li
                          key={skill}
                          className="font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                        >
                          {skill}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <Sparkles size={12} aria-hidden="true" />
                    <span>Orkestrator utama (mendelegasikan keahlian teknis ke tim)</span>
                  </p>
                )}

                {agent.domainBadges && agent.domainBadges.length > 0 && (
                  <ul aria-label={`Peran domain ${agent.name}`} className="flex flex-wrap gap-1">
                    {agent.domainBadges.map((badge) => (
                      <li
                        key={badge}
                        className="rounded-md border border-dashed border-[var(--border-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]"
                      >
                        {badge}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--text-muted)]">
                <span>
                  {agent.lastAuditAt ? `Audit terakhir: ${formatWibStamp(agent.lastAuditAt)}` : 'Belum ada riwayat audit'}
                </span>
                {onToggleSelectAgent && (
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onToggleSelectAgent(agent.id)}
                    className={`min-h-8 rounded-md px-2 text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {isSelected ? 'Dipilih' : 'Pilih agen'}
                  </button>
                )}
              </div>

              {agent.status === 'waiting-approval' && (
                <p className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--warning)]">
                  <ShieldAlert size={13} aria-hidden="true" />
                  <span>Memerlukan persetujuan di panel percakapan</span>
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
