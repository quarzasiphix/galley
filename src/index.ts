/**
 * Galley SDK: the public, stable surface. CLI, MCP server and editors are
 * clients of exactly these functions.
 */
import { layout, type LayoutOptions } from './layout/layout.ts';
import type { ExportConfig, GalleyPackage } from './model/types.ts';
import { renderPdf, type PdfOptions } from './render/pdf/pdf.ts';
import { renderPageSvg, type SvgOptions } from './render/svg.ts';
import { GalleyError } from './util/diagnostics.ts';

export * from './model/types.ts';
export { loadPackage, loadPackageFromBytes, savePackage, packToZip, encodeFiles, decodeFiles, isZipPath } from './pkg/io.ts';
export { layout, type LayoutOptions, type LayoutResult } from './layout/layout.ts';
export { validate, type ValidationReport } from './validate/validate.ts';
export { applyTransaction, applyInverse, revisionOf, compileOp, type Op, type TransactionInput, type TransactionResult } from './ops/ops.ts';
export { applyPatch, type PatchOp } from './ops/patch.ts';
export { diffPackages, formatChanges, type Change } from './diff/diff.ts';
export { inspect, inspectText } from './agent/inspect.ts';
export { sceneDigest } from './scene/digest.ts';
export { Diagnostics, GalleyError, type Diagnostic } from './util/diagnostics.ts';

export const ENGINE = { name: 'galley-ref', version: '0.1.0' };

export interface RenderOptions extends LayoutOptions {
  profile?: string;
}

function profileOf(pkg: GalleyPackage, name?: string): ExportConfig | undefined {
  if (!name) return undefined;
  const p = pkg.manifest.exports?.[name];
  if (!p) throw new GalleyError('export.profile-missing', `Export profile "${name}" is not defined`);
  return p;
}

export function exportPdf(pkg: GalleyPackage, opts: RenderOptions & PdfOptions = {}) {
  const prof = profileOf(pkg, opts.profile);
  if (prof && prof.conformance && prof.conformance !== 'none') {
    throw new GalleyError('export.conformance-unsupported', `${prof.conformance} output is not implemented by ${ENGINE.name} ${ENGINE.version}; refusing to produce a file that would claim it`);
  }
  const lr = layout(pkg, { ...opts, locale: opts.locale ?? prof?.locale });
  const bytes = renderPdf(pkg, lr.scene, {
    intent: opts.intent ?? prof?.intent, bleed: opts.bleed ?? prof?.bleed, cropMarks: opts.cropMarks ?? prof?.cropMarks,
    compress: opts.compress, producer: `${ENGINE.name} ${ENGINE.version}`,
  });
  return { bytes, diagnostics: lr.diagnostics, scene: lr.scene };
}

export function exportSvg(pkg: GalleyPackage, opts: RenderOptions & SvgOptions = {}) {
  const prof = profileOf(pkg, opts.profile);
  const lr = layout(pkg, { ...opts, locale: opts.locale ?? prof?.locale });
  return { pages: lr.scene.pages.map((p) => ({ id: p.id, svg: renderPageSvg(pkg, lr.scene, p, opts) })), diagnostics: lr.diagnostics, scene: lr.scene };
}
