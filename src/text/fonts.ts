/**
 * Font registry. Fonts come exclusively from the package (never from the host
 * system), which is what makes text layout reproducible across machines.
 */
import * as fontkitNs from 'fontkit';
import { GalleyError } from '../util/diagnostics.ts';
import { sha256 } from '../util/hash.ts';
import type { DocumentModel, GalleyPackage } from '../model/types.ts';

// fontkit ships CJS+ESM; normalise the namespace shape.
const fontkit: { create(buf: Uint8Array): any } = (fontkitNs as any).create ? (fontkitNs as any) : (fontkitNs as any).default;

export interface Face {
  key: string; // asset id
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  font: any; // fontkit Font
  bytes: Uint8Array;
  sha256: string;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  postscriptName: string;
}

const MAX_FONT_BYTES = 32 * 1024 * 1024;

export class FontRegistry {
  private faces = new Map<string, Face[]>();
  readonly byKey = new Map<string, Face>();

  static fromPackage(pkg: GalleyPackage, onError: (family: string, msg: string) => void): FontRegistry {
    const reg = new FontRegistry();
    const doc: DocumentModel = pkg.document;
    for (const [family, faces] of Object.entries(doc.fonts ?? {})) {
      for (const f of faces) {
        const asset = pkg.manifest.assets?.[f.asset];
        const bytes = asset ? pkg.files.get(asset.path) : undefined;
        if (!asset || !bytes) { onError(family, `font asset "${f.asset}" not found`); continue; }
        if (bytes.length > MAX_FONT_BYTES) { onError(family, `font asset "${f.asset}" too large`); continue; }
        try {
          const font = fontkit.create(new Uint8Array(bytes));
          if (!font || typeof font.layout !== 'function') throw new GalleyError('font.unsupported', 'font collections are not supported');
          reg.add({
            key: f.asset, family, weight: f.weight ?? 400, style: f.style ?? 'normal', font, bytes, sha256: sha256(bytes),
            unitsPerEm: font.unitsPerEm, ascent: font.ascent, descent: font.descent, capHeight: font.capHeight ?? font.ascent * 0.7,
            postscriptName: String(font.postscriptName ?? family).replace(/[^A-Za-z0-9-]/g, ''),
          });
        } catch (e) {
          onError(family, `font asset "${f.asset}" could not be parsed: ${(e as Error).message}`);
        }
      }
    }
    return reg;
  }

  add(face: Face): void {
    const list = this.faces.get(face.family) ?? [];
    list.push(face);
    this.faces.set(face.family, list);
    this.byKey.set(face.key, face);
  }

  has(family: string): boolean {
    return this.faces.has(family);
  }

  /** CSS-like matching: style first, then the nearest weight (ties go heavier above 500). */
  select(family: string, weight = 400, style: 'normal' | 'italic' = 'normal'): Face | undefined {
    const list = this.faces.get(family);
    if (!list?.length) return undefined;
    const sameStyle = list.filter((f) => f.style === style);
    const pool = sameStyle.length ? sameStyle : list;
    return [...pool].sort((a, b) => {
      const da = Math.abs(a.weight - weight), db = Math.abs(b.weight - weight);
      if (da !== db) return da - db;
      return weight > 500 ? b.weight - a.weight : a.weight - b.weight;
    })[0];
  }
}
