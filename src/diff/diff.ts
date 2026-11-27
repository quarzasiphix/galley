/**
 * Semantic diff between two package states, keyed by stable ids and field
 * paths rather than lines. Designed for code review of documents and for
 * Git textconv (`galley diff`).
 */
import type { GalleyPackage } from '../model/types.ts';
import { walkDocument } from '../schema/document.ts';
import { sha256 } from '../util/hash.ts';

export interface Change {
  area: 'manifest' | 'data' | 'tokens' | 'locales' | 'themes' | 'node' | 'page' | 'asset' | 'schema' | 'style' | 'component';
  target: string;
  change: 'added' | 'removed' | 'modified' | 'moved';
  before?: unknown;
  after?: unknown;
}

function leaves(v: unknown, prefix = '', out = new Map<string, unknown>()): Map<string, unknown> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const entries = Object.entries(v);
    if (!entries.length && prefix) out.set(prefix, {});
    for (const [k, x] of entries) leaves(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (Array.isArray(v) && v.some((x) => x && typeof x === 'object')) {
    v.forEach((x, i) => leaves(x, `${prefix}[${i}]`, out));
    if (!v.length) out.set(prefix, []);
  } else out.set(prefix, v);
  return out;
}

function diffMaps(area: Change['area'], a: Map<string, unknown>, b: Map<string, unknown>, out: Change[]): void {
  for (const [k, v] of a) {
    if (!b.has(k)) out.push({ area, target: k, change: 'removed', before: v });
    else if (JSON.stringify(v) !== JSON.stringify(b.get(k))) out.push({ area, target: k, change: 'modified', before: v, after: b.get(k) });
  }
  for (const [k, v] of b) if (!a.has(k)) out.push({ area, target: k, change: 'added', after: v });
}

function nodeIndex(pkg: GalleyPackage) {
  const m = new Map<string, { parent: string; props: Record<string, unknown> }>();
  walkDocument(pkg.document, ({ node, path, inComponent }) => {
    const { children: _c, ...props } = node as unknown as Record<string, unknown>;
    const key = inComponent ? `${inComponent}/${node.id}` : node.id;
    m.set(key, { parent: path.replace(/\/\d+$/, ''), props });
  });
  return m;
}

export function diffPackages(a: GalleyPackage, b: GalleyPackage): Change[] {
  const out: Change[] = [];
  const { assets: aa, ...am } = a.manifest;
  const { assets: ba, ...bm } = b.manifest;
  diffMaps('manifest', leaves(am), leaves(bm), out);
  diffMaps('data', leaves(a.data ?? {}), leaves(b.data ?? {}), out);
  diffMaps('tokens', leaves(a.tokens ?? {}), leaves(b.tokens ?? {}), out);
  diffMaps('locales', leaves(a.locales), leaves(b.locales), out);
  diffMaps('themes', leaves(a.themes), leaves(b.themes), out);
  diffMaps('schema', leaves(a.schema ?? {}), leaves(b.schema ?? {}), out);
  diffMaps('style', leaves(a.document.styles ?? {}), leaves(b.document.styles ?? {}), out);

  const pa = new Map(a.document.pages.map((p, i) => [p.id, { i, size: p.size, bleed: p.bleed }]));
  const pb = new Map(b.document.pages.map((p, i) => [p.id, { i, size: p.size, bleed: p.bleed }]));
  for (const [id, p] of pa) {
    const q = pb.get(id);
    if (!q) out.push({ area: 'page', target: id, change: 'removed' });
    else {
      if (JSON.stringify(p.size) !== JSON.stringify(q.size) || p.bleed !== q.bleed) out.push({ area: 'page', target: id, change: 'modified', before: { size: p.size, bleed: p.bleed }, after: { size: q.size, bleed: q.bleed } });
      if (p.i !== q.i) out.push({ area: 'page', target: id, change: 'moved', before: p.i, after: q.i });
    }
  }
  for (const id of pb.keys()) if (!pa.has(id)) out.push({ area: 'page', target: id, change: 'added' });

  const na = nodeIndex(a), nb = nodeIndex(b);
  for (const [id, n] of na) {
    const m = nb.get(id);
    if (!m) { out.push({ area: 'node', target: id, change: 'removed', before: n.props.type }); continue; }
    if (n.parent !== m.parent) out.push({ area: 'node', target: id, change: 'moved', before: n.parent, after: m.parent });
    const keys = new Set([...Object.keys(n.props), ...Object.keys(m.props)]);
    for (const k of keys) {
      if (JSON.stringify(n.props[k]) !== JSON.stringify(m.props[k])) out.push({ area: 'node', target: `${id}.${k}`, change: n.props[k] === undefined ? 'added' : m.props[k] === undefined ? 'removed' : 'modified', before: n.props[k], after: m.props[k] });
    }
  }
  for (const [id, m] of nb) if (!na.has(id)) out.push({ area: 'node', target: id, change: 'added', after: m.props.type });

  const hash = (p: GalleyPackage, id: string) => {
    const e = p.manifest.assets[id];
    const bytes = e && p.files.get(e.path);
    return bytes ? sha256(bytes) : e?.sha256;
  };
  for (const id of new Set([...Object.keys(aa ?? {}), ...Object.keys(ba ?? {})])) {
    const x = aa?.[id], y = ba?.[id];
    if (!y) out.push({ area: 'asset', target: id, change: 'removed' });
    else if (!x) out.push({ area: 'asset', target: id, change: 'added', after: y.path });
    else {
      const hx = hash(a, id), hy = hash(b, id);
      if (hx !== hy) out.push({ area: 'asset', target: id, change: 'modified', before: hx?.slice(0, 12), after: hy?.slice(0, 12) });
      const { sha256: _1, ...rx } = x; const { sha256: _2, ...ry } = y;
      if (JSON.stringify(rx) !== JSON.stringify(ry)) out.push({ area: 'asset', target: `${id}.meta`, change: 'modified', before: rx, after: ry });
    }
  }
  return out;
}

export function formatChanges(changes: Change[]): string {
  if (!changes.length) return 'No semantic changes.\n';
  const show = (v: unknown) => {
    const s = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v);
    return s && s.length > 80 ? s.slice(0, 77) + '...' : s;
  };
  const sign = { added: '+', removed: '-', modified: '~', moved: '>' };
  return changes.map((c) => {
    const detail = c.change === 'modified' || c.change === 'moved' ? `: ${show(c.before)} -> ${show(c.after)}` : c.change === 'added' && c.after !== undefined ? `: ${show(c.after)}` : '';
    return `${sign[c.change]} ${c.area} ${c.target}${detail}`;
  }).join('\n') + '\n';
}
