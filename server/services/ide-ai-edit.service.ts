import crypto from 'node:crypto';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { invokeAiWithFallback } from '../services/ai-provider.service.ts';
import { readWorkspaceFile, writeWorkspaceFile } from './ide-workspace.service.ts';

export interface IdeEditProposal {
  proposalId: string;
  workspace: string;
  path: string;
  beforeContent: string;
  afterContent: string;
  diff: string;
  expectedSha256: string;
  providerUsed: string;
}

type EditGenerator = (params: {
  path: string;
  beforeContent: string;
  instruction: string;
}) => Promise<{ afterContent: string; providerUsed: string }>;

const pendingProposals = new Map<string, IdeEditProposal>();
let testEditGenerator: EditGenerator | null = null;

export function configureIdeAiEditForTests(generator: EditGenerator | null): void {
  testEditGenerator = generator;
  if (!generator) pendingProposals.clear();
}

export function buildUnifiedDiff(beforeContent: string, afterContent: string, relPath: string): string {
  const beforeLines = beforeContent.split(/\r?\n/);
  const afterLines = afterContent.split(/\r?\n/);
  const lines: string[] = [`--- a/${relPath}`, `+++ b/${relPath}`];

  const maxLen = Math.max(beforeLines.length, afterLines.length);
  let i = 0;
  while (i < maxLen) {
    const b = beforeLines[i];
    const a = afterLines[i];
    if (b === a) {
      lines.push(` ${b ?? ''}`);
      i += 1;
      continue;
    }
    if (b !== undefined) lines.push(`-${b}`);
    if (a !== undefined) lines.push(`+${a}`);
    i += 1;
  }
  return lines.join('\n');
}

function deterministicFallbackEdit(beforeContent: string, instruction: string): string {
  const cleanInstr = instruction.replace(/\s+/g, ' ').trim().slice(0, 120);
  const suffix = beforeContent.endsWith('\n') || beforeContent === '' ? '' : '\n';
  return `${beforeContent}${suffix}// AI proposed (${cleanInstr})\n`;
}

function stripCodeFences(raw: string): string {
  const match = raw.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
  return match ? match[1] : raw;
}

export async function proposeIdeFileEdit(params: {
  workspace?: string;
  relPath: string;
  instruction: string;
  proposedContent?: string;
}): Promise<IdeEditProposal> {
  const instruction = typeof params.instruction === 'string' ? params.instruction.trim() : '';
  if (!instruction || instruction.length > 4000) {
    throw new HttpBadRequestError(400, 'Instruksi edit AI harus 1–4000 karakter.');
  }

  const file = readWorkspaceFile({ workspace: params.workspace, relPath: params.relPath });
  let afterContent: string;
  let providerUsed = 'deterministic-fallback';

  if (typeof params.proposedContent === 'string') {
    afterContent = params.proposedContent;
    providerUsed = 'explicit';
  } else if (testEditGenerator) {
    const generated = await testEditGenerator({
      path: file.path,
      beforeContent: file.content,
      instruction,
    });
    afterContent = generated.afterContent;
    providerUsed = generated.providerUsed;
  } else {
    try {
      const aiRes = await invokeAiWithFallback(
        [
          {
            role: 'system',
            content:
              'You are a precise code editor inside LLAMREI IDE. Return ONLY the complete updated file content with no explanation.',
          },
          {
            role: 'user',
            content: `File: ${file.path}\nInstruction: ${instruction}\n\nCurrent content:\n\`\`\`\n${file.content}\n\`\`\``,
          },
        ],
        [],
        {},
      );
      const candidate = aiRes?.text ? stripCodeFences(aiRes.text).trimEnd() : '';
      if (aiRes && candidate) {
        afterContent = `${candidate}\n`;
        providerUsed = aiRes.providerUsed;
      } else {
        afterContent = deterministicFallbackEdit(file.content, instruction);
      }
    } catch {
      afterContent = deterministicFallbackEdit(file.content, instruction);
    }
  }

  const proposalId = `prop_${crypto.randomUUID().slice(0, 12)}`;
  const proposal: IdeEditProposal = {
    proposalId,
    workspace: file.workspace,
    path: file.path,
    beforeContent: file.content,
    afterContent,
    diff: buildUnifiedDiff(file.content, afterContent, file.path),
    expectedSha256: file.sha256,
    providerUsed,
  };

  if (pendingProposals.size >= 200) {
    const oldest = pendingProposals.keys().next().value;
    if (oldest) pendingProposals.delete(oldest);
  }
  pendingProposals.set(proposalId, proposal);
  return proposal;
}

export function applyIdeFileEdit(params: {
  workspace?: string;
  relPath: string;
  proposalId?: string;
  afterContent?: string;
  expectedSha256: string;
  sessionId?: string;
}): {
  ok: true;
  workspace: string;
  path: string;
  sha256: string;
  mtimeMs: number;
  size: number;
  auditId: string;
} {
  if (typeof params.expectedSha256 !== 'string' || !params.expectedSha256.trim()) {
    throw new HttpBadRequestError(400, 'Field "expectedSha256" wajib diisi untuk menjaga integritas file.');
  }

  const stored = params.proposalId ? pendingProposals.get(params.proposalId) : undefined;
  const contentToWrite =
    typeof params.afterContent === 'string'
      ? params.afterContent
      : stored?.afterContent;

  if (typeof contentToWrite !== 'string') {
    throw new HttpBadRequestError(400, 'Konten edit AI tidak ditemukan atau proposal sudah kedaluwarsa.');
  }

  const written = writeWorkspaceFile({
    workspace: params.workspace ?? stored?.workspace,
    relPath: params.relPath,
    content: contentToWrite,
    expectedSha256: params.expectedSha256,
  });

  if (params.proposalId) {
    pendingProposals.delete(params.proposalId);
  }

  const auditId = `aud_${crypto.randomUUID()}`;
  try {
    const db = getDb();
    db.prepare(
      `INSERT INTO agent_audit_logs (id, session_id, user_command, tool_name, tool_args_json, status, executed_at)
       VALUES (?, ?, ?, 'ide_apply_edit', ?, 'approved_executed', datetime('now'))`,
    ).run(
      auditId,
      params.sessionId ?? 'sess_main',
      `IDE AI Edit: ${written.path}`,
      JSON.stringify({
        workspace: written.workspace,
        path: written.path,
        proposalId: params.proposalId ?? null,
        sha256: written.sha256,
      }),
    );
  } catch {
    // Fail-open if DB not initialized
  }

  return {
    ...written,
    auditId,
  };
}
