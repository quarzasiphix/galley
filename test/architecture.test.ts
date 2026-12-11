/**
 * Enforces the layering in ARCHITECTURE.md: lower layers never import higher
 * ones, so e.g. the renderer cannot reach into expressions, and the core never
 * depends on the CLI or MCP server.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname, resolve, sep } from 'node:path';
import { ROOT } from './helpers.ts';

const LAYER: Record<string, number> = {
  util: 0, model: 0,
  pkg: 1, expr: 1, image: 1,
  schema: 2, bind: 2, text: 2, scene: 2,
  layout: 3,
  render: 4, validate: 4,
  ops: 5, diff: 5,
  agent: 6,
  index: 7,
  node: 7.5,
  mcp: 8,
  cli: 9,
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
}

const moduleOf = (file: string) => {
  const rel = relative(join(ROOT, 'src'), file).split(sep).join('/');
  return rel.includes('/') ? rel.split('/')[0] : rel.replace(/\.ts$/, '').replace('.d', '');
};

test('module dependencies point downwards only', () => {
  const violations: string[] = [];
  for (const f of files(join(ROOT, 'src'))) {
    const from = moduleOf(f);
    if (from === 'types') continue;
    // Type-only imports carry no runtime coupling and are exempt.
    for (const m of readFileSync(f, 'utf8').matchAll(/^import (?!type )[^;]*?from '(\.[^']+)'/gms)) {
      const to = moduleOf(resolve(dirname(f), m[1]));
      if (to === from) continue;
      // validate may use layout (same or lower), render may not import validate etc.
      if (LAYER[to] === undefined || LAYER[from] === undefined) violations.push(`${from} -> ${to}: unknown module`);
      else if (LAYER[to] > LAYER[from] || (LAYER[to] === LAYER[from] && to !== from)) violations.push(`${relative(ROOT, f)} imports ${to} (layer ${LAYER[to]} >= ${LAYER[from]})`);
    }
  }
  assert.deepEqual(violations, []);
});

test('runtime dependencies are fontkit and pako only (ADR-10)', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies), ['fontkit', 'pako']);
});

test('the portable core uses no Node built-ins or Buffer', () => {
  const nodeOnly = new Set(['node', 'cli', 'mcp']);
  const violations: string[] = [];
  for (const f of files(join(ROOT, 'src'))) {
    if (nodeOnly.has(moduleOf(f))) continue;
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    if (/from 'node:|require\(|\bBuffer\b|\bprocess\./.test(src)) violations.push(relative(ROOT, f));
  }
  assert.deepEqual(violations, []);
});
