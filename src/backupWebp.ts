import { MAX_WEBP } from './backupZip.ts';

// Validate the static WebP container, features and dimensions without
// inflating pixels. The operator CLI separately decodes these bounded variants.
export function assertWebp(bytes: Uint8Array, max: number) {
  const invalid = () => { throw new Error('Invalid or unsupported static WebP variant.'); };
  if (bytes.length < 26 || bytes.length > MAX_WEBP) return invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  const u24 = (i: number) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || view.getUint32(4, true) !== bytes.length - 8) return invalid();
  const ICC = 0x20, ALPHA = 0x10, EXIF = 0x08, XMP = 0x04;
  let extended: { flags: number; width: number; height: number } | undefined;
  let metadata = 0, alpha = false, image = false;
  for (let i = 12; i < bytes.length;) {
    if (i + 8 > bytes.length) return invalid();
    const kind = tag(i), size = view.getUint32(i + 4, true), p = i + 8, end = p + size;
    if (end + (size % 2) > bytes.length || (size % 2 && bytes[end] !== 0)) return invalid();
    if (kind === 'VP8X') {
      if (i !== 12 || size !== 10 || (bytes[p] & ~(ICC | ALPHA | EXIF | XMP)) !== 0 || u24(p + 1) !== 0) return invalid();
      extended = { flags: bytes[p], width: 1 + u24(p + 4), height: 1 + u24(p + 7) };
      if (extended.width > max || extended.height > max) return invalid();
    } else if (kind === 'ANIM' || kind === 'ANMF') return invalid();
    else if (kind === 'ICCP') {
      if (!extended || !(extended.flags & ICC) || !size || (metadata & ICC) || alpha || image) return invalid();
      metadata |= ICC;
    } else if (kind === 'EXIF' || kind === 'XMP ') {
      const flag = kind === 'EXIF' ? EXIF : XMP;
      if (!extended || !(extended.flags & flag) || !size) return invalid();
      // The static format allows metadata outside reconstruction order. Keep
      // all stored bytes, even when metadata repeats, without interpreting it.
      metadata |= flag;
    } else if (kind === 'ALPH') {
      if (!extended || !(extended.flags & ALPHA) || alpha || image || size < 2 || (bytes[p] & 0xc0) || (bytes[p] & 3) > 1 || ((bytes[p] >> 4) & 3) > 1 ||
          ((bytes[p] & 3) === 0 && size !== 1 + extended.width * extended.height)) return invalid();
      alpha = true;
    } else if (kind === 'VP8 ' || kind === 'VP8L') {
      if (image || (!extended && i !== 12)) return invalid();
      let width: number, height: number;
      if (kind === 'VP8 ') {
        if (extended && !!(extended.flags & ALPHA) !== alpha) return invalid();
        const frame = u24(p);
        if (size < 11 || (frame & 1) || ((frame >> 1) & 7) > 3 || !(frame & 16) || (frame >>> 5) === 0 || (frame >>> 5) > size - 10 ||
            bytes[p + 3] !== 0x9d || bytes[p + 4] !== 1 || bytes[p + 5] !== 0x2a) return invalid();
        width = view.getUint16(p + 6, true) & 0x3fff;
        height = view.getUint16(p + 8, true) & 0x3fff;
      } else {
        if (alpha || size < 6 || bytes[p] !== 0x2f) return invalid();
        const bits = view.getUint32(p + 1, true);
        if (bits >>> 29) return invalid();
        width = 1 + (bits & 0x3fff); height = 1 + ((bits >>> 14) & 0x3fff);
        // The VP8L alpha-is-used bit is a hint, not a decoding constraint.
      }
      if (!width || !height || width > max || height > max || (extended &&
          (extended.width !== width || extended.height !== height))) return invalid();
      image = true;
    }
    i = end + (size % 2);
  }
  if (!image || (extended && (extended.flags & (ICC | EXIF | XMP)) !== metadata)) return invalid();
}
