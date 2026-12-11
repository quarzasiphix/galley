/**
 * Semantic operations: the editing protocol shared by the CLI, MCP server,
 * SDK and (future) visual editor.
 *
 * Every semantic op compiles to RFC 6902 JSON Patch over the package state
 * tree { manifest, document, schema, data, tokens, themes, locales }, with
 * nodes addressed by stable id rather than array index. A transaction applies
 * all ops atomically to a copy, enforces locks and the data schema, re-runs
 * validation, and returns forward + inverse patches (undo/redo) plus the
 * before/after revision hashes for optimistic concurrency.
 */
import type { GalleyPackage, Lock, Node, Page } from '../model/types.ts';
import { findNode, ID_RE, walkDocument } from '../schema/document.ts';
import { schemaAt, validateData } from '../schema/jsonschema.ts';
import { GalleyError } from '../util/diagnostics.ts';
import { canonicalJson, sha256 } from '../util/hash.ts';
import { deepClone, isPlainObject } from '../util/json.ts';
import { validate, type ValidationReport } from '../validate/validate.ts';
import { applyPatch, getAt, pointer, type PatchOp } from './patch.ts';
import { fromBase64 } from '../util/bytes.ts';

export type Op =
  | { op: 'set_field'; path: string; value: unknown }
  | { op: 'set_text'; node: string; content: string }
  | { op: 'set_style'; node: string; style: Record<string, unknown> }
  | { op: 'move'; node: string; x: number | string; y: number | string }
  | { op: 'resize'; node: string; width: number | string; height: number | string }
  | { op: 'set_token'; token: string; value: unknown }
  | { op: 'replace_asset'; asset: string; dataBase64: string; type?: string; license?: Record<string, unknown> }
  | { op: 'add_asset'; asset: string; path: string; dataBase64: string; type: string; license?: Record<string, unknown> }
  | { op: 'add_node'; parent: string; node: Node; index?: number }
  | { op: 'delete_node'; node: string }
  | { op: 'duplicate_page'; page: string; newId: string; after?: string }
  | { op: 'add_page'; page: Page; after?: string }
  | { op: 'set_page_size'; page?: string; preset?: string; orientation?: 'portrait' | 'landscape'; width?: number | string; height?: number | string }
  | { op: 'apply_theme'; theme: string | null }
  | { op: 'set_locale_string'; locale: string; key: string; value: string }
  | { op: 'set_language'; lang: string }
  | { op: 'set_lock'; node: string; lock: Lock[] | true | null }
  | { op: 'patch'; patch: PatchOp[] };

export interface State {
  manifest: GalleyPackage['manifest'];
  document: GalleyPackage['document'];
  schema?: GalleyPackage['schema'];
  data: Record<string, unknown>;
  tokens?: GalleyPackage['tokens'];
  themes: GalleyPackage['themes'];
  locales: GalleyPackage['locales'];
}

export interface TransactionInput {
  ops: Op[];
  /** Reject if the package changed since this revision was read. */
  baseRevision?: string;
  /** "data": only set_field / set_locale_string (template filling). "design": everything. */
  mode?: 'data' | 'design';
  /** Explicitly override node locks (recorded in the result). */
  force?: boolean;
  /** Reject the transaction if it introduces new validation errors. */
  requireNoNewErrors?: boolean;
  message?: string;
}

export interface TransactionResult {
  pkg: GalleyPackage;
  patch: PatchOp[];
  inverse: PatchOp[];
  baseRevision: string;
  revision: string;
  validation: ValidationReport;
  newErrors: string[];
  assetChanges: { asset: string; before?: string; after: string }[];
}

const DATA_OPS = new Set(['set_field', 'set_locale_string']);

export function stateOf(pkg: GalleyPackage): State {
  return {
    manifest: pkg.manifest, document: pkg.document, schema: pkg.schema, data: pkg.data ?? {},
    tokens: pkg.tokens, themes: pkg.themes, locales: pkg.locales,
  };
}

export function revisionOf(pkg: GalleyPackage): string {
  const files = [...pkg.files.entries()].map(([k, v]) => [k, sha256(v)]).sort();
  return sha256(canonicalJson({ ...stateOf(pkg), files })).slice(0, 16);
}

function locksOf(node: { lock?: Lock[] | true }): Set<Lock> {
  if (node.lock === true) return new Set(['move', 'resize', 'content', 'style', 'delete']);
  return new Set(node.lock ?? []);
}

