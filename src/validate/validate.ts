/**
 * The "compiler + linter" for documents: runs structural, data, binding,
 * layout and output checks and returns one report. Objective defects and
 * subjective advice are kept apart (Diagnostic.kind).
 */
import { layout, type LayoutOptions, type LayoutResult } from '../layout/layout.ts';
import type { ExportConfig, GalleyPackage } from '../model/types.ts';
import type { Rect, SceneItem, ScenePage, TextItem } from '../scene/types.ts';
import { validateDataAndBindings, validateStructure } from '../schema/document.ts';
import { Diagnostics, type Diagnostic } from '../util/diagnostics.ts';
import { PT_PER } from '../util/units.ts';

export interface ValidationReport {
  ok: boolean;
  errors: number;
  warnings: number;
  diagnostics: Diagnostic[];
  pages: { id: string; widthMm: number; heightMm: number; bleedMm: number }[];
  layout?: LayoutResult;
}

export interface ValidateOptions extends LayoutOptions {
  /** Export profile name from manifest.exports to check against. */
  profile?: string;
}

const IMPLEMENTED_CONFORMANCE = new Set(['none', undefined]);

export function validate(pkg: GalleyPackage, opts: ValidateOptions = {}, loadDiagnostics?: Diagnostics): ValidationReport {
  const d = new Diagnostics();
  if (loadDiagnostics) d.merge(loadDiagnostics);
  d.merge(validateStructure(pkg));
  let lr: LayoutResult | undefined;
  if (!d.errors.some((e) => e.code.startsWith('document.') || e.code === 'node.required' || e.code === 'id.duplicate')) {
    lr = layout(pkg, opts);
    d.merge(validateDataAndBindings(pkg, lr.data));
    d.merge(lr.diagnostics);
    const profiles = opts.profile ? { [opts.profile]: pkg.manifest.exports?.[opts.profile] } : pkg.manifest.exports ?? {};
    if (opts.profile && !pkg.manifest.exports?.[opts.profile]) d.error('export.profile-missing', `Export profile "${opts.profile}" is not defined in manifest.exports`);
    const printProfile = Object.values(profiles).find((p) => p?.intent === 'print');
    for (const page of lr.scene.pages) checkPage(d, page, printProfile);
    for (const [name, p] of Object.entries(profiles)) if (p) checkExport(d, name, p);
    checkLocales(d, pkg);
    checkA11y(d, pkg, lr.scene.pages);
  }
  const items = d.items;
  const errors = items.filter((x) => x.severity === 'error').length;
  return {
    ok: errors === 0,
    errors,
    warnings: items.filter((x) => x.severity === 'warning').length,
    diagnostics: items,
    pages: (lr?.scene.pages ?? []).map((p) => ({ id: p.id, widthMm: round(p.width / PT_PER.mm), heightMm: round(p.height / PT_PER.mm), bleedMm: round(p.bleed / PT_PER.mm) })),
    layout: lr,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
const EPS = 0.5; // pt tolerance

function flatten(items: SceneItem[], out: SceneItem[] = []): SceneItem[] {
  for (const it of items) { if (it.kind === 'group') flatten(it.items, out); else out.push(it); }
  return out;
}

function extent(it: SceneItem): Rect {
  return it.kind === 'image' ? it.clip : it.bounds;
}

function checkPage(d: Diagnostics, page: ScenePage, print?: ExportConfig): void {
  const all = flatten(page.items);
  const mm = (pt: number) => `${(pt / PT_PER.mm).toFixed(1)}mm`;
  for (const it of all) {
    const b = extent(it);
    if (b.width === 0 && b.height === 0) continue;
    const outside = b.x + b.width < -page.bleed || b.y + b.height < -page.bleed || b.x > page.width + page.bleed || b.y > page.height + page.bleed;
    if (outside) { d.warn('element.off-page', `${it.node}: lies entirely outside the page and bleed`, { target: it.node, page: page.id }); continue; }
    const crossesTrim = b.x < -EPS || b.y < -EPS || b.x + b.width > page.width + EPS || b.y + b.height > page.height + EPS;
    const decorative = it.kind === 'path' || (it.kind === 'image' && it.decorative);
    if (crossesTrim && !decorative) {
      d.error('element.clipped', `${it.node}: content crosses the trim edge and will be cut off`, { target: it.node, page: page.id });
    }
    if (page.safeArea > 0 && (it.kind === 'text' || (it.kind === 'image' && !it.decorative)) && !crossesTrim) {
      const s = page.safeArea;
      if (b.x < s - EPS || b.y < s - EPS || b.x + b.width > page.width - s + EPS || b.y + b.height > page.height - s + EPS) {
        d.warn('element.outside-safe-area', `${it.node}: within ${mm(page.safeArea)} of the trim edge (safe area)`, { target: it.node, page: page.id });
      }
    }
    // Bleed: graphics touching the trim edge must extend to the bleed edge.
    if (print && (it.kind === 'path' && it.fill || it.kind === 'image')) {
      const touches = [b.x <= EPS, b.y <= EPS, b.x + b.width >= page.width - EPS, b.y + b.height >= page.height - EPS];
      const reaches = [b.x <= -page.bleed + EPS, b.y <= -page.bleed + EPS, b.x + b.width >= page.width + page.bleed - EPS, b.y + b.height >= page.height + page.bleed - EPS];
      const atEdge = touches.some((t, i) => t && Math.abs([b.x, b.y, page.width - b.x - b.width, page.height - b.y - b.height][i]) < 2 * EPS + page.bleed);
      if (atEdge && touches.some((t, i) => t && !reaches[i])) {
        d.error('print.bleed-missing', `${it.node}: touches the trim edge but does not extend into the ${mm(page.bleed)} bleed`, { target: it.node, page: page.id, hint: page.bleed === 0 ? 'Set page.bleed (typically 3mm) and extend the element past the trim edge.' : 'Extend the element to the bleed edge.' });
      }
    }
    if (it.kind === 'image') {
      const ppi = Math.min(it.pixelWidth / (it.placement.width / 72), it.pixelHeight / (it.placement.height / 72));
      const min = print?.minImagePpi ?? (print ? 300 : 96);
      if (ppi < min) {
        const sev = ppi < min / 2 ? 'error' : 'warning';
        d.add({ code: 'image.low-resolution', severity: sev, kind: 'defect', message: `${it.node}: effective resolution ${Math.round(ppi)} ppi is below ${min} ppi${print ? ' required for print' : ''}`, target: it.node, page: page.id, detail: { ppi: Math.round(ppi), required: min }, hint: 'Replace the image with a higher-resolution file (replace_asset).' });
      }
    }
  }
  if (print && page.bleed === 0) d.warn('print.no-bleed', `Page ${page.id}: no bleed defined for a print export`, { target: page.id, page: page.id });

  // Overlapping text frames are almost always unintended (advice, not defect).
  const texts = all.filter((i): i is TextItem => i.kind === 'text');
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i].bounds, b = texts[j].bounds;
    const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    if (ox > 1 && oy > 1 && texts[i].node.split('/')[0] !== texts[j].node.split('/')[0]) {
      d.add({ code: 'layout.text-overlap', severity: 'warning', kind: 'advice', message: `${texts[i].node} and ${texts[j].node} overlap`, target: texts[i].node, page: page.id, detail: { other: texts[j].node } });
    }
  }
}

