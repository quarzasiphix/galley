import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTransaction, layout, validate } from '../src/index.ts';
import { FUNERAL, INVOICE, load } from './helpers.ts';

const codes = (r: { diagnostics: { code: string }[] }) => r.diagnostics.map((d) => d.code);

test('missing glyphs are errors, not tofu', () => {
  const r = validate(load(FUNERAL), { data: { family: 'Rodzina 漢字' } });
  assert.ok(codes(r).includes('font.missing-glyph'));
});

test('Polish one-letter words never end a line', () => {
  const lr = layout(load(FUNERAL));
  const texts = lr.scene.pages[0].items.filter((i: any) => i.kind === 'text').map((i: any) => i.text as string);
  for (const t of texts) for (const line of t.split('\n')) assert.doesNotMatch(line, /(^|\s)[aiouwzAIOUWZ]$/, line);
});

test('invoice flow: header repeats, rows never split, page numbers resolve', () => {
  const lr = layout(load(INVOICE));
  assert.equal(lr.scene.pages.length, 2);
  for (const p of lr.scene.pages) {
    const header = p.items.filter((i: any) => i.kind === 'text' && i.node.startsWith('lines/header/'));
    assert.equal(header.length, 7, `table header on ${p.id}`);
  }
  const folio = lr.scene.pages[1].items.find((i: any) => i.node === 'folio') as any;
  assert.equal(folio.text, 'Page 2 / 2');
  const rows = new Set(lr.scene.pages.flatMap((p) => p.items.map((i: any) => i.node.match(/^lines\/(\d+)\//)?.[1]).filter(Boolean)));
  assert.equal(rows.size, 42);
});

test('a longer invoice grows pages; totals block is kept together', () => {
  const pkg = load(INVOICE);
  const items = (pkg.data as any).items;
  const r = applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'items', value: [...items, ...items, ...items] }] });
  const lr = layout(r.pkg);
  assert.equal(lr.scene.pages.length, 5);
  const withTotals = lr.scene.pages.filter((p) => p.items.some((i: any) => i.node === 'gross-label' || i.node === 'net-label'));
  assert.equal(withTotals.length, 1);
  assert.equal(lr.diagnostics.errors.length, 0);
});

test('print checks: bleed, low-res images, off-trim content, unsupported conformance', () => {
  const pkg = load(FUNERAL);
  const r = applyTransaction(pkg, { force: true, ops: [
    { op: 'add_node', parent: 'front', index: 0, node: { id: 'band', type: 'rect', x: 0, y: 0, width: 210, height: 10, fill: '#000000' } },
    { op: 'resize', node: 'photo', width: 120, height: 140 },
    { op: 'move', node: 'family', x: 150, y: 108 },
  ] });
  const v = validate(r.pkg, { profile: 'print' });
  assert.ok(codes(v).includes('print.bleed-missing'));
  assert.ok(codes(v).includes('image.low-resolution'));
  assert.ok(codes(v).includes('element.clipped'));
  r.pkg.manifest.exports!.print.conformance = 'pdf-x-4';
  assert.ok(codes(validate(r.pkg, { profile: 'print' })).includes('export.conformance-unsupported'));
});

test('broken bindings are caught statically', () => {
  const pkg = load(FUNERAL);
  const r = applyTransaction(pkg, { force: true, ops: [{ op: 'set_text', node: 'family', content: '{{ familly }}' }] });
  assert.ok(codes(validate(r.pkg)).includes('binding.unknown-field'));
  const s = applyTransaction(pkg, { force: true, ops: [{ op: 'set_text', node: 'family', content: '{{ family | ' }] });
  assert.ok(codes(validate(s.pkg)).includes('expr.syntax'));
});

test('subjective advice is labelled as advice', () => {
  const pkg = load(FUNERAL);
  const r = applyTransaction(pkg, { force: true, ops: [{ op: 'set_style', node: 'family', style: { color: '#dddddd' } }] });
  const d = validate(r.pkg).diagnostics.find((x) => x.code === 'a11y.contrast')!;
  assert.equal(d.kind, 'advice');
});