/** Pointer of a node inside the state tree (prefixed with /document). */
function nodePtr(state: State, id: string): { ptr: string; node: Node } {
  const v = findNode(state.document, id);
  if (!v) throw new GalleyError('op.node-not-found', `No node with id "${id}"`);
  return { ptr: `/document${v.path}`, node: v.node as Node };
}

function pagePtr(state: State, id: string): { index: number; page: Page } {
  const index = state.document.pages.findIndex((p) => p.id === id);
  if (index < 0) throw new GalleyError('op.page-not-found', `No page with id "${id}"`);
  return { index, page: state.document.pages[index] };
}

function requireUnlocked(node: { id: string; lock?: Lock[] | true }, what: Lock, force?: boolean): void {
  if (!force && locksOf(node).has(what)) throw new GalleyError('op.locked', `Node "${node.id}" is locked for ${what}`);
}

function dotToPtr(path: string): string[] {
  return path.split('.').filter(Boolean);
}

function idTaken(state: State, id: string): boolean {
  let taken = false;
  walkDocument(state.document, ({ node }) => { if (node.id === id) taken = true; });
  return taken || state.document.pages.some((p) => p.id === id);
}

/** Compile one semantic op to JSON Patch against the current state. */
export function compileOp(state: State, op: Op, force = false): { patch: PatchOp[]; files?: { path: string; data: Uint8Array; asset: string }[] } {
  switch (op.op) {
    case 'set_field': {
      const parts = dotToPtr(op.path);
      if (!parts.length) throw new GalleyError('op.invalid', 'set_field needs a path');
      if (state.schema) {
        const s = schemaAt(state.schema, op.path);
        if (!s) throw new GalleyError('op.unknown-field', `Field "${op.path}" is not defined in schema.json`);
        if (s['x-galley']?.editable === false) throw new GalleyError('op.locked', `Field "${op.path}" is not editable`);
        const issues = op.value === null ? [] : validateData(s, op.value);
        if (issues.length) throw new GalleyError('op.invalid-value', `Field "${op.path}": ${issues.map((i) => i.message).join('; ')}`);
      }
      const patch: PatchOp[] = [];
      // Create intermediate objects as needed.
      let cur: unknown = state.data;
      for (let i = 0; i < parts.length - 1; i++) {
        const next = (cur as Record<string, unknown> | undefined)?.[parts[i]];
        if (next === undefined) patch.push({ op: 'add', path: pointer(['data', ...parts.slice(0, i + 1)]), value: {} });
        cur = next;
      }
      const ptr = pointer(['data', ...parts]);
      if (op.value === null) return { patch: getAt(state, ptr) === undefined ? [] : [{ op: 'remove', path: ptr }] };
      return { patch: [...patch, { op: 'add', path: ptr, value: op.value }] };
    }
    case 'set_text': {
      const { ptr, node } = nodePtr(state, op.node);
      if (node.type !== 'text') throw new GalleyError('op.type', `Node "${op.node}" is ${node.type}, not text`);
      requireUnlocked(node, 'content', force);
      return { patch: [{ op: 'replace', path: `${ptr}/content`, value: op.content }] };
    }
    case 'set_style': {
      const { ptr, node } = nodePtr(state, op.node);
      requireUnlocked(node, 'style', force);
      if (node.type === 'text') return { patch: [{ op: 'add', path: `${ptr}/styleOverride`, value: { ...(node.styleOverride ?? {}), ...op.style } }] };
      const allowed = ['fill', 'stroke', 'opacity', 'radius'];
      return { patch: Object.entries(op.style).map(([k, v]) => {
        if (!allowed.includes(k)) throw new GalleyError('op.invalid', `set_style: "${k}" is not a style property of ${node.type}`);
        return { op: 'add' as const, path: `${ptr}/${k}`, value: v };
      }) };
    }
    case 'move': {
      const { ptr, node } = nodePtr(state, op.node);
      requireUnlocked(node, 'move', force);
      if (!('x' in node)) throw new GalleyError('op.type', `Node "${op.node}" has no position`);
      return { patch: [{ op: 'add', path: `${ptr}/x`, value: op.x }, { op: 'add', path: `${ptr}/y`, value: op.y }] };
    }
    case 'resize': {
      const { ptr, node } = nodePtr(state, op.node);
      requireUnlocked(node, 'resize', force);
      if (!('width' in node)) throw new GalleyError('op.type', `Node "${op.node}" has no size`);
      return { patch: [{ op: 'add', path: `${ptr}/width`, value: op.width }, { op: 'add', path: `${ptr}/height`, value: op.height }] };
    }
    case 'set_token': {
      const parts = op.token.split('.');
      const ptr = pointer(['tokens', ...parts]);
      const existing = getAt(state, ptr);
      if (!isPlainObject(existing) || !('$value' in existing)) throw new GalleyError('op.unknown-token', `Token "${op.token}" does not exist`);
      return { patch: [{ op: 'replace', path: `${ptr}/$value`, value: op.value }] };
    }
    case 'replace_asset': case 'add_asset': {
      const bytes = fromBase64(op.dataBase64);
      const existing = state.manifest.assets[op.asset];
      if (op.op === 'replace_asset' && !existing) throw new GalleyError('op.unknown-asset', `Asset "${op.asset}" does not exist`);
      if (op.op === 'add_asset' && existing) throw new GalleyError('op.exists', `Asset "${op.asset}" already exists`);
      if (!ID_RE.test(op.asset)) throw new GalleyError('op.invalid', `Invalid asset id "${op.asset}"`);
      const path = op.op === 'add_asset' ? op.path : existing!.path;
      const entry = { ...(existing ?? {}), path, type: op.type ?? existing?.type ?? 'application/octet-stream', sha256: sha256(bytes), ...(op.license ? { license: op.license } : {}) };
      return { patch: [{ op: 'add', path: pointer(['manifest', 'assets', op.asset]), value: entry }], files: [{ path, data: bytes, asset: op.asset }] };
    }
    case 'add_node': {
      if (idTaken(state, op.node.id)) throw new GalleyError('op.exists', `Id "${op.node.id}" is already used`);
      const page = state.document.pages.findIndex((p) => p.id === op.parent);
      let base: string;
      if (page >= 0) base = `/document/pages/${page}/children`;
      else {
        const { ptr, node } = nodePtr(state, op.parent);
        if (node.type !== 'group') throw new GalleyError('op.type', `Parent "${op.parent}" is not a page or group`);
        base = `${ptr}/children`;
      }
      return { patch: [{ op: 'add', path: `${base}/${op.index ?? '-'}`, value: op.node }] };
    }
    case 'delete_node': {
      const { ptr, node } = nodePtr(state, op.node);
      requireUnlocked(node, 'delete', force);
      return { patch: [{ op: 'remove', path: ptr }] };
    }
    case 'duplicate_page': {
      const { page } = pagePtr(state, op.page);
      if (idTaken(state, op.newId)) throw new GalleyError('op.exists', `Id "${op.newId}" is already used`);
      const copy = deepClone(page);
      copy.id = op.newId;
      // Node ids must stay unique: suffix every id on the copied page.
      const suffix = (nodes: Node[]) => nodes.forEach((n) => { n.id = `${n.id}-${op.newId}`; if (n.type === 'group') suffix(n.children); });
      suffix(copy.children);
      copy.flow?.content.forEach((b) => { b.id = `${b.id}-${op.newId}`; if (b.type === 'box') suffix(b.children); });
      const at = op.after ? pagePtr(state, op.after).index + 1 : state.document.pages.length;
      return { patch: [{ op: 'add', path: `/document/pages/${at}`, value: copy }] };
    }
    case 'add_page': {
      if (idTaken(state, op.page.id)) throw new GalleyError('op.exists', `Id "${op.page.id}" is already used`);
      const at = op.after ? pagePtr(state, op.after).index + 1 : state.document.pages.length;
      return { patch: [{ op: 'add', path: `/document/pages/${at}`, value: op.page }] };
    }
    case 'set_page_size': {
      const targets = op.page ? [pagePtr(state, op.page).index] : state.document.pages.map((_, i) => i);
      const size = op.preset ? { preset: op.preset, ...(op.orientation ? { orientation: op.orientation } : {}) } : { width: op.width, height: op.height };
      return { patch: targets.map((i) => ({ op: 'replace' as const, path: `/document/pages/${i}/size`, value: size })) };
    }
    case 'apply_theme': {
      if (op.theme !== null && !state.themes[op.theme]) throw new GalleyError('op.unknown-theme', `Theme "${op.theme}" does not exist`);
      if (op.theme === null) return { patch: state.manifest.theme ? [{ op: 'remove', path: '/manifest/theme' }] : [] };
      return { patch: [{ op: 'add', path: '/manifest/theme', value: op.theme }] };
    }
    case 'set_locale_string': {
      if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*$/.test(op.locale)) throw new GalleyError('op.invalid', `Invalid locale "${op.locale}"`);
      const patch: PatchOp[] = [];
      if (!state.locales[op.locale]) patch.push({ op: 'add', path: pointer(['locales', op.locale]), value: {} });
      const parts = op.key.split('.');
      let cur: unknown = state.locales[op.locale] ?? {};
      for (let i = 0; i < parts.length - 1; i++) {
        const next = (cur as Record<string, unknown>)[parts[i]];
        if (next === undefined) patch.push({ op: 'add', path: pointer(['locales', op.locale, ...parts.slice(0, i + 1)]), value: {} });
        cur = next ?? {};
      }
      patch.push({ op: 'add', path: pointer(['locales', op.locale, ...parts]), value: op.value });
      return { patch };
    }
    case 'set_language': return { patch: [{ op: 'replace', path: '/manifest/lang', value: op.lang }] };
    case 'set_lock': {
      const { ptr, node } = nodePtr(state, op.node);
      if (op.lock === null) return { patch: node.lock === undefined ? [] : [{ op: 'remove', path: `${ptr}/lock` }] };
      return { patch: [{ op: 'add', path: `${ptr}/lock`, value: op.lock }] };
    }
    case 'patch': {
      for (const p of op.patch) {
        const root = p.path.split('/')[1];
        if (!['document', 'data', 'tokens', 'themes', 'locales', 'manifest', 'schema'].includes(root)) throw new GalleyError('op.invalid', `patch path ${p.path} is outside the package state`);
        if (p.path.startsWith('/manifest/assets')) throw new GalleyError('op.invalid', 'Use replace_asset / add_asset to change assets (hashes and bytes must stay in sync)');
      }
      return { patch: op.patch };
    }
    default:
      throw new GalleyError('op.unknown', `Unknown operation "${(op as { op: string }).op}"`);
  }
}

