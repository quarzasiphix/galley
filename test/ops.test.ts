import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyInverse, applyTransaction, diffPackages, inspect, layout, revisionOf, savePackage, loadPackage } from '../src/index.ts';
import { FUNERAL, INVOICE, load, tempCopy } from './helpers.ts';

test('set_field updates data, re-validates, and the inverse undoes it', () => {
  const pkg = load(FUNERAL);
  const r = applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'deceased.fullName', value: 'Anna Przykładowa' }, { op: 'set_field', path: 'deceased.gender', value: 'female' }], mode: 'data' });
  assert.equal((r.pkg.data as any).deceased.fullName, 'Anna Przykładowa');
  assert.equal(r.validation.errors, 0);
  const text = layout(r.pkg).scene.pages[0].items.flatMap((i: any) => (i.kind === 'text' ? [i.text] : [])).join(' ');
  assert.match(text, /zmarła/);
  const undone = applyInverse(r.pkg, r.inverse);
  assert.equal(revisionOf(undone), revisionOf(pkg));
});

test('schema violations are rejected before anything changes', () => {
  const pkg = load(FUNERAL);
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'deceased.gender', value: 'other' }] }), /Must be one of/);
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'deceased.nickname', value: 'x' }] }), /not defined in schema/);
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'deceased.age', value: '87' }] }), /Expected integer/);
});

test('locks are enforced unless forced; data mode forbids design ops', () => {
  const pkg = load(FUNERAL);
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'move', node: 'name', x: 10, y: 10 }] }), /locked for move/);
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'delete_node', node: 'frame-outer' }] }), /locked for delete/);
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'set_token', token: 'color.ink', value: '#000000' }], mode: 'data' }), /not allowed in data mode/);
  const r = applyTransaction(pkg, { ops: [{ op: 'move', node: 'name', x: 62, y: 58 }], force: true });
  assert.equal(r.patch[0].path, '/document/pages/0/children/8/x');
});

test('stale baseRevision is rejected (optimistic concurrency)', () => {
  const pkg = load(FUNERAL);
  assert.throws(() => applyTransaction(pkg, { baseRevision: 'deadbeefdeadbeef', ops: [{ op: 'set_field', path: 'family', value: 'x' }] }), /changed/);
});

test('transactions are atomic: one bad op rejects the whole batch', () => {
  const pkg = load(FUNERAL);
  const before = revisionOf(pkg);
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'family', value: 'ok' }, { op: 'set_text', node: 'missing', content: 'x' }] }));
  assert.equal(revisionOf(pkg), before);
});

test('requireNoNewErrors rejects edits that break the layout', () => {
  const pkg = load(FUNERAL);
  const long = 'Pogrążeni w głębokim smutku żona, dzieci, wnuki, prawnuki, rodzeństwo oraz cała rodzina i przyjaciele';
  assert.throws(() => applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'family', value: long }], requireNoNewErrors: true }), /text.overflow/);
  const r = applyTransaction(pkg, { ops: [{ op: 'set_field', path: 'family', value: long }] });
  assert.ok(r.newErrors.some((e) => e.startsWith('text.overflow')));
});

test('design ops: tokens, themes, page size, duplicate page, locale strings', () => {
  const pkg = load(FUNERAL);
  const r = applyTransaction(pkg, { ops: [
    { op: 'apply_theme', theme: 'silver' },
    { op: 'set_token', token: 'size.body', value: { value: 10.5, unit: 'pt' } },
    { op: 'duplicate_page', page: 'front', newId: 'copy' },
    { op: 'set_page_size', page: 'copy', preset: 'A4', orientation: 'landscape' },
  ] });
  assert.equal(r.pkg.manifest.theme, 'silver');
  assert.equal(r.pkg.document.pages.length, 2);
  assert.equal(r.pkg.document.pages[1].children[0].id, 'frame-outer-copy');
  const pages = layout(r.pkg).scene.pages;
  assert.ok(Math.abs(pages[1].width - 841.89) < 0.01);
  const inv = load(INVOICE);
  const t = applyTransaction(inv, { ops: [{ op: 'set_locale_string', locale: 'de', key: 'invoice.title', value: 'Rechnung' }] });
  assert.equal((t.pkg.locales.de as any).invoice.title, 'Rechnung');
});

test('replace_asset updates bytes and hash together; diff reports it', () => {
  const pkg = load(FUNERAL);
  const png = Buffer.from(pkg.files.get('assets/portrait.png')!);
  png[png.length - 20] ^= 1; // different bytes, still parseable header
  const r = applyTransaction(pkg, { ops: [{ op: 'replace_asset', asset: 'portrait', dataBase64: png.toString('base64') }] });
  assert.notEqual(r.pkg.manifest.assets.portrait.sha256, pkg.manifest.assets.portrait.sha256);
  const changes = diffPackages(pkg, r.pkg);
  assert.ok(changes.some((c) => c.area === 'asset' && c.target === 'portrait' && c.change === 'modified'));
});

test('edits persist to disk and reload identically (CLI/agent/editor share one model)', () => {
  const dir = tempCopy(FUNERAL);
  const r = applyTransaction(loadPackage(dir).pkg, { ops: [{ op: 'set_field', path: 'symbol', value: 'candle' }] });
  savePackage(r.pkg, dir);
  const again = loadPackage(dir).pkg;
  assert.equal(revisionOf(again), r.revision);
  assert.deepEqual(diffPackages(load(FUNERAL), again).map((c) => `${c.area}:${c.target}`), ['data:symbol']);
});

test('inspect exposes fields, bindings and locks for agents', () => {
  const s = inspect(load(FUNERAL));
  const name = s.fields.find((f) => f.path === 'deceased.fullName')!;
  assert.equal(name.value, 'Jan Przykładowy');
  assert.ok(name.usedBy.includes('name'));
  assert.deepEqual(s.nodes.find((n) => n.id === 'frame-outer')!.locks, ['move', 'resize', 'content', 'style', 'delete']);
  assert.deepEqual(s.pages[0], { id: 'front', name: 'Klepsydra', widthMm: 210, heightMm: 148, bleedMm: 3, paginated: false });
});
