/**
 * Regenerate fixtures/pdf-hashes.json after an intended rendering change.
 * Deflate is pure-JS pako on every platform, so one set of hashes holds for
 * Node, browsers and Workers alike, given the pinned fontkit and pako versions.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ENGINE } from '../src/node.ts';
import { sha256 } from '../src/util/hash.ts';
import { FIXTURE_CASES } from './fixture-cases.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const version = (dep: string) => JSON.parse(readFileSync(`${root}node_modules/${dep}/package.json`, 'utf8')).version;
const hashes = Object.fromEntries(Object.entries(FIXTURE_CASES).map(([k, f]) => [k, sha256(f())]));
const out = {
  $comment: 'Golden SHA-256 of exported PDFs. Platform-independent (pure-JS deflate). Regenerate with: node scripts/update-fixtures.ts',
  engine: `${ENGINE.name} ${ENGINE.version}`,
  fontkit: version('fontkit'),
  pako: version('pako'),
  hashes,
};
writeFileSync(root + 'fixtures/pdf-hashes.json', JSON.stringify(out, null, 2) + '\n');
console.log(hashes);
