/**
 * Package I/O. A package has two interchangeable physical forms:
 * - a directory (the Git-friendly source form), and
 * - a `.galley` ZIP file (the transport form), whose first entry is an
 *   uncompressed `mimetype` file, as in OpenDocument and EPUB.
 * Both decode to the same in-memory GalleyPackage.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { Diagnostics, GalleyError } from '../util/diagnostics.ts';
import { sha256 } from '../util/hash.ts';
import { formatJson, parseJsonSafe } from '../util/json.ts';
import { assertSafeName, DEFAULT_ZIP_LIMITS, readZip, writeZip, type ZipLimits } from './zip.ts';
import { FORMAT_ID, PACKAGE_MIMETYPE, type GalleyPackage, type Manifest } from '../model/types.ts';

export interface LoadResult {
  pkg: GalleyPackage;
  diagnostics: Diagnostics;
}

const KNOWN_TOP = new Set(['mimetype', 'manifest.json', 'document.json', 'schema.json', 'data.json', 'tokens.json', 'README.md', 'AGENTS.md', 'LICENSE', 'LICENSE.md']);
const KNOWN_DIRS = new Set(['assets', 'fonts', 'themes', 'locales', 'tests', 'previews', 'licenses']);

export function isZipPath(path: string): boolean {
  return /\.(galley|zip)$/i.test(path);
}

export function loadPackage(path: string, limits: ZipLimits = DEFAULT_ZIP_LIMITS): LoadResult {
  const st = statSync(path);
  const files = st.isDirectory() ? readDirectory(path, limits) : readZipFiles(readFileSync(path), limits);
  return decodeFiles(files);
}

export function loadPackageFromBytes(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): LoadResult {
  return decodeFiles(readZipFiles(bytes, limits));
}

function readZipFiles(bytes: Uint8Array, limits: ZipLimits): Map<string, Uint8Array> {
  const entries = readZip(bytes, limits);
  const files = new Map<string, Uint8Array>();
  for (const e of entries) files.set(e.name, e.data);
  const mt = files.get('mimetype');
  if (mt && Buffer.from(mt).toString('utf8').trim() !== PACKAGE_MIMETYPE) {
    throw new GalleyError('package.mimetype', `Unexpected mimetype "${Buffer.from(mt).toString('utf8')}"`);
  }
  return files;
}

function readDirectory(root: string, limits: ZipLimits): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let total = 0;
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join('/');
      if (rel === '.git' || rel.startsWith('.git/')) continue;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) throw new GalleyError('package.symlink', `Symlink ${rel} rejected`);
      if (st.isDirectory()) { walk(full); continue; }
      if (!st.isFile()) continue;
      assertSafeName(rel);
      if (st.size > limits.maxEntryBytes) throw new GalleyError('zip.limit', `${rel} too large`);
      total += st.size;
      if (total > limits.maxTotalBytes) throw new GalleyError('zip.limit', 'Package exceeds the total size limit');
      if (files.size >= limits.maxEntries) throw new GalleyError('zip.limit', 'Too many files');
      files.set(rel, new Uint8Array(readFileSync(full)));
    }
  };
  walk(root);
  return files;
}

function text(files: Map<string, Uint8Array>, name: string): string | undefined {
  const b = files.get(name);
  return b ? Buffer.from(b).toString('utf8') : undefined;
}

function json<T>(files: Map<string, Uint8Array>, name: string): T | undefined {
  const t = text(files, name);
  return t === undefined ? undefined : (parseJsonSafe(t, name) as T);
}

export function decodeFiles(files: Map<string, Uint8Array>): LoadResult {
  const diagnostics = new Diagnostics();
  const manifest = json<Manifest>(files, 'manifest.json');
  if (!manifest) throw new GalleyError('package.no-manifest', 'manifest.json is missing');
  if (manifest.format !== FORMAT_ID) throw new GalleyError('package.format', `manifest.format must be "${FORMAT_ID}"`);
  const [maj] = String(manifest.formatVersion ?? '').split('.');
  if (maj !== '0') throw new GalleyError('package.version', `Unsupported formatVersion ${manifest.formatVersion}`);

  const entry = manifest.entry ?? 'document.json';
  const document = json<GalleyPackage['document']>(files, entry);
  if (!document) throw new GalleyError('package.no-document', `${entry} is missing`);

  const pkg: GalleyPackage = {
    manifest,
    document,
    schema: json(files, manifest.data?.schema ?? 'schema.json'),
    data: json(files, manifest.data?.values ?? 'data.json'),
    tokens: json(files, manifest.tokens ?? 'tokens.json'),
    themes: {},
    locales: {},
    tests: {},
    files: new Map(),
  };
  const consumed = new Set([
    'mimetype', 'manifest.json', entry,
    manifest.data?.schema ?? 'schema.json', manifest.data?.values ?? 'data.json', manifest.tokens ?? 'tokens.json',
  ]);
  for (const [name, bytes] of files) {
    let m: RegExpExecArray | null;
    if ((m = /^themes\/([A-Za-z0-9_-]+)\.json$/.exec(name))) { pkg.themes[m[1]] = json(files, name)!; continue; }
    if ((m = /^locales\/([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)\.json$/.exec(name))) { pkg.locales[m[1]] = json(files, name)!; continue; }
    if ((m = /^tests\/([A-Za-z0-9_-]+)\.test\.json$/.exec(name))) { pkg.tests[m[1]] = json(files, name)!; continue; }
    if (consumed.has(name)) continue;
    const top = name.split('/')[0];
    if (!(name.includes('/') ? KNOWN_DIRS.has(top) : KNOWN_TOP.has(name))) {
      diagnostics.warn('package.unknown-file', `Unrecognised file ${name} (kept, but not part of the format)`, { target: name });
    }
    pkg.files.set(name, bytes);
  }

  for (const [id, a] of Object.entries(manifest.assets ?? {})) {
    if (a.href && !a.path) continue;
    try { assertSafeName(a.path); } catch { diagnostics.error('asset.path-unsafe', `Asset ${id} has unsafe path`, { target: id }); continue; }
    const bytes = pkg.files.get(a.path);
    if (!bytes) { diagnostics.error('asset.missing', `Asset ${id} file ${a.path} not found`, { target: id, hint: `replace_asset ${id}` }); continue; }
    if (a.sha256 && sha256(bytes) !== a.sha256) diagnostics.error('asset.hash-mismatch', `Asset ${id}: SHA-256 does not match manifest`, { target: id, hint: 'Run `galley fmt --rehash` if the change is intended.' });
  }
  return { pkg, diagnostics };
}

/** Serialize to the canonical file map (same for directory and ZIP forms). */
export function encodeFiles(pkg: GalleyPackage): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const put = (name: string, v: unknown) => out.set(name, new TextEncoder().encode(formatJson(v)));
  put('manifest.json', pkg.manifest);
  put(pkg.manifest.entry ?? 'document.json', pkg.document);
  if (pkg.schema) put(pkg.manifest.data?.schema ?? 'schema.json', pkg.schema);
  if (pkg.data) put(pkg.manifest.data?.values ?? 'data.json', pkg.data);
  if (pkg.tokens) put(pkg.manifest.tokens ?? 'tokens.json', pkg.tokens);
  for (const [k, v] of Object.entries(pkg.themes)) put(`themes/${k}.json`, v);
  for (const [k, v] of Object.entries(pkg.locales)) put(`locales/${k}.json`, v);
  for (const [k, v] of Object.entries(pkg.tests)) put(`tests/${k}.test.json`, v);
  for (const [k, v] of pkg.files) out.set(k, v);
  return out;
}

export function packToZip(pkg: GalleyPackage): Uint8Array {
  const files = encodeFiles(pkg);
  const names = [...files.keys()].filter((n) => !n.startsWith('previews/')).sort();
  return writeZip([
    { name: 'mimetype', data: new TextEncoder().encode(PACKAGE_MIMETYPE), store: true },
    ...names.map((name) => ({ name, data: files.get(name)! })),
  ]);
}

export function savePackage(pkg: GalleyPackage, path: string): void {
  if (isZipPath(path)) { writeFileSync(path, packToZip(pkg)); return; }
  for (const [name, data] of encodeFiles(pkg)) {
    assertSafeName(name);
    const full = join(path, ...name.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, data);
  }
}
