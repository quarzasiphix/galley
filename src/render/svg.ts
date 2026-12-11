/**
 * Scene -> SVG preview. Text is emitted as glyph outlines taken from the
 * embedded fonts (no dependency on fonts installed on the viewing machine), so
 * the preview matches the PDF geometry. CMYK colours are approximated.
 */
import { cssColor, type Color } from '../bind/color.ts';
import type { GalleyPackage } from '../model/types.ts';
import type { PathCmd, Scene, SceneItem, ScenePage } from '../scene/types.ts';
import { num } from '../util/units.ts';
import { base64 } from '../util/bytes.ts';

export interface SvgOptions {
  /** Show the bleed area around the trim box. */
  showBleed?: boolean;
  /** Embed raster assets as data: URIs (default true). */
  embedImages?: boolean;
  /** Draw safe-area and trim guides (editor/debug view). */
  guides?: boolean;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function pathData(cmds: PathCmd[]): string {
  return cmds.map((c) => {
    switch (c.op) {
      case 'M': case 'L': return `${c.op}${num(c.x)} ${num(c.y)}`;
      case 'C': return `C${num(c.x1)} ${num(c.y1)} ${num(c.x2)} ${num(c.y2)} ${num(c.x)} ${num(c.y)}`;
      case 'Z': return 'Z';
    }
  }).join('');
}

function paint(c: Color | undefined): string {
  if (!c) return 'none';
  return cssColor(c);
}

function alphaAttr(name: string, c: Color | undefined): string {
  return c && c.alpha < 1 ? ` ${name}-opacity="${num(c.alpha)}"` : '';
}

export function renderPageSvg(pkg: GalleyPackage, scene: Scene, page: ScenePage, opts: SvgOptions = {}): string {
  const b = opts.showBleed ? page.bleed : 0;
  const W = page.width + 2 * b, H = page.height + 2 * b;
  const glyphDefs = new Map<string, string>();
  let clipN = 0;
  const defs: string[] = [];

  const glyphId = (face: { key: string; font: any }, gid: number) => {
    const id = `g-${face.key}-${gid}`;
    if (!glyphDefs.has(id)) {
      const g = face.font.getGlyph(gid);
      glyphDefs.set(id, `<path id="${esc(id)}" d="${g.path.toSVG()}"/>`);
    }
    return id;
  };

  const item = (it: SceneItem): string => {
    const op = it.opacity < 1 ? ` opacity="${num(it.opacity)}"` : '';
    switch (it.kind) {
      case 'path': {
        const fill = ` fill="${paint(it.fill)}"${alphaAttr('fill', it.fill)}${it.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : ''}`;
        const st = it.stroke ? ` stroke="${paint(it.stroke.color)}" stroke-width="${num(it.stroke.width)}"${it.stroke.dash?.length ? ` stroke-dasharray="${it.stroke.dash.map((d) => num(d)).join(' ')}"` : ''}${alphaAttr('stroke', it.stroke.color)}` : '';
        return `<path data-node="${esc(it.node)}" d="${pathData(it.cmds)}"${fill}${st}${op}${it.decorative ? ' aria-hidden="true"' : ''}/>`;
      }
      case 'text': {
        const uses = it.runs.map((r) => {
          const s = r.size / r.face.unitsPerEm;
          return r.glyphs.map((g) => `<use href="#${esc(glyphId(r.face, g.gid))}" transform="matrix(${num(s, 6)} 0 0 ${num(-s, 6)} ${num(g.x)} ${num(g.y)})"/>`).join('');
        }).join('');
        return `<g data-node="${esc(it.node)}" role="img" aria-label="${esc(it.text)}" fill="${paint(it.color)}"${alphaAttr('fill', it.color)}${op}>${uses}</g>`;
      }
      case 'image': {
        const asset = pkg.manifest.assets[it.asset];
        const bytes = pkg.files.get(asset.path);
        const href = opts.embedImages === false || !bytes ? asset.path : `data:${asset.type};base64,${base64(bytes)}`;
        const id = `clip${++clipN}`;
        const shape = it.clipShape === 'ellipse'
          ? `<ellipse cx="${num(it.clip.x + it.clip.width / 2)}" cy="${num(it.clip.y + it.clip.height / 2)}" rx="${num(it.clip.width / 2)}" ry="${num(it.clip.height / 2)}"/>`
          : `<rect x="${num(it.clip.x)}" y="${num(it.clip.y)}" width="${num(it.clip.width)}" height="${num(it.clip.height)}"/>`;
        defs.push(`<clipPath id="${id}">${shape}</clipPath>`);
        const p = it.placement;
        const label = it.decorative ? ' aria-hidden="true"' : it.alt ? ` role="img" aria-label="${esc(it.alt)}"` : '';
        return `<image data-node="${esc(it.node)}" clip-path="url(#${id})" x="${num(p.x)}" y="${num(p.y)}" width="${num(p.width)}" height="${num(p.height)}" preserveAspectRatio="none" href="${esc(href)}"${op}${label}/>`;
      }
      case 'group': {
        let clip = '';
        if (it.clip) {
          const id = `clip${++clipN}`;
          defs.push(`<clipPath id="${id}"><rect x="${num(it.clip.x)}" y="${num(it.clip.y)}" width="${num(it.clip.width)}" height="${num(it.clip.height)}"/></clipPath>`);
          clip = ` clip-path="url(#${id})"`;
        }
        return `<g data-node="${esc(it.node)}"${clip}${op}>${it.items.map(item).join('')}</g>`;
      }
    }
  };

  const body = page.items.map(item).join('\n');
  const bg = page.background ? `<rect x="${num(-page.bleed)}" y="${num(-page.bleed)}" width="${num(page.width + 2 * page.bleed)}" height="${num(page.height + 2 * page.bleed)}" fill="${paint(page.background)}"/>` : '';
  const guides = opts.guides
    ? `<g fill="none" stroke-width="0.5" aria-hidden="true"><rect x="0" y="0" width="${num(page.width)}" height="${num(page.height)}" stroke="#00a0ff"/>${page.safeArea ? `<rect x="${num(page.safeArea)}" y="${num(page.safeArea)}" width="${num(page.width - 2 * page.safeArea)}" height="${num(page.height - 2 * page.safeArea)}" stroke="#ff00aa" stroke-dasharray="3 2"/>` : ''}</g>`
    : '';
  const mm = (pt: number) => num((pt * 25.4) / 72, 3);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${mm(W)}mm" height="${mm(H)}mm" viewBox="${num(-b)} ${num(-b)} ${num(W)} ${num(H)}" lang="${esc(scene.lang)}" data-page="${esc(page.id)}">`,
    `<title>${esc(scene.title)} — ${esc(page.id)}</title>`,
    `<defs>${[...glyphDefs.values()].join('')}${defs.join('')}</defs>`,
    `<rect x="${num(-b)}" y="${num(-b)}" width="${num(W)}" height="${num(H)}" fill="#ffffff"/>`,
    bg,
    body,
    guides,
    '</svg>',
    '',
  ].filter((l) => l !== '').join('\n');
}
