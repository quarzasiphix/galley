import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPatch, type PatchOp } from '../src/ops/patch.ts';

const doc = () => ({ a: { b: 1 }, list: [1, 2, 3], s: 'x' });

test('RFC 6902 operations and their inverses round-trip', () => {
  const ops: PatchOp[] = [
    { op: 'add', path: '/a/c', value: 2 },
    { op: 'replace', path: '/a/b', value: 10 },
    { op: 'remove', path: '/list/0' },
    { op: 'add', path: '/list/-', value: 9 },
    { op: 'move', from: '/s', path: '/t' },
    { op: 'copy', from: '/a', path: '/a2' },
    { op: 'test', path: '/a/b', value: 10 },
  ];
  const { result, inverse } = applyPatch(doc(), ops);
  assert.deepEqual(result, { a: { b: 10, c: 2 }, list: [2, 3, 9], t: 'x', a2: { b: 10, c: 2 } });
  assert.deepEqual(applyPatch(result, inverse).result, doc());
});

test('patches are atomic: a failing op leaves the input untouched', () => {
  const d = doc();
  assert.throws(() => applyPatch(d, [{ op: 'replace', path: '/a/b', value: 5 }, { op: 'test', path: '/s', value: 'nope' }]), /op 1/);
  assert.deepEqual(d, doc());
});

test('pointer escaping and forbidden segments', () => {
  const { result } = applyPatch({}, [{ op: 'add', path: '/a~1b', value: 1 }, { op: 'add', path: '/c~0d', value: 2 }]);
  assert.deepEqual(result, { 'a/b': 1, 'c~d': 2 });
  assert.throws(() => applyPatch({}, [{ op: 'add', path: '/__proto__/x', value: 1 }]), /Forbidden/);
});
