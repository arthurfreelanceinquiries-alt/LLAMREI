export interface IdeWorkspace {
  id: string;
  name: string;
  domain: string;
  path: string;
  exists: boolean;
  statusNote?: string;
}

export interface IdeTreeEntry {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size?: number;
  mtimeMs?: number;
  children?: IdeTreeEntry[];
}

export interface IdeTreeResponse {
  workspace: { id: string; name: string; path: string };
  path: string;
  entries: IdeTreeEntry[];
}

export interface IdeFileResponse {
  workspace: string;
  path: string;
  content: string;
  sha256: string;
  mtimeMs: number;
  size: number;
  language: string;
}

export interface IdeSaveResponse {
  ok: true;
  workspace: string;
  path: string;
  sha256: string;
  mtimeMs: number;
  size: number;
}

export interface IdeSearchMatch {
  path: string;
  line: number;
  text: string;
}

export interface IdeGitFile {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  status: string;
}

export interface IdeGitStatusResponse {
  workspace: string;
  branch: string;
  isRepo: boolean;
  files: IdeGitFile[];
}

export interface IdeRunResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
}

export interface EditorTab {
  path: string;
  content: string;
  savedContent: string;
  sha256: string;
  mtimeMs: number;
  language: string;
  dirty: boolean;
  conflict: boolean;
}

export interface AiEditProposal {
  proposalId: string;
  path: string;
  beforeContent: string;
  afterContent: string;
  diff: string;
  expectedSha256: string;
  instruction?: string;
}
