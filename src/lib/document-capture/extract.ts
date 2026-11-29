export const documentLimits = { bytes: 12 * 1024 * 1024, characters: 80_000, pdfPages: 40, sheetRows: 500 };

export type DocumentFormat = 'pdf' | 'docx' | 'xlsx' | 'txt' | 'md' | 'csv';
export interface ExtractedDocument {
  filename: string;
  format: DocumentFormat;
  text: string;
  limited: boolean;
  cachedFormulaCount?: number;
  missingFormulaCount?: number;
}
export type ExtractionResult = Omit<ExtractedDocument, 'filename' | 'format'>;

export class DocumentReadError extends Error {}

function formatOf(filename: string): DocumentFormat | undefined {
  const extension = filename.split('.').at(-1)?.toLowerCase();
  return extension === 'pdf' || extension === 'docx' || extension === 'xlsx' || extension === 'txt' || extension === 'md' || extension === 'csv' ? extension : undefined;
}

export function utf8(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new DocumentReadError('File harus berformat UTF-8.'); }
}

export async function extractLocalDocument(file: File, signal: AbortSignal): Promise<ExtractedDocument> {
  const format = formatOf(file.name);
  if (!format) throw new DocumentReadError('Pilih PDF, DOCX, XLSX, TXT, Markdown, atau CSV.');
  if (file.size < 1 || file.size > documentLimits.bytes) throw new DocumentReadError('Pilih file dengan ukuran hingga 12 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  let result: ExtractionResult;
  if (format === 'pdf') {
    const { extractPdf } = await import('./pdf');
    result = await extractPdf(bytes, signal);
  } else if (format === 'docx' || format === 'xlsx') {
    const { extractOffice } = await import('./office');
    result = await extractOffice(bytes, format, signal);
  } else {
    const value = utf8(bytes);
    if (value.includes('\0')) throw new DocumentReadError('File teks harus berformat UTF-8.');
    result = { text: value.slice(0, documentLimits.characters), limited: value.length > documentLimits.characters };
  }
  if (!result.text.trim()) throw new DocumentReadError('Teks belum ditemukan di dokumen ini.');
  return { ...result, filename: file.name.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 180), format };
}
