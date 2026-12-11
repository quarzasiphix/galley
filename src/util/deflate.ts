/**
 * Deflate/inflate through pinned pure-JS pako, on every platform. Using one
 * implementation everywhere also makes output bytes identical across Node
 * builds (system zlib vs bundled zlib), browsers and Workers.
 */
import * as pakoNs from 'pako';

const pako: typeof pakoNs = (pakoNs as any).deflate ? pakoNs : (pakoNs as any).default;

export const deflate = (data: Uint8Array): Uint8Array => pako.deflate(data, { level: 9 });
export const deflateRaw = (data: Uint8Array): Uint8Array => pako.deflateRaw(data, { level: 9 });

/** Inflate with a hard output cap, checked while streaming (zip-bomb defence). */
function inflateCapped(data: Uint8Array, maxOutput: number, raw: boolean): Uint8Array {
  const inf = new pako.Inflate({ raw, chunkSize: 64 * 1024 });
  const chunks: Uint8Array[] = [];
  let total = 0;
  inf.onData = (chunk: Uint8Array) => {
    total += chunk.length;
    if (total > maxOutput) throw new Error(`inflated data exceeds ${maxOutput} bytes`);
    chunks.push(chunk);
  };
  inf.push(data, true);
  if (inf.err) throw new Error(inf.msg || `inflate error ${inf.err}`);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export const inflate = (data: Uint8Array, maxOutput: number): Uint8Array => inflateCapped(data, maxOutput, false);
export const inflateRaw = (data: Uint8Array, maxOutput: number): Uint8Array => inflateCapped(data, maxOutput, true);
