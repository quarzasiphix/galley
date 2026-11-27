import { GalleyError } from './diagnostics.ts';
import type { Length } from '../model/types.ts';

/** Points per unit. The internal unit is the PostScript point (1/72 in). */
export const PT_PER: Record<string, number> = {
  pt: 1,
  in: 72,
  mm: 72 / 25.4,
  cm: 72 / 2.54,
  px: 72 / 96, // CSS reference pixel
};

const LENGTH_RE = /^\s*(-?\d+(?:\.\d+)?)\s*(pt|mm|cm|in|px)?\s*$/;

export function toPt(v: Length | undefined, docUnit: string, fallback = 0): number {
  if (v === undefined || v === null) return fallback;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new GalleyError('length.invalid', `Invalid length ${v}`);
    return v * PT_PER[docUnit];
  }
  const m = LENGTH_RE.exec(v);
  if (!m) throw new GalleyError('length.invalid', `Invalid length "${v}"`);
  return Number(m[1]) * PT_PER[m[2] ?? docUnit];
}

export function ptTo(pt: number, unit: string): number {
  return pt / PT_PER[unit];
}

/** ISO 216 and common North American sizes, portrait, in millimetres. */
export const PAGE_PRESETS: Record<string, [number, number]> = {
  A0: [841, 1189], A1: [594, 841], A2: [420, 594], A3: [297, 420], A4: [210, 297],
  A5: [148, 210], A6: [105, 148], B5: [176, 250], DL: [99, 210],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8],
  'BusinessCard-EU': [85, 55], 'BusinessCard-US': [88.9, 50.8],
};

/** Round for serialization; avoids "-0" and float noise in output files. */
export function num(n: number, digits = 3): string {
  const r = Number(n.toFixed(digits));
  return Object.is(r, -0) ? '0' : String(r);
}
