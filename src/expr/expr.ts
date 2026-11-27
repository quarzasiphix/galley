/**
 * Galley expression language: a small, pure, non-Turing-complete language for
 * data bindings. No loops, no user-defined functions, no I/O, no host-object
 * access, bounded evaluation. Untrusted templates therefore cannot execute code.
 *
 *   {{ deceased.fullName | upper }}
 *   {{ deceased.gender == "female" ? "zmarła" : "zmarł" }}
 *   {{ items | sum:"net" | money:currency }}
 *   {{ $t.invoice.title }}   {{ $page.number }} / {{ $page.count }}
 */
import { formatDate, formatMoney, formatNumber, pluralCategory } from './format.ts';

export type Value = unknown;

type Ast =
  | { k: 'lit'; v: Value }
  | { k: 'path'; root: string; parts: (string | Ast)[] }
  | { k: 'un'; op: string; a: Ast }
  | { k: 'bin'; op: string; a: Ast; b: Ast }
  | { k: 'cond'; c: Ast; t: Ast; f: Ast }
  | { k: 'pipe'; a: Ast; name: string; args: Ast[] };

export class ExprError extends Error {
  constructor(message: string) { super(message); this.name = 'ExprError'; }
}

const MAX_EXPR_LEN = 2000;
const MAX_STEPS = 20_000;
const MAX_STRING = 100_000;

// ---------- Lexer ----------

type Tok = { t: 'num' | 'str' | 'id' | 'op' | 'eof'; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c)) {
      const m = /^\d+(?:\.\d+)?/.exec(src.slice(i))!;
      out.push({ t: 'num', v: m[0] }); i += m[0].length; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) { const n = src[j + 1]; s += n === 'n' ? '\n' : n; j += 2; continue; }
        s += src[j++];
      }
      if (j >= src.length) throw new ExprError('Unterminated string');
      out.push({ t: 'str', v: s }); i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      // No '-' in identifiers: "qty-1" is subtraction. Use row["odd-key"] for such keys.
      const id = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i))![0];
      out.push({ t: 'id', v: id }); i += id.length; continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/%<>!?:.,|()[]'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    throw new ExprError(`Unexpected character "${c}"`);
  }
  out.push({ t: 'eof', v: '' });
  return out;
}

// ---------- Parser ----------

export function parse(src: string): Ast {
  if (src.length > MAX_EXPR_LEN) throw new ExprError('Expression too long');
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek().t === 'op' && peek().v === v;
  const isKw = (v: string) => peek().t === 'id' && peek().v === v;
  const expect = (v: string) => { if (!isOp(v)) throw new ExprError(`Expected "${v}" but found "${peek().v || 'end'}"`); p++; };

  const pipe = (): Ast => {
    let a = ternary();
    while (isOp('|')) {
      p++;
      const name = peek();
      if (name.t !== 'id') throw new ExprError('Expected filter name after "|"');
      p++;
      const args: Ast[] = [];
      if (isOp(':')) {
        p++;
        args.push(additive());
        while (isOp(',')) { p++; args.push(additive()); }
      }
      a = { k: 'pipe', a, name: name.v, args };
    }
    return a;
  };
  const ternary = (): Ast => {
    const c = or();
    if (isOp('?')) { p++; const t = pipe(); expect(':'); const f = pipe(); return { k: 'cond', c, t, f }; }
    return c;
  };
  const or = (): Ast => {
    let a = and();
    while (isOp('||') || isKw('or')) { p++; a = { k: 'bin', op: 'or', a, b: and() }; }
    return a;
  };
  const and = (): Ast => {
    let a = not();
    while (isOp('&&') || isKw('and')) { p++; a = { k: 'bin', op: 'and', a, b: not() }; }
    return a;
  };
  const not = (): Ast => {
    if (isOp('!') || isKw('not')) { p++; return { k: 'un', op: '!', a: not() }; }
    return cmp();
  };
  const cmp = (): Ast => {
    const a = additive();
    for (const op of ['==', '!=', '<=', '>=', '<', '>']) if (isOp(op)) { p++; return { k: 'bin', op, a, b: additive() }; }
    return a;
  };
  const additive = (): Ast => {
    let a = mul();
    while (isOp('+') || isOp('-')) { const op = toks[p++].v; a = { k: 'bin', op, a, b: mul() }; }
    return a;
  };
  const mul = (): Ast => {
    let a = unary();
    while (isOp('*') || isOp('/') || isOp('%')) { const op = toks[p++].v; a = { k: 'bin', op, a, b: unary() }; }
    return a;
  };
  const unary = (): Ast => {
    if (isOp('-')) { p++; return { k: 'un', op: '-', a: unary() }; }
    return postfix();
  };
  const postfix = (): Ast => {
    const a = primary();
    if (a.k !== 'path') return a;
    for (;;) {
      if (isOp('.')) {
        p++;
        const id = peek();
        if (id.t !== 'id' && id.t !== 'num') throw new ExprError('Expected property name after "."');
        p++; a.parts.push(id.v);
      } else if (isOp('[')) {
        p++; a.parts.push(pipe()); expect(']');
      } else return a;
    }
  };
  const primary = (): Ast => {
    const t = peek();
    if (t.t === 'num') { p++; return { k: 'lit', v: Number(t.v) }; }
    if (t.t === 'str') { p++; return { k: 'lit', v: t.v }; }
    if (t.t === 'id') {
      p++;
      if (t.v === 'true') return { k: 'lit', v: true };
      if (t.v === 'false') return { k: 'lit', v: false };
      if (t.v === 'null') return { k: 'lit', v: null };
      return { k: 'path', root: t.v, parts: [] };
    }
    if (isOp('(')) { p++; const e = pipe(); expect(')'); return e; }
    throw new ExprError(`Unexpected "${t.v || 'end of expression'}"`);
  };

  const ast = pipe();
  if (peek().t !== 'eof') throw new ExprError(`Unexpected "${peek().v}"`);
  return ast;
}

