import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportPdf, exportSvg, sceneDigest, layout } from '../src/index.ts';
import { FUNERAL, INVOICE, ROOT, load } from './helpers.ts';
import { sha256 } from '../src/util/hash.ts';

const has = (cmd: string) => { try { execFileSync('sh', ['-c', `command -v ${cmd}`]); return true; } catch { return false; } };

test('PDF export is deterministic and structurally sound', () => {
  const pkg = load(FUNERAL);
  const a = exportPdf(pkg, { profile: 'print' }).bytes;
  const b = exportPdf(load(FUNERAL), { profile: 'print' }).bytes;
  assert.deepEqual(a, b);
  const s = Buffer.from(a).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.7'));
  assert.match(s, /\/TrimBox \[/);
  assert.match(s, /\/BleedBox \[/);
  assert.match(s, /\/CIDFontType2/);
  assert.match(s, /\/ToUnicode/);
  assert.doesNotMatch(s, /CreationDate/);
  // xref offsets point at object headers.
  const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
  assert.equal(s.slice(startxref, startxref + 4), 'xref');
  const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.equal(s.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
});

const fx = JSON.parse(readFileSync(join(ROOT, 'fixtures/pdf-hashes.json'), 'utf8'));
const fontkitVersion = JSON.parse(readFileSync(join(ROOT, 'node_modules/fontkit/package.json'), 'utf8')).version;
const expected = fx.fontkit === fontkitVersion ? fx.byZlib[process.versions.zlib] : undefined;
// CI sets GALLEY_REQUIRE_FIXTURE=1 so a missing entry fails instead of silently skipping.
const skipHashes = !expected && !process.env.GALLEY_REQUIRE_FIXTURE && `no fixture for zlib ${process.versions.zlib} / fontkit ${fontkitVersion}`;

// Byte-identical output is promised only under the pinned environment (RENDERING_STRATEGY.md).
test('PDF matches the golden fixture hashes (reproducible build)', { skip: skipHashes }, () => {
  assert.ok(expected, `no golden hashes for zlib ${process.versions.zlib} / fontkit ${fontkitVersion}; run node scripts/update-fixtures.ts`);
  const got = {
    'funeral-announcement:print': exportPdf(load(FUNERAL), { profile: 'print' }).bytes,
    'invoice:pdf': exportPdf(load(INVOICE), { profile: 'pdf' }).bytes,
    'invoice:pdf-pl': exportPdf(load(INVOICE), { profile: 'pdf-pl' }).bytes,
  };
  for (const [k, bytes] of Object.entries(got)) {
    assert.equal(sha256(bytes), expected[k], `${k}: output changed under zlib ${process.versions.zlib}. If intended, run: node scripts/update-fixtures.ts`);
  }
});

test('SVG preview embeds glyph outlines and semantic node ids', () => {
  const r = exportSvg(load(FUNERAL));
  const svg = r.pages[0].svg;
  assert.match(svg, /data-node="name"/);
  assert.match(svg, /aria-label="Jan Przykładowy"/);
  assert.match(svg, /<use href="#g-font-serif-bold-/);
  assert.doesNotMatch(svg, /<text/);
});

test('scene digest is stable and changes when content changes', () => {
  const a = sceneDigest(layout(load(FUNERAL)).scene);
  const b = sceneDigest(layout(load(FUNERAL)).scene);
  assert.equal(a.digest, b.digest);
  const c = sceneDigest(layout(load(FUNERAL), { data: { family: 'Rodzina' } }).scene);
  assert.notEqual(a.digest, c.digest);
});

test('independent check: poppler extracts the Polish text from our PDF', { skip: !(has('pdftotext') && has('pdfinfo')) && 'poppler (pdftotext + pdfinfo) not installed' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'galley-pdf-'));
  const f = join(dir, 'a.pdf');
  writeFileSync(f, exportPdf(load(FUNERAL), { profile: 'print' }).bytes);
  const text = execFileSync('pdftotext', ['-enc', 'UTF-8', f, '-']).toString('utf8');
  assert.match(text, /Jan Przykładowy/);
  assert.match(text, /Z głębokim żalem/);
  const info = execFileSync('pdfinfo', ['-box', f]).toString();
  assert.match(info, /TrimBox:\s+26\.50\s+26\.50\s+621\.78\s+446\.03/);
});
