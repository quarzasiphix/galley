/**
 * Layout: (package, data, locale, theme) -> Scene.
 *
 * Pipeline stages owned here: data binding (expression evaluation, tokens,
 * locale strings), text measurement, fixed-position layout, and flow
 * pagination. The output Scene is renderer-neutral; renderers never see
 * expressions, tokens or units.
 */
import { contrastRatio, parseColor, type Color } from '../bind/color.ts';
import { flattenTokens, tokenRef, type TokenMap } from '../bind/tokens.ts';
import { ExprError, interpolate, resolveValue, truthy, type EvalContext } from '../expr/expr.ts';
import { imageInfo } from '../image/info.ts';
import type {
  Component, FlowBlock, FlowTable, GalleyPackage, Length, Node, Page, Stroke, TextNode, TextStyle,
} from '../model/types.ts';
import type { GroupItem, ImageItem, PathItem, Rect, Scene, SceneItem, ScenePage, StrokeStyle, TextItem, TextRun } from '../scene/types.ts';
import { FontRegistry } from '../text/fonts.ts';
import { Shaper, type FontSpec, type Line } from '../text/shape.ts';
import { Diagnostics } from '../util/diagnostics.ts';
import { mergePatch } from '../util/json.ts';
import { PAGE_PRESETS, PT_PER, toPt } from '../util/units.ts';
import { cmdBounds, ellipseCmds, parsePathData, rectCmds, transformCmds } from './path.ts';

export interface LayoutOptions {
  locale?: string;
  theme?: string;
  /** JSON Merge Patch applied over data.json. */
  data?: Record<string, unknown>;
}

export interface LayoutResult {
  scene: Scene;
  diagnostics: Diagnostics;
  /** Resolved data actually used. */
  data: Record<string, unknown>;
  locale: string;
}

interface Ctx {
  pkg: GalleyPackage;
  units: string;
  tokens: TokenMap;
  shaper: Shaper;
  diags: Diagnostics;
  locale: string;
  page?: string;
  imageCache: Map<string, { width: number; height: number } | null>;
}

type Scope = Record<string, unknown>;

export function resolvePageSize(page: Page, units: string): { width: number; height: number } {
  const s = page.size ?? {};
  let w: number, h: number;
  if (s.preset) {
    const p = PAGE_PRESETS[s.preset];
    if (!p) throw new ExprError(`Unknown page preset "${s.preset}"`);
    [w, h] = p.map((mm) => mm * PT_PER.mm);
  } else {
    w = toPt(s.width, units); h = toPt(s.height, units);
  }
  if (s.orientation === 'landscape' && w < h) [w, h] = [h, w];
  if (s.orientation === 'portrait' && w > h) [w, h] = [h, w];
  return { width: w, height: h };
}

export function layout(pkg: GalleyPackage, opts: LayoutOptions = {}): LayoutResult {
  const diags = new Diagnostics();
  const locale = opts.locale ?? pkg.manifest.lang ?? 'en';
  const themeName = opts.theme ?? pkg.manifest.theme;
  const theme = themeName ? pkg.themes[themeName] : undefined;
  if (themeName && !theme) diags.error('theme.missing', `Theme "${themeName}" not found in themes/`, { target: themeName });
  let tokens: TokenMap;
  try {
    tokens = flattenTokens(pkg.tokens as Record<string, unknown>, theme as Record<string, unknown>);
  } catch (e) {
    diags.error('token.cycle', (e as Error).message);
    tokens = new Map();
  }
  const reg = FontRegistry.fromPackage(pkg, (family, msg) => diags.error('font.load', `Font family "${family}": ${msg}`, { target: family }));
  const data = (opts.data ? mergePatch(pkg.data ?? {}, opts.data) : pkg.data ?? {}) as Record<string, unknown>;
  const ctx: Ctx = { pkg, units: pkg.document.units ?? 'mm', tokens, shaper: new Shaper(reg), diags, locale, imageCache: new Map() };
  if (locale !== pkg.manifest.lang && !pkg.locales[locale] && Object.keys(pkg.locales).length) {
    diags.error('locale.missing', `No locales/${locale}.json for requested locale`, { target: locale });
  }
  const strings = pkg.locales[locale] ?? pkg.locales[pkg.manifest.lang] ?? {};
  const baseScope: Scope = {
    ...data,
    $t: strings,
    $doc: { title: pkg.manifest.title, lang: pkg.manifest.lang, locale, version: pkg.manifest.version },
  };

  const pages: ScenePage[] = [];
  for (const page of pkg.document.pages ?? []) {
    ctx.page = page.id;
    try {
      pages.push(...layoutPage(ctx, page, baseScope, pages.length));
    } catch (e) {
      diags.error('layout.failed', `Page ${page.id}: ${(e as Error).message}`, { page: page.id });
    }
  }
  return { scene: { title: interpolateSafe(ctx, pkg.manifest.title, baseScope, 'manifest.title'), lang: locale, pages }, diagnostics: diags, data, locale };
}

// ---------- value resolution ----------

function evalCtx(ctx: Ctx, scope: Scope, target: string): EvalContext {
  return {
    scope, locale: ctx.locale,
    onMissing: (path) => {
      if (path.startsWith('$t.')) ctx.diags.error('locale.missing-string', `Missing translation "${path.slice(3)}" for locale ${ctx.locale}`, { target, page: ctx.page, detail: { key: path.slice(3) }, hint: `set_locale_string locale=${ctx.locale} key=${path.slice(3)}` });
    },
  };
}

