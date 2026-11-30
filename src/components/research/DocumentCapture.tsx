import { FileText, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import { DocumentReadError, documentLimits, extractLocalDocument, type ExtractedDocument } from '../../lib/document-capture/extract';
import type { WorkspaceDocItem } from '../../types/llamrei';
import { Control } from '../ui/Control';
import { DialogPanel } from '../ui/DialogPanel';

export function DocumentCapture({ onClose, onSaved }: { onClose: () => void; onSaved: (doc: WorkspaceDocItem) => void }) {
  const [preview, setPreview] = useState<ExtractedDocument>();
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<'parsing' | 'saving'>();
  const [error, setError] = useState('');
  const parser = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const savedId = useRef<string | null>(null);

  useEffect(() => () => parser.current?.abort(), []);

  async function choose(file?: File) {
    if (!file || parser.current || mode === 'saving') return;
    const request = new AbortController();
    parser.current = request;
    savedId.current = null;
    setPreview(undefined);
    setError('');
    setMode('parsing');
    const deadline = window.setTimeout(() => request.abort(new Error('Ekstraksi melewati batas waktu.')), 25_000);
    try {
      const result = await extractLocalDocument(file, request.signal);
      request.signal.throwIfAborted();
      setPreview(result);
      setTitle(result.filename.replace(/\.[^.]+$/, '').trim().slice(0, 180));
    } catch (error) {
      if (request.signal.aborted) {
        if (request.signal.reason instanceof Error && request.signal.reason.name !== 'AbortError') setError(request.signal.reason.message);
      } else {
        setError(error instanceof DocumentReadError ? error.message : 'Teks belum dapat diekstrak dari dokumen ini.');
      }
    } finally {
      window.clearTimeout(deadline);
      parser.current = null;
      setMode(undefined);
    }
  }

  async function save() {
    if (mode || !preview || !title.trim()) return;
    setMode('saving');
    setError('');
    savedId.current ??= `doc_${crypto.randomUUID()}`;
    try {
      const contentMd = `Sumber file · ${preview.filename}\n\n${preview.text}`;
      const doc = await apiRequest<WorkspaceDocItem>('/api/docs', { method: 'POST', body: { id: savedId.current, title: title.trim(), contentMd } });
      onSaved(doc);
    } catch (error) { setError(apiErrorMessage(error, 'Dokumen belum dapat disimpan.')); }
    finally { setMode(undefined); }
  }

  return <DialogPanel label="Ekstrak dokumen" className="workspace-form-dialog document-capture-dialog" onClose={() => { if (mode !== 'saving') onClose(); }}>
    <form className="space-y-3 p-4 sm:p-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <h2 className="flex items-center gap-2 text-lg font-semibold"><FileText size={18} aria-hidden="true" /> Ekstrak dokumen</h2>
      <Control className="ds-control--outline" disabled={Boolean(mode)} onClick={() => picker.current?.click()}>{preview ? 'Ganti file' : 'Pilih file'}</Control>
      <input aria-label="File untuk ekstraksi" className="sr-only" tabIndex={-1} ref={picker} type="file" accept=".pdf,.docx,.xlsx,.txt,.md,.csv" disabled={Boolean(mode)}
        onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void choose(file); }} />
      <p className="text-sm text-[var(--text-secondary)]">PDF, DOCX, XLSX, TXT, Markdown, atau CSV hingga {documentLimits.bytes / 1024 / 1024} MB. Pratinjau diproses di browser.</p>
      {mode === 'parsing' && <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="text-sm">Membaca dokumen…</p>
        <Control onClick={() => parser.current?.abort()}><Square aria-hidden="true" /> Hentikan ekstraksi</Control>
      </div>}
      {preview && <>
        <label className="ds-label">Judul workspace<input className="ds-field" required maxLength={180} disabled={mode === 'saving'} value={title}
          onChange={(event) => { setTitle(event.target.value); savedId.current = null; }} /></label>
        <p className="text-xs text-[var(--text-secondary)] [overflow-wrap:anywhere]">{preview.filename} · {preview.format.toUpperCase()}</p>
        <label className="ds-label">Teks pratinjau<textarea className="ds-field resize-y font-mono-num" readOnly value={preview.text} rows={8} /></label>
        {preview.limited && <p role="status" className="ds-note">Pratinjau dibatasi oleh ukuran atau jumlah halaman, lembar, dan baris yang bisa dibaca.</p>}
        {Boolean(preview.cachedFormulaCount || preview.missingFormulaCount) && <p className="text-sm text-[var(--text-secondary)]">Hasil tersimpan dari {preview.cachedFormulaCount ?? 0} formula. {preview.missingFormulaCount ?? 0} formula belum memiliki hasil tersimpan.</p>}
      </>}
      {error && <p role="alert" className="ds-note">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Control onClick={onClose} disabled={mode === 'saving'}>Tutup</Control>
        <Control type="submit" className="ds-control--primary" disabled={!preview || !title.trim() || Boolean(mode)}>{mode === 'saving' ? 'Menyimpan…' : 'Simpan teks ke workspace'}</Control>
      </div>
    </form>
  </DialogPanel>;
}
