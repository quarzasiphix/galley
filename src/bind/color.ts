/**
 * Colors. The reference renderer distinguishes device RGB (treated as sRGB)
 * and device CMYK. It does not perform ICC-based conversion: CMYK values are
 * passed through to PDF untouched, and converted naively only for on-screen
 * previews (SVG), which are therefore approximations for CMYK documents.
 */
export type Color =
  | { space: 'rgb'; c: [number, number, number]; alpha: number }
  | { space: 'cmyk'; c: [number, number, number, number]; alpha: number };

export function parseColor(s: string): Color | null | undefined {
  const v = s.trim();
  if (v === 'none' || v === 'transparent') return null;
  let m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v);
  if (m) {
    const n = parseInt(m[1], 16);
    return { space: 'rgb', c: [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255], alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  }
  m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) {
    const [r, g, b] = m[1].split('').map((h) => parseInt(h + h, 16) / 255);
    return { space: 'rgb', c: [r, g, b], alpha: 1 };
  }
  m = /^cmyk\(\s*([\d.]+)%?\s*,\s*([\d.]+)%?\s*,\s*([\d.]+)%?\s*,\s*([\d.]+)%?\s*\)$/i.exec(v);
  if (m) {
    const c = m.slice(1, 5).map((x) => Math.min(100, Number(x)) / 100) as [number, number, number, number];
    return { space: 'cmyk', c, alpha: 1 };
  }
  return undefined;
}

/** DTCG 2025.10 color token value -> Galley color string. */
export function dtcgColorToString(v: unknown, extensions?: Record<string, unknown>): string | undefined {
  const cmyk = extensions?.['org.galley.cmyk'];
  if (Array.isArray(cmyk) && cmyk.length === 4) return `cmyk(${cmyk.map((x) => Number(x) * 100).join(',')})`;
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const o = v as { colorSpace?: string; components?: number[]; alpha?: number; hex?: string };
    if (o.hex) return o.hex;
    if (o.colorSpace === 'srgb' && Array.isArray(o.components)) {
      const h = o.components.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('');
      const a = o.alpha !== undefined && o.alpha < 1 ? Math.round(o.alpha * 255).toString(16).padStart(2, '0') : '';
      return `#${h}${a}`;
    }
  }
  return undefined;
}

export function toRgb(c: Color): [number, number, number] {
  if (c.space === 'rgb') return c.c;
  const [C, M, Y, K] = c.c;
  return [(1 - C) * (1 - K), (1 - M) * (1 - K), (1 - Y) * (1 - K)];
}

export function cssColor(c: Color): string {
  const [r, g, b] = toRgb(c).map((x) => Math.round(x * 255));
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG 2.x relative luminance and contrast ratio. */
export function contrastRatio(a: Color, b: Color): number {
  const lum = (c: Color) => {
    const [r, g, bl] = toRgb(c).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
