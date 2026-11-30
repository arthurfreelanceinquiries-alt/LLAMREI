import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, sendJson } from '../lib/http.ts';
import { listResearch, previewResearch, removeResearch, saveResearch } from './store.ts';

export async function routeResearch(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  if (pathname === '/api/research/references') {
    const params = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams;
    if (req.method === 'GET') sendJson(res, 200, listResearch(params.get('q') ?? ''));
    else if (req.method === 'POST') sendJson(res, 201, saveResearch(await readJsonBody<unknown>(req)));
    else if (req.method === 'DELETE') sendJson(res, 200, { removed: removeResearch(params.get('doi')) });
    else return false;
    return true;
  }
  if (pathname !== '/api/research/lookup' || req.method !== 'POST') return false;
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once('close', abort);
  try {
    const body = await readJsonBody<{ doi?: unknown } | null>(req);
    const preview = await previewResearch(body?.doi, { signal: controller.signal });
    if (!controller.signal.aborted) sendJson(res, 200, preview);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally { res.off('close', abort); }
  return true;
}
