/**
 * Minimal, deterministic, defensive ZIP (PKZIP APPNOTE 6.3) implementation.
 *
 * Writer: entries in caller order, fixed DOS timestamp (1980-01-01 00:00),
 * no extra fields, no comments, so equal inputs give equal bytes for the same
 * zlib build. Reader: central-directory driven, rejects encryption, ZIP64,
 * multi-disk archives, symlinks, path traversal, duplicate names, and enforces
 * size, count and compression-ratio limits (zip-bomb defence).
 */
import { deflateRawSync, inflateRawSync } from 'node:zlib';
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
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const names = new Set<string>();
  for (const e of entries) {
    assertSafeName(e.name);
    if (names.has(e.name)) throw new GalleyError('zip.duplicate', `Duplicate entry ${e.name}`);
    names.add(e.name);
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    let method = 0;
    let body: Uint8Array = e.data;
    if (!e.store && e.data.length > 0) {
      const deflated = deflateRawSync(e.data, { level: 9 });
      if (deflated.length < e.data.length) { method = 8; body = deflated; }
    }
    const flags = 0x0800; // UTF-8 names
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, Buffer.from(body));
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(0x0314, 4); // made by: UNIX, 2.0
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file, rw-r--r--
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, cdBuf, end]));
}

export interface ZipEntryOut {
  name: string;
  data: Uint8Array;
  method: number;
}

export function readZip(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): ZipEntryOut[] {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new GalleyError('zip.invalid', 'Not a ZIP archive (no end of central directory)');
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0) throw new GalleyError('zip.unsupported', 'Multi-disk archives are not supported');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new GalleyError('zip.unsupported', 'ZIP64 archives are not supported');
  if (count > limits.maxEntries) throw new GalleyError('zip.limit', `Too many entries (${count} > ${limits.maxEntries})`);
  if (cdOffset + cdSize > eocd) throw new GalleyError('zip.invalid', 'Central directory out of bounds');

  const out: ZipEntryOut[] = [];
  const names = new Set<string>();
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new GalleyError('zip.invalid', 'Bad central directory signature');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const ext = buf.readUInt32LE(p + 38);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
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

    if (buf.readUInt32LE(lho) !== 0x04034b50) throw new GalleyError('zip.invalid', `Bad local header for ${name}`);
    const lnlen = buf.readUInt16LE(lho + 26);
    const lxlen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lnlen + lxlen;
    if (start + csize > buf.length) throw new GalleyError('zip.invalid', `${name}: data out of bounds`);
    const raw = buf.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) data = new Uint8Array(raw);
    else {
      try {
        data = new Uint8Array(inflateRawSync(raw, { maxOutputLength: Math.max(usize, 1) }));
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
