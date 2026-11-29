import { getDocument, GlobalWorkerOptions, VerbosityLevel } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { DocumentReadError, documentLimits, type ExtractionResult } from './extract';

GlobalWorkerOptions.workerSrc = workerUrl;

export async function extractPdf(bytes: Uint8Array, signal: AbortSignal): Promise<ExtractionResult> {
  signal.throwIfAborted();
  const task = getDocument({
    data: bytes, disableFontFace: true, useWorkerFetch: false, enableXfa: false, useWasm: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  const stop = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await task.promise;
    const count = Math.min(pdf.numPages, documentLimits.pdfPages);
    let text = '';
    for (let number = 1; number <= count; number++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const rows = content.items.flatMap((item) => 'str' in item ? [item.str, item.hasEOL ? '\n' : ' '] : []);
      const pageText = rows.join('').trim();
      page.cleanup();
      if (pageText) text += `${text ? '\n\n' : ''}Halaman ${number}\n${pageText}`;
      if (text.length > documentLimits.characters) break;
    }
    if (!text) throw new DocumentReadError('PDF belum memiliki lapisan teks yang dapat dibaca.');
    return { text: text.slice(0, documentLimits.characters), limited: count < pdf.numPages || text.length > documentLimits.characters };
  } finally {
    signal.removeEventListener('abort', stop);
    await task.destroy().catch(() => undefined);
  }
}
