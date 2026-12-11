import { hex, utf8 } from './bytes.ts';
import { sha256Bytes } from './sha256.ts';

export function sha256(data: Uint8Array | string): string {
  return hex(sha256Bytes(typeof data === 'string' ? utf8(data) : data));
}

/** Canonical JSON: sorted keys, no whitespace. Used for hashing and revisions. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) out[k] = sortKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}
