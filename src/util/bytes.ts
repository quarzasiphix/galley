/**
 * Portable byte helpers (no Node `Buffer`), so the core runs in browsers,
 * WebViews, Workers and Deno as well as Node.
 */
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

export const utf8 = (s: string): Uint8Array => enc.encode(s);
export const fromUtf8 = (b: Uint8Array, start = 0, end = b.length): string => dec.decode(b.subarray(start, end));

/** Latin-1 (one byte per code unit, code units > 255 are truncated like Buffer 'latin1'). */
export function latin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64(b: Uint8Array): string {
  let s = '';
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const rest = b.length - i;
  if (rest === 1) { const n = b[i] << 16; s += B64[n >> 18] + B64[(n >> 12) & 63] + '=='; }
  else if (rest === 2) { const n = (b[i] << 16) | (b[i + 1] << 8); s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + '='; }
  return s;
}

/** UTF-16BE hex (upper case) of the given code points, as used in PDF strings and CMaps. */
export function utf16beHex(cps: readonly number[]): string {
  let s = '';
  for (const ch of String.fromCodePoint(...cps)) {
    for (let i = 0; i < ch.length; i++) s += ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return s;
}

export const hex = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
};

/** Little/big-endian readers and writers over a Uint8Array. */
export const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Strict base64 decode (standard alphabet, optional padding, whitespace ignored). */
export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/\s+/g, '').replace(/=+$/, '');
  if (/[^A-Za-z0-9+/]/.test(clean) || clean.length % 4 === 1) throw new Error('invalid base64');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12)
      | ((i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : 0) << 6) | (i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : 0);
    out[o++] = (n >> 16) & 255;
    if (i + 2 < clean.length) out[o++] = (n >> 8) & 255;
    if (i + 3 < clean.length) out[o++] = n & 255;
  }
  return out;
}
