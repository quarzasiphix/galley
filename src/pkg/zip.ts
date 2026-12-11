/**
 * Minimal, deterministic, defensive ZIP (PKZIP APPNOTE 6.3) implementation.
 *
 * Writer: entries in caller order, fixed DOS timestamp (1980-01-01 00:00),
 * no extra fields, no comments, so equal inputs give equal bytes for the same
 * engine version. Reader: central-directory driven, rejects encryption, ZIP64,
 * multi-disk archives, symlinks, path traversal, duplicate names, and enforces
 * size, count and compression-ratio limits (zip-bomb defence).
 */
import { concat, fromUtf8, utf8, view } from '../util/bytes.ts';
import { deflateRaw, inflateRaw } from '../util/deflate.ts';
import { GalleyError } from '../util/diagnostics.ts';
import { crc32 } from '../util/crc32.ts';

export interface ZipEntryIn {
  name: string;
  data: Uint8Array;
  /** Store without compression (required for the leading `mimetype` entry). */
  store?: boolean;
}

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxRatio: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 10_000,
  maxEntryBytes: 256 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxRatio: 200,
};

export { crc32 } from '../util/crc32.ts';

const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01

export function writeZip(entries: ZipEntryIn[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const names = new Set<string>();
  for (const e of entries) {
    assertSafeName(e.name);
    if (names.has(e.name)) throw new GalleyError('zip.duplicate', `Duplicate entry ${e.name}`);
    names.add(e.name);
    const nameBuf = utf8(e.name);
    const crc = crc32(e.data);
    let method = 0;
    let body: Uint8Array = e.data;
    if (!e.store && e.data.length > 0) {
      const deflated = deflateRaw(e.data);
      if (deflated.length < e.data.length) { method = 8; body = deflated; }
    }
    const flags = 0x0800; // UTF-8 names
    const local = new Uint8Array(30);
    const l = view(local);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, flags, true);
    l.setUint16(8, method, true);
    l.setUint16(10, DOS_TIME, true);
    l.setUint16(12, DOS_DATE, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, body.length, true);
    l.setUint32(22, e.data.length, true);
    l.setUint16(26, nameBuf.length, true);
    l.setUint16(28, 0, true);
    chunks.push(local, nameBuf, body);
    const cd = new Uint8Array(46);
    const c = view(cd);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 0x0314, true); // made by: UNIX, 2.0
    c.setUint16(6, 20, true);
    c.setUint16(8, flags, true);
    c.setUint16(10, method, true);
    c.setUint16(12, DOS_TIME, true);
    c.setUint16(14, DOS_DATE, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, e.data.length, true);
    c.setUint16(28, nameBuf.length, true);
    c.setUint32(38, (0o100644 << 16) >>> 0, true); // regular file, rw-r--r--
    c.setUint32(42, offset, true);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cdBuf = concat(central);
  const end = new Uint8Array(22);
  const d = view(end);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, entries.length, true);
  d.setUint16(10, entries.length, true);
  d.setUint32(12, cdBuf.length, true);
  d.setUint32(16, offset, true);
  return concat([...chunks, cdBuf, end]);
}

export interface ZipEntryOut {
  name: string;
  data: Uint8Array;
  method: number;
}

export function readZip(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): ZipEntryOut[] {
  const buf = bytes;
  const dv = view(bytes);
  const u32 = (o: number) => { if (o < 0 || o + 4 > buf.length) throw new GalleyError('zip.invalid', 'Truncated archive'); return dv.getUint32(o, true); };
  const u16 = (o: number) => { if (o < 0 || o + 2 > buf.length) throw new GalleyError('zip.invalid', 'Truncated archive'); return dv.getUint16(o, true); };
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (u32(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new GalleyError('zip.invalid', 'Not a ZIP archive (no end of central directory)');
  if (u16(eocd + 4) !== 0 || u16(eocd + 6) !== 0) throw new GalleyError('zip.unsupported', 'Multi-disk archives are not supported');
  const count = u16(eocd + 10);
  const cdSize = u32(eocd + 12);
  const cdOffset = u32(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new GalleyError('zip.unsupported', 'ZIP64 archives are not supported');
  if (count > limits.maxEntries) throw new GalleyError('zip.limit', `Too many entries (${count} > ${limits.maxEntries})`);
  if (cdOffset + cdSize > eocd) throw new GalleyError('zip.invalid', 'Central directory out of bounds');

  const out: ZipEntryOut[] = [];
  const names = new Set<string>();
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (u32(p) !== 0x02014b50) throw new GalleyError('zip.invalid', 'Bad central directory signature');
    const flags = u16(p + 8);
    const method = u16(p + 10);
    const crc = u32(p + 16);
    const csize = u32(p + 20);
    const usize = u32(p + 24);
    const nlen = u16(p + 28);
    const xlen = u16(p + 30);
    const clen = u16(p + 32);
    const ext = u32(p + 38);
    const lho = u32(p + 42);
    const name = fromUtf8(buf, p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;

    if (flags & 0x1) throw new GalleyError('zip.encrypted', `Encrypted entry ${name}`);
    const mode = ext >>> 16;
    if ((mode & 0o170000) === 0o120000) throw new GalleyError('zip.symlink', `Symlink entry ${name} rejected`);
    if (name.endsWith('/')) continue; // directory entry
    assertSafeName(name);
    if (names.has(name)) throw new GalleyError('zip.duplicate', `Duplicate entry ${name}`);
    names.add(name);
    if (method !== 0 && method !== 8) throw new GalleyError('zip.unsupported', `Unsupported compression method ${method} (${name})`);
    if (usize > limits.maxEntryBytes) throw new GalleyError('zip.limit', `${name} too large (${usize} bytes)`);
    total += usize;
    if (total > limits.maxTotalBytes) throw new GalleyError('zip.limit', 'Archive expands beyond the total size limit');
    if (csize > 0 && usize / csize > limits.maxRatio) throw new GalleyError('zip.bomb', `${name}: compression ratio ${Math.round(usize / csize)} exceeds ${limits.maxRatio}`);

    if (u32(lho) !== 0x04034b50) throw new GalleyError('zip.invalid', `Bad local header for ${name}`);
    const lnlen = u16(lho + 26);
    const lxlen = u16(lho + 28);
    const start = lho + 30 + lnlen + lxlen;
    if (start + csize > buf.length) throw new GalleyError('zip.invalid', `${name}: data out of bounds`);
    const raw = buf.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) data = new Uint8Array(raw);
    else {
      try {
        data = inflateRaw(raw, Math.max(usize, 1));
      } catch (e) {
        throw new GalleyError('zip.invalid', `${name}: ${(e as Error).message}`);
      }
    }
    if (data.length !== usize) throw new GalleyError('zip.invalid', `${name}: size mismatch`);
    if (crc32(data) !== crc) throw new GalleyError('zip.crc', `${name}: CRC mismatch`);
    out.push({ name, data, method });
  }
  return out;
}

/** Package paths: relative, forward slashes, no traversal, no control chars. */
export function assertSafeName(name: string): void {
  const bad =
    name.length === 0 ||
    name.length > 512 ||
    name.startsWith('/') ||
    name.includes('\\') ||
    /^[a-zA-Z]:/.test(name) ||
    /[\u0000-\u001f\u007f]/.test(name) ||
    name.split('/').some((s) => s === '..' || s === '.' || s === '');
  if (bad) throw new GalleyError('path.unsafe', `Unsafe package path "${name}"`);
}
