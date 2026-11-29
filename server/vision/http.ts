import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, sendJson } from '../lib/http.ts';
import { askLocalVision, localVisionStatus } from './service.ts';

export async function routeVision(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  const catalog = pathname === '/api/vision' && req.method === 'GET';
  const question = pathname === '/api/vision/ask' && req.method === 'POST';
  if (!catalog && !question) return false;
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once('close', abort);
  try {
    const options = { signal: controller.signal };
    const result = catalog ? await localVisionStatus(options) : await askLocalVision(await readJsonBody<unknown>(req), options);
    if (!controller.signal.aborted) sendJson(res, 200, result);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally { res.off('close', abort); }
  return true;
}
