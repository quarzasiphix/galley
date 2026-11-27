/**
 * RFC 6902 JSON Patch with RFC 6901 pointers, applied atomically to a clone,
 * returning the inverse patch for undo. All six operations are supported.
 */
import { deepClone } from '../util/json.ts';

export type PatchOp =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'replace'; path: string; value: unknown }
  | { op: 'move'; from: string; path: string }
  | { op: 'copy'; from: string; path: string }
  | { op: 'test'; path: string; value: unknown };

export class PatchError extends Error {
  readonly index: number;
  constructor(message: string, index: number) { super(message); this.name = 'PatchError'; this.index = index; }
}

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export function parsePointer(p: string): string[] {
  if (p === '') return [];
  if (!p.startsWith('/')) throw new Error(`Invalid JSON pointer "${p}"`);
  return p.slice(1).split('/').map((s) => {
    const k = s.replace(/~1/g, '/').replace(/~0/g, '~');
    if (FORBIDDEN.has(k)) throw new Error(`Forbidden pointer segment "${k}"`);
    return k;
  });
}

export function pointer(parts: (string | number)[]): string {
  return parts.map((p) => '/' + String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('');
}

export function getAt(doc: unknown, path: string): unknown {
  let cur: unknown = doc;
  for (const k of parsePointer(path)) {
    if (Array.isArray(cur)) cur = cur[Number(k)];
    else if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, k)) cur = (cur as Record<string, unknown>)[k];
    else return undefined;
  }
  return cur;
}

function parentOf(doc: unknown, parts: string[]): { parent: any; key: string } {
  let cur: any = doc;
  for (const k of parts.slice(0, -1)) {
    cur = Array.isArray(cur) ? cur[Number(k)] : cur?.[k];
    if (cur === undefined || cur === null || typeof cur !== 'object') throw new Error(`Path not found: /${parts.join('/')}`);
  }
  return { parent: cur, key: parts[parts.length - 1] };
}

function arrayIndex(arr: unknown[], key: string, forAdd: boolean): number {
  if (forAdd && key === '-') return arr.length;
  if (!/^(0|[1-9]\d*)$/.test(key)) throw new Error(`Invalid array index "${key}"`);
  const i = Number(key);
  if (i > arr.length || (!forAdd && i >= arr.length)) throw new Error(`Array index ${i} out of bounds`);
  return i;
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Apply one op in place; returns its inverse ops (to be applied in reverse order). */
function applyOne(doc: unknown, op: PatchOp): { doc: unknown; inverse: PatchOp[] } {
  const parts = parsePointer(op.path);
  switch (op.op) {
    case 'test': {
      if (!equal(getAt(doc, op.path), op.value)) throw new Error(`Test failed at ${op.path}`);
      return { doc, inverse: [] };
    }
    case 'add': {
      if (!parts.length) return { doc: deepClone(op.value), inverse: [{ op: 'replace', path: '', value: doc }] };
      const { parent, key } = parentOf(doc, parts);
      if (Array.isArray(parent)) {
        const i = arrayIndex(parent, key, true);
        parent.splice(i, 0, deepClone(op.value));
        return { doc, inverse: [{ op: 'remove', path: pointer([...parts.slice(0, -1), i]) }] };
      }
      const had = Object.prototype.hasOwnProperty.call(parent, key);
      const old = parent[key];
      parent[key] = deepClone(op.value);
      return { doc, inverse: [had ? { op: 'replace', path: op.path, value: old } : { op: 'remove', path: op.path }] };
    }
    case 'remove': {
      const { parent, key } = parentOf(doc, parts);
      if (Array.isArray(parent)) {
        const i = arrayIndex(parent, key, false);
        const [old] = parent.splice(i, 1);
        return { doc, inverse: [{ op: 'add', path: op.path, value: old }] };
      }
      if (!Object.prototype.hasOwnProperty.call(parent, key)) throw new Error(`Path not found: ${op.path}`);
      const old = parent[key];
      delete parent[key];
      return { doc, inverse: [{ op: 'add', path: op.path, value: old }] };
    }
    case 'replace': {
      if (!parts.length) return { doc: deepClone(op.value), inverse: [{ op: 'replace', path: '', value: doc }] };
      const { parent, key } = parentOf(doc, parts);
      if (Array.isArray(parent)) {
        const i = arrayIndex(parent, key, false);
        const old = parent[i];
        parent[i] = deepClone(op.value);
        return { doc, inverse: [{ op: 'replace', path: op.path, value: old }] };
      }
      if (!Object.prototype.hasOwnProperty.call(parent, key)) throw new Error(`Path not found: ${op.path}`);
      const old = parent[key];
      parent[key] = deepClone(op.value);
      return { doc, inverse: [{ op: 'replace', path: op.path, value: old }] };
    }
    case 'move': {
      if (op.path.startsWith(op.from + '/')) throw new Error('Cannot move a value into itself');
      const value = getAt(doc, op.from);
      if (value === undefined) throw new Error(`Path not found: ${op.from}`);
      const r = applyOne(doc, { op: 'remove', path: op.from });
      const a = applyOne(r.doc, { op: 'add', path: op.path, value });
      return { doc: a.doc, inverse: [...r.inverse, ...a.inverse] };
    }
    case 'copy': {
      const value = getAt(doc, op.from);
      if (value === undefined) throw new Error(`Path not found: ${op.from}`);
      return applyOne(doc, { op: 'add', path: op.path, value });
    }
  }
}

export function applyPatch<T>(doc: T, ops: PatchOp[]): { result: T; inverse: PatchOp[] } {
  let cur: unknown = deepClone(doc);
  const inverse: PatchOp[] = [];
  ops.forEach((op, i) => {
    try {
      const r = applyOne(cur, op);
      cur = r.doc;
      inverse.unshift(...r.inverse.reverse());
    } catch (e) {
      throw new PatchError(`op ${i} (${op.op} ${op.path}): ${(e as Error).message}`, i);
    }
  });
  return { result: cur as T, inverse };
}
