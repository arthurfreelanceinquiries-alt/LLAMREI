import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DomainKey } from '../../shared/ai-protocol.ts';
import { DOMAIN_REGISTRY, isPathWithinDir, resolveCanonicalPath } from '../ai/domain-registry.ts';
import { HttpBadRequestError } from '../lib/http.ts';

export const MAX_IDE_FILE_BYTES = 512 * 1024; // 512 KB
export const MAX_TREE_ENTRIES = 500;
export const MAX_SEARCH_MATCHES = 100;
export const MAX_SEARCH_FILES = 1000;

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'target',
  '.next',
  '.vite',
  'coverage',
  '.cache',
]);

export interface IdeWorkspaceInfo {
  id: string;
  name: string;
  domain: DomainKey;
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

export interface IdeFileContent {
  workspace: string;
  path: string;
  content: string;
  sha256: string;
  mtimeMs: number;
  size: number;
  language: string;
}

export interface IdeSearchMatch {
  path: string;
  line: number;
  text: string;
}

let workspaceOverrides: IdeWorkspaceInfo[] | null = null;

export function configureIdeWorkspaceForTests(workspaces?: IdeWorkspaceInfo[] | null): void {
  workspaceOverrides = workspaces ?? null;
}

export function isSecretFilePath(relOrAbsPath: string): boolean {
  const normalized = relOrAbsPath.replace(/\\/g, '/').toLowerCase();
  const segments = normalized.split('/').filter(Boolean);
  const base = segments[segments.length - 1] ?? '';

  if (!base) return false;
  if (base === '.env' || base.startsWith('.env.')) return true;
  if (base === '.npmrc' || base === '.netrc' || base === '.pypirc') return true;
  if (base.startsWith('id_rsa') || base.startsWith('id_ed25519') || base.startsWith('id_ecdsa')) return true;
  if (/\.(key|pem|p12|pfx|jks|keystore|sqlite|db|db-wal|db-shm)$/i.test(base)) return true;
  if (normalized === '.git/config' || normalized.endsWith('/.git/config')) return true;
  if (/(^|[._-])(secret|secrets|credential|credentials|token|tokens)([._-]|$)/i.test(base) && !base.endsWith('.ts') && !base.endsWith('.tsx') && !base.endsWith('.md') && !base.endsWith('.test.ts')) {
    return true;
  }
  return false;
}

function detectLanguage(relPath: string): string {
  const ext = path.extname(relPath).toLowerCase();
  switch (ext) {
    case '.ts':
    case '.mts':
    case '.cts':
      return 'typescript';
    case '.tsx':
      return 'tsx';
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.jsx':
      return 'jsx';
    case '.json':
    case '.jsonc':
      return 'json';
    case '.md':
    case '.mdx':
      return 'markdown';
    case '.css':
    case '.scss':
      return 'css';
    case '.html':
      return 'html';
    case '.rs':
      return 'rust';
    case '.py':
      return 'python';
    case '.sql':
      return 'sql';
    case '.sh':
    case '.bash':
      return 'shell';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.toml':
      return 'toml';
    default:
      return 'plaintext';
  }
}

export function listIdeWorkspaces(): IdeWorkspaceInfo[] {
  if (workspaceOverrides) {
    return workspaceOverrides.map((w) => ({
      ...w,
      path: resolveCanonicalPath(w.path),
      exists: fs.existsSync(w.path) && fs.statSync(w.path).isDirectory(),
    }));
  }

  const seenPaths = new Set<string>();
  const items: IdeWorkspaceInfo[] = [];

  const pushDir = (id: string, name: string, domain: DomainKey, rawDir: string, statusNote?: string) => {
    const canonical = resolveCanonicalPath(rawDir);
    if (seenPaths.has(canonical)) return;
    seenPaths.add(canonical);
    let exists = false;
    try {
      exists = fs.existsSync(canonical) && fs.statSync(canonical).isDirectory();
    } catch {
      exists = false;
    }
    items.push({ id, name, domain, path: canonical, exists, ...(statusNote ? { statusNote } : {}) });
  };

  // Prioritize LLAMREI first
  pushDir('llamrei', 'LLAMREI', 'platform', '/home/arthurreezan/Documents/Proyek-AI/LLAMREI');

  for (const config of Object.values(DOMAIN_REGISTRY)) {
    for (const dir of config.dirs) {
      const base = path.basename(dir);
      const id = `${config.key}-${base}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      pushDir(id, `${base} (${config.label})`, config.key, dir, config.statusNote);
    }
  }

  return items;
}

export function resolveIdeWorkspace(workspaceIdOrPath?: string): IdeWorkspaceInfo {
  const all = listIdeWorkspaces();
  if (!workspaceIdOrPath || !workspaceIdOrPath.trim()) {
    const fallback = all.find((w) => w.exists) ?? all[0];
    if (!fallback) throw new HttpBadRequestError(404, 'Tidak ada workspace IDE terdaftar.');
    return fallback;
  }

  const q = workspaceIdOrPath.trim();
  const byId = all.find((w) => w.id === q);
  if (byId) {
    if (!byId.exists) throw new HttpBadRequestError(404, `Direktori workspace "${byId.name}" tidak ditemukan.`);
    return byId;
  }

  const canonicalReq = resolveCanonicalPath(q);
  const byPath = all.find((w) => w.path === canonicalReq || isPathWithinDir(canonicalReq, w.path));
  if (!byPath) {
    throw new HttpBadRequestError(403, `Workspace "${q}" tidak berada di dalam daftar workspace yang diizinkan.`);
  }
  if (!byPath.exists) {
    throw new HttpBadRequestError(404, `Direktori workspace "${byPath.name}" tidak ditemukan.`);
  }
  return byPath;
}

export function resolveJailedPath(
  workspace: IdeWorkspaceInfo,
  relPath = '',
  opts: { allowSecret?: boolean; allowRoot?: boolean } = {},
): { absPath: string; relPath: string } {
  if (relPath.includes('\0')) {
    throw new HttpBadRequestError(400, 'Path file tidak valid.');
  }
  const trimmed = relPath.trim();
  if (!trimmed || trimmed === '.' || trimmed === '/') {
    if (!opts.allowRoot) {
      throw new HttpBadRequestError(400, 'Path file wajib diisi.');
    }
    return { absPath: workspace.path, relPath: '' };
  }
  if (path.isAbsolute(trimmed)) {
    throw new HttpBadRequestError(403, 'Path absolut tidak diizinkan; gunakan path relatif terhadap workspace.');
  }

  const candidate = path.resolve(workspace.path, trimmed);
  const canonicalTarget = resolveCanonicalPath(candidate);
  if (!isPathWithinDir(canonicalTarget, workspace.path)) {
    throw new HttpBadRequestError(403, `Akses ditolak: "${trimmed}" keluar dari batas workspace.`);
  }

  const canonicalRel = path.relative(workspace.path, canonicalTarget).replace(/\\/g, '/');
  if (!opts.allowSecret && (isSecretFilePath(trimmed) || isSecretFilePath(canonicalRel))) {
    throw new HttpBadRequestError(403, `Akses ditolak: file sensitif/rahasia "${trimmed}" dilindungi.`);
  }

  return { absPath: canonicalTarget, relPath: canonicalRel };
}

export function listWorkspaceTree(params: {
  workspace?: string;
  relPath?: string;
  depth?: number;
}): { workspace: IdeWorkspaceInfo; path: string; entries: IdeTreeEntry[] } {
  const ws = resolveIdeWorkspace(params.workspace);
  const { absPath, relPath } = resolveJailedPath(ws, params.relPath ?? '', { allowRoot: true });
  const maxDepth = Math.min(4, Math.max(1, Number(params.depth ?? 2) || 2));

  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isDirectory()) {
    throw new HttpBadRequestError(404, `Direktori "${relPath || '.'}" tidak ditemukan.`);
  }

  let totalEntries = 0;

  const walk = (dirAbs: string, dirRel: string, currentDepth: number): IdeTreeEntry[] => {
    if (totalEntries >= MAX_TREE_ENTRIES) return [];
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return [];
    }

    dirents.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const out: IdeTreeEntry[] = [];
    for (const d of dirents) {
      if (totalEntries >= MAX_TREE_ENTRIES) break;
      if (IGNORED_DIRS.has(d.name)) continue;

      const entryRel = dirRel ? `${dirRel}/${d.name}` : d.name;
      if (isSecretFilePath(entryRel)) continue;

      const entryAbs = path.join(dirAbs, d.name);
      const canonicalEntry = resolveCanonicalPath(entryAbs);
      if (!isPathWithinDir(canonicalEntry, ws.path)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(canonicalEntry);
      } catch {
        continue;
      }

      totalEntries += 1;
      if (stat.isDirectory()) {
        const node: IdeTreeEntry = {
          name: d.name,
          path: entryRel,
          type: 'dir',
        };
        if (currentDepth < maxDepth) {
          node.children = walk(canonicalEntry, entryRel, currentDepth + 1);
        }
        out.push(node);
      } else if (stat.isFile()) {
        out.push({
          name: d.name,
          path: entryRel,
          type: 'file',
          size: stat.size,
          mtimeMs: Math.round(stat.mtimeMs),
        });
      }
    }
    return out;
  };

  return {
    workspace: ws,
    path: relPath,
    entries: walk(absPath, relPath, 1),
  };
}

function computeSha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function readWorkspaceFile(params: { workspace?: string; relPath: string }): IdeFileContent {
  const ws = resolveIdeWorkspace(params.workspace);
  const { absPath, relPath } = resolveJailedPath(ws, params.relPath);

  if (!fs.existsSync(absPath)) {
    throw new HttpBadRequestError(404, `File "${relPath}" tidak ditemukan.`);
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    throw new HttpBadRequestError(400, `"${relPath}" bukan file reguler.`);
  }
  if (stat.size > MAX_IDE_FILE_BYTES) {
    throw new HttpBadRequestError(413, `Ukuran file "${relPath}" melebihi batas ${MAX_IDE_FILE_BYTES} byte.`);
  }

  const buf = fs.readFileSync(absPath);
  if (buf.includes(0)) {
    throw new HttpBadRequestError(413, `File biner "${relPath}" tidak dapat dibuka di editor teks.`);
  }

  const content = buf.toString('utf8');
  return {
    workspace: ws.id,
    path: relPath,
    content,
    sha256: computeSha256(buf),
    mtimeMs: Math.round(stat.mtimeMs),
    size: stat.size,
    language: detectLanguage(relPath),
  };
}

export function writeWorkspaceFile(params: {
  workspace?: string;
  relPath: string;
  content: string;
  expectedSha256?: string;
  expectedMtimeMs?: number;
}): { ok: true; workspace: string; path: string; sha256: string; mtimeMs: number; size: number } {
  if (typeof params.content !== 'string') {
    throw new HttpBadRequestError(400, 'Konten file harus berupa string.');
  }
  const byteLen = Buffer.byteLength(params.content, 'utf8');
  if (byteLen > MAX_IDE_FILE_BYTES) {
    throw new HttpBadRequestError(413, `Konten file melebihi batas ${MAX_IDE_FILE_BYTES} byte.`);
  }

  const ws = resolveIdeWorkspace(params.workspace);
  const { absPath, relPath } = resolveJailedPath(ws, params.relPath);

  if (fs.existsSync(absPath)) {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      throw new HttpBadRequestError(400, `"${relPath}" bukan file reguler.`);
    }
    if (params.expectedSha256 !== undefined) {
      const currentSha = computeSha256(fs.readFileSync(absPath));
      if (currentSha !== params.expectedSha256) {
        throw new HttpBadRequestError(409, `Konflik penyimpanan: "${relPath}" telah berubah di disk.`);
      }
    } else if (params.expectedMtimeMs !== undefined) {
      if (Math.round(stat.mtimeMs) !== Math.round(params.expectedMtimeMs)) {
        throw new HttpBadRequestError(409, `Konflik penyimpanan: "${relPath}" telah berubah di disk.`);
      }
    }
  } else {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
  }

  fs.writeFileSync(absPath, params.content, 'utf8');
  const nextStat = fs.statSync(absPath);
  return {
    ok: true,
    workspace: ws.id,
    path: relPath,
    sha256: computeSha256(params.content),
    mtimeMs: Math.round(nextStat.mtimeMs),
    size: nextStat.size,
  };
}

export function createWorkspaceDirectory(params: {
  workspace?: string;
  relPath: string;
}): { ok: true; workspace: string; path: string } {
  const ws = resolveIdeWorkspace(params.workspace);
  const { absPath, relPath } = resolveJailedPath(ws, params.relPath);
  if (relPath === '.git' || relPath.startsWith('.git/')) {
    throw new HttpBadRequestError(403, 'Direktori .git dilindungi.');
  }
  fs.mkdirSync(absPath, { recursive: true });
  return { ok: true, workspace: ws.id, path: relPath };
}

export function deleteWorkspaceFile(params: {
  workspace?: string;
  relPath: string;
}): { ok: true; workspace: string; path: string } {
  const ws = resolveIdeWorkspace(params.workspace);
  const { absPath, relPath } = resolveJailedPath(ws, params.relPath);
  if (!relPath || absPath === ws.path) {
    throw new HttpBadRequestError(403, 'Tidak dapat menghapus root workspace.');
  }
  if (relPath === '.git' || relPath.startsWith('.git/')) {
    throw new HttpBadRequestError(403, 'File atau direktori .git dilindungi.');
  }
  if (!fs.existsSync(absPath)) {
    throw new HttpBadRequestError(404, `File "${relPath}" tidak ditemukan.`);
  }
  const stat = fs.lstatSync(absPath);
  if (stat.isDirectory()) {
    const entries = fs.readdirSync(absPath);
    if (entries.length > 0) {
      throw new HttpBadRequestError(400, `Direktori "${relPath}" tidak kosong.`);
    }
    fs.rmdirSync(absPath);
  } else {
    fs.unlinkSync(absPath);
  }
  return { ok: true, workspace: ws.id, path: relPath };
}

export function searchWorkspaceFiles(params: {
  workspace?: string;
  query: string;
  limit?: number;
}): { workspace: string; query: string; matches: IdeSearchMatch[] } {
  const query = params.query?.trim() ?? '';
  if (!query || query.length > 200) {
    throw new HttpBadRequestError(400, 'Query pencarian harus 1–200 karakter.');
  }

  const ws = resolveIdeWorkspace(params.workspace);
  const maxMatches = Math.min(MAX_SEARCH_MATCHES, Math.max(1, Number(params.limit ?? 50) || 50));
  const needle = query.toLowerCase();
  const matches: IdeSearchMatch[] = [];
  let scannedFiles = 0;

  const scanDir = (dirAbs: string, dirRel: string) => {
    if (matches.length >= maxMatches || scannedFiles >= MAX_SEARCH_FILES) return;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }

    for (const d of dirents) {
      if (matches.length >= maxMatches || scannedFiles >= MAX_SEARCH_FILES) break;
      if (IGNORED_DIRS.has(d.name)) continue;

      const entryRel = dirRel ? `${dirRel}/${d.name}` : d.name;
      if (isSecretFilePath(entryRel)) continue;

      const entryAbs = path.join(dirAbs, d.name);
      const canonical = resolveCanonicalPath(entryAbs);
      if (!isPathWithinDir(canonical, ws.path)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(canonical);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        scanDir(canonical, entryRel);
      } else if (stat.isFile() && stat.size <= MAX_IDE_FILE_BYTES) {
        scannedFiles += 1;
        let buf: Buffer;
        try {
          buf = fs.readFileSync(canonical);
        } catch {
          continue;
        }
        if (buf.includes(0)) continue;
        const lines = buf.toString('utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          if (lines[i].toLowerCase().includes(needle)) {
            matches.push({
              path: entryRel,
              line: i + 1,
              text: lines[i].trim().slice(0, 200),
            });
            if (matches.length >= maxMatches) break;
          }
        }
      }
    }
  };

  scanDir(ws.path, '');
  return { workspace: ws.id, query, matches };
}
