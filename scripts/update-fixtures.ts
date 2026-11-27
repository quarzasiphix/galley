/**
 * Regenerate fixtures/pdf-hashes.json after an intended rendering change.
 * The environment block records what the hashes were produced with; outputs
 * are only guaranteed identical under the same pinned environment.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { exportPdf, loadPackage } from '../src/index.ts';
import { sha256 } from '../src/util/hash.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (p: string) => loadPackage(root + p).pkg;
const fontkitVersion = JSON.parse(readFileSync(root + 'node_modules/fontkit/package.json', 'utf8')).version;
const hashes = {
  'funeral-announcement:print': sha256(exportPdf(load('examples/funeral-announcement'), { profile: 'print' }).bytes),
  'invoice:pdf': sha256(exportPdf(load('examples/invoice'), { profile: 'pdf' }).bytes),
  'invoice:pdf-pl': sha256(exportPdf(load('examples/invoice'), { profile: 'pdf-pl' }).bytes),
};
const path = root + 'fixtures/pdf-hashes.json';
let out: { byZlib: Record<string, unknown>; fontkit: string; [k: string]: unknown };
try { out = JSON.parse(readFileSync(path, 'utf8')); } catch { out = { byZlib: {}, fontkit: fontkitVersion }; }
if (out.fontkit !== fontkitVersion) out.byZlib = {}; // a new fontkit invalidates every entry
out = {
  $comment: 'Golden SHA-256 of exported PDFs, keyed by the zlib build (Flate output differs between zlib builds; layout and content do not). Regenerate the entry for the current environment with: node scripts/update-fixtures.ts',
  engine: 'galley-ref 0.1.0',
  fontkit: fontkitVersion,
  byZlib: { ...out.byZlib, [process.versions.zlib]: hashes },
};
writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
console.log(process.versions.zlib, hashes);
