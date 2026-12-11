/**
 * Galley document model, format version 0.1.
 *
 * This file is the TypeScript mirror of FORMAT_SPECIFICATION.md. The spec is
 * normative; if the two disagree, the spec wins and this file is a bug.
 *
 * Conventions:
 * - Lengths are numbers in the document's `units`, or strings with an explicit
 *   unit suffix ("12pt", "3mm", "1in", "96px", "1cm").
 * - Any string property may contain `{{ expression }}` interpolations. A
 *   property whose whole value is one `{{ ... }}` evaluates to the raw value.
 * - Colors: "#rrggbb", "#rrggbbaa", "cmyk(c,m,y,k)" in percent, "none", or a
 *   DTCG token alias "{color.ink}".
 */

export type Length = number | string;
export type Expr = string;
export type ColorValue = string;

export const FORMAT_ID = 'galley';
export const FORMAT_VERSION = '0.1';
export const PACKAGE_MIMETYPE = 'application/vnd.galley+zip';

// ---------- manifest.json ----------

export interface LicenseInfo {
  /** SPDX identifier, e.g. "OFL-1.1", "CC-BY-4.0", or "LicenseRef-proprietary". */
  spdx: string;
  /** Path inside the package to the full license text. */
  file?: string;
  attribution?: string;
  source?: string;
}

export interface AssetEntry {
  path: string;
  /** IANA media type. */
  type: string;
  /** Lowercase hex SHA-256 of the file bytes. Verified on load. */
  sha256?: string;
  license?: LicenseInfo;
  /** Linked (external) assets are never fetched by the reference renderer. */
  href?: string;
  description?: string;
}

export interface ExportConfig {
  format: 'pdf' | 'svg';
  /** "screen": sRGB, no marks. "print": trim/bleed boxes, optional marks. */
  intent?: 'screen' | 'print';
  /** Requested PDF conformance. Only "none" is implemented in 0.1. */
  conformance?: 'none' | 'pdf-x-4' | 'pdf-a-2b' | 'pdf-ua-1';
  bleed?: boolean;
  cropMarks?: boolean;
  /** Minimum effective image resolution (pixels per inch) to accept. */
  minImagePpi?: number;
  locale?: string;
  pages?: string;
}

export interface Manifest {
  format: typeof FORMAT_ID;
  formatVersion: string;
  /** Stable, globally unique identifier, e.g. "org.example.klepsydra". */
  id: string;
  version: string;
  kind: 'template' | 'document';
  title: string;
  description?: string;
  /** Document profile (semantic type), e.g. "funeral-announcement", "invoice". */
  profile?: string;
  lang: string;
  locales?: string[];
  authors?: { name: string; url?: string }[];
  license?: string;
  created?: string;
  /** Rendering environment the outputs were verified with. */
  engine?: { name: string; version: string };
  entry?: string;
  data?: { schema?: string; values?: string };
  tokens?: string;
  theme?: string;
  assets: Record<string, AssetEntry>;
  exports?: Record<string, ExportConfig>;
  /** Template provenance for document instances. */
  template?: { id: string; version: string; sha256?: string };
}

// ---------- document.json ----------

export interface TextStyle {
  fontFamily?: string | string[];
  fontWeight?: number;
  fontStyle?: 'normal' | 'italic';
  fontSize?: Length;
  lineHeight?: number;
  letterSpacing?: Length;
  color?: ColorValue;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  textTransform?: 'none' | 'uppercase' | 'lowercase';
}

export interface Stroke {
  color: ColorValue;
  width: Length;
  dash?: Length[];
}

export type Lock = 'move' | 'resize' | 'content' | 'style' | 'delete';

export interface Accessibility {
  /** Alternative text for images and graphics. */
  alt?: string;
  /** Purely decorative: excluded from the accessibility tree. */
  decorative?: boolean;
  /** Reading-order hint; lower first. */
  order?: number;
}

