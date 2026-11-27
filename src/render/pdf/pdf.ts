/**
 * Scene -> PDF 1.7.
 *
 * Implemented: vector paths, embedded TrueType subsets (CIDFontType2,
 * Identity-H, ToUnicode for copy/search), JPEG passthrough, PNG with alpha
 * (SMask), opacity, clipping, device RGB and device CMYK colour, TrimBox and
 * BleedBox, crop marks in registration colour, deterministic output.
 *
 * NOT implemented (and therefore never claimed): PDF/X OutputIntents and ICC
 * colour management, PDF/A metadata, Tagged PDF / PDF/UA structure, spot
 * colours, overprint control, CFF/OpenType-CFF font embedding.
 */
import { sha256 } from '../../util/hash.ts';
import { decodePng, isPng } from '../../image/png.ts';
import { isJpeg, jpegInfo } from '../../image/jpeg.ts';
import type { Color } from '../../bind/color.ts';
import type { GalleyPackage } from '../../model/types.ts';
import type { PathCmd, Scene, SceneItem, ScenePage, TextItem } from '../../scene/types.ts';
import type { Face } from '../../text/fonts.ts';
import { num } from '../../util/units.ts';
import { PdfWriter, R, pdfName, pdfString, type Ref } from './writer.ts';

export interface PdfOptions {
  intent?: 'screen' | 'print';
  bleed?: boolean;
  cropMarks?: boolean;
  compress?: boolean;
  producer?: string;
  /** Pages to include (scene page ids); default all. */
  pages?: string[];
}

const MARK_OFFSET = 3; // pt gap between bleed edge and crop mark
const MARK_LEN = 12;

interface FontUse { face: Face; gids: Map<number, number[]>; newIds: Map<number, number>; name: string; ref?: Ref; }

