import { GalleyError } from './diagnostics.ts';

export interface JsonLimits {
  maxBytes: number;
  maxDepth: number;
}

export const DEFAULT_JSON_LIMITS: JsonLimits = { maxBytes: 16 * 1024 * 1024, maxDepth: 64 };

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Parse untrusted JSON with size and depth limits. Keys that could cause
 * prototype pollution in downstream merges are rejected outright.
 */
export function parseJsonSafe(text: string, where: string, limits: JsonLimits = DEFAULT_JSON_LIMITS): unknown {
  if (text.length > limits.maxBytes) throw new GalleyError('json.too-large', `${where}: exceeds ${limits.maxBytes} bytes`);
  let value: unknown;
  try {
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    throw new GalleyError('json.parse', `${where}: ${(e as Error).message}`);
  }
  check(value, 0);
  return value;

  function check(v: unknown, depth: number): void {
    if (depth > limits.maxDepth) throw new GalleyError('json.too-deep', `${where}: nesting deeper than ${limits.maxDepth}`);
    if (Array.isArray(v)) for (const x of v) check(x, depth + 1);
    else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (FORBIDDEN_KEYS.has(k)) throw new GalleyError('json.forbidden-key', `${where}: forbidden key "${k}"`);
        check((v as Record<string, unknown>)[k], depth + 1);
      }
    }
  }
}

/** Stable, diff-friendly serialization used for every JSON file Galley writes. */
export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

export function deepClone<T>(v: T): T {
  return structuredClone(v);
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** RFC 7386 JSON Merge Patch. */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (!isPlainObject(patch)) return deepClone(patch);
  const out: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}
