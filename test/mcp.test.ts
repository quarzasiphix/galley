import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createTools, handleMessage } from '../src/mcp/server.ts';
import { ROOT, FUNERAL, tempCopy } from './helpers.ts';

const call = async (tools: ReturnType<typeof createTools>, name: string, args: Record<string, unknown>) => {
  const r = (await handleMessage(tools, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as any;
  return { isError: r.result.isError as boolean, body: r.result.isError ? r.result.content[0].text : JSON.parse(r.result.content[0].text) };
};

test('MCP handshake and tool listing', async () => {
  const tools = createTools({ root: ROOT });
  const init = (await handleMessage(tools, { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } })) as any;
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'galley');
  const list = (await handleMessage(tools, { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as any;
  assert.deepEqual(list.result.tools.map((t: any) => t.name).sort(), ['galley_apply', 'galley_diff', 'galley_export', 'galley_get_node', 'galley_inspect', 'galley_layout', 'galley_render_preview', 'galley_validate']);
  assert.equal(await handleMessage(tools, { jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
});

test('agent loop over MCP: inspect -> apply -> validate -> layout -> undo', async () => {
  const dir = tempCopy(FUNERAL);
  const tools = createTools({ root: dirname(dir) });
  const s = await call(tools, 'galley_inspect', { package: 'pkg' });
  assert.equal(s.body.profile, 'funeral-announcement');
  const applied = await call(tools, 'galley_apply', { package: 'pkg', mode: 'data', baseRevision: s.body.revision, ops: [{ op: 'set_field', path: 'deceased.fullName', value: 'Anna Przykładowa' }, { op: 'set_field', path: 'deceased.gender', value: 'female' }] });
  assert.equal(applied.isError, false);
  assert.deepEqual(applied.body.newErrors, []);
  const stale = await call(tools, 'galley_apply', { package: 'pkg', baseRevision: s.body.revision, ops: [{ op: 'set_field', path: 'family', value: 'x' }] });
  assert.equal(stale.isError, true);
  assert.match(stale.body, /op.conflict/);
  const lay = await call(tools, 'galley_layout', { package: 'pkg' });
  const intro = lay.body.pages[0].items.find((i: any) => i.node === 'intro');
  assert.match(intro.text, /zmarła/);
  const undo = await call(tools, 'galley_apply', { package: 'pkg', ops: [{ op: 'patch', patch: applied.body.inverse }] });
  assert.equal(undo.body.revision, s.body.revision);
  const v = await call(tools, 'galley_validate', { package: 'pkg', profile: 'print' });
  assert.equal(v.body.ok, true);
});

test('MCP refuses paths outside its root', async () => {
  const tools = createTools({ root: join(ROOT, 'examples') });
  const r = await call(tools, 'galley_inspect', { package: '../package.json' });
  assert.equal(r.isError, true);
  assert.match(r.body, /outside the server root/);
  const w = await call(tools, 'galley_export', { package: 'funeral-announcement', out: '../../escape.pdf' });
  assert.equal(w.isError, true);
});

test('MCP server speaks newline-delimited JSON-RPC over stdio', async () => {
  const child = spawn(process.execPath, [join(ROOT, 'bin/galley.mjs'), 'mcp', '--root', ROOT]);
  const lines: string[] = [];
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; const parts = buf.split('\n'); buf = parts.pop()!; lines.push(...parts); });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'galley_validate', arguments: { package: 'examples/invoice' } } }) + '\n');
  child.stdin.end();
  await new Promise((res) => child.on('close', res));
  const msgs = lines.map((l) => JSON.parse(l));
  assert.equal(msgs[0].id, 1);
  assert.equal(JSON.parse(msgs[1].result.content[0].text).ok, true);
});