// ---------- Evaluator ----------

export interface EvalContext {
  scope: Record<string, Value>;
  locale: string;
  /** Called for every path that resolves to undefined (binding diagnostics). */
  onMissing?: (path: string) => void;
}

const astCache = new Map<string, Ast>();

export function evaluate(src: string, ctx: EvalContext): Value {
  let ast = astCache.get(src);
  if (!ast) {
    ast = parse(src);
    if (astCache.size > 5000) astCache.clear();
    astCache.set(src, ast);
  }
  let steps = 0;
  const own = (o: unknown, k: string): Value =>
    o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k) ? (o as Record<string, Value>)[k] : undefined;

  const ev = (n: Ast): Value => {
    if (++steps > MAX_STEPS) throw new ExprError('Evaluation step limit exceeded');
    switch (n.k) {
      case 'lit': return n.v;
      case 'path': {
        let v: Value = own(ctx.scope, n.root);
        const shown = [n.root];
        for (const part of n.parts) {
          const key = typeof part === 'string' ? part : String(ev(part));
          shown.push(key);
          v = Array.isArray(v) && /^\d+$/.test(key) ? v[Number(key)] : own(v, key);
          if (v === undefined) break;
        }
        if (v === undefined) ctx.onMissing?.(shown.join('.'));
        return v;
      }
      case 'un': {
        const a = ev(n.a);
        return n.op === '!' ? !truthy(a) : -toNum(a);
      }
      case 'cond': return truthy(ev(n.c)) ? ev(n.t) : ev(n.f);
      case 'bin': {
        if (n.op === 'and') { const a = ev(n.a); return truthy(a) ? ev(n.b) : a; }
        if (n.op === 'or') { const a = ev(n.a); return truthy(a) ? a : ev(n.b); }
        const a = ev(n.a), b = ev(n.b);
        switch (n.op) {
          case '==': return a === b;
          case '!=': return a !== b;
          case '<': return toNum(a) < toNum(b);
          case '>': return toNum(a) > toNum(b);
          case '<=': return toNum(a) <= toNum(b);
          case '>=': return toNum(a) >= toNum(b);
          case '+':
            if (typeof a === 'string' || typeof b === 'string') return clampStr(str(a) + str(b));
            return fix(toNum(a) + toNum(b));
          case '-': return fix(toNum(a) - toNum(b));
          case '*': return fix(toNum(a) * toNum(b));
          case '/': { const d = toNum(b); return d === 0 ? NaN : fix(toNum(a) / d); }
          case '%': return toNum(a) % toNum(b);
        }
        throw new ExprError(`Unknown operator ${n.op}`);
      }
      case 'pipe': {
        const f = FILTERS[n.name];
        if (!f) throw new ExprError(`Unknown filter "${n.name}"`);
        return f(ev(n.a), n.args.map(ev), ctx);
      }
    }
  };
  return ev(ast);
}

/** Reduce binary-float noise from arithmetic (0.1 + 0.2 -> 0.3). */
function fix(n: number): number {
  return Number.isFinite(n) ? Number(n.toPrecision(15)) : n;
}

export function truthy(v: Value): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return v !== undefined && v !== null && v !== false && v !== '' && v !== 0 && !Number.isNaN(v);
}

function toNum(v: Value): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  return NaN;
}

export function str(v: Value): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return JSON.stringify(v);
}

function clampStr(s: string): string {
  if (s.length > MAX_STRING) throw new ExprError('String result too long');
  return s;
}