export interface NodeBase {
  id: string;
  type: string;
  name?: string;
  /** Semantic role: "title", "body", "photo", "symbol", "decoration", "logo", ... */
  role?: string;
  description?: string;
  /** Expression; node is omitted when it evaluates falsy. */
  visible?: Expr | boolean;
  lock?: Lock[] | true;
  a11y?: Accessibility;
  opacity?: number;
  /** Intentionally bleeds off the trim edge (backgrounds, full-bleed photos). */
  bleed?: boolean;
}

export interface Box {
  x: Length;
  y: Length;
  width: Length;
  height: Length;
}

export interface GroupNode extends NodeBase, Partial<Box> {
  type: 'group';
  clip?: boolean;
  children: Node[];
}

export interface RectNode extends NodeBase, Box {
  type: 'rect';
  fill?: ColorValue;
  stroke?: Stroke;
  radius?: Length;
}

export interface EllipseNode extends NodeBase, Box {
  type: 'ellipse';
  fill?: ColorValue;
  stroke?: Stroke;
}

export interface LineNode extends NodeBase {
  type: 'line';
  x1: Length; y1: Length; x2: Length; y2: Length;
  stroke: Stroke;
}

export interface PathNode extends NodeBase, Box {
  type: 'path';
  /** SVG path data, interpreted in the `viewBox` coordinate system. */
  d: string;
  viewBox: [number, number, number, number];
  fill?: ColorValue;
  fillRule?: 'nonzero' | 'evenodd';
  stroke?: Stroke;
}

export interface TextFit {
  mode: 'none' | 'shrink';
  minFontSize?: Length;
}

export interface TextNode extends NodeBase, Box {
  type: 'text';
  content: string;
  style?: string | TextStyle;
  /** Inline overrides applied on top of a named style. */
  styleOverride?: TextStyle;
  fit?: TextFit;
  maxLines?: number;
  /** What a renderer does when text does not fit. Validation always reports it. */
  overflow?: 'clip' | 'visible';
}
// TextNode.height may be "auto": the frame grows to the wrapped text (used inside auto-height flow boxes).

export interface ImageNode extends NodeBase, Box {
  type: 'image';
  /** Asset id (or expression yielding one). */
  asset: string;
  fit?: 'cover' | 'contain' | 'fill';
  /** Corner radius / ellipse clip for portrait frames. */
  shape?: 'rect' | 'ellipse';
}

export interface InstanceNode extends NodeBase {
  type: 'instance';
  component: string;
  x: Length;
  y: Length;
  params?: Record<string, unknown>;
}

export type Node = GroupNode | RectNode | EllipseNode | LineNode | PathNode | TextNode | ImageNode | InstanceNode;

export interface Component {
  name?: string;
  description?: string;
  width: Length;
  height: Length;
  params?: Record<string, { type: string; default?: unknown; description?: string }>;
  children: Node[];
}

// ----- Flow content (paginated) -----

export interface FlowBase {
  id: string;
  type: string;
  name?: string;
  visible?: Expr | boolean;
  lock?: Lock[] | true;
  spaceBefore?: Length;
  spaceAfter?: Length;
  /** Move to a new page unless this block and the start of the next one fit together. */
  keepWithNext?: boolean;
}

export interface FlowText extends FlowBase {
  type: 'text';
  content: string;
  style?: string | TextStyle;
  styleOverride?: TextStyle;
}

export interface TableColumn {
  id: string;
  header: string;
  /** Length, or fraction of remaining width like "2fr". */
  width: Length;
  align?: 'left' | 'center' | 'right';
  /** Template evaluated per row with `row` (or `as`), `$index` and `$number` in scope, e.g. "{{ row.qty }}". */
  value: string;
  /** Optional second paragraph under `value` in the table's `detailStyle` (e.g. an item description). Empty → omitted. */
  detail?: string;
  /** Column is dropped (and widths re-flow) when this evaluates falsy. Evaluated once per table, not per row. */
  visible?: Expr | boolean;
}