function R(ctx: Ctx, v: unknown, scope: Scope, target: string): unknown {
  let out: unknown;
  try {
    out = resolveValue(v, evalCtx(ctx, scope, target));
  } catch (e) {
    ctx.diags.error('expr.error', `${target}: ${(e as Error).message}`, { target, page: ctx.page, detail: { expression: v } });
    return undefined;
  }
  for (let i = 0; i < 8; i++) {
    const ref = tokenRef(out);
    if (!ref) break;
    if (!ctx.tokens.has(ref)) { ctx.diags.error('token.missing', `Unknown design token {${ref}}`, { target, page: ctx.page }); return undefined; }
    out = ctx.tokens.get(ref);
  }
  return out;
}

function interpolateSafe(ctx: Ctx, s: string, scope: Scope, target: string): string {
  try { return interpolate(s ?? '', evalCtx(ctx, scope, target)); } catch (e) {
    ctx.diags.error('expr.error', `${target}: ${(e as Error).message}`, { target, page: ctx.page });
    return '';
  }
}

function L(ctx: Ctx, v: Length | undefined, scope: Scope, target: string, fallback = 0): number {
  if (v === undefined) return fallback;
  const r = R(ctx, v, scope, target);
  try { return toPt(r as Length, ctx.units, fallback); } catch (e) {
    ctx.diags.error('length.invalid', `${target}: ${(e as Error).message}`, { target, page: ctx.page });
    return fallback;
  }
}

function C(ctx: Ctx, v: string | undefined, scope: Scope, target: string): Color | undefined {
  if (v === undefined) return undefined;
  const r = R(ctx, v, scope, target);
  if (r === undefined || r === null) return undefined;
  const c = parseColor(String(r));
  if (c === undefined) { ctx.diags.error('color.invalid', `${target}: invalid color "${String(r)}"`, { target, page: ctx.page }); return undefined; }
  return c ?? undefined;
}

function strokeOf(ctx: Ctx, s: Stroke | undefined, scope: Scope, target: string): StrokeStyle | undefined {
  if (!s) return undefined;
  const color = C(ctx, s.color, scope, target);
  if (!color) return undefined;
  return { color, width: L(ctx, s.width, scope, target, 1), dash: s.dash?.map((d) => L(ctx, d, scope, target)) };
}

function isVisible(ctx: Ctx, v: unknown, scope: Scope, target: string): boolean {
  if (v === undefined) return true;
  if (typeof v === 'boolean') return v;
  return truthy(R(ctx, v, scope, target));
}

// ---------- pages ----------

function layoutPage(ctx: Ctx, page: Page, scope: Scope, startIndex: number): ScenePage[] {
  const size = resolvePageSize(page, ctx.units);
  const base = {
    source: page.id, width: size.width, height: size.height,
    bleed: L(ctx, page.bleed, scope, `${page.id}.bleed`), safeArea: L(ctx, page.safeArea, scope, `${page.id}.safeArea`),
    background: C(ctx, page.background, scope, `${page.id}.background`),
  };
  if (!page.flow) {
    const pscope = { ...scope, $page: { number: startIndex + 1, count: 1, index: 0, isFirst: true, isLast: true } };
    return [{ ...base, id: page.id, index: startIndex, items: layoutNodes(ctx, page.children ?? [], 0, 0, pscope, '') }];
  }
  const flowPages = paginate(ctx, page, scope);
  const count = flowPages.length;
  return flowPages.map((flowItems, i) => {
    const pscope = { ...scope, $page: { number: i + 1, count, index: i, isFirst: i === 0, isLast: i === count - 1 } };
    return {
      ...base, id: i === 0 ? page.id : `${page.id}~${i + 1}`, index: startIndex + i,
      items: [...layoutNodes(ctx, page.children ?? [], 0, 0, pscope, ''), ...flowItems],
    };
  });
}

// ---------- fixed nodes ----------

function layoutNodes(ctx: Ctx, nodes: Node[], ox: number, oy: number, scope: Scope, prefix: string): SceneItem[] {
  const out: SceneItem[] = [];
  for (const n of nodes) {
    const id = prefix + n.id;
    if (!isVisible(ctx, n.visible, scope, id)) continue;
    const item = layoutNode(ctx, n, ox, oy, scope, prefix, id);
    if (item) out.push(...(Array.isArray(item) ? item : [item]));
  }
  return out;
}

function boxOf(ctx: Ctx, n: { x?: Length; y?: Length; width?: Length; height?: Length }, ox: number, oy: number, scope: Scope, id: string): Rect {
  return { x: ox + L(ctx, n.x, scope, id), y: oy + L(ctx, n.y, scope, id), width: L(ctx, n.width, scope, id), height: L(ctx, n.height, scope, id) };
}