type Filter = (v: Value, args: Value[], ctx: EvalContext) => Value;

const FILTERS: Record<string, Filter> = {
  upper: (v, _a, c) => str(v).toLocaleUpperCase(c.locale),
  lower: (v, _a, c) => str(v).toLocaleLowerCase(c.locale),
  capitalize: (v, _a, c) => { const s = str(v); return s.slice(0, 1).toLocaleUpperCase(c.locale) + s.slice(1); },
  trim: (v) => str(v).trim(),
  default: (v, a) => (v === undefined || v === null || v === '' ? a[0] : v),
  number: (v, a, c) => (Number.isFinite(toNum(v)) ? formatNumber(toNum(v), a[0] === undefined ? 0 : toNum(a[0]), str(a[1] ?? c.locale)) : ''),
  money: (v, a, c) => (Number.isFinite(toNum(v)) ? formatMoney(toNum(v), str(a[0] ?? 'EUR'), str(a[2] ?? c.locale), a[1] === undefined ? 2 : toNum(a[1])) : ''),
  percent: (v, a, c) => (Number.isFinite(toNum(v)) ? formatNumber(toNum(v), a[0] === undefined ? 0 : toNum(a[0]), c.locale) + '%' : ''),
  date: (v, a, c) => (v ? formatDate(str(v), str(a[0] ?? 'yyyy-MM-dd'), str(a[1] ?? c.locale)) : ''),
  sum: (v, a) => (Array.isArray(v) ? fix(v.reduce((s: number, x) => s + toNum(a.length ? (x as Record<string, Value>)?.[str(a[0])] : x), 0)) : NaN),
  count: (v) => (Array.isArray(v) ? v.length : typeof v === 'string' ? v.length : 0),
  join: (v, a) => (Array.isArray(v) ? clampStr(v.map(str).join(str(a[0] ?? ', '))) : str(v)),
  first: (v) => (Array.isArray(v) ? v[0] : undefined),
  last: (v) => (Array.isArray(v) ? v[v.length - 1] : undefined),
  round: (v, a) => { const d = a[0] === undefined ? 0 : toNum(a[0]); const f = 10 ** d; return Math.round(toNum(v) * f) / f; },
  /** {{ n | plural:"rok","lata","lat" }} -> CLDR one / few / many(other). */
  plural: (v, a, c) => {
    const cat = pluralCategory(toNum(v), c.locale);
    if (cat === 'one') return a[0];
    if (cat === 'few') return a[1] ?? a[a.length - 1];
    return a[2] ?? a[1] ?? a[0];
  },
  /** {{ gender | select:"female","zmarła","male","zmarł","zmarł(a)" }} */
  select: (v, a) => {
    for (let i = 0; i + 1 < a.length; i += 2) if (a[i] === v) return a[i + 1];
    return a.length % 2 === 1 ? a[a.length - 1] : undefined;
  },
};

export const FILTER_NAMES = Object.keys(FILTERS);

// ---------- Templates ----------

const INTERP = /\{\{([\s\S]*?)\}\}/g;
const WHOLE = /^\{\{([\s\S]*?)\}\}$/;

export function hasExpr(s: unknown): s is string {
  return typeof s === 'string' && s.includes('{{');
}

/** Evaluate a property value: whole-expression strings keep their type. */
export function resolveValue(v: Value, ctx: EvalContext): Value {
  if (typeof v !== 'string' || !v.includes('{{')) return v;
  const whole = WHOLE.exec(v);
  if (whole && !whole[1].includes('}}')) return evaluate(whole[1].trim(), ctx);
  return interpolate(v, ctx);
}

export function interpolate(s: string, ctx: EvalContext): string {
  return clampStr(s.replace(INTERP, (_m, e: string) => str(evaluate(e.trim(), ctx))));
}

/** Every expression inside a string (for static binding analysis). */
export function expressionsIn(s: string): string[] {
  return [...s.matchAll(INTERP)].map((m) => m[1].trim());
}

/** Root-relative data paths an expression reads (static, best effort). */
export function pathsIn(src: string): string[] {
  const out: string[] = [];
  const walk = (n: Ast): void => {
    switch (n.k) {
      case 'path': {
        const parts = [n.root];
        for (const p of n.parts) { if (typeof p === 'string') parts.push(p); else break; }
        out.push(parts.join('.'));
        for (const p of n.parts) if (typeof p !== 'string') walk(p);
        return;
      }
      case 'un': walk(n.a); return;
      case 'bin': walk(n.a); walk(n.b); return;
      case 'cond': walk(n.c); walk(n.t); walk(n.f); return;
      case 'pipe': walk(n.a); n.args.forEach(walk); return;
      default: return;
    }
  };
  walk(parse(src));
  return out;
}