export function renderPdf(pkg: GalleyPackage, scene: Scene, opts: PdfOptions = {}): Uint8Array {
  const w = new PdfWriter(opts.compress ?? true);
  const pages = scene.pages.filter((p) => !opts.pages || opts.pages.includes(p.id));
  const print = opts.intent === 'print';
  const withBleed = print && opts.bleed !== false;
  const marks = print && !!opts.cropMarks;

  // ---- pass 1: collect glyph usage per face
  const fonts = new Map<string, FontUse>();
  const visit = (items: SceneItem[]) => {
    for (const it of items) {
      if (it.kind === 'group') visit(it.items);
      if (it.kind !== 'text') continue;
      for (const run of it.runs) {
        let fu = fonts.get(run.face.key);
        if (!fu) { fu = { face: run.face, gids: new Map(), newIds: new Map(), name: `F${fonts.size + 1}` }; fonts.set(run.face.key, fu); }
        for (const g of run.glyphs) if (!fu.gids.has(g.gid) || (g.codePoints.length && !fu.gids.get(g.gid)!.length)) fu.gids.set(g.gid, g.codePoints);
      }
    }
  };
  pages.forEach((p) => visit(p.items));
  for (const fu of fonts.values()) fu.ref = embedFont(w, fu);

  // ---- images (each asset once)
  const images = new Map<string, { ref: Ref; name: string }>();
  const imageFor = (assetId: string) => {
    let im = images.get(assetId);
    if (!im) {
      const asset = pkg.manifest.assets[assetId];
      im = { ref: embedImage(w, pkg.files.get(asset.path)!), name: `Im${images.size + 1}` };
      images.set(assetId, im);
    }
    return im;
  };

  const gstates = new Map<string, { name: string; ref: Ref }>();
  const gsFor = (fillA: number, strokeA: number) => {
    const key = `${num(fillA)}/${num(strokeA)}`;
    let g = gstates.get(key);
    if (!g) { g = { name: `GS${gstates.size + 1}`, ref: w.add(`<</Type /ExtGState /ca ${num(fillA)} /CA ${num(strokeA)}>>`) }; gstates.set(key, g); }
    return g.name;
  };

  const registration = marks ? w.add(`[/Separation /All /DeviceCMYK <</FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 1 1 1] /N 1>>]`) : undefined;

  const pagesRef = w.reserve();
  const pageRefs: Ref[] = [];
  for (const page of pages) {
    const bleed = withBleed ? page.bleed : 0;
    const margin = bleed + (marks ? MARK_OFFSET + MARK_LEN + MARK_OFFSET : 0);
    const W = page.width + 2 * margin, H = page.height + 2 * margin;
    const ops: string[] = [];
    // y-down user space with the origin at the trim box top-left.
    ops.push(`1 0 0 -1 ${num(margin)} ${num(H - margin)} cm`);
    if (page.background) ops.push(`${fillColor(page.background)} ${num(-bleed)} ${num(-bleed)} ${num(page.width + 2 * bleed)} ${num(page.height + 2 * bleed)} re f`);
    const emit = (items: SceneItem[]) => {
      for (const it of items) {
        switch (it.kind) {
          case 'path': {
            if (!it.fill && !it.stroke) break;
            ops.push('q');
            const fa = it.fill?.alpha ?? 1, sa = it.stroke?.color.alpha ?? 1;
            if (it.opacity < 1 || fa < 1 || sa < 1) ops.push(`/${gsFor(fa * it.opacity, sa * it.opacity)} gs`);
            if (it.fill) ops.push(fillColor(it.fill));
            if (it.stroke) {
              ops.push(strokeColor(it.stroke.color), `${num(it.stroke.width)} w`);
              if (it.stroke.dash?.length) ops.push(`[${it.stroke.dash.map((d) => num(d)).join(' ')}] 0 d`);
            }
            ops.push(pathOps(it.cmds));
            const eo = it.fillRule === 'evenodd' ? '*' : '';
            ops.push(it.fill && it.stroke ? `B${eo}` : it.fill ? `f${eo}` : 'S');
            ops.push('Q');
            break;
          }
          case 'text': ops.push(textOps(it, fonts, it.opacity < 1 || it.color.alpha < 1 ? gsFor(it.color.alpha * it.opacity, 1) : undefined)); break;
          case 'image': {
            const im = imageFor(it.asset);
            const p = it.placement, c = it.clip;
            ops.push('q');
            if (it.opacity < 1) ops.push(`/${gsFor(it.opacity, it.opacity)} gs`);
            ops.push(it.clipShape === 'ellipse' ? pathOps(ellipse(c.x, c.y, c.width, c.height)) : `${num(c.x)} ${num(c.y)} ${num(c.width)} ${num(c.height)} re`, 'W n');
            // Image space is y-up; flip back inside our y-down space.
            ops.push(`${num(p.width)} 0 0 ${num(-p.height)} ${num(p.x)} ${num(p.y + p.height)} cm /${im.name} Do`, 'Q');
            break;
          }
          case 'group': {
            ops.push('q');
            if (it.opacity < 1) ops.push(`/${gsFor(it.opacity, it.opacity)} gs`);
            if (it.clip) ops.push(`${num(it.clip.x)} ${num(it.clip.y)} ${num(it.clip.width)} ${num(it.clip.height)} re W n`);
            emit(it.items);
            ops.push('Q');
            break;
          }
        }
      }
    };
    emit(page.items);
    if (marks) ops.push(cropMarks(page.width, page.height, bleed));
    const content = w.stream('', Buffer.from(ops.join('\n'), 'latin1'));

    const res: string[] = [];
    if (fonts.size) res.push(`/Font <<${[...fonts.values()].map((f) => `/${f.name} ${R(f.ref!)}`).join(' ')}>>`);
    if (images.size) res.push(`/XObject <<${[...images.values()].map((i) => `/${i.name} ${R(i.ref)}`).join(' ')}>>`);
    if (gstates.size) res.push(`/ExtGState <<${[...gstates.values()].map((g) => `/${g.name} ${R(g.ref)}`).join(' ')}>>`);
    if (registration) res.push(`/ColorSpace <</CSReg ${R(registration)}>>`);
    const box = (inset: number) => `[${num(inset)} ${num(inset)} ${num(W - inset)} ${num(H - inset)}]`;
    pageRefs.push(w.add(
      `<</Type /Page /Parent ${R(pagesRef)} /MediaBox [0 0 ${num(W)} ${num(H)}] /TrimBox ${box(margin)} /BleedBox ${box(margin - bleed)}` +
      ` /Resources <<${res.join(' ')}>> /Contents ${R(content)}>>`,
    ));
  }
  w.set(pagesRef, `<</Type /Pages /Kids [${pageRefs.map(R).join(' ')}] /Count ${pageRefs.length}>>`);
  const catalog = w.add(`<</Type /Catalog /Pages ${R(pagesRef)} /Lang ${pdfString(scene.lang)} /ViewerPreferences <</DisplayDocTitle true>>>>`);
  const info = w.add(`<</Title ${pdfString(scene.title)} /Producer ${pdfString(opts.producer ?? 'Galley reference renderer')}>>`);
  return w.finish(catalog, info);
}

// ---------- painting helpers ----------

