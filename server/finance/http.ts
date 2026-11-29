import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, sendJson } from '../lib/http.ts';
import { createFinanceEntry, financeReport, recordFinanceBill, removeFinanceEntry, writeFinanceBudget } from './ledger.ts';

export async function routeFinance(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  const method = req.method;
  if (pathname === '/api/finance' && method === 'GET') {
    const params = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams;
    sendJson(res, 200, financeReport({ book: params.get('book') ?? 'personal', currency: params.get('currency') ?? 'IDR', month: params.get('month') }));
    return true;
  }
  if (pathname === '/api/finance/entries' && method === 'POST') {
    sendJson(res, 201, createFinanceEntry(await readJsonBody<unknown>(req)));
    return true;
  }
  if (pathname === '/api/finance/budgets' && method === 'POST') {
    writeFinanceBudget(await readJsonBody<unknown>(req));
    sendJson(res, 200, { saved: true });
    return true;
  }
  const entry = pathname.match(/^\/api\/finance\/entries\/([a-f0-9-]{36})(\/record)?$/i);
  if (!entry) return false;
  if (entry[2] && method === 'POST') sendJson(res, 200, recordFinanceBill(entry[1], await readJsonBody<unknown>(req)));
  else if (!entry[2] && method === 'DELETE') sendJson(res, 200, { removed: removeFinanceEntry(entry[1]) });
  else return false;
  return true;
}