function layoutNode(ctx: Ctx, n: Node, ox: number, oy: number, scope: Scope, prefix: string, id: string): SceneItem | SceneItem[] | undefined {
  const opacity = n.opacity ?? 1;
  const decorative = !!n.a11y?.decorative || n.role === 'decoration';
  switch (n.type) {
    case 'rect': case 'ellipse': {
      const b = boxOf(ctx, n, ox, oy, scope, id);
      const cmds = n.type === 'rect' ? rectCmds(b.x, b.y, b.width, b.height, L(ctx, n.radius, scope, id)) : ellipseCmds(b.x, b.y, b.width, b.height);
      return pathItem(id, cmds, C(ctx, n.fill, scope, id), strokeOf(ctx, n.stroke, scope, id), opacity, decorative);
    }
    case 'line': {
      const cmds = [
        { op: 'M' as const, x: ox + L(ctx, n.x1, scope, id), y: oy + L(ctx, n.y1, scope, id) },
        { op: 'L' as const, x: ox + L(ctx, n.x2, scope, id), y: oy + L(ctx, n.y2, scope, id) },
      ];
      return pathItem(id, cmds, undefined, strokeOf(ctx, n.stroke, scope, id), opacity, decorative);
    }
    case 'path': {
      const b = boxOf(ctx, n, ox, oy, scope, id);
      const [vx, vy, vw, vh] = n.viewBox ?? [0, 0, 1, 1];
      let cmds;
      try { cmds = parsePathData(String(R(ctx, n.d, scope, id) ?? '')); } catch (e) {
        ctx.diags.error('path.invalid', `${id}: ${(e as Error).message}`, { target: id, page: ctx.page }); return undefined;
      }
      // Uniform scale (like SVG preserveAspectRatio xMidYMid meet).
      const s = Math.min(b.width / vw, b.height / vh);
      const tx = b.x + (b.width - vw * s) / 2 - vx * s, ty = b.y + (b.height - vh * s) / 2 - vy * s;
      const item = pathItem(id, transformCmds(cmds, s, s, tx, ty), C(ctx, n.fill, scope, id), strokeOf(ctx, n.stroke, scope, id), opacity, decorative);
      item.fillRule = n.fillRule;
      return item;
    }
    case 'text': return layoutFixedText(ctx, n, ox, oy, scope, id);
    case 'image': return layoutImage(ctx, n, boxOf(ctx, n, ox, oy, scope, id), scope, id, opacity, decorative);
    case 'group': {
      const b = boxOf(ctx, n, ox, oy, scope, id);
      const items = layoutNodes(ctx, n.children ?? [], b.x, b.y, scope, prefix);
      const g: GroupItem = { kind: 'group', node: id, opacity, items, bounds: unionBounds(items), clip: n.clip && b.width > 0 && b.height > 0 ? b : undefined };
      return g;
    }
    case 'instance': {
      const comp: Component | undefined = ctx.pkg.document.components?.[n.component];
      if (!comp) { ctx.diags.error('component.missing', `${id}: unknown component "${n.component}"`, { target: id, page: ctx.page }); return undefined; }
      const params: Record<string, unknown> = {};
      for (const [k, def] of Object.entries(comp.params ?? {})) params[k] = def.default;
      for (const [k, v] of Object.entries(n.params ?? {})) params[k] = R(ctx, v, scope, `${id}.params.${k}`);
      const x = ox + L(ctx, n.x, scope, id), y = oy + L(ctx, n.y, scope, id);
      const items = layoutNodes(ctx, comp.children, x, y, { ...scope, $params: params }, `${id}/`);
      const g: GroupItem = { kind: 'group', node: id, opacity, items, bounds: unionBounds(items) };
      return g;
    }
    default:
      ctx.diags.error('node.unknown-type', `${id}: unknown node type "${(n as Node).type}"`, { target: id, page: ctx.page });
      return undefined;
  }
}

function pathItem(id: string, cmds: PathItem['cmds'], fill: Color | undefined, stroke: StrokeStyle | undefined, opacity: number, decorative: boolean): PathItem {
  const b = cmdBounds(cmds);
  const hw = stroke ? stroke.width / 2 : 0;
  return { kind: 'path', node: id, cmds, fill, stroke, opacity, decorative, bounds: { x: b.x - hw, y: b.y - hw, width: b.width + 2 * hw, height: b.height + 2 * hw } };
}

