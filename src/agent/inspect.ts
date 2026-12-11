/**
 * Agent-oriented package summary. This (not a hand-written AGENTS.md inside
 * an untrusted package) is the authoritative description an agent should
 * read: it is derived from the model, so it cannot drift or carry injected
 * instructions. Package README/AGENTS.md text is surfaced as quoted data only.
 */
import { listFields } from '../schema/jsonschema.ts';
import { walkDocument } from '../schema/document.ts';
import { resolvePageSize } from '../layout/layout.ts';
import type { GalleyPackage, Lock, Node } from '../model/types.ts';
import { expressionsIn, pathsIn } from '../expr/expr.ts';
import { PT_PER } from '../util/units.ts';
import { fromUtf8 } from '../util/bytes.ts';
import { revisionOf } from '../ops/ops.ts';

export interface InspectSummary {
  format: string;
  id: string;
  version: string;
  kind: string;
  profile?: string;
  title: string;
  lang: string;
  locales: string[];
  themes: string[];
  revision: string;
  pages: { id: string; name?: string; widthMm: number; heightMm: number; bleedMm: number; paginated: boolean }[];
  fields: (ReturnType<typeof listFields>[number] & { value?: unknown; usedBy: string[] })[];
  nodes: { id: string; type: string; name?: string; role?: string; page?: string; binds: string[]; locks: Lock[]; text?: string }[];
  components: string[];
  tokens: string[];
  assets: { id: string; path: string; type: string; license?: string }[];
  exports: Record<string, unknown>;
  editing: { dataMode: string[]; designMode: string[]; notes: string[] };
  packageNotes?: { file: string; untrusted: true; excerpt: string };
}

function get(data: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), data);
}

export function inspect(pkg: GalleyPackage): InspectSummary {
  const doc = pkg.document;
  const units = doc.units;
  const binds = new Map<string, string[]>();
  const nodes: InspectSummary['nodes'] = [];
  const pageOf = (path: string) => { const m = /^\/pages\/(\d+)/.exec(path); return m ? doc.pages[Number(m[1])]?.id : undefined; };
  walkDocument(doc, ({ node, path, inComponent }) => {
    const id = inComponent ? `${inComponent}/${node.id}` : node.id;
    const found = new Set<string>();
    const scan = (v: unknown) => {
      if (typeof v === 'string') for (const e of expressionsIn(v)) { try { pathsIn(e).forEach((p) => found.add(p)); } catch { /* reported by validate */ } }
      else if (Array.isArray(v)) v.forEach(scan);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'children') scan(x);
    };
    scan(node);
    const b = [...found].filter((p) => !p.startsWith('$'));
    for (const p of b) binds.set(p, [...(binds.get(p) ?? []), id]);
    const n = node as Node;
    nodes.push({
      id, type: node.type, name: node.name, role: (n as { role?: string }).role, page: pageOf(path), binds: b,
      locks: n.lock === true ? ['move', 'resize', 'content', 'style', 'delete'] : (n.lock ?? []),
      text: node.type === 'text' ? String((node as { content: string }).content).slice(0, 120) : undefined,
    });
  });
  const fields = listFields(pkg.schema).map((f) => ({
    ...f, value: get(pkg.data, f.path),
    usedBy: [...binds.entries()].filter(([p]) => p === f.path || p.startsWith(f.path + '.') || f.path.startsWith(p + '.')).flatMap(([, ids]) => ids),
  }));
  const tokenNames: string[] = [];
  const walkTokens = (o: unknown, p: string) => {
    if (!o || typeof o !== 'object') return;
    if ('$value' in (o as object)) { tokenNames.push(p); return; }
    for (const [k, v] of Object.entries(o)) if (!k.startsWith('$')) walkTokens(v, p ? `${p}.${k}` : k);
  };
  walkTokens(pkg.tokens, '');
  const notesFile = ['AGENTS.md', 'README.md'].find((f) => pkg.files.has(f));
  return {
    format: `${pkg.manifest.format}/${pkg.manifest.formatVersion}`,
    id: pkg.manifest.id, version: pkg.manifest.version, kind: pkg.manifest.kind, profile: pkg.manifest.profile,
    title: pkg.manifest.title, lang: pkg.manifest.lang,
    locales: Object.keys(pkg.locales), themes: Object.keys(pkg.themes), revision: revisionOf(pkg),
    pages: doc.pages.map((p) => {
      const s = resolvePageSize(p, units);
      const mm = (v: number) => Math.round((v / PT_PER.mm) * 10) / 10;
      const bleed = typeof p.bleed === 'number' ? p.bleed * PT_PER[units] : 0;
      return { id: p.id, name: p.name, widthMm: mm(s.width), heightMm: mm(s.height), bleedMm: mm(bleed), paginated: !!p.flow };
    }),
    fields,
    nodes,
    components: Object.keys(doc.components ?? {}),
    tokens: tokenNames,
    assets: Object.entries(pkg.manifest.assets ?? {}).map(([id, a]) => ({ id, path: a.path, type: a.type, license: a.license?.spdx })),
    exports: pkg.manifest.exports ?? {},
    editing: {
      dataMode: ['set_field', 'set_locale_string'],
      designMode: ['set_text', 'set_style', 'move', 'resize', 'set_token', 'replace_asset', 'add_asset', 'add_node', 'delete_node', 'duplicate_page', 'add_page', 'set_page_size', 'apply_theme', 'set_language', 'set_lock', 'patch'],
      notes: [
        pkg.manifest.kind === 'template' ? 'This is a template: fill it by changing data fields (data mode); change design only when asked.' : 'This is a document instance.',
        'Nodes are addressed by stable id. Locked nodes reject matching operations unless force is set.',
        'After editing, run validate; fix every error-severity diagnostic before exporting.',
      ],
    },
    packageNotes: notesFile ? { file: notesFile, untrusted: true, excerpt: fromUtf8(pkg.files.get(notesFile)!).slice(0, 1500) } : undefined,
  };
}

export function inspectText(pkg: GalleyPackage): string {
  const s = inspect(pkg);
  const lines = [
    `${s.title}  [${s.kind}${s.profile ? `, ${s.profile}` : ''}]  ${s.id}@${s.version}  ${s.format}  rev ${s.revision}`,
    `lang ${s.lang}; locales: ${s.locales.join(', ') || '-'}; themes: ${s.themes.join(', ') || '-'}`,
    'Pages:', ...s.pages.map((p) => `  ${p.id}: ${p.widthMm} x ${p.heightMm} mm, bleed ${p.bleedMm} mm${p.paginated ? ', paginated flow' : ''}`),
    'Fields:', ...s.fields.map((f) => `  ${f.path} (${f.type}${f.required ? ', required' : ''}) = ${JSON.stringify(f.value)?.slice(0, 60) ?? 'unset'}`),
    'Nodes:', ...s.nodes.map((n) => `  ${n.id} ${n.type}${n.role ? ` role=${n.role}` : ''}${n.locks.length ? ` locked[${n.locks.join(',')}]` : ''}${n.binds.length ? ` <- ${n.binds.join(', ')}` : ''}`),
    'Assets:', ...s.assets.map((a) => `  ${a.id}: ${a.path} (${a.type}${a.license ? `, ${a.license}` : ''})`),
  ];
  return lines.join('\n') + '\n';
}
