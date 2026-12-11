/**
 * Node entry point: everything in the portable core (`./index.ts`) plus
 * filesystem package I/O. Browsers, WebViews and Workers import `galley`;
 * Node tools (CLI, MCP, tests) import `galley/node`.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { GalleyError } from './util/diagnostics.ts';
import { assertSafeName, DEFAULT_ZIP_LIMITS, type ZipLimits } from './pkg/zip.ts';
import { decodeFiles, encodeFiles, isZipPath, packToZip, readZipFiles, type LoadResult } from './pkg/io.ts';
import type { GalleyPackage } from './model/types.ts';

export * from './index.ts';

export function loadPackage(path: string, limits: ZipLimits = DEFAULT_ZIP_LIMITS): LoadResult {
  const st = statSync(path);
  const files = st.isDirectory() ? readDirectory(path, limits) : readZipFiles(readFileSync(path), limits);
  return decodeFiles(files);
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

export function savePackage(pkg: GalleyPackage, path: string): void {
  if (isZipPath(path)) { writeFileSync(path, packToZip(pkg)); return; }
  for (const [name, data] of encodeFiles(pkg)) {
    assertSafeName(name);
    const full = join(path, ...name.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, data);
  }
}
