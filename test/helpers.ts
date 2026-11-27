import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPackage } from '../src/index.ts';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const FUNERAL = join(ROOT, 'examples/funeral-announcement');
export const INVOICE = join(ROOT, 'examples/invoice');

export function load(path: string) {
  return loadPackage(path).pkg;
}

/** Copy an example into a fresh temp dir so tests can mutate it on disk. */
export function tempCopy(path: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'galley-test-'));
  const dest = join(dir, 'pkg');
  cpSync(path, dest, { recursive: true });
  return dest;
}