export interface FlowTable extends FlowBase {
  type: 'table';
  /** Whole-value expression yielding an array, e.g. "{{ items }}". */
  rows: Expr;
  as?: string;
  columns: TableColumn[];
  headerStyle?: string | TextStyle;
  cellStyle?: string | TextStyle;
  headerFill?: ColorValue;
  stripeFill?: ColorValue;
  rule?: Stroke;
  cellPadding?: Length;
  repeatHeader?: boolean;
  /** Style of column `detail` text; defaults to `cellStyle`. */
  detailStyle?: string | TextStyle;
  /** Allow a row to break between lines across pages (default false: rows move whole; taller-than-page rows still split). */
  splitRows?: boolean;
  /** Border around the table, drawn once per page segment (header included). */
  frame?: Stroke;
  /** Vertical rules between adjacent columns, on every row including the header. */
  columnRule?: Stroke;
}

export interface FlowBox extends FlowBase {
  type: 'box';
  /** Length, or "auto": the lowest bottom edge of the visible children (auto-height text measured). */
  height: Length;
  children: Node[];
}

export interface FlowSpacer extends FlowBase {
  type: 'spacer';
  height: Length;
}

export interface FlowPageBreak extends FlowBase {
  type: 'page-break';
}

export type FlowBlock = FlowText | FlowTable | FlowBox | FlowSpacer | FlowPageBreak;

export interface Flow {
  /** Content area on every generated page (in page coordinates). */
  area: Box;
  content: FlowBlock[];
}

export interface PageSize {
  /** ISO 216 / ANSI preset, e.g. "A4", "A5", "Letter". */
  preset?: string;
  orientation?: 'portrait' | 'landscape';
  width?: Length;
  height?: Length;
}

export interface Page {
  id: string;
  name?: string;
  size: PageSize;
  bleed?: Length;
  /** Inner margin elements must stay within (safety area). */
  safeArea?: Length;
  background?: ColorValue;
  children: Node[];
  /**
   * When present, this page is a page *sequence*: it is repeated until the
   * flow content is consumed. `children` are drawn on every generated page and
   * may reference `$page.number` and `$page.count`.
   */
  flow?: Flow;
}

export interface DocumentModel {
  units: 'mm' | 'pt' | 'in' | 'px' | 'cm';
  fonts: Record<string, { asset: string; weight?: number; style?: 'normal' | 'italic' }[]>;
  styles?: Record<string, TextStyle>;
  components?: Record<string, Component>;
  pages: Page[];
}

/** In-memory package: every canonical file, parsed. */
export interface GalleyPackage {
  manifest: Manifest;
  document: DocumentModel;
  schema?: JsonSchema;
  data?: Record<string, unknown>;
  tokens?: Record<string, unknown>;
  themes: Record<string, Record<string, unknown>>;
  locales: Record<string, Record<string, unknown>>;
  /** Package tests: tests/<name>.test.json */
  tests: Record<string, PackageTest>;
  /** Raw bytes of non-JSON files, keyed by package path. */
  files: Map<string, Uint8Array>;
}

export interface PackageTest {
  description?: string;
  /** JSON Merge Patch (RFC 7386) applied to data.json for this case. */
  data?: Record<string, unknown>;
  locale?: string;
  expect?: {
    pages?: number;
    maxErrors?: number;
    maxWarnings?: number;
    present?: string[];
    absent?: string[];
  };
  /** Compare the scene digest with tests/__snapshots__/<name>.json. */
  snapshot?: boolean;
}

export interface JsonSchema {
  $schema?: string;
  type?: string | string[];
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  format?: string;
  default?: unknown;
  additionalProperties?: boolean | JsonSchema;
  examples?: unknown[];
  /** Galley extension: editing hints for UIs and agents. */
  'x-galley'?: { kind?: 'text' | 'multiline' | 'image' | 'date' | 'money' | 'choice'; label?: Record<string, string>; editable?: boolean };
}
