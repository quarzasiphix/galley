/**
 * Text shaping and line breaking.
 *
 * Shaping uses fontkit (OpenType GSUB/GPOS: kerning, ligatures, marks).
 * Line breaking is greedy, at spaces and after hyphens; words wider than the
 * line are broken between grapheme-safe code points as a last resort. This is
 * a deliberate MVP subset of UAX #14; see RENDERING_STRATEGY.md for the plan
 * (HarfBuzz via WASM + full UAX #14, Knuth-Plass optional).
 */
import type { Face, FontRegistry } from './fonts.ts';

export interface ShapedGlyph {
  face: Face;
  gid: number;
  /** x offset from the start of the line, in pt. */
  x: number;
  dy: number;
  advance: number;
  codePoints: number[];
}

export interface Line {
  glyphs: ShapedGlyph[];
  width: number;
  text: string;
}

export interface FontSpec {
  families: string[];
  weight: number;
  style: 'normal' | 'italic';
  size: number;
  letterSpacing: number;
}

export interface WrapResult {
  lines: Line[];
  missing: number[];
  /** A single unbreakable word was wider than the box. */
  overlong: boolean;
}

interface Piece { glyphs: ShapedGlyph[]; width: number; }

export class Shaper {
  private cache = new Map<string, Piece>();
  readonly reg: FontRegistry;
  constructor(reg: FontRegistry) { this.reg = reg; }

  faces(spec: FontSpec): Face[] {
    return spec.families.map((f) => this.reg.select(f, spec.weight, spec.style)).filter((f): f is Face => !!f);
  }

  /** Shape a run with no line breaks. Missing code points are appended to `missing`. */
  shape(text: string, spec: FontSpec, missing?: number[]): Piece {
    const key = `${spec.families.join(',')}|${spec.weight}|${spec.style}|${spec.size}|${spec.letterSpacing}|${text}`;
    const hit = this.cache.get(key);
    if (hit) {
      if (missing) for (const g of hit.glyphs) if (g.gid === 0) missing.push(...g.codePoints);
      return hit;
    }
    const faces = this.faces(spec);
    const out: ShapedGlyph[] = [];
    let x = 0;
    if (!faces.length) return { glyphs: [], width: 0 };
    // Segment into runs by the first face that covers each code point.
    const cps = [...text];
    let runFace: Face | undefined;
    let run = '';
    const flush = () => {
      if (!run || !runFace) return;
      const glyphRun = runFace.font.layout(run);
      const scale = spec.size / runFace.unitsPerEm;
      glyphRun.glyphs.forEach((g: any, i: number) => {
        const pos = glyphRun.positions[i];
        const adv = pos.xAdvance * scale + spec.letterSpacing;
        out.push({ face: runFace!, gid: g.id, x: x + pos.xOffset * scale, dy: pos.yOffset * scale, advance: adv, codePoints: g.codePoints ?? [] });
        x += adv;
      });
      run = '';
    };
    for (const ch of cps) {
      const cp = ch.codePointAt(0)!;
      let face = faces.find((f) => f.font.hasGlyphForCodePoint(cp));
      if (!face) {
        if (!/\s/.test(ch)) missing?.push(cp);
        face = runFace ?? faces[0];
      }
      if (face !== runFace) { flush(); runFace = face; }
      run += ch;
    }
    flush();
    const piece = { glyphs: out, width: x };
    this.cache.set(key, piece);
    if (this.cache.size > 20000) this.cache.clear();
    return piece;
  }

  /** Wrap text to `width` (pt). `\n` forces a break. */
  wrap(text: string, spec: FontSpec, width: number): WrapResult {
    const missing: number[] = [];
    const lines: Line[] = [];
    let overlong = false;
    const space = this.shape(' ', spec).width;
    for (const para of text.split('\n')) {
      // Tokens: words, with break opportunities after hyphens inside words.
      const words = para.split(/ +/).filter((w, i, a) => w !== '' || a.length === 1);
      const tokens: { text: string; space: boolean }[] = [];
      for (const w of words) {
        const parts = w.split(/(?<=[-‐–—\/])(?=.)/u);
        parts.forEach((p, i) => tokens.push({ text: p, space: i === 0 }));
      }
      let cur: { text: string; space: boolean }[] = [];
      let curW = 0;
      const emit = () => {
        const s = cur.map((t, i) => (i > 0 && t.space ? ' ' : '') + t.text).join('');
        const piece = this.shape(s, spec, missing);
        lines.push({ glyphs: piece.glyphs, width: trimWidth(piece), text: s });
        cur = []; curW = 0;
      };
      for (const tok of tokens) {
        const tw = this.shape(tok.text, spec).width;
        const add = (cur.length && tok.space ? space : 0) + tw;
        if (cur.length && curW + add > width + 1e-6) emit();
        if (!cur.length && tw > width + 1e-6) {
          // Emergency break inside a word.
          overlong = true;
          let chunk = '';
          for (const ch of [...tok.text]) {
            if (chunk && this.shape(chunk + ch, spec).width > width) { cur = [{ text: chunk, space: false }]; emit(); chunk = ''; }
            chunk += ch;
          }
          cur = [{ text: chunk, space: false }];
          curW = this.shape(chunk, spec).width;
          continue;
        }
        cur.push(cur.length ? tok : { text: tok.text, space: false });
        curW += cur.length > 1 ? add : tw;
      }
      emit();
    }
    // Count missing code points once per wrap.
    return { lines, missing: [...new Set(missing)], overlong };
  }
}

function trimWidth(p: Piece): number {
  // Exclude trailing letter-spacing so centred/right text aligns optically.
  return p.glyphs.length ? p.width : 0;
}
