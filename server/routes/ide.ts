import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpBadRequestError, readJsonBody, sendJson } from '../lib/http.ts';
import {
  commitGitChanges,
  getGitDiff,
  getGitStatus,
  stageGitFiles,
  unstageGitFiles,
} from '../services/ide-git.service.ts';
import { runWorkspaceCommand } from '../services/ide-terminal.service.ts';
import {
  applyIdeFileEdit,
  proposeIdeFileEdit,
} from '../services/ide-ai-edit.service.ts';
import {
  createWorkspaceDirectory,
  deleteWorkspaceFile,
  listIdeWorkspaces,
  listWorkspaceTree,
  readWorkspaceFile,
  searchWorkspaceFiles,
  writeWorkspaceFile,
} from '../services/ide-workspace.service.ts';

export async function routeIde(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');

  if (method === 'GET' && pathname === '/api/ide/workspaces') {
    sendJson(res, 200, { workspaces: listIdeWorkspaces() });
    return true;
  }

  if (method === 'GET' && pathname === '/api/ide/tree') {
    const workspace = url.searchParams.get('workspace') ?? undefined;
    const relPath = url.searchParams.get('path') ?? '';
    const depth = url.searchParams.get('depth') ? Number(url.searchParams.get('depth')) : 2;
    sendJson(res, 200, listWorkspaceTree({ workspace, relPath, depth }));
    return true;
  }

  if (method === 'GET' && pathname === '/api/ide/file') {
    const workspace = url.searchParams.get('workspace') ?? undefined;
    const relPath = url.searchParams.get('path') ?? '';
    sendJson(res, 200, readWorkspaceFile({ workspace, relPath }));
    return true;
  }

  if ((method === 'PUT' || method === 'POST') && pathname === '/api/ide/file') {
    const body = await readJsonBody<{
      workspace?: string;
      path?: string;
      content?: string;
      expectedSha256?: string;
      expectedMtimeMs?: number;
    }>(req);
    if (typeof body.path !== 'string' || typeof body.content !== 'string') {
      throw new HttpBadRequestError(400, 'Field "path" dan "content" wajib diisi.');
    }
    sendJson(
      res,
      200,
      writeWorkspaceFile({
        workspace: body.workspace,
        relPath: body.path,
        content: body.content,
        expectedSha256: body.expectedSha256,
        expectedMtimeMs: body.expectedMtimeMs,
      }),
    );
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/ide/file') {
    const workspace = url.searchParams.get('workspace') ?? undefined;
    const relPath = url.searchParams.get('path') ?? '';
    sendJson(res, 200, deleteWorkspaceFile({ workspace, relPath }));
    return true;
  }

  if (method === 'POST' && pathname === '/api/ide/mkdir') {
    const body = await readJsonBody<{ workspace?: string; path?: string }>(req);
    if (typeof body.path !== 'string') {
      throw new HttpBadRequestError(400, 'Field "path" wajib diisi.');
    }
    sendJson(res, 200, createWorkspaceDirectory({ workspace: body.workspace, relPath: body.path }));
    return true;
  }

  if (method === 'POST' && pathname === '/api/ide/ai/propose-edit') {
    const body = await readJsonBody<{
      workspace?: string;
      path?: string;
      instruction?: string;
      proposedContent?: string;
    }>(req);
    if (typeof body.path !== 'string' || typeof body.instruction !== 'string') {
      throw new HttpBadRequestError(400, 'Field "path" dan "instruction" wajib diisi.');
    }
    sendJson(
      res,
      200,
      await proposeIdeFileEdit({
        workspace: body.workspace,
        relPath: body.path,
        instruction: body.instruction,
        proposedContent: body.proposedContent,
      }),
    );
    return true;
  }

  if (method === 'POST' && pathname === '/api/ide/ai/apply-edit') {
    const body = await readJsonBody<{
      workspace?: string;
      path?: string;
      proposalId?: string;
      afterContent?: string;
      expectedSha256?: string;
      sessionId?: string;
    }>(req);
    if (typeof body.path !== 'string' || typeof body.expectedSha256 !== 'string') {
      throw new HttpBadRequestError(400, 'Field "path" dan "expectedSha256" wajib diisi.');
    }
    sendJson(
      res,
      200,
      applyIdeFileEdit({
        workspace: body.workspace,
        relPath: body.path,
        proposalId: body.proposalId,
        afterContent: body.afterContent,
        expectedSha256: body.expectedSha256,
        sessionId: body.sessionId,
      }),
    );
    return true;
  }

  if (method === 'GET' && pathname === '/api/ide/search') {
    const workspace = url.searchParams.get('workspace') ?? undefined;
    const query = url.searchParams.get('q') ?? '';
    const limit = url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : 50;
    sendJson(res, 200, searchWorkspaceFiles({ workspace, query, limit }));
    return true;
  }

  if (method === 'GET' && pathname === '/api/ide/git/status') {
    const workspace = url.searchParams.get('workspace') ?? undefined;
    sendJson(res, 200, await getGitStatus(workspace));
    return true;
  }

  if (method === 'GET' && pathname === '/api/ide/git/diff') {
    const workspace = url.searchParams.get('workspace') ?? undefined;
    const relPath = url.searchParams.get('path') ?? undefined;
    const staged = url.searchParams.get('staged') === '1' || url.searchParams.get('staged') === 'true';
    sendJson(res, 200, await getGitDiff({ workspace, relPath, staged }));
    return true;
  }

  if (method === 'POST' && (pathname === '/api/ide/git/stage' || pathname === '/api/ide/git/unstage')) {
    const body = await readJsonBody<{ workspace?: string; paths?: string[]; path?: string }>(req);
    const paths = Array.isArray(body.paths)
      ? body.paths
      : typeof body.path === 'string' && body.path.trim()
        ? [body.path.trim()]
        : [];
    const out =
      pathname === '/api/ide/git/stage'
        ? await stageGitFiles({ workspace: body.workspace, paths })
        : await unstageGitFiles({ workspace: body.workspace, paths });
    sendJson(res, 200, { ok: true, ...out });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ide/git/commit') {
    const body = await readJsonBody<{ workspace?: string; message?: string }>(req);
    if (typeof body.message !== 'string') {
      throw new HttpBadRequestError(400, 'Pesan commit wajib diisi.');
    }
    sendJson(res, 200, await commitGitChanges({ workspace: body.workspace, message: body.message }));
    return true;
  }

  if (method === 'POST' && pathname === '/api/ide/run') {
    const body = await readJsonBody<{
      workspace?: string;
      command?: string;
      args?: string[];
      timeoutMs?: number;
    }>(req);
    if (typeof body.command !== 'string') {
      throw new HttpBadRequestError(400, 'Field "command" wajib diisi.');
    }
    sendJson(
      res,
      200,
      await runWorkspaceCommand({
        workspace: body.workspace,
        command: body.command,
        args: body.args,
        timeoutMs: body.timeoutMs,
      }),
    );
    return true;
  }

  return false;
}
