import type { AiProviderId, ModelProvider, ProviderAttempt } from '../../shared/ai-protocol.ts';

export interface UnifiedToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface UnifiedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface UnifiedMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: UnifiedToolCall[];
}

export interface ModelUsage {
  promptTokens: number;
  completionTokens: number;
  actualCostUsd?: number;
}

export interface UnifiedModelResult extends ModelUsage {
  text: string;
  toolCalls: UnifiedToolCall[];
  providerUsed: ModelProvider;
  modelUsed: string;
  isFreeTier: boolean;
  attempts: ProviderAttempt[];
}

export interface AgyToolEvent {
  id: string;
  sessionId: string;
  agent: string;
  toolName: string;
  args: Record<string, unknown>;
  status: 'running' | 'ok' | 'error' | 'blocked';
  detail?: string;
  durationMs?: number;
  timestamp: string;
}

export interface CliRunnerParams {
  agent: string;
  messages: UnifiedMessage[];
  tools: UnifiedToolDef[];
  signal: AbortSignal;
  onDelta?: (delta: string) => void;
  cwd?: string;
  addDirs?: string[];
  disableInternalCliTools?: boolean;
  envOverrides?: Record<string, string>;
  sessionId?: string;
  parentSessionId?: string;
  manageMirrorLifecycle?: boolean;
  printTimeout?: string;
  onToolEvent?: (ev: AgyToolEvent) => void;
}

export interface CliRunnerResult {
  text: string;
  toolCalls: UnifiedToolCall[];
  promptTokens: number;
  completionTokens: number;
  costUsd?: number;
}

export type AntigravityCliRunner = (params: CliRunnerParams) => Promise<CliRunnerResult>;

export type OpenCodeCliRunner = (
  params: CliRunnerParams & { model?: string; opencodeBin?: string },
) => Promise<CliRunnerResult>;

export interface AiInvocationOptions {
  providerOverride?: AiProviderId;
  modelOverride?: string;
  containsPrivateContext?: boolean;
  fetchImpl?: typeof fetch;
  cliRunner?: AntigravityCliRunner;
  opencodeCliRunner?: OpenCodeCliRunner;
  sessionId?: string;
  manageMirrorLifecycle?: boolean;
  signal?: AbortSignal;
  onStart?: (provider: ModelProvider, model: string) => void;
  onDelta?: (delta: string) => void;
  onAttempt?: (attempt: ProviderAttempt) => void;
}
