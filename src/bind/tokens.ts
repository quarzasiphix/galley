/**
 * Design tokens in the W3C DTCG Format Module 2025.10 shape:
 *   { "color": { "ink": { "$type": "color", "$value": "#111111" } } }
 * Aliases "{color.ink}" are resolved (with cycle detection). Themes are token
 * files under themes/ deep-merged over tokens.json.
 */
import { isPlainObject, mergePatch } from '../util/json.ts';
import { dtcgColorToString } from './color.ts';

export type TokenMap = Map<string, unknown>;

export function flattenTokens(tree: Record<string, unknown> | undefined, theme?: Record<string, unknown>): TokenMap {
  const merged = (theme ? mergePatch(tree ?? {}, theme) : tree ?? {}) as Record<string, unknown>;
  const raw = new Map<string, { value: unknown; type?: string; ext?: Record<string, unknown> }>();
  const walk = (node: Record<string, unknown>, prefix: string, inheritedType?: string) => {
    const type = (node.$type as string) ?? inheritedType;
    if ('$value' in node) { raw.set(prefix, { value: node.$value, type, ext: node.$extensions as Record<string, unknown> }); return; }
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$') || !isPlainObject(v)) continue;
      walk(v, prefix ? `${prefix}.${k}` : k, type);
    }
  };
  walk(merged, '');
  const out: TokenMap = new Map();
  const resolve = (name: string, stack: string[]): unknown => {
    if (out.has(name)) return out.get(name);
    const t = raw.get(name);
    if (!t) return undefined;
    if (stack.includes(name)) throw new Error(`Token alias cycle: ${[...stack, name].join(' -> ')}`);
    let v = t.value;
    const alias = typeof v === 'string' ? /^\{([^}]+)\}$/.exec(v) : null;
    if (alias) v = resolve(alias[1], [...stack, name]);
    else if (t.type === 'color') v = dtcgColorToString(v, t.ext);
    else if (t.type === 'dimension' && isPlainObject(v)) v = `${(v as { value: number }).value}${(v as { unit: string }).unit}`;
    out.set(name, v);
    return v;
  };
  for (const k of raw.keys()) resolve(k, []);
  return out;
}

const ALIAS = /^\{([A-Za-z0-9_.-]+)\}$/;

export function tokenRef(v: unknown): string | undefined {
  return typeof v === 'string' ? ALIAS.exec(v)?.[1] : undefined;
}
