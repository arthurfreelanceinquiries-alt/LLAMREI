import { unzipSync, type Unzipped } from 'fflate';

export interface ArchiveRequest {
  bytes: Uint8Array;
  format: 'docx' | 'xlsx';
}

export type ArchiveResponse = { files: Unzipped } | { error: string };

const maxXmlBytes = 2 * 1024 * 1024;
const maxExpandedBytes = 8 * 1024 * 1024;
const worksheet = /^xl\/worksheets\/[a-z\d._-]+\.xml$/i;

function hasSupportedDirectory(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let end = bytes.length - 22; end >= Math.max(0, bytes.length - 65_557); end--) {
    if (view.getUint32(end, true) !== 0x06054b50) continue;
    const entries = view.getUint16(end + 10, true);
    const commentLength = view.getUint16(end + 20, true);
    const directoryStart = view.getUint32(end + 16, true);
    const directoryLength = view.getUint32(end + 12, true);
    const zip64 = end >= 20 && view.getUint32(end - 20, true) === 0x07064b50;
    return !zip64 && entries > 0 && entries <= 1024 && end + 22 + commentLength === bytes.length &&
      directoryStart + directoryLength <= end && view.getUint32(end + 4, true) === 0 &&
      view.getUint16(end + 8, true) === entries;
  }
  return false;
}

function extractArchive({ bytes, format }: ArchiveRequest): ArchiveResponse {
  if (!hasSupportedDirectory(bytes)) return { error: 'Arsip Office belum didukung atau rusak.' };
  let expanded = 0;
  let overflow = false;
  try {
    const files = unzipSync(bytes, { filter: ({ name, size, originalSize, compression }) => {
      const expected = format === 'docx' ? name === 'word/document.xml'
        : name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels' || name === 'xl/sharedStrings.xml' || worksheet.test(name);
      if (!expected) return false;
      expanded += originalSize;
      const allowed = size >= 0 && originalSize >= 0 && originalSize <= maxXmlBytes && expanded <= maxExpandedBytes &&
        (compression === 8 || (compression === 0 && size === originalSize));
      if (!allowed) overflow = true;
      return allowed;
    } });
    return overflow ? { error: 'Isi arsip Office melewati batas ekstraksi.' } : { files };
  } catch { return { error: 'Arsip Office belum dapat dibaca.' }; }
}

const channel = self as unknown as {
  addEventListener: (event: 'message', listener: (event: MessageEvent<ArchiveRequest>) => void) => void;
  postMessage: (reply: ArchiveResponse) => void;
};
channel.addEventListener('message', (event) => channel.postMessage(extractArchive(event.data)));