export function applyTransaction(pkg: GalleyPackage, tx: TransactionInput): TransactionResult {
  const baseRevision = revisionOf(pkg);
  if (tx.baseRevision && tx.baseRevision !== baseRevision) {
    throw new GalleyError('op.conflict', `Package changed: base revision ${tx.baseRevision} != current ${baseRevision}. Re-read and retry.`);
  }
  if (!Array.isArray(tx.ops) || tx.ops.length === 0) throw new GalleyError('op.invalid', 'Transaction has no operations');
  if (tx.ops.length > 1000) throw new GalleyError('op.invalid', 'Too many operations in one transaction (max 1000)');
  const before = validate(pkg);
  let state: State = deepClone(stateOf(pkg));
  const files = new Map(pkg.files);
  const patch: PatchOp[] = [];
  const inverse: PatchOp[] = [];
  const assetChanges: TransactionResult['assetChanges'] = [];
  tx.ops.forEach((op, i) => {
    if (tx.mode === 'data' && !DATA_OPS.has(op.op)) throw new GalleyError('op.mode', `op ${i}: "${op.op}" is not allowed in data mode`);
    let compiled;
    try { compiled = compileOp(state, op, tx.force); } catch (e) {
      if (e instanceof GalleyError) throw new GalleyError(e.code, `op ${i} (${op.op}): ${e.message}`);
      throw e;
    }
    const r = applyPatch(state, compiled.patch);
    state = r.result;
    patch.push(...compiled.patch);
    inverse.unshift(...r.inverse);
    for (const f of compiled.files ?? []) {
      assetChanges.push({ asset: f.asset, before: pkg.files.has(f.path) ? sha256(pkg.files.get(f.path)!) : undefined, after: sha256(f.data) });
      files.set(f.path, f.data);
    }
  });
  const next: GalleyPackage = { ...pkg, ...state, data: state.data, files, tests: pkg.tests };
  const validation = validate(next);
  const beforeKeys = new Set(before.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}|${d.target}`));
  const newErrors = validation.diagnostics.filter((d) => d.severity === 'error' && !beforeKeys.has(`${d.code}|${d.target}`)).map((d) => `${d.code}: ${d.message}`);
  if (tx.requireNoNewErrors && newErrors.length) throw new GalleyError('op.validation', `Transaction introduces errors:\n- ${newErrors.join('\n- ')}`);
  return { pkg: next, patch, inverse, baseRevision, revision: revisionOf(next), validation, newErrors, assetChanges };
}

/** Undo: apply an inverse patch produced by applyTransaction (asset bytes are restored by the caller's history). */
export function applyInverse(pkg: GalleyPackage, inverse: PatchOp[]): GalleyPackage {
  const r = applyPatch(stateOf(pkg), inverse);
  return { ...pkg, ...r.result };
}