function fillColor(c: Color): string {
  return c.space === 'cmyk' ? `${c.c.map((v) => num(v, 4)).join(' ')} k` : `${c.c.map((v) => num(v, 4)).join(' ')} rg`;
}
function strokeColor(c: Color): string {
  return c.space === 'cmyk' ? `${c.c.map((v) => num(v, 4)).join(' ')} K` : `${c.c.map((v) => num(v, 4)).join(' ')} RG`;
}

function pathOps(cmds: PathCmd[]): string {
  return cmds.map((c) => {
    switch (c.op) {
      case 'M': return `${num(c.x)} ${num(c.y)} m`;
      case 'L': return `${num(c.x)} ${num(c.y)} l`;
      case 'C': return `${num(c.x1)} ${num(c.y1)} ${num(c.x2)} ${num(c.y2)} ${num(c.x)} ${num(c.y)} c`;
      case 'Z': return 'h';
    }
  }).join(' ');
}

function ellipse(x: number, y: number, w: number, h: number): PathCmd[] {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry, k = 0.5522847498;
  return [
    { op: 'M', x: cx + rx, y: cy },
    { op: 'C', x1: cx + rx, y1: cy + ry * k, x2: cx + rx * k, y2: cy + ry, x: cx, y: cy + ry },
    { op: 'C', x1: cx - rx * k, y1: cy + ry, x2: cx - rx, y2: cy + ry * k, x: cx - rx, y: cy },
    { op: 'C', x1: cx - rx, y1: cy - ry * k, x2: cx - rx * k, y2: cy - ry, x: cx, y: cy - ry },
    { op: 'C', x1: cx + rx * k, y1: cy - ry, x2: cx + rx, y2: cy - ry * k, x: cx + rx, y: cy }, { op: 'Z' },
  ];
}

function textOps(it: TextItem, fonts: Map<string, FontUse>, gs?: string): string {
  const out: string[] = ['q'];
  if (gs) out.push(`/${gs} gs`);
  out.push(fillColor(it.color), 'BT');
  for (const run of it.runs) {
    const fu = fonts.get(run.face.key)!;
    out.push(`/${fu.name} ${num(run.size, 4)} Tf`);
    const k = 1000 / run.face.unitsPerEm;
    // Group glyphs sharing a baseline; position with Tm + TJ kerning adjustments.
    let i = 0;
    while (i < run.glyphs.length) {
      const y = run.glyphs[i].y;
      let j = i;
      while (j < run.glyphs.length && Math.abs(run.glyphs[j].y - y) < 1e-6) j++;
      const seg = run.glyphs.slice(i, j);
      const parts: string[] = [];
      let penX = seg[0].x;
      for (const g of seg) {
        const delta = g.x - penX;
        const adj = Math.round((-delta * 1000) / run.size);
        if (adj !== 0) parts.push(String(adj));
        parts.push(`<${fu.newIds.get(g.gid)!.toString(16).padStart(4, '0')}>`);
        penX = g.x + (run.face.font.getGlyph(g.gid).advanceWidth * k * run.size) / 1000;
      }
      out.push(`1 0 0 -1 ${num(seg[0].x)} ${num(y)} Tm [${parts.join(' ')}] TJ`);
      i = j;
    }
  }
  out.push('ET', 'Q');
  return out.join('\n');
}

function cropMarks(w: number, h: number, bleed: number): string {
  const o = bleed + MARK_OFFSET, l = MARK_LEN;
  const segs: [number, number, number, number][] = [];
  for (const [x, sx] of [[0, -1], [w, 1]] as const) for (const [y, sy] of [[0, -1], [h, 1]] as const) {
    segs.push([x + sx * o, y, x + sx * (o + l), y]); // horizontal mark
    segs.push([x, y + sy * o, x, y + sy * (o + l)]); // vertical mark
  }
  return `q /CSReg CS 1 SCN 0.25 w ${segs.map(([a, b, c, d]) => `${num(a)} ${num(b)} m ${num(c)} ${num(d)} l`).join(' ')} S Q`;
}

// ---------- fonts ----------

function subsetTag(fu: FontUse): string {
  const h = sha256(fu.face.sha256 + [...fu.gids.keys()].sort((a, b) => a - b).join(','));
  return [...h.slice(0, 6)].map((c) => String.fromCharCode(65 + (parseInt(c, 16) % 26))).join('');
}