function checkExport(d: Diagnostics, name: string, p: ExportConfig): void {
  if (!IMPLEMENTED_CONFORMANCE.has(p.conformance)) {
    d.error('export.conformance-unsupported', `Export "${name}" requests ${p.conformance}, which the reference renderer does not implement; it will not be claimed`, { target: name, hint: 'Remove `conformance` or use a certified PDF/X toolchain for final output.' });
  }
}

function checkLocales(d: Diagnostics, pkg: GalleyPackage): void {
  const langs = Object.keys(pkg.locales);
  if (langs.length < 2) return;
  const keys = (o: unknown, p = ''): string[] => o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, p ? `${p}.${k}` : k)) : [p];
  const sets = Object.fromEntries(langs.map((l) => [l, new Set(keys(pkg.locales[l]))]));
  const all = new Set(langs.flatMap((l) => [...sets[l]]));
  for (const l of langs) for (const k of all) if (!sets[l].has(k)) d.warn('locale.incomplete', `locales/${l}.json lacks "${k}"`, { target: `${l}:${k}`, hint: `set_locale_string locale=${l} key=${k}` });
}

function checkA11y(d: Diagnostics, pkg: GalleyPackage, pages: ScenePage[]): void {
  if (!pkg.manifest.title) d.error('a11y.no-title', 'Document has no title');
  if (!pkg.manifest.lang) d.error('a11y.no-lang', 'Document has no language');
  for (const p of pages) for (const it of flatten(p.items)) {
    if (it.kind === 'image' && !it.decorative && !it.alt) d.warn('a11y.image-alt', `${it.node}: image has no alternative text`, { target: it.node, page: p.id, hint: 'Set a11y.alt, or a11y.decorative: true.' });
  }
}
