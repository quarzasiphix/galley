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
const out = {
  $comment: 'Golden SHA-256 of exported PDFs. Regenerate with: node scripts/update-fixtures.ts',
  environment: { engine: 'galley-ref 0.1.0', fontkit: fontkitVersion, zlib: process.versions.zlib, nodeMajor: process.versions.node.split('.')[0] },
  hashes,
};
writeFileSync(root + 'fixtures/pdf-hashes.json', JSON.stringify(out, null, 2) + '\n');
console.log(out);
