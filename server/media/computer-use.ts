import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import type { ComputerUseLogItem, SandboxedPreviewResult } from '../../shared/media.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { redactAiText } from '../ai/agent-context.ts';
import { assertMediaOptedIn } from './permissions.ts';

const MAX_RESPONSE_BYTES = 256 * 1024;

interface ComputerUseLogRow {
  id: string;
  action: string;
  url: string;
  outcome: 'ok' | 'denied' | 'failed';
  detail: string;
  created_at: string;
}

export type LookupAddressFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

function isPrivateIpv4Parts(parts: number[]): boolean {
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function parseIpv6Groups(raw: string): number[] | null {
  const withoutZone = raw.split('%')[0];
  const halves = withoutZone.split('::');
  if (halves.length > 2) return null;

  const expandPart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = tok.split('.').map(Number);
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = expandPart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = expandPart(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!ip) return true;
  if (ip.includes('%')) return true; // Reject scoped zone IDs

  const family = net.isIP(ip);
  if (family === 4) {
    return isPrivateIpv4Parts(ip.split('.').map(Number));
  }
  if (family === 6) {
    const groups = parseIpv6Groups(ip);
    if (!groups) return true;
    const allZeroExceptLast = groups.slice(0, 7).every((g) => g === 0);
    // :: (unspecified) and ::1 (loopback)
    if (allZeroExceptLast && (groups[7] === 0 || groups[7] === 1)) return true;
    // IPv4-compatible (::/96) and IPv4-mapped (::ffff:0:0/96)
    if (groups.slice(0, 5).every((g) => g === 0) && (groups[5] === 0 || groups[5] === 0xffff)) {
      const v4 = [(groups[6] >> 8) & 0xff, groups[6] & 0xff, (groups[7] >> 8) & 0xff, groups[7] & 0xff];
      return isPrivateIpv4Parts(v4);
    }
    // IPv4-translated (::ffff:0:0:0/96)
    if (groups.slice(0, 4).every((g) => g === 0) && groups[4] === 0xffff && groups[5] === 0) {
      const v4 = [(groups[6] >> 8) & 0xff, groups[6] & 0xff, (groups[7] >> 8) & 0xff, groups[7] & 0xff];
      return isPrivateIpv4Parts(v4);
    }
    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    if (groups[0] === 0x0064 && groups[1] === 0xff9b && (groups[2] === 0 || groups[2] === 1)) {
      const v4 = [(groups[6] >> 8) & 0xff, groups[6] & 0xff, (groups[7] >> 8) & 0xff, groups[7] & 0xff];
      if (isPrivateIpv4Parts(v4)) return true;
    }
    // ULA fc00::/7
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    // Link-local fe80::/10
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    // Multicast ff00::/8
    if ((groups[0] & 0xff00) === 0xff00) return true;
    // Teredo 2001::/32 and 6to4 2002::/16 (block transition tunneling)
    if (groups[0] === 0x2001 && groups[1] === 0x0000) return true;
    if (groups[0] === 0x2002) return true;
    // Documentation 2001:db8::/32
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
    return false;
  }
  return true;
}

export function validateSandboxedPublicHttpsUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 1000 || /[\s\r\n\0]/.test(rawUrl.trim())) {
    throw new HttpBadRequestError(400, 'URL tidak valid.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new HttpBadRequestError(400, 'Format URL tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new HttpBadRequestError(403, 'Hanya protokol HTTPS publik yang diizinkan di sandbox.');
  }
  if (parsed.username || parsed.password) {
    throw new HttpBadRequestError(403, 'URL dengan kredensial tersemat ditolak.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new HttpBadRequestError(403, 'Host lokal atau internal diblokir oleh sandbox.');
  }
  if (net.isIP(hostname.replace(/^\[|\]$/g, '')) !== 0 && isPrivateOrReservedIp(hostname)) {
    throw new HttpBadRequestError(403, 'Alamat IP privat atau loopback diblokir oleh sandbox.');
  }
  return parsed;
}

function logComputerUse(action: string, url: string, outcome: 'ok' | 'denied' | 'failed', detail: string): void {
  try {
    getDb()
      .prepare(
        `INSERT INTO computer_use_logs (id, action, url, outcome, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(`cu_${crypto.randomUUID()}`, action, url.slice(0, 500), outcome, detail.slice(0, 500), new Date().toISOString());
  } catch {
    // Do not throw if logging table unavailable in partial mock
  }
}

export function listComputerUseLogs(): ComputerUseLogItem[] {
  const rows = getDb()
    .prepare('SELECT id, action, url, outcome, detail, created_at FROM computer_use_logs ORDER BY created_at DESC, rowid DESC LIMIT 30')
    .all() as unknown as ComputerUseLogRow[];
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    url: row.url,
    outcome: row.outcome,
    detail: row.detail,
    createdAt: row.created_at,
  }));
}

function stripHtmlTagBlockLinear(html: string, tagName: string): string {
  const lower = html.toLowerCase();
  const openNeedle = `<${tagName}`;
  const closeNeedle = `</${tagName}>`;
  let out = '';
  let cursor = 0;

  while (cursor < html.length) {
    const start = lower.indexOf(openNeedle, cursor);
    if (start === -1) {
      out += html.slice(cursor);
      break;
    }
    const nextChar = lower[start + openNeedle.length] ?? '';
    if (nextChar !== '' && nextChar !== '>' && nextChar !== '/' && !/\s/.test(nextChar)) {
      out += html.slice(cursor, start + openNeedle.length);
      cursor = start + openNeedle.length;
      continue;
    }
    out += html.slice(cursor, start) + ' ';
    const close = lower.indexOf(closeNeedle, start + openNeedle.length);
    if (close === -1) {
      // Unclosed block tag: drop remainder cleanly in O(1) without backtracking.
      break;
    }
    cursor = close + closeNeedle.length;
  }

  return out;
}

function extractTitleAndText(rawBody: string, contentType: string): { title: string; excerpt: string } {
  if (!contentType.includes('html')) {
    const clean = redactAiText(rawBody.slice(0, 8192).replace(/\s+/g, ' ').trim()).slice(0, 2000);
    return { title: 'Pratinjau Teks', excerpt: clean };
  }
  const headWindow = rawBody.slice(0, 32768);
  const titleMatch = headWindow.match(/<title(?:\s[^<>]{0,256})?>([\s\S]{0,1024}?)<\/title>/i);
  const title = redactAiText(
    (titleMatch?.[1] ?? 'Halaman Web').replace(/<[^<>]{1,1024}>/g, '').replace(/\s+/g, ' ').trim(),
  ).slice(0, 160);

  let withoutBlocks = stripHtmlTagBlockLinear(rawBody, 'script');
  withoutBlocks = stripHtmlTagBlockLinear(withoutBlocks, 'style');
  withoutBlocks = stripHtmlTagBlockLinear(withoutBlocks, 'noscript');

  const stripped = withoutBlocks
    .replace(/<[^<>]{1,4096}>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4096);
  return {
    title: title || 'Halaman Web',
    excerpt: redactAiText(stripped).slice(0, 2000),
  };
}

async function readBoundedResponseBody(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const remaining = maxBytes - total;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(Buffer.from(slice));
        total += slice.byteLength;
        if (total >= maxBytes) {
          await reader.cancel().catch(() => undefined);
          break;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

function pinnedHttpsGet(
  parsed: URL,
  pinnedAddress: { address: string; family: number } | null,
  signal: AbortSignal,
): Promise<{ status: number; contentType: string; bodyText: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
        port: parsed.port ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          Host: parsed.host,
          Accept: 'text/html,text/plain,application/json;q=0.8',
          'User-Agent': 'LLAMREI-Sandboxed-Preview/1.0',
        },
        servername: parsed.hostname.replace(/^\[|\]$/g, ''),
        lookup: pinnedAddress
          ? (_hostname, opts, cb) => {
              if (typeof opts === 'object' && opts?.all) {
                cb(null, [{ address: pinnedAddress.address, family: pinnedAddress.family }]);
              } else {
                cb(null, pinnedAddress.address, pinnedAddress.family);
              }
            }
          : undefined,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new HttpBadRequestError(403, 'Pengalihan HTTP (redirect) ditolak oleh sandbox.'));
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new HttpBadRequestError(502, `Halaman mengembalikan status HTTP ${status}.`));
          return;
        }
        const contentType = String(res.headers['content-type'] ?? 'text/plain').toLowerCase();
        if (!contentType.includes('text/') && !contentType.includes('application/json') && !contentType.includes('application/xhtml')) {
          res.resume();
          reject(new HttpBadRequestError(415, 'Pratinjau sandbox hanya mendukung konten teks, HTML, atau JSON.'));
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve({ status, contentType, bodyText: Buffer.concat(chunks, total).toString('utf8') });
        };

        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          const remaining = MAX_RESPONSE_BYTES - total;
          if (remaining <= 0) {
            res.destroy();
            finish();
            return;
          }
          const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
          chunks.push(slice);
          total += slice.byteLength;
          if (total >= MAX_RESPONSE_BYTES) {
            res.destroy();
            finish();
          }
        });
        res.on('end', finish);
        res.on('error', (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

export async function previewSandboxedWebpage(
  rawUrl: string,
  options: {
    fetchImpl?: typeof fetch;
    lookupImpl?: LookupAddressFn;
    signal?: AbortSignal;
  } = {},
): Promise<SandboxedPreviewResult> {
  try {
    assertMediaOptedIn('computer_use');
  } catch (err) {
    logComputerUse('preview_webpage', String(rawUrl ?? ''), 'denied', err instanceof Error ? err.message : 'denied');
    throw err;
  }

  let parsed: URL;
  try {
    parsed = validateSandboxedPublicHttpsUrl(rawUrl);
  } catch (err) {
    logComputerUse('preview_webpage', String(rawUrl ?? ''), 'denied', err instanceof Error ? err.message : 'blocked_url');
    throw err;
  }

  const lookup = options.lookupImpl ?? ((hostname: string) => dns.lookup(hostname, { all: true }));
  const hostnameNoBracket = parsed.hostname.replace(/^\[|\]$/g, '');
  let pinnedAddress: { address: string; family: number } | null = null;
  if (net.isIP(hostnameNoBracket) === 0) {
    let resolved: Array<{ address: string; family: number }>;
    try {
      resolved = await lookup(hostnameNoBracket);
    } catch {
      logComputerUse('preview_webpage', parsed.href, 'failed', 'DNS lookup failed');
      throw new HttpBadRequestError(502, 'Gagal memverifikasi alamat DNS tujuan.');
    }
    if (!resolved.length || resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
      logComputerUse('preview_webpage', parsed.href, 'denied', 'Resolved to private/reserved IP');
      throw new HttpBadRequestError(403, 'DNS tujuan mengarah ke alamat privat atau loopback yang diblokir.');
    }
    pinnedAddress = resolved[0];
  }

  const timeoutSignal = AbortSignal.timeout(6000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  try {
    let contentType: string;
    let bounded: string;

    if (options.fetchImpl) {
      const res = await options.fetchImpl(parsed.href, {
        method: 'GET',
        headers: { Accept: 'text/html,text/plain,application/json;q=0.8' },
        redirect: 'error',
        signal,
      });
      if (res.status >= 300 && res.status < 400) {
        throw new HttpBadRequestError(403, 'Pengalihan HTTP (redirect) ditolak oleh sandbox.');
      }
      if (!res.ok) {
        throw new HttpBadRequestError(502, `Halaman mengembalikan status HTTP ${res.status}.`);
      }
      contentType = (res.headers.get('content-type') ?? 'text/plain').toLowerCase();
      if (!contentType.includes('text/') && !contentType.includes('application/json') && !contentType.includes('application/xhtml')) {
        throw new HttpBadRequestError(415, 'Pratinjau sandbox hanya mendukung konten teks, HTML, atau JSON.');
      }
      bounded = await readBoundedResponseBody(res, MAX_RESPONSE_BYTES);
    } else {
      const response = await pinnedHttpsGet(parsed, pinnedAddress, signal);
      contentType = response.contentType;
      bounded = response.bodyText;
    }

    const { title, excerpt } = extractTitleAndText(bounded, contentType);
    const result: SandboxedPreviewResult = {
      url: parsed.href,
      title,
      excerpt,
      contentType: contentType.split(';')[0].trim(),
      untrustedExternalContent: true,
      retrievedAt: new Date().toISOString(),
    };
    logComputerUse('preview_webpage', parsed.href, 'ok', `${title} (${excerpt.length} chars)`);
    return result;
  } catch (err) {
    if (err instanceof HttpBadRequestError) {
      logComputerUse('preview_webpage', parsed.href, err.status === 403 || err.status === 415 ? 'denied' : 'failed', err.message);
      throw err;
    }
    const message = err instanceof Error ? err.message : 'Fetch error';
    logComputerUse('preview_webpage', parsed.href, 'failed', message);
    throw new HttpBadRequestError(502, `Gagal mengambil pratinjau halaman: ${message}`);
  }
}
