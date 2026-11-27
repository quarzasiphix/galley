/**
 * Scene graph: the renderer-neutral display list produced by layout.
 * All coordinates are absolute points with the origin at the top-left of the
 * trim box and y pointing down. Every item carries the id of the document node
 * that produced it, so renderers, validators and editors can map pixels back
 * to semantics.
 */
import type { Color } from '../bind/color.ts';
import type { Face } from '../text/fonts.ts';

export type PathCmd =
  | { op: 'M'; x: number; y: number }
  | { op: 'L'; x: number; y: number }
  | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: 'Z' };

export interface Rect { x: number; y: number; width: number; height: number; }

export interface StrokeStyle { color: Color; width: number; dash?: number[]; }

export interface PathItem {
  kind: 'path';
  node: string;
  cmds: PathCmd[];
  fill?: Color;
  fillRule?: 'nonzero' | 'evenodd';
  stroke?: StrokeStyle;
  opacity: number;
  bounds: Rect;
  decorative: boolean;
}

export interface GlyphRef { gid: number; x: number; y: number; codePoints: number[]; }

export interface TextRun { face: Face; size: number; glyphs: GlyphRef[]; }

export interface TextItem {
  kind: 'text';
  node: string;
  runs: TextRun[];
  color: Color;
  opacity: number;
  /** Unicode text as laid out (accessibility, search, ToUnicode). */
  text: string;
  bounds: Rect;
  /** Box the text was laid into. */
  frame: Rect;
}

export interface ImageItem {
  kind: 'image';
  node: string;
  asset: string;
  /** Full placed image rectangle (may exceed `clip` for fit=cover). */
  placement: Rect;
  clip: Rect;
  clipShape: 'rect' | 'ellipse';
  opacity: number;
  alt?: string;
  decorative: boolean;
  pixelWidth: number;
  pixelHeight: number;
  bounds: Rect;
}

export interface GroupItem {
  kind: 'group';
  node: string;
  clip?: Rect;
  opacity: number;
  items: SceneItem[];
  bounds: Rect;
}

export type SceneItem = PathItem | TextItem | ImageItem | GroupItem;

export interface ScenePage {
  /** Generated page id: source page id, plus "~n" for flow continuation pages. */
  id: string;
  source: string;
  index: number;
  width: number;
  height: number;
  bleed: number;
  safeArea: number;
  background?: Color;
  items: SceneItem[];
}

export interface Scene {
  title: string;
  lang: string;
  pages: ScenePage[];
}
