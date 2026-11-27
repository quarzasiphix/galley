import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, interpolate, resolveValue, pathsIn } from '../src/expr/expr.ts';
import { formatDate, formatMoney, formatNumber, roundTo } from '../src/expr/format.ts';

const ctx = (scope: Record<string, unknown> = {}, locale = 'en') => ({ scope, locale });

test('arithmetic, comparison, logic and ternary', () => {
  assert.equal(evaluate('1 + 2 * 3', ctx()), 7);
  assert.equal(evaluate('0.1 + 0.2', ctx()), 0.3);
  assert.equal(evaluate('a.b > 2 and not c ? "y" : "n"', ctx({ a: { b: 3 }, c: false })), 'y');
  assert.equal(evaluate('qty-1', ctx({ qty: 5 })), 4);
});

test('whole-value expressions keep their type; mixed strings interpolate', () => {
  assert.deepEqual(resolveValue('{{ items }}', ctx({ items: [1, 2] })), [1, 2]);
  assert.equal(resolveValue('n={{ n }}', ctx({ n: 3 })), 'n=3');
});

test('filters: money, number, date, plural, select, sum, count, upper', () => {
  assert.equal(evaluate('x | money:"PLN"', ctx({ x: 1234.5 }, 'pl')), '1234,50\u00a0zł');
  assert.equal(evaluate('x | money:"PLN"', ctx({ x: 12345.5 }, 'pl')), '12\u00a0345,50\u00a0zł');
  assert.equal(evaluate('x | money:"EUR"', ctx({ x: 1234.5 })), '€1,234.50');
  assert.equal(evaluate('d | date:"d MMMM yyyy"', ctx({ d: '2026-11-20' }, 'pl')), '20 listopada 2026');
  const plural = (n: number) => evaluate('n | plural:"rok","lata","lat"', ctx({ n }, 'pl'));
  assert.deepEqual([1, 2, 4, 5, 12, 22, 25, 87, 104].map(plural), ['rok', 'lata', 'lata', 'lat', 'lat', 'lata', 'lat', 'lat', 'lata']);
  assert.equal(evaluate('g | select:"female","zmarła","zmarł"', ctx({ g: 'female' })), 'zmarła');
  assert.equal(evaluate('g | select:"female","zmarła","zmarł"', ctx({ g: 'male' })), 'zmarł');
  assert.equal(evaluate('items | sum:"net"', ctx({ items: [{ net: 0.1 }, { net: 0.2 }] })), 0.3);
  assert.equal(evaluate('items | count', ctx({ items: [1, 2, 3] })), 3);
  assert.equal(evaluate('s | upper', ctx({ s: 'żółć' }, 'pl')), 'ŻÓŁĆ');
});

test('rounding is half away from zero and float-safe', () => {
  assert.equal(roundTo(1.005, 2), '1.01');
  assert.equal(roundTo(2.675, 2), '2.68');
  assert.equal(roundTo(-1.005, 2), '-1.01');
  assert.equal(roundTo(9.995, 2), '10.00');
  assert.equal(formatNumber(1234567.891, 2, 'de'), '1.234.567,89');
  assert.equal(formatMoney(-5, 'USD', 'en'), '-$5.00');
  assert.equal(formatDate('2026-11-27T14:05', "EEEE, d MMMM yyyy 'at' HH:mm", 'en'), 'Friday, 27 November 2026 at 14:05');
});

test('expressions cannot reach prototypes, host objects or run unbounded', () => {
  assert.equal(evaluate('a.constructor', ctx({ a: {} })), undefined);
  assert.equal(evaluate('a.__proto__', ctx({ a: {} })), undefined);
  assert.equal(evaluate('process', ctx()), undefined);
  assert.equal(evaluate('s.length', ctx({ s: 'abc' })), undefined);
  assert.throws(() => evaluate('a | eval', ctx()), /Unknown filter/);
  assert.throws(() => evaluate('x'.repeat(3000), ctx()), /too long/);
  const deep = Array.from({ length: 400 }, () => '(1+').join('') + '1' + ')'.repeat(400);
  assert.equal(evaluate(deep, ctx()), 401);
});

test('missing translation keys are reported', () => {
  const missing: string[] = [];
  interpolate('{{ $t.a.b }}', { scope: { $t: {} }, locale: 'en', onMissing: (p) => missing.push(p) });
  assert.deepEqual(missing, ['$t.a']);
});

test('static path extraction for binding analysis', () => {
  assert.deepEqual(pathsIn('a.b + c[d.e] | money:f.g'), ['a.b', 'c', 'd.e', 'f.g']);
});
