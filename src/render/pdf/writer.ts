/** Low-level PDF object writer: numbered objects, streams, xref, trailer. Deterministic. */
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';

export type Ref = { ref: number };

export class PdfWriter {
  private objects: (Buffer | null)[] = [];
  compress: boolean;
  constructor(compress = true) { this.compress = compress; }

  reserve(): Ref {
    this.objects.push(null);
    return { ref: this.objects.length };
  }

  set(r: Ref, body: string | Buffer): void {
    this.objects[r.ref - 1] = typeof body === 'string' ? Buffer.from(body, 'latin1') : body;
  }

  add(body: string | Buffer): Ref {
    const r = this.reserve();
    this.set(r, body);
    return r;
  }

  /** Stream object. `dict` is the inner dictionary text without << >>. */
  stream(dict: string, data: Uint8Array, opts: { compress?: boolean; raw?: boolean } = {}): Ref {
    let bytes = Buffer.from(data);
    let filter = '';
    if (!opts.raw && (opts.compress ?? this.compress)) {
      bytes = deflateSync(bytes, { level: 9 });
      filter = ' /Filter /FlateDecode';
    }
    return this.add(Buffer.concat([
      Buffer.from(`<<${dict}${filter} /Length ${bytes.length}>>\nstream\n`, 'latin1'),
      bytes,
      Buffer.from('\nendstream', 'latin1'),
    ]));
  }

  finish(root: Ref, info: Ref): Uint8Array {
    const header = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1');
    const parts: Buffer[] = [header];
    const offsets: number[] = [];
    let pos = header.length;
    this.objects.forEach((o, i) => {
      if (!o) throw new Error(`PDF object ${i + 1} reserved but never written`);
      const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), o, Buffer.from('\nendobj\n', 'latin1')]);
      offsets.push(pos);
      parts.push(chunk);
      pos += chunk.length;
    });
    const id = createHash('sha256').update(Buffer.concat(parts)).digest('hex').slice(0, 32);
    const xref = [`xref\n0 ${this.objects.length + 1}\n`, '0000000000 65535 f \n', ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    const trailer = `trailer\n<</Size ${this.objects.length + 1} /Root ${root.ref} 0 R /Info ${info.ref} 0 R /ID [<${id}> <${id}>]>>\nstartxref\n${pos}\n%%EOF\n`;
    parts.push(Buffer.from(xref + trailer, 'latin1'));
    return new Uint8Array(Buffer.concat(parts));
  }
}

export const R = (r: Ref) => `${r.ref} 0 R`;

/** PDF text string: ASCII literal when safe, UTF-16BE hex otherwise. */
export function pdfString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, (c) => '\\' + c)})`;
  const buf = Buffer.from('﻿' + s, 'utf16le').swap16();
  return `<${buf.toString('hex').toUpperCase()}>`;
}

export function pdfName(s: string): string {
  return '/' + s.replace(/[^A-Za-z0-9_.+-]/g, (c) => '#' + c.charCodeAt(0).toString(16).padStart(2, '0'));
}
