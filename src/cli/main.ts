/**
 * `galley` command-line interface. Every command is a thin wrapper over the
 * SDK (src/index.ts); no logic lives here that an SDK user could not reach.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  ENGINE, applyTransaction, diffPackages, exportPdf, exportSvg, formatChanges, inspect, inspectText, isZipPath,
  layout, loadPackage, packToZip, savePackage, sceneDigest, validate, type Diagnostic, type GalleyPackage, type Op,
} from '../index.ts';
import { GalleyError } from '../util/diagnostics.ts';
import { sha256 } from '../util/hash.ts';
import { formatJson, mergePatch, parseJsonSafe } from '../util/json.ts';
import { runMcpServer } from '../mcp/server.ts';

const HELP = `galley ${ENGINE.version} — open source format and toolchain for graphical documents

Usage: galley <command> [args]

  inspect  <pkg> [--json]                  Describe a package (structure, fields, locks, assets)
  validate <pkg> [--json] [--profile P] [--locale L] [--data file.json]
  render   <pkg> --out <dir> [--locale L] [--guides] [--bleed]   SVG previews, one per page
  export   <pkg> --out <file> [--format pdf|svg] [--profile P] [--locale L] [--data file.json]
  set      <pkg> --field <path> --value <json|string> [--out <pkg>]
  apply    <pkg> <ops.json> [--mode data|design] [--force] [--base <rev>] [--out <pkg>] [--strict]
  diff     <old> <new> [--json]
  test     <pkg> [--update]                 Run tests/*.test.json (expectations + scene snapshots)
  batch    <pkg> --data <rows.json|rows.jsonl> --out <dir> [--profile P]
  pack     <dir> <out.galley>
  unpack   <file.galley> <dir>
  fmt      <pkg> [--rehash]                 Rewrite canonical JSON; --rehash updates asset sha256
  init     <dir> [--from <template>]        New package (blank, or an instance of a template)
  mcp      [--root <dir>]                   Model Context Protocol server on stdio

<pkg> is a package directory or a .galley file. Exit codes: 0 ok, 1 validation/test failure, 2 usage or fatal error.
`;

interface Args { _: string[]; flags: Record<string, string | true>; }

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2);
      if (v !== undefined) out.flags[k] = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out.flags[k] = argv[++i];
      else out.flags[k] = true;
    } else out._.push(a);
  }
  return out;
}

const BOOL_FLAGS = new Set(['json', 'guides', 'bleed', 'force', 'update', 'rehash', 'strict', 'text']);

function str(a: Args, k: string): string | undefined {
  const v = a.flags[k];
  return typeof v === 'string' ? v : undefined;
}

function load(path: string | undefined): { pkg: GalleyPackage; loadDiags: Diagnostic[] } {
  if (!path) throw new GalleyError('usage', 'Missing package path');
  if (!existsSync(path)) throw new GalleyError('usage', `No such package: ${path}`);
  const r = loadPackage(path);
  return { pkg: r.pkg, loadDiags: r.diagnostics.items };
}

function readData(path: string | undefined): Record<string, unknown> | undefined {
  return path ? (parseJsonSafe(readFileSync(path, 'utf8'), path) as Record<string, unknown>) : undefined;
}

function printDiags(diags: Diagnostic[], out: (s: string) => void): void {
  const icon = { error: 'error', warning: 'warn ', info: 'info ' };
  for (const d of diags) {
    out(`${icon[d.severity]} ${d.code}${d.kind === 'advice' ? ' (advice)' : ''}${d.page ? ` [${d.page}]` : ''}: ${d.message}${d.hint ? `\n      hint: ${d.hint}` : ''}`);
  }
}

export async function main(argv: string[], io = { out: (s: string) => console.log(s), err: (s: string) => console.error(s) }): Promise<number> {
  const a = parseArgs(argv);
  // Bare boolean flags followed by a positional are re-split (e.g. "--json pkg").
  for (const [k, v] of Object.entries(a.flags)) if (BOOL_FLAGS.has(k) && typeof v === 'string') { a._.push(v); a.flags[k] = true; }
  const [cmd, ...rest] = a._;
  try {
    switch (cmd) {
      case undefined: case 'help': case '--help': io.out(HELP); return 0;
      case 'inspect': {
        const { pkg } = load(rest[0]);
        io.out(a.flags.json ? formatJson(inspect(pkg)).trimEnd() : inspectText(pkg).trimEnd());
        return 0;
      }
      case 'validate': {
        const { pkg, loadDiags } = load(rest[0]);
        const r = validate(pkg, { profile: str(a, 'profile'), locale: str(a, 'locale'), data: readData(str(a, 'data')) });
        const diags = [...loadDiags, ...r.diagnostics];
        const errors = diags.filter((d) => d.severity === 'error').length;
        if (a.flags.json) io.out(formatJson({ ok: errors === 0, errors, warnings: diags.filter((d) => d.severity === 'warning').length, pages: r.pages, diagnostics: diags }).trimEnd());
        else {
          printDiags(diags, io.out);
          io.out(`${errors === 0 ? 'OK' : 'FAILED'}: ${errors} error(s), ${diags.filter((d) => d.severity === 'warning').length} warning(s), ${r.pages.length} page(s)`);
        }
        return errors === 0 ? 0 : 1;
      }
      case 'render': {
        const { pkg } = load(rest[0]);
        const outDir = str(a, 'out') ?? 'out';
        mkdirSync(outDir, { recursive: true });
        const r = exportSvg(pkg, { locale: str(a, 'locale'), guides: !!a.flags.guides, showBleed: !!a.flags.bleed, data: readData(str(a, 'data')) });
        for (const p of r.pages) {
          const f = join(outDir, `${p.id.replace(/~/g, '-')}.svg`);
          writeFileSync(f, p.svg);
          io.out(f);
        }
        printDiags(r.diagnostics.items.filter((d) => d.severity === 'error'), io.err);
        return 0;
      }
      case 'export': {
        const { pkg } = load(rest[0]);
        const out = str(a, 'out');
        if (!out) throw new GalleyError('usage', 'export needs --out <file>');
        const profile = str(a, 'profile');
        const format = str(a, 'format') ?? (profile ? pkg.manifest.exports?.[profile]?.format : undefined) ?? (out.endsWith('.svg') ? 'svg' : 'pdf');
        const opts = { profile, locale: str(a, 'locale'), data: readData(str(a, 'data')) };
        mkdirSync(dirname(out), { recursive: true });
        const pre = validate(pkg, opts);
        if (!pre.ok && !a.flags.force) {
          printDiags(pre.diagnostics.filter((d) => d.severity === 'error'), io.err);
          io.err(`Refusing to export: ${pre.errors} validation error(s). Fix them or pass --force.`);
          return 1;
        }
        if (format === 'pdf') {
          const r = exportPdf(pkg, opts);
          writeFileSync(out, r.bytes);
          io.out(`${out}  ${r.scene.pages.length} page(s)  sha256 ${sha256(r.bytes).slice(0, 16)}`);
        } else {
          const r = exportSvg(pkg, opts);
          if (r.pages.length === 1) writeFileSync(out, r.pages[0].svg);
          else r.pages.forEach((p, i) => writeFileSync(out.replace(/\.svg$/, `-${i + 1}.svg`), p.svg));
          io.out(`${out}  ${r.pages.length} page(s)`);
        }
        return 0;
      }
      case 'set': {
        const { pkg } = load(rest[0]);
        const field = str(a, 'field');
        const raw = a.flags.value;
        if (!field || raw === undefined) throw new GalleyError('usage', 'set needs --field <path> --value <value>');
        let value: unknown = raw === true ? true : raw;
        if (typeof raw === 'string') { try { value = JSON.parse(raw); } catch { value = raw; } }
        return commit(pkg, [{ op: 'set_field', path: field, value }], rest[0], a, io, 'data');
      }
      case 'apply': {
        const { pkg } = load(rest[0]);
        if (!rest[1]) throw new GalleyError('usage', 'apply needs an ops JSON file');
        const parsed = parseJsonSafe(readFileSync(rest[1], 'utf8'), rest[1]) as Op[] | { ops: Op[] };
        const ops = Array.isArray(parsed) ? parsed : parsed.ops;
        return commit(pkg, ops, rest[0], a, io, (str(a, 'mode') as 'data' | 'design') ?? 'design');
      }
      case 'diff': {
        const { pkg: x } = load(rest[0]);
        const { pkg: y } = load(rest[1]);
        const ch = diffPackages(x, y);
        io.out(a.flags.json ? formatJson(ch).trimEnd() : formatChanges(ch).trimEnd());
        return 0;
      }
      case 'test': return runTests(rest[0], !!a.flags.update, io);
      case 'batch': {
        const { pkg } = load(rest[0]);
        const dataPath = str(a, 'data'), outDir = str(a, 'out');
        if (!dataPath || !outDir) throw new GalleyError('usage', 'batch needs --data and --out');
        const text = readFileSync(dataPath, 'utf8');
        const rows = dataPath.endsWith('.jsonl')
          ? text.split('\n').filter((l) => l.trim()).map((l, i) => parseJsonSafe(l, `${dataPath}:${i + 1}`) as Record<string, unknown>)
          : (parseJsonSafe(text, dataPath) as Record<string, unknown>[]);
        mkdirSync(outDir, { recursive: true });
        let failed = 0;
        rows.forEach((row, i) => {
          const name = String((row as { $name?: string }).$name ?? String(i + 1).padStart(4, '0')).replace(/[^A-Za-z0-9_-]/g, '_');
          const { $name: _n, ...data } = row as Record<string, unknown>;
          const v = validate(pkg, { data, profile: str(a, 'profile') });
          if (!v.ok) { failed++; io.err(`${name}: ${v.errors} error(s)`); printDiags(v.diagnostics.filter((d) => d.severity === 'error'), io.err); return; }
          const r = exportPdf(pkg, { data, profile: str(a, 'profile') });
          writeFileSync(join(outDir, `${name}.pdf`), r.bytes);
          io.out(join(outDir, `${name}.pdf`));
        });
        return failed ? 1 : 0;
      }
      case 'pack': {
        const { pkg } = load(rest[0]);
        if (!rest[1]) throw new GalleyError('usage', 'pack needs an output path');
        writeFileSync(rest[1], packToZip(pkg));
        io.out(rest[1]);
        return 0;
      }
      case 'unpack': {
        const { pkg } = load(rest[0]);
        if (!rest[1]) throw new GalleyError('usage', 'unpack needs an output directory');
        if (existsSync(rest[1])) throw new GalleyError('usage', `${rest[1]} already exists`);
        savePackage(pkg, rest[1]);
        io.out(rest[1]);
        return 0;
      }
      case 'fmt': {
        const { pkg } = load(rest[0]);
        if (a.flags.rehash) for (const asset of Object.values(pkg.manifest.assets)) {
          const b = pkg.files.get(asset.path);
          if (b) asset.sha256 = sha256(b);
        }
        savePackage(pkg, rest[0]);
        io.out(`formatted ${rest[0]}`);
        return 0;
      }
      case 'init': return init(rest[0], str(a, 'from'), io);
      case 'mcp': await runMcpServer({ root: str(a, 'root') ?? process.cwd() }); return 0;
      default: io.err(`Unknown command "${cmd}"\n\n${HELP}`); return 2;
    }
  } catch (e) {
    if (e instanceof GalleyError) { io.err(`galley: ${e.code}: ${e.message}`); return 2; }
    throw e;
  }
}

function commit(pkg: GalleyPackage, ops: Op[], src: string, a: Args, io: { out: (s: string) => void; err: (s: string) => void }, mode: 'data' | 'design'): number {
  const r = applyTransaction(pkg, { ops, mode, force: !!a.flags.force, baseRevision: str(a, 'base'), requireNoNewErrors: !!a.flags.strict });
  const out = str(a, 'out') ?? src;
  savePackage(r.pkg, out);
  io.out(formatJson({ revision: r.revision, baseRevision: r.baseRevision, patch: r.patch, inverse: r.inverse, newErrors: r.newErrors }).trimEnd());
  return r.newErrors.length ? 1 : 0;
}

function runTests(path: string | undefined, update: boolean, io: { out: (s: string) => void; err: (s: string) => void }): number {
  const { pkg } = load(path);
  const names = Object.keys(pkg.tests).sort();
  if (!names.length) { io.out('No tests in tests/*.test.json'); return 0; }
  let failed = 0;
  for (const name of names) {
    const t = pkg.tests[name];
    const problems: string[] = [];
    const data = t.data ? (mergePatch(pkg.data ?? {}, t.data) as Record<string, unknown>) : undefined;
    const v = validate(pkg, { data, locale: t.locale });
    const codes = new Set(v.diagnostics.map((d) => d.code));
    const e = t.expect ?? { maxErrors: 0 };
    if (e.pages !== undefined && v.pages.length !== e.pages) problems.push(`expected ${e.pages} page(s), got ${v.pages.length}`);
    if (e.maxErrors !== undefined && v.errors > e.maxErrors) problems.push(`${v.errors} error(s) > ${e.maxErrors}: ${v.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code).join(', ')}`);
    if (e.maxWarnings !== undefined && v.warnings > e.maxWarnings) problems.push(`${v.warnings} warning(s) > ${e.maxWarnings}`);
    for (const c of e.present ?? []) if (!codes.has(c)) problems.push(`expected diagnostic ${c}`);
    for (const c of e.absent ?? []) if (codes.has(c)) problems.push(`unexpected diagnostic ${c}`);
    if (t.snapshot) {
      const digest = sceneDigest(layout(pkg, { data, locale: t.locale }).scene);
      const snapPath = `tests/__snapshots__/${name}.json`;
      const existing = pkg.files.get(snapPath);
      if (update || !existing) {
        if (isZipPath(path!)) problems.push('cannot write snapshots into a .galley file; unpack first');
        else { mkdirSync(join(path!, 'tests', '__snapshots__'), { recursive: true }); writeFileSync(join(path!, snapPath), formatJson({ engine: ENGINE, ...digest })); }
      } else {
        const want = JSON.parse(Buffer.from(existing).toString('utf8')) as ReturnType<typeof sceneDigest>;
        for (const p of digest.pages) {
          const w = want.pages.find((x) => x.id === p.id);
          if (!w) problems.push(`snapshot: new page ${p.id}`);
          else if (w.digest !== p.digest) problems.push(`snapshot: page ${p.id} changed (${w.digest} -> ${p.digest}); review with \`galley render\`, then --update`);
        }
        for (const w of want.pages) if (!digest.pages.some((p) => p.id === w.id)) problems.push(`snapshot: page ${w.id} disappeared`);
      }
    }
    if (problems.length) { failed++; io.out(`FAIL ${name}${t.description ? ` — ${t.description}` : ''}`); problems.forEach((p) => io.out(`  - ${p}`)); }
    else io.out(`ok   ${name}${t.description ? ` — ${t.description}` : ''}`);
  }
  io.out(`${names.length - failed}/${names.length} passed`);
  return failed ? 1 : 0;
}

function init(dir: string | undefined, from: string | undefined, io: { out: (s: string) => void }): number {
  if (!dir) throw new GalleyError('usage', 'init needs a directory');
  if (existsSync(dir)) throw new GalleyError('usage', `${dir} already exists`);
  if (from) {
    const { pkg } = load(from);
    const t = pkg.manifest;
    pkg.manifest = { ...t, kind: 'document', id: `${t.id}.instance.${basename(dir)}`, version: '0.1.0', template: { id: t.id, version: t.version } };
    pkg.tests = {};
    for (const k of [...pkg.files.keys()]) if (k.startsWith('tests/')) pkg.files.delete(k);
    savePackage(pkg, dir);
    io.out(`Created ${dir} from template ${t.id}@${t.version}. Edit data.json or use \`galley set\`.`);
    return 0;
  }
  const pkg: GalleyPackage = {
    manifest: { format: 'galley', formatVersion: '0.1', id: `org.example.${basename(dir).replace(/[^A-Za-z0-9]/g, '')}`, version: '0.1.0', kind: 'template', title: basename(dir), lang: 'en', assets: {}, exports: { pdf: { format: 'pdf', intent: 'screen' } } },
    document: { units: 'mm', fonts: {}, styles: {}, pages: [{ id: 'page-1', size: { preset: 'A4' }, children: [] }] },
    schema: { type: 'object', properties: {} }, data: {}, themes: {}, locales: {}, tests: {}, files: new Map(),
  };
  savePackage(pkg, dir);
  io.out(`Created ${dir}. Add fonts to fonts/ and declare them in document.fonts before adding text.`);
  return 0;
}
