import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { lookupCrossref } from '../research/crossref.ts';
import { listResearch, previewResearch, removeResearch, saveResearch } from '../research/store.ts';
import { createOrUpdateWorkspaceDoc, deleteWorkspaceDoc } from '../services/phase3-docs-io.service.ts';

const now = new Date('2031-01-07T04:30:00Z');
const doi = '10.54321/synthetic.koral';
const fixture = {
  DOI: '10.54321/SYNTHETIC.KORAL', title: ['Synthetic <i>Koral</i> article'], type: 'journal-article',
  'container-title': ['Synthetic Testing Review'], volume: '5', issue: '2', page: '31–42',
  author: [{ given: 'Nina', family: 'Fixture' }, { given: 'Ari B.', family: 'Example' }],
  published: { 'date-parts': [[2030, 9, 18]] },
};

const source: typeof fetch = async (url, config) => {
  assert.equal(String(url), `https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  assert.equal(config?.method, 'GET');
  assert.equal(config?.redirect, 'error');
  assert.equal(config?.body, undefined);
  return Response.json({ message: fixture });
};

test('reference lookup checks the exact registered DOI and formats actual journal metadata', async () => {
  const work = await lookupCrossref(' https://doi.org/10.54321/SYNTHETIC.KORAL ', { now, fetchImpl: source });
  assert.equal(work.title, 'Synthetic Koral article');
  assert.equal(work.doi, doi);
  assert.equal(work.year, 2030);
  assert.deepEqual(work.authors, ['Nina Fixture', 'Ari B. Example']);
  assert.equal(work.citation, 'Fixture, N., & Example, A. B. (2030). Synthetic Koral article. Synthetic Testing Review, 5(2), 31–42. https://doi.org/10.54321/synthetic.koral');
  assert.equal(work.verifiedAt, now.toISOString());
  await assert.rejects(() => lookupCrossref('https://example.invalid/10.54321/synthetic.koral', { fetchImpl: async () => assert.fail('unexpected request') }), { status: 400 });
  await assert.rejects(() => lookupCrossref(doi, { fetchImpl: async () => Response.json({ message: { ...fixture, DOI: '10.54321/another' } }) }), { status: 502 });
  await assert.rejects(() => lookupCrossref(doi, { fetchImpl: async () => new Response(null, { status: 404 }) }), { status: 404 });
  await assert.rejects(() => lookupCrossref(doi, { fetchImpl: async () => new Response(null, { status: 429 }) }), { status: 503 });
});

test('saved citations bind to recent verified previews and local document links are deduplicated', async (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const doc = createOrUpdateWorkspaceDoc({ title: 'Naskah fixture', contentMd: 'Konten lokal tidak termasuk permintaan Crossref.' });
  assert.throws(() => saveResearch({ title: 'Data rekaan', doi }, now), { status: 409 });
  const preview = await previewResearch(doi, { fetchImpl: source, now });
  assert.deepEqual(listResearch(''), []);
  const fields = { previewId: preview.id, documentId: doc.id, title: 'Data rekaan' };
  assert.throws(() => saveResearch({ ...fields, documentId: 'missing_doc' }, now), { status: 404 });
  const item = saveResearch(fields, now);
  assert.equal(item.title, 'Synthetic Koral article');
  assert.equal(saveResearch(fields, now).documents.length, 1);
  assert.deepEqual(listResearch('example'), [item]);
  assert.equal(listResearch('tidak cocok').length, 0);
  const later = new Date(now.getTime() + 600_001);
  assert.throws(() => saveResearch(fields, later), { status: 409 });
  deleteWorkspaceDoc(doc.id);
  assert.deepEqual(listResearch(doi)[0].documents, []);
  assert.equal(removeResearch(doi), true);
  assert.equal(removeResearch(doi), false);
});
