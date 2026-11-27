import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPackage, validate } from '../src/index.ts';
import { parseJsonSafe } from '../src/util/json.ts';
import { FUNERAL, tempCopy } from './helpers.ts';

test('JSON parsing rejects prototype-pollution keys and deep nesting', () => {
  assert.throws(() => parseJsonSafe('{"__proto__": {"x": 1}}', 't'), /forbidden key/);
  assert.throws(() => parseJsonSafe('['.repeat(100) + ']'.repeat(100), 't'), /deeper/);
});

test('tampered assets are detected by hash', () => {
  const dir = tempCopy(FUNERAL);
  writeFileSync(join(dir, 'assets/portrait.png'), Buffer.from('not the original'));
  const r = loadPackage(dir);
  assert.ok(r.diagnostics.items.some((d) => d.code === 'asset.hash-mismatch'));
});

test('symlinks inside a package directory are rejected', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, () => {
  const dir = tempCopy(FUNERAL);
  symlinkSync('/etc/hostname', join(dir, 'assets/link.txt'));
  assert.throws(() => loadPackage(dir), /Symlink/);
});

test('unknown files are reported; scripts are never executed', () => {
  const dir = tempCopy(FUNERAL);
  writeFileSync(join(dir, 'install.sh'), '#!/bin/sh\necho pwned > /tmp/galley-pwned\n');
  const r = loadPackage(dir);
  assert.ok(r.diagnostics.items.some((d) => d.code === 'package.unknown-file' && d.target === 'install.sh'));
  validate(r.pkg);
});

test('linked (remote) assets are never fetched', () => {
  const dir = tempCopy(FUNERAL);
  const { pkg } = loadPackage(dir);
  pkg.manifest.assets.remote = { path: '', href: 'https://example.invalid/x.png', type: 'image/png' };
  const v = validate(pkg);
  assert.ok(v.diagnostics.some((d) => d.code === 'asset.linked'));
});
