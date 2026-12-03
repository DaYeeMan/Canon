// Canon ZIP v1: stored, ASCII names, single disk, no descriptors/extras/comments.
// The reader regenerates and matches the directory, so local and central views cannot differ.
export const MAX_ZIP = 128 * 1024 * 1024;
export const MAX_FILES = 4096;
export const MAX_TEXT = 8 * 1024 * 1024;
export const MAX_WEBP = 5 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const utf8 = (text: string) => encoder.encode(text);
export const textOf = (bytes: Uint8Array) => decoder.decode(bytes);
export const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const validName = (name: string) => /^(?:journal\.json|Journal\.txt|photos\/[\da-f-]{36}\/(?:display|thumbnail)\.webp)$/.test(name);
const limit = (name: string) => name.startsWith('photos/') ? MAX_WEBP : MAX_TEXT;
const date = 33; // DOS date 1980-01-01, time zero; no export machine/time-zone metadata.
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let n = 0; n < 8; n++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});
function crc(bytes: Uint8Array) {
  let sum = -1;
  for (const byte of bytes) sum = (sum >>> 8) ^ table[(sum ^ byte) & 255];
  return (sum ^ -1) >>> 0;
}
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
function record(size: number, fields: readonly [number, number, number][]) {
  const bytes = new Uint8Array(size);
  const v = view(bytes);
  for (const [offset, value, width] of fields) {
    if (width === 4) v.setUint32(offset, value, true);
    else v.setUint16(offset, value, true);
  }
  return bytes;
}
const local = (name: Uint8Array, size: number, sum: number) => record(30 + name.length, [
  [0, 0x04034b50, 4], [4, 20, 2], [12, date, 2], [14, sum, 4], [18, size, 4], [22, size, 4], [26, name.length, 2],
]);
function central(name: Uint8Array, size: number, sum: number, offset: number) {
  const bytes = record(46 + name.length, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [14, date, 2],
    [16, sum, 4], [20, size, 4], [24, size, 4], [28, name.length, 2], [42, offset, 4]]);
  bytes.set(name, 46);
  return bytes;
}
const end = (count: number, size: number, offset: number) => record(22, [[0, 0x06054b50, 4], [8, count, 2], [10, count, 2], [12, size, 4], [16, offset, 4]]);

export function storedZip(files: ReadonlyMap<string, Uint8Array>) {
  if (!files.size || files.size > MAX_FILES) throw new Error('Too many files for Canon ZIP v1.');
  const directory: Uint8Array[] = [], chunks: Uint8Array[] = [];
  let offset = 0, size = 0;
  for (const [name, bytes] of files) {
    if (!validName(name) || !bytes.length || bytes.length > limit(name)) throw new Error('Invalid Canon ZIP member.');
    const encoded = utf8(name), sum = crc(bytes);
    const header = local(encoded, bytes.length, sum);
    header.set(encoded, 30);
    const entry = central(encoded, bytes.length, sum, offset);
    chunks.push(header, bytes);
    directory.push(entry);
    offset += header.length + bytes.length;
    size += entry.length;
  }
  if (offset + size + 22 > MAX_ZIP) throw new Error('Backup exceeds the 128 MiB ZIP limit.');
  const result = new Uint8Array(offset + size + 22);
  let cursor = 0;
  for (const bytes of [...chunks, ...directory, end(files.size, size, offset)]) { result.set(bytes, cursor); cursor += bytes.length; }
  return result;
}

export function readStoredZip(bytes: Uint8Array) {
  const invalid = () => { throw new Error('Invalid or unsupported Canon ZIP v1 profile (damaged or unexpected member).'); };
  if (bytes.length < 22 || bytes.length > MAX_ZIP) return invalid();
  const v = view(bytes), files = new Map<string, Uint8Array>(), directory: Uint8Array[] = [];
  let offset = 0;
  const endOffset = bytes.length - 22;
  while (offset + 30 <= endOffset && v.getUint32(offset, true) === 0x04034b50) {
    if (v.getUint16(offset + 8, true) !== 0) throw new Error('Unsupported ZIP compression; Canon ZIP v1 uses stored files.');
    const size = v.getUint32(offset + 18, true), nameSize = v.getUint16(offset + 26, true);
    const dataOffset = offset + 30 + nameSize;
    if (!size || size > MAX_TEXT || !nameSize || nameSize > 64 || dataOffset + size > endOffset || files.size >= MAX_FILES) return invalid();
    const nameBytes = bytes.subarray(offset + 30, dataOffset);
    let name: string;
    try { name = textOf(nameBytes); } catch { return invalid(); }
    if (!validName(name) || files.has(name) || size > limit(name)) return invalid();
    const data = bytes.subarray(dataOffset, dataOffset + size), sum = crc(data);
    const header = local(nameBytes, size, sum);
    header.set(nameBytes, 30);
    if (!equalBytes(header, bytes.subarray(offset, dataOffset))) return invalid();
    files.set(name, data);
    directory.push(central(nameBytes, size, sum, offset));
    offset = dataOffset + size;
  }
  if (!files.size) return invalid();
  const start = offset;
  for (const entry of directory) {
    if (!equalBytes(entry, bytes.subarray(offset, offset + entry.length))) return invalid();
    offset += entry.length;
  }
  if (offset !== endOffset || !equalBytes(end(files.size, offset - start, start), bytes.subarray(offset))) return invalid();
  return files;
}
