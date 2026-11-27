import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readZip, writeZip, crc32 } from '../src/pkg/zip.ts';
import { loadPackageFromBytes, packToZip } from '../src/pkg/io.ts';
import { FUNERAL, load } from './helpers.ts';

const enc = (s: string) => new TextEncoder().encode(s);

test('zip round-trips and is byte-for-byte deterministic', () => {
  const entries = [{ name: 'mimetype', data: enc('x'), store: true }, { name: 'a/b.txt', data: enc('hello '.repeat(100)) }];
  const a = writeZip(entries), b = writeZip(entries);
  assert.deepEqual(a, b);
  const back = readZip(a);
  assert.equal(back.length, 2);
  assert.equal(new TextDecoder().decode(back[1].data), 'hello '.repeat(100));
});

test('zip writer and reader reject path traversal and absolute paths', () => {
  for (const name of ['../evil', '/etc/passwd', 'a/../../b', 'C:/x', 'a\\b', 'a//b']) {
    assert.throws(() => writeZip([{ name, data: enc('x') }]), /Unsafe package path/, name);
  }
});

test('zip reader rejects a crafted traversal entry', () => {
  const ok = writeZip([{ name: 'aaaaaaa', data: enc('x') }]);
  const bad = Buffer.from(ok);
  // Rename the entry in both headers to "../../a" (same length).
  for (let i = 0; i < bad.length - 7; i++) if (bad.toString('latin1', i, i + 7) === 'aaaaaaa') bad.write('../../a', i, 'latin1');
  assert.throws(() => readZip(bad), /Unsafe package path/);
});

test('zip reader enforces compression ratio (zip bomb) and CRC', () => {
  const bomb = writeZip([{ name: 'z', data: new Uint8Array(5_000_000) }]);
  assert.throws(() => readZip(bomb), /compression ratio/);
  const z = Buffer.from(writeZip([{ name: 'f', data: enc('abc'), store: true }]));
  z[z.indexOf('abc')] = 'x'.charCodeAt(0);
  assert.throws(() => readZip(z), /CRC mismatch/);
});

test('crc32 matches the reference value', () => {
  assert.equal(crc32(enc('123456789')), 0xcbf43926);
});

test('a package survives pack -> load with identical revision-relevant content', () => {
  const pkg = load(FUNERAL);
  const bytes = packToZip(pkg);
  assert.equal(new TextDecoder().decode(readZip(bytes)[0].data), 'application/vnd.galley+zip');
  const back = loadPackageFromBytes(bytes);
  assert.deepEqual(back.pkg.document, pkg.document);
  assert.deepEqual(back.pkg.data, pkg.data);
  assert.equal(back.diagnostics.errors.length, 0);
  assert.deepEqual(packToZip(back.pkg), bytes, 'pack is deterministic');
});
