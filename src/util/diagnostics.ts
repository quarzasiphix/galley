/**
 * Diagnostics are the shared currency of loading, layout, validation and
 * rendering. Codes are stable API: tools and agents match on them.
 *
 * `kind` separates objective defects from subjective advice:
 * - "defect": verifiably wrong (overflow, missing glyph, broken binding).
 * - "advice": a design recommendation a human may reasonably ignore.
 */
export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  code: string;
  severity: Severity;
  kind: 'defect' | 'advice';
  message: string;
  /** Stable node id, page id, field path or package path the issue refers to. */
  target?: string;
  page?: string;
  /** Machine-readable details (measured values, limits). */
  detail?: Record<string, unknown>;
  /** A suggested fix, phrased as an operation an agent can perform. */
  hint?: string;
}

export class Diagnostics {
  readonly items: Diagnostic[] = [];
  private seen = new Set<string>();

  add(d: Omit<Diagnostic, 'kind'> & { kind?: Diagnostic['kind'] }): void {
    const full: Diagnostic = { kind: 'defect', ...d };
    const key = `${full.code}|${full.target ?? ''}|${full.page ?? ''}|${full.message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.items.push(full);
  }
  error(code: string, message: string, extra: Partial<Diagnostic> = {}): void {
    this.add({ code, message, severity: 'error', ...extra });
  }
  warn(code: string, message: string, extra: Partial<Diagnostic> = {}): void {
    this.add({ code, message, severity: 'warning', ...extra });
  }
  info(code: string, message: string, extra: Partial<Diagnostic> = {}): void {
    this.add({ code, message, severity: 'info', ...extra });
  }
  merge(other: Diagnostics | Diagnostic[]): void {
    for (const d of Array.isArray(other) ? other : other.items) this.add(d);
  }
  get errors(): Diagnostic[] { return this.items.filter((d) => d.severity === 'error'); }
  get warnings(): Diagnostic[] { return this.items.filter((d) => d.severity === 'warning'); }
}

/** Fatal problems (unreadable package, security violation). */
export class GalleyError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'GalleyError';
  }
}
