/**
 * Structural validation of document.json and manifest.json. Hand-written (not
 * a generic schema engine) so error messages name stable node ids, which is
 * what both humans and agents need to act on them.
 */
import { expressionsIn, parse, pathsIn } from '../expr/expr.ts';
import type { DocumentModel, FlowBlock, GalleyPackage, Node } from '../model/types.ts';
import { Diagnostics } from '../util/diagnostics.ts';
import { PAGE_PRESETS } from '../util/units.ts';
import { checkSchemaSubset, schemaAt, validateData } from './jsonschema.ts';

export const ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

const NODE_REQUIRED: Record<string, string[]> = {
  group: ['children'], rect: ['x', 'y', 'width', 'height'], ellipse: ['x', 'y', 'width', 'height'],
  line: ['x1', 'y1', 'x2', 'y2', 'stroke'], path: ['x', 'y', 'width', 'height', 'd', 'viewBox'],
  text: ['x', 'y', 'width', 'height', 'content'], image: ['x', 'y', 'width', 'height', 'asset'], instance: ['component', 'x', 'y'],
};
const FLOW_REQUIRED: Record<string, string[]> = {
  text: ['content'], table: ['rows', 'columns'], box: ['height', 'children'], spacer: ['height'], 'page-break': [],
};

export interface Visit {
  node: Node | FlowBlock;
  path: string; // JSON pointer within document.json
  scopeVars: string[];
  inComponent?: string;
}

/** Walk every node and flow block with its JSON pointer. */
export function walkDocument(doc: DocumentModel, fn: (v: Visit) => void): void {
  const nodes = (list: Node[], path: string, vars: string[], comp?: string) => {
    (list ?? []).forEach((n, i) => {
      const p = `${path}/${i}`;
      fn({ node: n, path: p, scopeVars: vars, inComponent: comp });
      if (n.type === 'group') nodes(n.children, `${p}/children`, vars, comp);
    });
  };
  for (const [cid, c] of Object.entries(doc.components ?? {})) nodes(c.children, `/components/${cid}/children`, ['$params'], cid);
  (doc.pages ?? []).forEach((pg, pi) => {
    nodes(pg.children, `/pages/${pi}/children`, ['$page']);
    (pg.flow?.content ?? []).forEach((b, bi) => {
      const p = `/pages/${pi}/flow/content/${bi}`;
      fn({ node: b, path: p, scopeVars: b.type === 'table' ? [b.as ?? 'row', '$index', '$number'] : [] });
      if (b.type === 'box') nodes(b.children, `${p}/children`, []);
    });
  });
}

/** Find a node by stable id. Component children are addressed as "componentId/childId". */
export function findNode(doc: DocumentModel, id: string): Visit | undefined {
  let found: Visit | undefined;
  walkDocument(doc, (v) => {
    if (found) return;
    const key = v.inComponent ? `${v.inComponent}/${v.node.id}` : v.node.id;
    if (key === id) found = v;
  });
  return found;
}

