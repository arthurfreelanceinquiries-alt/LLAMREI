import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DomainKey } from '../../shared/ai-protocol.ts';
import { DOMAIN_KEYS, DOMAIN_REGISTRY } from '../ai/domain-registry.ts';
import { HttpBadRequestError, readJsonBody, sendJson } from '../lib/http.ts';
import {
  listTrustedDevicesState,
  pairTrustedDevice,
  recordDeviceAcknowledgement,
  revokeTrustedDevice,
  type AckEventKind,
  type AckOutcome,
} from '../services/mobile-widget.service.ts';
import { createVerifiedDatabaseBackup, getSystemHealthSnapshot, previewPiiScrubbing } from './health.ts';

export async function routeSystemAndDevices(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  const method = req.method ?? 'GET';

  if (pathname === '/api/system/health' && method === 'GET') {
    sendJson(res, 200, await getSystemHealthSnapshot());
    return true;
  }
  if (pathname === '/api/system/backup' && method === 'POST') {
    await readJsonBody<unknown>(req);
    sendJson(res, 201, createVerifiedDatabaseBackup());
    return true;
  }
  if (pathname === '/api/system/privacy/redact-preview' && method === 'POST') {
    const body = await readJsonBody<{ text?: string }>(req);
    sendJson(res, 200, previewPiiScrubbing(typeof body.text === 'string' ? body.text : ''));
    return true;
  }
  if (pathname === '/api/system/open-ide' && method === 'POST') {
    const body = await readJsonBody<{ domain?: unknown; workspacePath?: unknown }>(req);
    const allowedDirs = new Set<string>([
      '/home/arthurreezan/Documents/Proyek-AI/LLAMREI',
      ...Object.values(DOMAIN_REGISTRY).flatMap((d) => [...d.dirs]),
    ]);
    let targetDir = '/home/arthurreezan/Documents/Proyek-AI/LLAMREI';
    if (typeof body.domain === 'string' && body.domain.trim()) {
      const domainKey = body.domain.trim() as DomainKey;
      if (!DOMAIN_KEYS.includes(domainKey)) {
        throw new HttpBadRequestError(400, `Domain tidak dikenal: ${body.domain}`);
      }
      targetDir = DOMAIN_REGISTRY[domainKey].dirs[0] ?? targetDir;
    }
    if (typeof body.workspacePath === 'string' && body.workspacePath.trim()) {
      const requested = body.workspacePath.trim();
      if (!allowedDirs.has(requested)) {
        throw new HttpBadRequestError(403, 'Workspace path di luar daftar domain yang diizinkan.');
      }
      targetDir = requested;
    }
    if (!fs.existsSync(targetDir)) {
      throw new HttpBadRequestError(404, `Direktori workspace tidak ditemukan: ${targetDir}`);
    }
    const ideBin = process.env.LLAMREI_IDE_BIN || '/home/arthurreezan/Downloads/AI/Antigravity-IDE/antigravity-ide';
    if (!fs.existsSync(ideBin)) {
      throw new HttpBadRequestError(404, `Binary Antigravity IDE tidak ditemukan: ${ideBin}`);
    }
    const child = spawn(ideBin, [targetDir], { detached: true, stdio: 'ignore' });
    child.unref();
    sendJson(res, 200, { ok: true, workspacePath: targetDir });
    return true;
  }

  if (pathname === '/api/devices/trusted' && method === 'GET') {
    sendJson(res, 200, listTrustedDevicesState());
    return true;
  }
  if (pathname === '/api/devices/pair' && method === 'POST') {
    const body = await readJsonBody<{ deviceName: string; platform?: string; capabilities?: string[] }>(req);
    sendJson(res, 201, pairTrustedDevice(body));
    return true;
  }
  const revokeMatch = pathname.match(/^\/api\/devices\/([a-zA-Z0-9_-]+)\/revoke$/);
  if (revokeMatch && method === 'POST') {
    await readJsonBody<unknown>(req);
    sendJson(res, 200, revokeTrustedDevice(revokeMatch[1]));
    return true;
  }

  if (pathname === '/api/mobile-widget/ack' && method === 'POST') {
    const body = await readJsonBody<{
      deviceId: string;
      eventKind: AckEventKind;
      targetId?: string;
      outcome: AckOutcome;
      detail?: string;
    }>(req);
    const devTokenHeader = req.headers['x-llamrei-device-token'];
    const devIdHeader = req.headers['x-llamrei-device-id'];
    const devToken = typeof devTokenHeader === 'string' ? devTokenHeader.trim() : '';
    const devId = typeof devIdHeader === 'string' ? devIdHeader.trim() : '';
    if (!body?.deviceId) throw new HttpBadRequestError(400, 'deviceId wajib diisi.');
    if (!devId || !devToken) {
      throw new HttpBadRequestError(403, 'Header X-Llamrei-Device-Id dan X-Llamrei-Device-Token wajib disertakan.');
    }
    if (devId !== body.deviceId.trim()) {
      throw new HttpBadRequestError(403, 'Header X-Llamrei-Device-Id tidak cocok dengan deviceId acknowledgement.');
    }
    sendJson(res, 201, recordDeviceAcknowledgement(body, devToken));
    return true;
  }

  return false;
}
