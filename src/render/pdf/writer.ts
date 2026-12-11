/** Low-level PDF object writer: numbered objects, streams, xref, trailer. Deterministic. */
import { concat, hex, latin1 } from '../../util/bytes.ts';
import { deflate } from '../../util/deflate.ts';
import { sha256Bytes } from '../../util/sha256.ts';

export type Ref = { ref: number };

export class PdfWriter {
  private objects: (Uint8Array | null)[] = [];
  compress: boolean;
  constructor(compress = true) { this.compress = compress; }

  reserve(): Ref {
    this.objects.push(null);
    return { ref: this.objects.length };
  }

  set(r: Ref, body: string | Uint8Array): void {
    this.objects[r.ref - 1] = typeof body === 'string' ? latin1(body) : body;
  }

  add(body: string | Uint8Array): Ref {
    const r = this.reserve();
    this.set(r, body);
    return r;
  }

  /** Stream object. `dict` is the inner dictionary text without << >>. */
  stream(dict: string, data: Uint8Array, opts: { compress?: boolean; raw?: boolean } = {}): Ref {
    let bytes = data;
    let filter = '';
    if (!opts.raw && (opts.compress ?? this.compress)) {
      bytes = deflate(bytes);
      filter = ' /Filter /FlateDecode';
    }
    return this.add(concat([
      latin1(`<<${dict}${filter} /Length ${bytes.length}>>\nstream\n`),
      bytes,
      latin1('\nendstream'),
    ]));
  }

  finish(root: Ref, info: Ref): Uint8Array {
    const header = latin1('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
    const parts: Uint8Array[] = [header];
    const offsets: number[] = [];
    let pos = header.length;
    this.objects.forEach((o, i) => {
      if (!o) throw new Error(`PDF object ${i + 1} reserved but never written`);
      const chunk = concat([latin1(`${i + 1} 0 obj\n`), o, latin1('\nendobj\n')]);
      offsets.push(pos);
      parts.push(chunk);
      pos += chunk.length;
    });
    const id = hex(sha256Bytes(concat(parts))).slice(0, 32);
    const xref = [`xref\n0 ${this.objects.length + 1}\n`, '0000000000 65535 f \n', ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    const trailer = `trailer\n<</Size ${this.objects.length + 1} /Root ${root.ref} 0 R /Info ${info.ref} 0 R /ID [<${id}> <${id}>]>>\nstartxref\n${pos}\n%%EOF\n`;
    parts.push(latin1(xref + trailer));
    return concat(parts);
  }
}

export const R = (r: Ref) => `${r.ref} 0 R`;

/** PDF text string: ASCII literal when safe, UTF-16BE hex (with BOM) otherwise. */
export function pdfString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, (c) => '\\' + c)})`;
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return `<${hex}>`;
}

export function pdfName(s: string): string {
  return '/' + s.replace(/[^A-Za-z0-9_.+-]/g, (c) => '#' + c.charCodeAt(0).toString(16).padStart(2, '0'));
}
