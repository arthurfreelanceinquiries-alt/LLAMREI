import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgyAgentId, DomainKey } from '../../shared/ai-protocol.ts';
import { HttpBadRequestError } from '../lib/http.ts';

export interface DomainConfig {
  key: DomainKey;
  label: string;
  dirs: readonly string[];
  primaryAgent: AgyAgentId;
  allowedAgents: readonly AgyAgentId[];
  statusNote?: string;
}

export const DOMAIN_KEYS = ['personal', 'skripsi', 'lk-feb', 'kuliah', 'platform', 'trading'] as const satisfies readonly DomainKey[];

export const DOMAIN_REGISTRY: Readonly<Record<DomainKey, DomainConfig>> = {
  personal: {
    key: 'personal',
    label: 'Personal Command',
    dirs: [
      '/home/arthurreezan/Documents/ArthurHQ',
      '/home/arthurreezan/Documents/Pekerjaan/Invoice-MDL',
      '/home/arthurreezan/Documents/Pekerjaan/invoice-mahasiswa',
    ],
    primaryAgent: 'llamrei',
    allowedAgents: ['llamrei', 'researcher', 'independent-auditor'],
  },
  skripsi: {
    key: 'skripsi',
    label: 'Skripsi S1',
    dirs: ['/home/arthurreezan/Documents/Kuliah/Skripsi/SKRIPSI-arthur'],
    primaryAgent: 'skripsi-specialist',
    allowedAgents: ['skripsi-specialist', 'researcher', 'independent-auditor', 'llamrei'],
  },
  'lk-feb': {
    key: 'lk-feb',
    label: 'LK-FEB + Portal',
    dirs: [
      '/home/arthurreezan/Documents/Organisasi/LK-FEB',
      '/home/arthurreezan/Documents/Organisasi/portal-bem-feb-ukrida',
    ],
    primaryAgent: 'researcher',
    allowedAgents: ['researcher', 'independent-auditor', 'llamrei'],
  },
  kuliah: {
    key: 'kuliah',
    label: 'Tugas Kuliah',
    dirs: ['/home/arthurreezan/Documents/Kuliah/Dewa-Kuliah'],
    primaryAgent: 'researcher',
    allowedAgents: ['researcher', 'independent-auditor', 'llamrei'],
  },
  platform: {
    key: 'platform',
    label: 'Platform / Ricing / Infra',
    dirs: [
      '/home/arthurreezan/Documents/Proyek-AI/LLAMREI',
      '/home/arthurreezan/Documents/Proyek-AI/OfficeCode',
      '/home/arthurreezan/Documents/Proyek-AI/arthur-hermes-agents',
      '/home/arthurreezan/.local/bin/rice-tool',
    ],
    primaryAgent: 'researcher',
    allowedAgents: ['researcher', 'independent-auditor', 'llamrei'],
  },
  trading: {
    key: 'trading',
    label: 'Trading / Forex (HOLD)',
    dirs: ['/home/arthurreezan/Documents/Proyek-AI/forex-research'],
    primaryAgent: 'researcher',
    allowedAgents: ['researcher', 'independent-auditor', 'llamrei'],
    statusNote: 'HOLD: canonical status HOLD (45/45 failed; holdout unopened).',
  },
};

const VALID_DOMAIN_SET = new Set<string>(DOMAIN_KEYS);

export function isValidDomainKey(value: unknown): value is DomainKey {
  return typeof value === 'string' && VALID_DOMAIN_SET.has(value);
}

export function isAgentAllowedForDomain(domain: DomainKey, agent: AgyAgentId): boolean {
  return DOMAIN_REGISTRY[domain].allowedAgents.includes(agent);
}

export function assertAgentsAllowedForDomain(domain: DomainKey, agents: readonly AgyAgentId[]): void {
  const allowed = DOMAIN_REGISTRY[domain].allowedAgents;
  const disallowed = agents.filter((agent) => !allowed.includes(agent));
  if (disallowed.length > 0) {
    throw new HttpBadRequestError(
      403,
      `Agen ${disallowed.map((a) => `"${a}"`).join(', ')} tidak diizinkan untuk domain "${domain}". Agen yang diizinkan: ${allowed.join(', ')}.`,
    );
  }
}

/** Resolve target path through existing ancestor symlinks without prefix-collision bugs. */
export function resolveCanonicalPath(targetPath: string): string {
  const abs = path.resolve(targetPath);
  const tail: string[] = [];
  let cursor = abs;

  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return tail.length > 0 ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return abs;
      }
      tail.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export function isPathWithinDir(targetPath: string, allowedDir: string): boolean {
  const targetReal = resolveCanonicalPath(targetPath);
  const allowedReal = resolveCanonicalPath(allowedDir);
  const rel = path.relative(allowedReal, targetReal);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function isPathWithinAllowedDirs(targetPath: string, allowedDirs: readonly string[]): boolean {
  return allowedDirs.some((dir) => isPathWithinDir(targetPath, dir));
}

export interface ResolvedDomainWorkspace {
  domain: DomainKey;
  label: string;
  cwd: string;
  addDirs: string[];
  allowedDirs: string[];
  statusNote?: string;
}

export function resolveDomainWorkspace(
  domain: DomainKey,
  requestedWorkspace?: string,
  domainDirOverrides?: Partial<Record<DomainKey, readonly string[]>>,
): ResolvedDomainWorkspace {
  const config = DOMAIN_REGISTRY[domain];
  const baseDirs = domainDirOverrides?.[domain] ?? config.dirs;
  const canonicalAllowed = baseDirs.map(resolveCanonicalPath);

  if (requestedWorkspace !== undefined) {
    const trimmed = requestedWorkspace.trim();
    if (!trimmed || trimmed.includes('\0')) {
      throw new HttpBadRequestError(400, 'Workspace path tidak valid.');
    }
    const resolvedReq = resolveCanonicalPath(trimmed);
    if (!isPathWithinAllowedDirs(resolvedReq, canonicalAllowed)) {
      throw new HttpBadRequestError(
        400,
        `Workspace "${trimmed}" berada di luar batas domain "${domain}".`,
      );
    }
    if (!fs.existsSync(resolvedReq) || !fs.statSync(resolvedReq).isDirectory()) {
      throw new HttpBadRequestError(400, `Direktori workspace "${trimmed}" tidak ditemukan.`);
    }
    return {
      domain,
      label: config.label,
      cwd: resolvedReq,
      addDirs: [resolvedReq],
      allowedDirs: [resolvedReq],
      statusNote: config.statusNote,
    };
  }

  const existingDirs = canonicalAllowed.filter((entry) => {
    try {
      return fs.existsSync(entry) && fs.statSync(entry).isDirectory();
    } catch {
      return false;
    }
  });

  return {
    domain,
    label: config.label,
    cwd: existingDirs[0] || os.tmpdir(),
    addDirs: existingDirs,
    allowedDirs: canonicalAllowed,
    statusNote: config.statusNote,
  };
}