export function validateStructure(pkg: GalleyPackage): Diagnostics {
  const d = new Diagnostics();
  const m = pkg.manifest;
  const doc = pkg.document;
  for (const k of ['id', 'version', 'kind', 'title', 'lang'] as const) if (!m[k]) d.error('manifest.required', `manifest.${k} is required`, { target: `manifest.${k}` });
  if (m.kind && !['template', 'document'].includes(m.kind)) d.error('manifest.kind', 'manifest.kind must be "template" or "document"');
  if (m.version && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(m.version)) d.error('manifest.version', `manifest.version "${m.version}" is not semver`);
  if (!['mm', 'pt', 'in', 'px', 'cm'].includes(doc.units)) d.error('document.units', `document.units must be mm, pt, in, px or cm`);
  if (!Array.isArray(doc.pages) || !doc.pages.length) d.error('document.no-pages', 'document.pages must contain at least one page');

  const ids = new Map<string, string>();
  const pageIds = new Set<string>();
  for (const pg of doc.pages ?? []) {
    if (!ID_RE.test(pg.id ?? '')) d.error('id.invalid', `Page id "${pg.id}" is invalid`, { target: pg.id });
    if (pageIds.has(pg.id)) d.error('id.duplicate', `Duplicate page id "${pg.id}"`, { target: pg.id });
    pageIds.add(pg.id);
    const s = pg.size ?? {};
    if (s.preset && !PAGE_PRESETS[s.preset]) d.error('page.preset', `Page ${pg.id}: unknown preset "${s.preset}"`, { target: pg.id });
    if (!s.preset && (s.width === undefined || s.height === undefined)) d.error('page.size', `Page ${pg.id}: size needs a preset or width and height`, { target: pg.id });
  }

  walkDocument(doc, ({ node, path, inComponent }) => {
    const key = inComponent ? `${inComponent}/${node.id}` : node.id;
    if (!ID_RE.test(node.id ?? '')) d.error('id.invalid', `Invalid id "${node.id}" at ${path} (must match ${ID_RE})`, { target: path });
    else if (ids.has(key)) d.error('id.duplicate', `Duplicate id "${key}" at ${path} and ${ids.get(key)}`, { target: key });
    else ids.set(key, path);
    const isFlow = path.includes('/flow/content/') && !/\/children\/\d+$/.test(path);
    const req = (isFlow ? FLOW_REQUIRED : NODE_REQUIRED)[node.type];
    if (!req) { d.error('node.unknown-type', `${key}: unknown ${isFlow ? 'flow block' : 'node'} type "${node.type}"`, { target: key }); return; }
    for (const r of req) if ((node as unknown as Record<string, unknown>)[r] === undefined) d.error('node.required', `${key}: "${r}" is required for ${node.type}`, { target: key });
    if (node.type === 'instance' && !doc.components?.[(node as { component: string }).component]) d.error('component.missing', `${key}: unknown component "${(node as { component: string }).component}"`, { target: key });
    const style = (node as { style?: unknown }).style;
    if (typeof style === 'string' && !doc.styles?.[style]) d.error('style.missing', `${key}: unknown text style "${style}"`, { target: key });
    if (node.type === 'table') {
      for (const k of ['rule', 'frame', 'columnRule'] as const) {
        const st = (node as unknown as Record<string, unknown>)[k];
        if (st !== undefined && (typeof st !== 'object' || st === null || Array.isArray(st) || (st as { color?: unknown }).color === undefined)) {
          d.error('table.stroke-invalid', `${key}: "${k}" must be a stroke object with a color`, { target: key });
        }
      }
    }
    if (node.type === 'image') {
      const a = (node as { asset: string }).asset;
      if (!a.includes('{{') && !m.assets?.[a]) d.error('asset.missing', `${key}: asset "${a}" is not declared`, { target: key });
    }
  });

  for (const [family, faces] of Object.entries(doc.fonts ?? {})) {
    for (const f of faces) {
      const a = m.assets?.[f.asset];
      if (!a) d.error('font.missing', `Font family "${family}" refers to undeclared asset "${f.asset}"`, { target: family });
      else if (!/^font\/|application\/(x-)?font/.test(a.type)) d.warn('font.type', `Asset ${f.asset} used as a font has type ${a.type}`, { target: f.asset });
    }
  }
  for (const [id, a] of Object.entries(m.assets ?? {})) {
    if (!ID_RE.test(id)) d.error('id.invalid', `Asset id "${id}" is invalid`, { target: id });
    if (a.href) d.error('asset.linked', `Asset ${id} is linked (href); the reference renderer only renders embedded assets`, { target: id, hint: 'Embed the file in assets/ and add its sha256.' });
    if (!a.sha256) d.warn('asset.no-hash', `Asset ${id} has no sha256; integrity cannot be verified`, { target: id, hint: 'Run `galley fmt --rehash`.' });
    if (!a.license) d.add({ code: 'asset.license-missing', severity: 'warning', kind: 'defect', message: `Asset ${id} has no license metadata`, target: id });
  }
  return d;
}

export function validateDataAndBindings(pkg: GalleyPackage, data: Record<string, unknown>): Diagnostics {
  const d = new Diagnostics();
  if (pkg.schema) {
    for (const i of checkSchemaSubset(pkg.schema)) d.error('schema.unsupported', `schema.json ${i.path}: ${i.message}`, { target: i.path });
    for (const i of validateData(pkg.schema, data)) {
      d.error('data.invalid', `data${i.path.replace(/\//g, '.')}: ${i.message}`, { target: i.path.slice(1).replace(/\//g, '.'), hint: 'Use set_field with a value that satisfies schema.json.' });
    }
  } else if (pkg.data && Object.keys(pkg.data).length) {
    d.warn('schema.missing', 'data.json exists but schema.json does not; fields are untyped');
  }
  for (const k of Object.keys(data)) if (k.startsWith('$')) d.error('data.reserved', `Data key "${k}" is reserved (keys starting with $)`, { target: k });

  // Static binding analysis: every data path an expression reads must exist in the schema.
  walkDocument(pkg.document, ({ node, inComponent, scopeVars }) => {
    const key = inComponent ? `${inComponent}/${node.id}` : node.id;
    const strings: string[] = [];
    collectStrings(node, strings);
    for (const s of strings) {
      const exprs = expressionsIn(s);
      if (s.split('{{').length - 1 !== exprs.length) d.error('expr.syntax', `${key}: unterminated "{{" in ${JSON.stringify(s.slice(0, 60))}`, { target: key });
      for (const e of exprs) checkExpr(e, key, scopeVars);
    }
  });
  return d;

  function checkExpr(e: string, key: string, scopeVars: string[]) {
    try { parse(e); } catch (err) { d.error('expr.syntax', `${key}: ${(err as Error).message} in {{${e}}}`, { target: key }); return; }
    for (const p of pathsIn(e)) {
      const root = p.split('.')[0];
      if (root.startsWith('$') || scopeVars.includes(root)) continue;
      if (pkg.schema && !schemaAt(pkg.schema, p)) d.error('binding.unknown-field', `${key}: binds to "${p}", which schema.json does not define`, { target: key, detail: { path: p } });
    }
  }
}

function collectStrings(v: unknown, out: string[]): void {
  if (typeof v === 'string') { if (v.includes('{{')) out.push(v); return; }
  if (Array.isArray(v)) { v.forEach((x) => collectStrings(x, out)); return; }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) if (k !== 'children') collectStrings(x, out);
  }
}
