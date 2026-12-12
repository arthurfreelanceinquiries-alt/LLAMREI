import type { IncomingMessage, ServerResponse } from 'node:http';
import type { MediaStateSnapshot } from '../../shared/media.ts';
import { HttpBadRequestError, readJsonBody, sendJson } from '../lib/http.ts';
import { listComputerUseLogs, previewSandboxedWebpage } from './computer-use.ts';
import { isMediaCapability, listMediaPermissions, setMediaPermission } from './permissions.ts';
import { deleteVisionSnapshot, listVisionSnapshots, saveVisionSnapshot } from './vision.ts';
import { getVoiceTelemetry, probeLocalVoiceEngines, recordVoiceMetric } from './voice.ts';

export function getMediaStateSnapshot(): MediaStateSnapshot {
  return {
    permissions: listMediaPermissions(),
    telemetry: getVoiceTelemetry(),
    engines: probeLocalVoiceEngines(),
    snapshots: listVisionSnapshots(),
    computerUseLogs: listComputerUseLogs(),
  };
}

export async function routeMedia(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  const method = req.method ?? 'GET';

  if (pathname === '/api/media/state' && method === 'GET') {
    sendJson(res, 200, getMediaStateSnapshot());
    return true;
  }

  if (pathname === '/api/media/permissions' && method === 'PATCH') {
    const body = await readJsonBody<{ capability?: unknown; optedIn?: unknown }>(req);
    if (!isMediaCapability(body.capability) || typeof body.optedIn !== 'boolean') {
      throw new HttpBadRequestError(400, 'Parameter capability dan optedIn wajib valid.');
    }
    const permissions = setMediaPermission(body.capability, body.optedIn);
    sendJson(res, 200, { permissions });
    return true;
  }

  if (pathname === '/api/media/voice/telemetry' && method === 'POST') {
    const body = await readJsonBody<{ direction?: unknown; provider?: unknown; durationMs?: unknown; interrupted?: unknown }>(req);
    const summary = recordVoiceMetric({
      direction: body.direction,
      provider: body.provider,
      durationMs: body.durationMs,
      interrupted: body.interrupted,
    });
    sendJson(res, 201, { summary, telemetry: getVoiceTelemetry() });
    return true;
  }

  if (pathname === '/api/media/vision/snapshots' && method === 'POST') {
    const body = await readJsonBody<Record<string, unknown>>(req);
    const snapshot = saveVisionSnapshot({
      source: body.source,
      title: body.title,
      width: body.width,
      height: body.height,
      mimeType: body.mimeType,
      dataUrl: body.dataUrl,
      summaryText: body.summaryText,
      saveToVault: body.saveToVault,
    });
    sendJson(res, 201, snapshot);
    return true;
  }

  const snapDelete = pathname.match(/^\/api\/media\/vision\/snapshots\/(vis_[a-f0-9-]+)$/i);
  if (snapDelete && method === 'DELETE') {
    const ok = deleteVisionSnapshot(snapDelete[1]);
    if (!ok) throw new HttpBadRequestError(404, 'Snapshot tidak ditemukan.');
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === '/api/media/computer-use/preview' && method === 'POST') {
    const body = await readJsonBody<{ url?: unknown }>(req);
    if (typeof body.url !== 'string') {
      throw new HttpBadRequestError(400, 'URL wajib diisi.');
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      const preview = await previewSandboxedWebpage(body.url, { signal: controller.signal });
      if (!controller.signal.aborted) sendJson(res, 200, preview);
      return true;
    } finally {
      res.off('close', abort);
    }
  }

  return false;
}