function unionBounds(items: SceneItem[]): Rect {
  if (!items.length) return { x: 0, y: 0, width: 0, height: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    const b = it.kind === 'image' ? it.clip : it.bounds;
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

// ---------- images ----------

function layoutImage(ctx: Ctx, n: { asset: string; fit?: string; shape?: string; a11y?: { alt?: string } }, box: Rect, scope: Scope, id: string, opacity: number, decorative: boolean): ImageItem | undefined {
  const assetId = R(ctx, n.asset, scope, id);
  if (!assetId) return undefined; // unbound optional image: nothing to draw
  const asset = ctx.pkg.manifest.assets?.[String(assetId)];
  if (!asset) { ctx.diags.error('asset.missing', `${id}: asset "${String(assetId)}" is not declared in manifest.assets`, { target: id, page: ctx.page }); return undefined; }
  const key = String(assetId);
  if (!ctx.imageCache.has(key)) {
    const bytes = ctx.pkg.files.get(asset.path);
    let info: { width: number; height: number } | null = null;
    if (bytes) {
      try { info = imageInfo(bytes); } catch (e) { ctx.diags.error('image.unsupported', `${key}: ${(e as Error).message}`, { target: key }); }
    }
    ctx.imageCache.set(key, info);
  }
  const info = ctx.imageCache.get(key);
  if (!info) return undefined;
  const fit = n.fit ?? 'cover';
  let pw = box.width, ph = box.height;
  if (fit !== 'fill') {
    const s = fit === 'cover' ? Math.max(box.width / info.width, box.height / info.height) : Math.min(box.width / info.width, box.height / info.height);
    pw = info.width * s; ph = info.height * s;
  }
  const placement = { x: box.x + (box.width - pw) / 2, y: box.y + (box.height - ph) / 2, width: pw, height: ph };
  const alt = n.a11y?.alt ? interpolateSafe(ctx, n.a11y.alt, scope, id) : undefined;
  const clip = fit === 'contain' ? placement : box;
  return {
    kind: 'image', node: id, asset: key, placement, clip, clipShape: n.shape === 'ellipse' ? 'ellipse' : 'rect',
    opacity, alt, decorative, pixelWidth: info.width, pixelHeight: info.height, bounds: clip,
  };
}

// ---------- text ----------

interface ResolvedStyle {
  spec: FontSpec;
  lineHeight: number;
  color: Color;
  align: 'left' | 'center' | 'right';
  valign: 'top' | 'middle' | 'bottom';
  transform: string;
}

function resolveStyle(ctx: Ctx, style: string | TextStyle | undefined, override: TextStyle | undefined, scope: Scope, id: string): ResolvedStyle {
  let s: TextStyle = {};
  if (typeof style === 'string') {
    const named = ctx.pkg.document.styles?.[style];
    if (!named) ctx.diags.error('style.missing', `${id}: unknown text style "${style}"`, { target: id, page: ctx.page });
    s = { ...named };
  } else if (style) s = { ...style };
  if (override) s = { ...s, ...override };
  const famRaw = R(ctx, s.fontFamily, scope, id) ?? Object.keys(ctx.pkg.document.fonts ?? {})[0];
  const families = (Array.isArray(famRaw) ? famRaw : [famRaw]).map(String);
  for (const f of families) if (!ctx.shaper.reg.has(f)) ctx.diags.error('font.missing', `${id}: font family "${f}" is not embedded in the package`, { target: id, page: ctx.page, hint: 'Add the font file to fonts/ and declare it in document.fonts.' });
  const size = L(ctx, s.fontSize, scope, id, 12);
  return {
    spec: {
      families, size,
      weight: Number(R(ctx, s.fontWeight, scope, id) ?? 400),
      style: (R(ctx, s.fontStyle, scope, id) as 'normal' | 'italic') ?? 'normal',
      letterSpacing: L(ctx, s.letterSpacing, scope, id, 0),
    },
    lineHeight: Number(R(ctx, s.lineHeight, scope, id) ?? 1.2),
    color: C(ctx, s.color, scope, id) ?? { space: 'rgb', c: [0, 0, 0], alpha: 1 },
    align: (R(ctx, s.align, scope, id) as ResolvedStyle['align']) ?? 'left',
    valign: (R(ctx, s.valign, scope, id) as ResolvedStyle['valign']) ?? 'top',
    transform: String(R(ctx, s.textTransform, scope, id) ?? 'none'),
  };
}

function transformText(s: string, t: string, locale: string): string {
  const out = t === 'uppercase' ? s.toLocaleUpperCase(locale) : t === 'lowercase' ? s.toLocaleLowerCase(locale) : s;
  return glueShortWords(out, locale);
}

/**
 * Typographic rule for Polish, Czech and Slovak: one-letter words (prepositions
 * and conjunctions) must not end a line, so they are bound to the next word
 * with a no-break space.
 */
const SHORT_WORDS: Record<string, RegExp> = {
  pl: /(^|[\s(\u00a0])([aiouwzAIOUWZ]) /g,
  cs: /(^|[\s(\u00a0])([aikosuvzAIKOSUVZ]) /g,
  sk: /(^|[\s(\u00a0])([aikosuvzAIKOSUVZ]) /g,
};
function glueShortWords(s: string, locale: string): string {
  const re = SHORT_WORDS[locale.split('-')[0]];
  if (!re) return s;
  // Run twice so chains like "i w domu" are fully bound.
  return s.replace(re, '$1$2\u00a0').replace(re, '$1$2\u00a0');
}

function metrics(ctx: Ctx, st: ResolvedStyle): { ascent: number; descent: number } {
  const face = ctx.shaper.faces(st.spec)[0];
  if (!face) return { ascent: st.spec.size * 0.8, descent: st.spec.size * 0.2 };
  const k = st.spec.size / face.unitsPerEm;
  return { ascent: face.ascent * k, descent: -face.descent * k };
}

function reportMissing(ctx: Ctx, missing: number[], id: string, families: string[]): void {
  if (!missing.length) return;
  const chars = missing.map((cp) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')} "${String.fromCodePoint(cp)}"`);
  ctx.diags.error('font.missing-glyph', `${id}: no glyph in ${families.join(', ')} for ${chars.join(', ')}`, { target: id, page: ctx.page, detail: { codePoints: missing } });
}

/** Lines -> positioned TextItem. `top` is the y of the first line box. */
function linesToItem(ctx: Ctx, id: string, lines: Line[], st: ResolvedStyle, frame: Rect, top: number, opacity: number, text: string): TextItem {
  const lh = st.spec.size * st.lineHeight;
  const { ascent, descent } = metrics(ctx, st);
  const runs: TextRun[] = [];
  let maxW = 0;
  lines.forEach((line, i) => {
    const baseline = top + i * lh + (lh - (ascent + descent)) / 2 + ascent;
    const dx = st.align === 'center' ? (frame.width - line.width) / 2 : st.align === 'right' ? frame.width - line.width : 0;
    maxW = Math.max(maxW, line.width);
    for (const g of line.glyphs) {
      let run = runs[runs.length - 1];
      if (!run || run.face !== g.face || run.size !== st.spec.size) { run = { face: g.face, size: st.spec.size, glyphs: [] }; runs.push(run); }
      run.glyphs.push({ gid: g.gid, x: frame.x + dx + g.x, y: baseline - g.dy, codePoints: g.codePoints });
    }
  });
  const bx = st.align === 'center' ? frame.x + (frame.width - maxW) / 2 : st.align === 'right' ? frame.x + frame.width - maxW : frame.x;
  return { kind: 'text', node: id, runs, color: st.color, opacity, text, frame, bounds: { x: bx, y: top, width: maxW, height: lines.length * lh } };
}

function layoutFixedText(ctx: Ctx, n: TextNode, ox: number, oy: number, scope: Scope, id: string): SceneItem | undefined {
  const auto = n.height === 'auto';
  const frame = boxOf(ctx, auto ? { ...n, height: 0 } : n, ox, oy, scope, id);
  let st = resolveStyle(ctx, n.style, n.styleOverride, scope, id);
  const text = transformText(interpolateSafe(ctx, n.content ?? '', scope, id), st.transform, ctx.locale);
  if (text === '') return undefined;
  const fits = (s: ResolvedStyle) => {
    const w = ctx.shaper.wrap(text, s.spec, frame.width);
    const h = w.lines.length * s.spec.size * s.lineHeight;
    const ok = (auto || h <= frame.height + 0.01) && (!n.maxLines || w.lines.length <= n.maxLines) && !w.overlong;
    return { w, h, ok };
  };
  let res = fits(st);
  if (auto) frame.height = res.h;
  const originalSize = st.spec.size;
  if (!res.ok && n.fit?.mode === 'shrink') {
    const min = L(ctx, n.fit.minFontSize, scope, id, originalSize * 0.5);
    // Binary search on 0.1 pt steps for the largest size that fits.
    let lo = Math.round(min * 10), hi = Math.round(originalSize * 10) - 1, best: typeof res | undefined, bestSt = st;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const trial = { ...st, spec: { ...st.spec, size: mid / 10 } };
      const r = fits(trial);
      if (r.ok) { best = r; bestSt = trial; lo = mid + 1; } else hi = mid - 1;
    }
    if (best) { res = best; st = bestSt; ctx.diags.info('text.shrunk', `${id}: font size reduced from ${originalSize.toFixed(1)}pt to ${st.spec.size.toFixed(1)}pt to fit`, { target: id, page: ctx.page, detail: { from: originalSize, to: st.spec.size } }); }
    else { st = { ...st, spec: { ...st.spec, size: min } }; res = fits(st); }
  }
  reportMissing(ctx, res.w.missing, id, st.spec.families);
  if (res.w.overlong) ctx.diags.warn('text.word-broken', `${id}: a word is wider than its frame and was broken mid-word`, { target: id, page: ctx.page });
  if (!res.ok) {
    ctx.diags.error('text.overflow', `${id}: text needs ${(res.h / PT_PER.mm).toFixed(1)}mm but the frame is ${(frame.height / PT_PER.mm).toFixed(1)}mm high (${res.w.lines.length} lines)`, {
      target: id, page: ctx.page, detail: { neededPt: res.h, availablePt: frame.height, lines: res.w.lines.length, maxLines: n.maxLines },
      hint: n.fit?.mode === 'shrink' ? 'Shorten the text or lower fit.minFontSize.' : 'Shorten the text, enlarge the frame, or set fit: {mode: "shrink"}.',
    });
  }
  const lh = st.spec.size * st.lineHeight;
  const total = res.w.lines.length * lh;
  const top = st.valign === 'middle' ? frame.y + (frame.height - total) / 2 : st.valign === 'bottom' ? frame.y + frame.height - total : frame.y;
  const item = linesToItem(ctx, id, res.w.lines, st, frame, top, n.opacity ?? 1, text);
  if (n.overflow === 'clip' && !res.ok) return { kind: 'group', node: id, opacity: 1, items: [item], clip: frame, bounds: frame };
  checkContrast(ctx, id, st.color, st.spec.size, st.spec.weight);
  return item;
}

function checkContrast(ctx: Ctx, id: string, color: Color, size: number, weight: number): void {
  // Without a full compositing model the only safe background assumption is the page (white).
  const white: Color = { space: 'rgb', c: [1, 1, 1], alpha: 1 };
  const ratio = contrastRatio(color, white);
  const large = size >= 18 || (size >= 14 && weight >= 700);
  if (ratio < (large ? 3 : 4.5) && color.alpha > 0) {
    ctx.diags.add({ code: 'a11y.contrast', severity: 'info', kind: 'advice', message: `${id}: contrast ${ratio.toFixed(2)}:1 against white is below WCAG AA (if placed on white)`, target: id, page: ctx.page });
  }
}

// ---------- measuring (auto heights) ----------

/** Height of a text node: its declared height, or the wrapped text height for "auto". */
function textHeight(ctx: Ctx, n: TextNode, scope: Scope, id: string): number {
  if (n.height !== 'auto') return L(ctx, n.height, scope, id);
  const st = resolveStyle(ctx, n.style, n.styleOverride, scope, id);
  const text = transformText(interpolateSafe(ctx, n.content ?? '', scope, id), st.transform, ctx.locale);
  if (text === '') return 0;
  return ctx.shaper.wrap(text, st.spec, L(ctx, n.width, scope, id)).lines.length * st.spec.size * st.lineHeight;
}

/** Lowest bottom edge (relative to the parent origin) of the visible nodes. */
function nodesBottom(ctx: Ctx, nodes: Node[], scope: Scope, prefix: string): number {
  let bottom = 0;
  for (const n of nodes) {
    const id = prefix + n.id;
    if (!isVisible(ctx, n.visible, scope, id)) continue;
    let b = 0;
    if (n.type === 'line') b = Math.max(L(ctx, n.y1, scope, id), L(ctx, n.y2, scope, id));
    else if (n.type === 'text') b = textHeight(ctx, n, scope, id) > 0 ? L(ctx, n.y, scope, id) + textHeight(ctx, n, scope, id) : 0;
    else if (n.type === 'group') b = L(ctx, n.y, scope, id) + (n.height !== undefined ? L(ctx, n.height, scope, id) : nodesBottom(ctx, n.children ?? [], scope, prefix));
    else if (n.type === 'instance') b = L(ctx, n.y, scope, id) + L(ctx, ctx.pkg.document.components?.[n.component]?.height, scope, id);
    else b = L(ctx, (n as { y?: Length }).y, scope, id) + L(ctx, (n as { height?: Length }).height, scope, id);
    bottom = Math.max(bottom, b);
  }
  return bottom;
}

function boxHeight(ctx: Ctx, block: FlowBlock & { type: 'box' }, scope: Scope): number {
  return block.height === 'auto' ? nodesBottom(ctx, block.children ?? [], scope, '') : L(ctx, block.height, scope, block.id);
}

/** Minimum height a block needs at the top of where it is placed (for keepWithNext). */
function blockLead(ctx: Ctx, block: FlowBlock, scope: Scope, width: number): number {
  switch (block.type) {
    case 'box': return boxHeight(ctx, block, scope);
    case 'spacer': return L(ctx, block.height, scope, block.id);
    case 'text': {
      const st = resolveStyle(ctx, block.style, block.styleOverride, scope, block.id);
      const text = transformText(interpolateSafe(ctx, block.content ?? '', scope, block.id), st.transform, ctx.locale);
      return Math.min(2, ctx.shaper.wrap(text, st.spec, width).lines.length) * st.spec.size * st.lineHeight;
    }
    case 'table': {
      const st = resolveStyle(ctx, block.cellStyle, undefined, scope, block.id);
      const pad = L(ctx, block.cellPadding, scope, block.id, 4);
      return 2 * (st.spec.size * st.lineHeight + 2 * pad);
    }
    default: return 0;
  }
}

// ---------- flow ----------

function paginate(ctx: Ctx, page: Page, scope: Scope): SceneItem[][] {
  const flow = page.flow!;
  const area = boxOf(ctx, flow.area, 0, 0, scope, `${page.id}.flow.area`);
  const bottom = area.y + area.height;
  const pages: SceneItem[][] = [[]];
  let y = area.y;
  const cur = () => pages[pages.length - 1];
  const newPage = () => { pages.push([]); y = area.y; };
  const atTop = () => y === area.y;
  const MAX_PAGES = 500;

  const placeLines = (id: string, lines: Line[], st: ResolvedStyle, text: string) => {
    const lh = st.spec.size * st.lineHeight;
    let i = 0;
    while (i < lines.length) {
      let fit = Math.floor((bottom - y + 0.01) / lh);
      if (fit <= 0) { if (atTop()) fit = 1; else { newPage(); continue; } }
      // Widow/orphan control: avoid leaving a single line at the end or start of a page.
      const remaining = lines.length - i;
      if (fit < remaining && remaining > 2) {
        if (fit === 1 && !atTop()) { newPage(); continue; }
        if (remaining - fit === 1) fit -= 1;
      }
      const chunk = lines.slice(i, i + fit);
      const frame = { x: area.x, y, width: area.width, height: chunk.length * lh };
      cur().push(linesToItem(ctx, id, chunk, st, frame, y, 1, chunk.map((l) => l.text).join('\n')));
      y += chunk.length * lh;
      i += chunk.length;
      if (i < lines.length) newPage();
      if (pages.length > MAX_PAGES) throw new Error(`Flow exceeded ${MAX_PAGES} pages`);
    }
    if (lines.length === 0) void text;
  };

  const blocks = (flow.content ?? []).filter((b) => isVisible(ctx, b.visible, scope, b.id));
  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi];
    const before = L(ctx, block.spaceBefore, scope, block.id);
    if (!atTop()) y += before;
    const next = blocks[bi + 1];
    if (block.keepWithNext && next && !atTop()) {
      // A text block must fit whole (capped at a page); other blocks need their lead height.
      const ownFull = block.type === 'text' ? (() => {
        const st = resolveStyle(ctx, block.style, block.styleOverride, scope, block.id);
        const text = transformText(interpolateSafe(ctx, block.content ?? '', scope, block.id), st.transform, ctx.locale);
        return Math.min(area.height, ctx.shaper.wrap(text, st.spec, area.width).lines.length * st.spec.size * st.lineHeight);
      })() : blockLead(ctx, block, scope, area.width);
      const need = ownFull + L(ctx, block.spaceAfter, scope, block.id) + L(ctx, next.spaceBefore, scope, next.id) + blockLead(ctx, next, scope, area.width);
      if (y + need > bottom + 0.01 && need <= area.height) newPage();
    }
    switch (block.type) {
      case 'text': {
        const st = resolveStyle(ctx, block.style, block.styleOverride, scope, block.id);
        const text = transformText(interpolateSafe(ctx, block.content ?? '', scope, block.id), st.transform, ctx.locale);
        const w = ctx.shaper.wrap(text, st.spec, area.width);
        reportMissing(ctx, w.missing, block.id, st.spec.families);
        placeLines(block.id, w.lines, st, text);
        break;
      }
      case 'table': y = layoutTable(ctx, block, area, scope, { get y() { return y; }, set y(v) { y = v; }, cur, newPage, atTop, pages }); break;
      case 'box': {
        const h = boxHeight(ctx, block, scope);
        if (y + h > bottom + 0.01 && !atTop()) newPage();
        if (h > area.height) ctx.diags.error('flow.box-too-tall', `${block.id}: box is taller than the flow area`, { target: block.id, page: page.id });
        cur().push(...layoutNodes(ctx, block.children ?? [], area.x, y, scope, ''));
        y += h;
        break;
      }
      case 'spacer': {
        const h = L(ctx, block.height, scope, block.id);
        if (y + h > bottom) newPage(); else y += h;
        break;
      }
      case 'page-break': if (!atTop()) newPage(); break;
      default: ctx.diags.error('node.unknown-type', `${(block as FlowBlock).id}: unknown flow block type "${(block as FlowBlock).type}"`, { target: (block as FlowBlock).id, page: page.id });
    }
    y += L(ctx, block.spaceAfter, scope, block.id);
    if (pages.length > MAX_PAGES) throw new Error(`Flow exceeded ${MAX_PAGES} pages`);
  }
  return pages;
}

interface FlowCursor { y: number; cur: () => SceneItem[]; newPage: () => void; atTop: () => boolean; pages: SceneItem[][]; }

function layoutTable(ctx: Ctx, t: FlowTable, area: Rect, scope: Scope, fc: FlowCursor): number {
  const bottom = area.y + area.height;
  const pad = L(ctx, t.cellPadding, scope, t.id, 4);
  const rows = R(ctx, t.rows, scope, t.id);
  if (!Array.isArray(rows)) {
    ctx.diags.error('binding.not-array', `${t.id}: rows expression "${t.rows}" did not produce an array`, { target: t.id, page: ctx.page });
    return fc.y;
  }
  const columns = t.columns.filter((c) => isVisible(ctx, c.visible, scope, `${t.id}.${c.id}`));
  // Column widths: fixed lengths first, then "fr" shares of the remainder.
  const fixed = columns.map((c) => (typeof c.width === 'string' && c.width.endsWith('fr') ? null : L(ctx, c.width, scope, `${t.id}.${c.id}`)));
  const frs = columns.map((c) => (typeof c.width === 'string' && c.width.endsWith('fr') ? Number(c.width.slice(0, -2)) || 1 : 0));
  const rest = area.width - fixed.reduce((s: number, v) => s + (v ?? 0), 0);
  const frTotal = frs.reduce((a, b) => a + b, 0) || 1;
  const widths = fixed.map((v, i) => v ?? Math.max(0, (rest * frs[i]) / frTotal));
  if (rest < -0.01) ctx.diags.error('table.too-wide', `${t.id}: fixed column widths exceed the flow width`, { target: t.id, page: ctx.page });
  const headSt = resolveStyle(ctx, t.headerStyle ?? t.cellStyle, undefined, scope, t.id);
  const cellSt = resolveStyle(ctx, t.cellStyle, undefined, scope, t.id);
  const detailSt = t.detailStyle ? resolveStyle(ctx, t.detailStyle, undefined, scope, t.id) : cellSt;
  const rule = strokeOf(ctx, t.rule, scope, t.id);
  const headFill = C(ctx, t.headerFill, scope, t.id);
  const frame = strokeOf(ctx, t.frame, scope, t.id);
  const colRule = strokeOf(ctx, t.columnRule, scope, t.id);
  let segTop = fc.y;
  let segN = 0;
  const closeFrame = () => {
    if (frame && fc.y > segTop + 0.01) fc.cur().push(pathItem(`${t.id}/frame${segN ? `~${segN + 1}` : ''}`, rectCmds(area.x, segTop, area.width, fc.y - segTop), undefined, frame, 1, true));
    segN++;
  };
  const stripe = C(ctx, t.stripeFill, scope, t.id);

  // A cell is a list of lines, each with its own style (value lines, then detail lines).
  type CellLine = { line: Line; st: ResolvedStyle; text: string };
  const lh = (st: ResolvedStyle) => st.spec.size * st.lineHeight;
  const cellHeight = (lines: CellLine[]) => lines.reduce((h, l) => h + lh(l.st), 0);
  const wrapCell = (parts: { text: string; st: ResolvedStyle }[], i: number, target: string): CellLine[] => {
    const out: CellLine[] = [];
    for (const p of parts) {
      const text = transformText(p.text, p.st.transform, ctx.locale);
      if (text === '') continue;
      const w = ctx.shaper.wrap(text, p.st.spec, Math.max(1, widths[i] - 2 * pad));
      reportMissing(ctx, w.missing, target, p.st.spec.families);
      for (const line of w.lines) out.push({ line, st: p.st, text: line.text });
    }
    return out;
  };
  const rowHeight = (cells: CellLine[][], min = cellSt) => Math.max(...cells.map(cellHeight), lh(min)) + 2 * pad;
  const drawRow = (cells: CellLine[][], h: number, idPrefix: string, align: (i: number) => ResolvedStyle['align'], fill?: Color) => {
    const y = fc.y;
    if (fill) fc.cur().push(pathItem(`${idPrefix}/bg`, rectCmds(area.x, y, area.width, h), fill, undefined, 1, true));
    let x = area.x;
    cells.forEach((lines, i) => {
      const col = columns[i];
      let top = y + pad;
      // Consecutive lines with the same style become one text item.
      for (let k = 0; k < lines.length;) {
        let e = k;
        while (e < lines.length && lines[e].st === lines[k].st) e++;
        const seg = lines.slice(k, e);
        const st = { ...seg[0].st, align: align(i) };
        const segH = cellHeight(seg);
        const whole = k === 0 && e === lines.length;
        const frame = { x: x + pad, y: top, width: widths[i] - 2 * pad, height: whole ? h - 2 * pad : segH };
        const sid = k === 0 ? `${idPrefix}/${col.id}` : `${idPrefix}/${col.id}/detail`;
        fc.cur().push(linesToItem(ctx, sid, seg.map((l) => l.line), st, frame, top, 1, seg.map((l) => l.text).join('\n')));
        top += segH;
        k = e;
      }
      x += widths[i];
    });
    if (rule) fc.cur().push(pathItem(`${idPrefix}/rule`, [{ op: 'M', x: area.x, y: y + h }, { op: 'L', x: area.x + area.width, y: y + h }], undefined, rule, 1, true));
    if (colRule) {
      let cx = area.x;
      for (let i = 0; i < cells.length - 1; i++) {
        cx += widths[i];
        fc.cur().push(pathItem(`${idPrefix}/col-rule/${i + 1}`, [{ op: 'M', x: cx, y }, { op: 'L', x: cx, y: y + h }], undefined, colRule, 1, true));
      }
    }
    fc.y = y + h;
  };
  const headCells = columns.map((c, i) => wrapCell([{ text: interpolateSafe(ctx, c.header, scope, `${t.id}.${c.id}.header`), st: headSt }], i, `${t.id}/header/${c.id}`));
  const headH = rowHeight(headCells, headSt);
  const drawHeader = () => drawRow(headCells, headH, `${t.id}/header`, (i) => columns[i].align ?? headSt.align, headFill);
  const bodyAlign = (i: number) => columns[i].align ?? cellSt.align;
  const breakPage = () => { closeFrame(); fc.newPage(); segTop = fc.y; if (t.repeatHeader !== false) drawHeader(); };

  if (fc.y + headH * 2 > bottom && !fc.atTop()) fc.newPage();
  segTop = fc.y;
  drawHeader();
  const as = t.as ?? 'row';
  const minSplit = 2 * lh(cellSt) + 2 * pad; // never leave a sliver of a row
  rows.forEach((row, i) => {
    const rscope = { ...scope, [as]: row, $index: i, $number: i + 1 };
    const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
    let cells = columns.map((c, ci) => wrapCell([
      { text: str(R(ctx, c.value, rscope, `${t.id}.${c.id}`)), st: cellSt },
      { text: c.detail ? str(R(ctx, c.detail, rscope, `${t.id}.${c.id}.detail`)) : '', st: detailSt },
    ], ci, `${t.id}/${i}/${c.id}`));
    const fill = stripe && i % 2 === 1 ? stripe : undefined;
    const pageBody = area.height - (t.repeatHeader !== false ? headH : 0);
    let part = 0;
    for (;;) {
      const h = rowHeight(cells);
      const space = bottom - fc.y;
      if (h <= space + 0.01) { drawRow(cells, h, part ? `${t.id}/${i}~${part + 1}` : `${t.id}/${i}`, bodyAlign, fill); break; }
      const mustSplit = h > pageBody + 0.01;
      const freshPage = fc.y <= area.y + (t.repeatHeader !== false ? headH : 0) + 0.01;
      if (!(t.splitRows || mustSplit) || (space < minSplit && !freshPage)) { breakPage(); continue; }
      // Split between lines: each cell keeps the lines that fit in the remaining space.
      const avail = space - 2 * pad;
      const taken = cells.map((lines) => { let hh = 0, k = 0; while (k < lines.length && hh + lh(lines[k].st) <= avail + 0.01) { hh += lh(lines[k].st); k++; } return k; });
      if (taken.every((k) => k === 0)) {
        if (!freshPage) { breakPage(); continue; }
        ctx.diags.error('table.row-too-tall', `${t.id}: row ${i + 1} cannot be placed on a page`, { target: `${t.id}/${i}`, page: ctx.page });
        drawRow(cells, h, `${t.id}/${i}`, bodyAlign, fill);
        break;
      }
      drawRow(cells.map((lines, ci) => lines.slice(0, taken[ci])), space, part ? `${t.id}/${i}~${part + 1}` : `${t.id}/${i}`, bodyAlign, fill);
      cells = cells.map((lines, ci) => lines.slice(taken[ci]));
      part++;
      ctx.diags.info('table.row-split', `${t.id}: row ${i + 1} continues on the next page`, { target: `${t.id}/${i}`, page: ctx.page });
      breakPage();
    }
  });
  closeFrame();
  return fc.y;
}
