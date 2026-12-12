import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  AssignmentStatus,
  ChapterStatus,
  CrmDirection,
  CrmInteractionStatus,
  FinanceAccountKind,
  FinanceBillStatus,
  FinanceTransactionKind,
} from '../../shared/domains.ts';
import { HttpBadRequestError, readJsonBody, sendJson } from '../lib/http.ts';
import {
  createAcademicAssignment,
  createAcademicCourse,
  createAcademicSource,
  deleteAcademicSource,
  getAcademicSnapshot,
  lookupAndSaveDoiFromCrossref,
  saveAcademicChapter,
} from './academic.ts';
import { createCrmInteraction, getCrmSnapshot, updateCrmInteractionStatus } from './crm.ts';
import {
  createFinanceAccount,
  createFinanceBill,
  createFinanceTransaction,
  getFinanceSnapshot,
  updateFinanceBillStatus,
  upsertFinanceBudget,
} from './finance.ts';
import { analyzeLocalDocument, listSavedResearchFindings, runVerifiableResearchQuery } from './research.ts';

export async function routeDomains(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  const method = req.method ?? 'GET';

  // Academic OS
  if (pathname === '/api/academic' && method === 'GET') {
    sendJson(res, 200, getAcademicSnapshot());
    return true;
  }
  if (pathname === '/api/academic/chapters' && method === 'POST') {
    const body = await readJsonBody<{
      id?: string;
      chapterNumber: number;
      title: string;
      status?: ChapterStatus;
      wordCount?: number;
      targetWords?: number;
      revisionNote?: string;
    }>(req);
    sendJson(res, 201, saveAcademicChapter(body));
    return true;
  }
  if (pathname === '/api/academic/sources' && method === 'POST') {
    const body = await readJsonBody<{
      authors: string;
      year?: number | null;
      title: string;
      journal?: string;
      volume?: string;
      issue?: string;
      pages?: string;
      doi?: string;
      url?: string;
      abstractNote?: string;
    }>(req);
    sendJson(res, 201, createAcademicSource(body));
    return true;
  }
  if (pathname === '/api/academic/sources/lookup-doi' && method === 'POST') {
    const body = await readJsonBody<{ doi?: string }>(req);
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      const source = await lookupAndSaveDoiFromCrossref(body.doi ?? '', { signal: controller.signal });
      if (!controller.signal.aborted) sendJson(res, 201, source);
      return true;
    } finally {
      res.off('close', abort);
    }
  }
  const srcMatch = pathname.match(/^\/api\/academic\/sources\/(src_[a-z0-9-]+)$/i);
  if (srcMatch && method === 'DELETE') {
    if (!deleteAcademicSource(srcMatch[1])) throw new HttpBadRequestError(404, 'Sumber akademik tidak ditemukan.');
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (pathname === '/api/academic/courses' && method === 'POST') {
    const body = await readJsonBody<{ code: string; name: string; credits?: number; semester?: string; targetGrade?: string }>(req);
    sendJson(res, 201, createAcademicCourse(body));
    return true;
  }
  if (pathname === '/api/academic/assignments' && method === 'POST') {
    const body = await readJsonBody<{
      courseId: string;
      title: string;
      weightPercent?: number;
      score?: number | null;
      maxScore?: number;
      dueAt?: string | null;
      status?: AssignmentStatus;
    }>(req);
    sendJson(res, 201, createAcademicAssignment(body));
    return true;
  }

  // Personal Finance
  if (pathname === '/api/finance' && method === 'GET') {
    const month = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('month') ?? undefined;
    sendJson(res, 200, getFinanceSnapshot(month));
    return true;
  }
  if (pathname === '/api/finance/accounts' && method === 'POST') {
    const body = await readJsonBody<{
      name: string;
      kind: FinanceAccountKind;
      currency?: string;
      balance?: number;
      isTradingCapital?: boolean;
    }>(req);
    sendJson(res, 201, createFinanceAccount(body));
    return true;
  }
  if (pathname === '/api/finance/transactions' && method === 'POST') {
    const body = await readJsonBody<{
      accountId: string;
      kind: FinanceTransactionKind;
      category: string;
      amount: number;
      description?: string;
      occurredAt?: string;
      receiptRef?: string;
    }>(req);
    sendJson(res, 201, createFinanceTransaction(body));
    return true;
  }
  if (pathname === '/api/finance/budgets' && method === 'POST') {
    const body = await readJsonBody<{ monthWib?: string; category: string; limitAmount: number }>(req);
    sendJson(res, 201, upsertFinanceBudget(body));
    return true;
  }
  if (pathname === '/api/finance/bills' && method === 'POST') {
    const body = await readJsonBody<{ title: string; amount: number; dueAt: string; accountId?: string | null }>(req);
    sendJson(res, 201, createFinanceBill(body));
    return true;
  }
  const billMatch = pathname.match(/^\/api\/finance\/bills\/(fbill_[a-z0-9-]+)\/status$/i);
  if (billMatch && method === 'PATCH') {
    const body = await readJsonBody<{ status: FinanceBillStatus }>(req);
    sendJson(res, 200, updateFinanceBillStatus(billMatch[1], body.status));
    return true;
  }

  // Personal CRM
  if (pathname === '/api/crm' && method === 'GET') {
    sendJson(res, 200, getCrmSnapshot());
    return true;
  }
  if (pathname === '/api/crm/interactions' && method === 'POST') {
    const body = await readJsonBody<{
      contactId: string;
      channel?: string;
      direction?: CrmDirection;
      summary: string;
      commitment?: string;
      followUpAt?: string | null;
    }>(req);
    sendJson(res, 201, createCrmInteraction(body));
    return true;
  }
  const crmStatusMatch = pathname.match(/^\/api\/crm\/interactions\/(crm_[a-z0-9-]+)$/i);
  if (crmStatusMatch && method === 'PATCH') {
    const body = await readJsonBody<{ status: CrmInteractionStatus }>(req);
    sendJson(res, 200, updateCrmInteractionStatus(crmStatusMatch[1], body.status));
    return true;
  }

  // Research & Document Intelligence
  if (pathname === '/api/research' && method === 'GET') {
    sendJson(res, 200, { savedFindings: listSavedResearchFindings() });
    return true;
  }
  if (pathname === '/api/research/query' && method === 'POST') {
    const body = await readJsonBody<{ query: string; mode?: 'local' | 'crossref' | 'arxiv'; saveResults?: boolean }>(req);
    const mode = body.mode === 'crossref' || body.mode === 'arxiv' ? body.mode : 'local';
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      const result = await runVerifiableResearchQuery({
        query: body.query,
        mode,
        saveResults: body.saveResults,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) sendJson(res, 200, result);
      return true;
    } finally {
      res.off('close', abort);
    }
  }
  if (pathname === '/api/research/documents/analyze' && method === 'POST') {
    const body = await readJsonBody<{
      fileName: string;
      contentText?: string;
      contentBase64?: string;
      saveAsDoc?: boolean;
      saveToVault?: boolean;
    }>(req);
    sendJson(res, 200, analyzeLocalDocument(body));
    return true;
  }

  return false;
}
