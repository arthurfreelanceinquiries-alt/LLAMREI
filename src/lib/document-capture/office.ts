import { unzip, type Unzipped } from 'fflate';
import { DocumentReadError, documentLimits, utf8, type ExtractionResult } from './extract';

const maxXmlBytes = 2 * 1024 * 1024;
const maxExpandedBytes = 8 * 1024 * 1024;
const sheetFile = /^xl\/worksheets\/[a-z\d._-]+\.xml$/i;

function checkZipDirectory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 65_557); end--) {
    if (view.getUint32(end, true) !== 0x06054b50) continue;
    const entries = view.getUint16(end + 10, true);
    const commentLength = view.getUint16(end + 20, true);
    const directoryStart = view.getUint32(end + 16, true);
    const directoryLength = view.getUint32(end + 12, true);
    const zip64 = end >= 20 && view.getUint32(end - 20, true) === 0x07064b50;
    if (!zip64 && entries > 0 && entries <= 1024 && end + 22 + commentLength === bytes.length &&
        directoryStart + directoryLength <= end && view.getUint32(end + 4, true) === 0 &&
        view.getUint16(end + 8, true) === entries) return;
    break;
  }
  throw new DocumentReadError('Arsip Office belum didukung atau rusak.');
}

function openArchive(bytes: Uint8Array, format: 'docx' | 'xlsx', signal: AbortSignal): Promise<Unzipped> {
  signal.throwIfAborted();
  checkZipDirectory(bytes);
  return new Promise((resolve, reject) => {
    let expanded = 0;
    let overflow = false;
    const stop = unzip(bytes, { filter: ({ name, size, originalSize, compression }) => {
      const expected = format === 'docx' ? name === 'word/document.xml'
        : name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels' || name === 'xl/sharedStrings.xml' || sheetFile.test(name);
      if (!expected) return false;
      expanded += originalSize;
      const allowed = size >= 0 && originalSize >= 0 && originalSize <= maxXmlBytes && expanded <= maxExpandedBytes &&
        (compression === 8 || (compression === 0 && size === originalSize));
      if (!allowed) overflow = true;
      return allowed;
    } }, (error, files) => {
      signal.removeEventListener('abort', abort);
      if (overflow) reject(new DocumentReadError('Isi arsip Office melewati batas ekstraksi.'));
      else if (error) reject(new DocumentReadError('Arsip Office belum dapat dibaca.'));
      else resolve(files);
    });
    function abort() { stop(); reject(signal.reason); }
    signal.addEventListener('abort', abort, { once: true });
  });
}

function xml(bytes: Uint8Array | undefined): XMLDocument {
  if (!bytes) throw new DocumentReadError('Bagian utama dokumen Office belum ditemukan.');
  const input = utf8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(input)) throw new DocumentReadError('Deklarasi XML dokumen belum didukung.');
  const document = new DOMParser().parseFromString(input, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new DocumentReadError('XML dokumen belum dapat dibaca.');
  return document;
}

function tags(parent: Document | Element, name: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS('*', name));
}

function textOf(parent: Element): string {
  return tags(parent, 't').map(({ textContent }) => textContent ?? '').join('');
}

function wordText(archive: Unzipped): ExtractionResult {
  const document = xml(archive['word/document.xml']);
  let text = '';
  for (const paragraph of tags(document, 'p')) {
    const line = textOf(paragraph);
    if (!line.trim()) continue;
    text += `${text ? '\n' : ''}${line}`;
    if (text.length > documentLimits.characters) return { text: text.slice(0, documentLimits.characters), limited: true };
  }
  return { text, limited: false };
}

function parseColumn(ref: string): number {
  const match = /^([A-Z]+)\d+$/.exec(ref);
  return match ? Array.from(match[1]).reduce((index, char) => index * 26 + char.charCodeAt(0) - 64, 0) - 1 : -1;
}

function sheetText(archive: Unzipped): ExtractionResult {
  const workbook = xml(archive['xl/workbook.xml']);
  const rels = xml(archive['xl/_rels/workbook.xml.rels']);
  const paths = new Map<string, string>();
  for (const rel of tags(rels, 'Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    if (!id || !target || rel.getAttribute('TargetMode')?.toLowerCase() === 'external') continue;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    if (sheetFile.test(path)) paths.set(id, path);
  }
  const shared = archive['xl/sharedStrings.xml'] ? tags(xml(archive['xl/sharedStrings.xml']), 'si').map(textOf) : [];
  const sheets = tags(workbook, 'sheet');
  const blocks: string[] = [];
  let rowCount = 0;
  let cachedFormulaCount = 0;
  let missingFormulaCount = 0;
  let previewSize = 0;
  let limited = sheets.length > 12;
  for (const sheet of sheets.slice(0, 12)) {
    if (previewSize >= documentLimits.characters) { limited = true; break; }
    const id = sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
      ?? sheet.getAttributeNS('http://purl.oclc.org/ooxml/officeDocument/relationships', 'id');
    const path = id && paths.get(id);
    if (!path || !archive[path]) { limited = true; continue; }
    const rows = tags(xml(archive[path]), 'row');
    const lines: string[] = [];
    for (const row of rows) {
      if (rowCount >= documentLimits.sheetRows || previewSize >= documentLimits.characters) { limited = true; break; }
      rowCount++;
      const cells: string[] = [];
      for (const [cellNumber, cell] of tags(row, 'c').entries()) {
        const reference = parseColumn(cell.getAttribute('r') ?? '');
        const column = reference < 0 ? cellNumber : reference;
        if (column >= 48) { limited = true; continue; }
        const kind = cell.getAttribute('t');
        const value = tags(cell, 'v')[0]?.textContent ?? '';
        if (tags(cell, 'f').length) {
          if (value) cachedFormulaCount++;
          else missingFormulaCount++;
        }
        const visible = kind === 's' && /^\d+$/.test(value) ? shared[Number(value)] ?? ''
          : kind === 'inlineStr' ? textOf(cell) : value;
        if (visible.length > 4_000) limited = true;
        cells[column] = visible.slice(0, 4_000).replace(/[\r\n\t]+/g, ' ');
      }
      const line = cells.join('\t');
      if (line.trim()) {
        lines.push(line);
        previewSize += line.length + 1;
      }
    }
    if (lines.length) blocks.push(`Lembar ${sheet.getAttribute('name')?.replace(/[\r\n]+/g, ' ') ?? ''}\n${lines.join('\n')}`);
  }
  const text = blocks.join('\n\n');
  return {
    text: text.slice(0, documentLimits.characters), limited: limited || text.length > documentLimits.characters,
    cachedFormulaCount, missingFormulaCount,
  };
}

export async function extractOffice(bytes: Uint8Array, format: 'docx' | 'xlsx', signal: AbortSignal): Promise<ExtractionResult> {
  const contents = await openArchive(bytes, format, signal);
  signal.throwIfAborted();
  return format === 'docx' ? wordText(contents) : sheetText(contents);
}