function embedFont(w: PdfWriter, fu: FontUse): Ref {
  const { face } = fu;
  const font = face.font;
  if (font.type && font.type !== 'TTF') throw new Error(`${face.family}: only TrueType-outline fonts can be embedded in 0.1 (got ${font.type})`);
  const subset = font.createSubset();
  const sorted = [...fu.gids.keys()].sort((a, b) => a - b);
  for (const gid of sorted) fu.newIds.set(gid, subset.includeGlyph(gid));
  const bytes: Uint8Array = subset.encode();
  const k = 1000 / face.unitsPerEm;
  const fontFile = w.stream(` /Length1 ${bytes.length}`, bytes);
  const base = pdfName(`${subsetTag(fu)}+${face.postscriptName}`);
  const bb = font.bbox;
  const descriptor = w.add(
    `<</Type /FontDescriptor /FontName ${base} /Flags ${face.style === 'italic' ? 4 | 64 : 4}` +
    ` /FontBBox [${[bb.minX, bb.minY, bb.maxX, bb.maxY].map((v: number) => Math.round(v * k)).join(' ')}]` +
    ` /ItalicAngle ${num(font.italicAngle ?? 0)} /Ascent ${Math.round(face.ascent * k)} /Descent ${Math.round(face.descent * k)}` +
    ` /CapHeight ${Math.round(face.capHeight * k)} /StemV ${face.weight >= 600 ? 120 : 80} /FontFile2 ${R(fontFile)}>>`,
  );
  // CIDs are the subset glyph ids (CIDToGIDMap Identity).
  const byNew = sorted.map((gid) => ({ gid, cid: fu.newIds.get(gid)! })).sort((a, b) => a.cid - b.cid);
  const widths = byNew.map(({ gid }) => Math.round(font.getGlyph(gid).advanceWidth * k));
  const cid = w.add(
    `<</Type /Font /Subtype /CIDFontType2 /BaseFont ${base} /CIDSystemInfo <</Registry (Adobe) /Ordering (Identity) /Supplement 0>>` +
    ` /FontDescriptor ${R(descriptor)} /DW 1000 /W [${byNew.length ? `${byNew[0].cid} [${widths.join(' ')}]` : ''}] /CIDToGIDMap /Identity>>`,
  );
  const toUnicode = w.stream('', Buffer.from(cmap(byNew.map(({ gid, cid }) => [cid, fu.gids.get(gid) ?? []])), 'latin1'));
  return w.add(`<</Type /Font /Subtype /Type0 /BaseFont ${base} /Encoding /Identity-H /DescendantFonts [${R(cid)}] /ToUnicode ${R(toUnicode)}>>`);
}

function cmap(entries: [number, number[]][]): string {
  const hex = (cps: number[]) => Buffer.from(String.fromCodePoint(...cps), 'utf16le').swap16().toString('hex').toUpperCase();
  const lines = entries.filter(([, cps]) => cps.length).map(([c, cps]) => `<${c.toString(16).padStart(4, '0').toUpperCase()}> <${hex(cps)}>`);
  const chunks: string[] = [];
  for (let i = 0; i < lines.length; i += 100) chunks.push(`${Math.min(100, lines.length - i)} beginbfchar\n${lines.slice(i, i + 100).join('\n')}\nendbfchar`);
  return [
    '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo <</Registry (Adobe) /Ordering (UCS) /Supplement 0>> def',
    '/CMapName /Adobe-Identity-UCS def', '/CMapType 2 def',
    '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange',
    ...chunks, 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end',
  ].join('\n');
}

// ---------- images ----------

function embedImage(w: PdfWriter, bytes: Uint8Array): Ref {
  if (isJpeg(bytes)) {
    const j = jpegInfo(bytes);
    const cs = j.components === 1 ? '/DeviceGray' : j.components === 3 ? '/DeviceRGB' : '/DeviceCMYK';
    const decode = j.components === 4 && j.adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
    return w.stream(` /Type /XObject /Subtype /Image /Width ${j.width} /Height ${j.height} /ColorSpace ${cs} /BitsPerComponent ${j.bitsPerComponent}${decode} /Filter /DCTDecode`, bytes, { raw: true });
  }
  if (isPng(bytes)) {
    const img = decodePng(bytes);
    let smask = '';
    if (img.alpha && img.alpha.some((a) => a !== 255)) {
      const m = w.stream(` /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceGray /BitsPerComponent 8`, img.alpha, { compress: true });
      smask = ` /SMask ${R(m)}`;
    }
    const cs = img.channels === 1 ? '/DeviceGray' : '/DeviceRGB';
    return w.stream(` /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${cs} /BitsPerComponent 8${smask}`, img.pixels, { compress: true });
  }
  throw new Error('Unsupported image format');
}
