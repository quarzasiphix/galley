/** PNG decoder (non-interlaced, bit depth 8/16, all colour types) and a tiny encoder. */
import { deflateSync, inflateSync } from 'node:zlib';
import { crc32 } from '../util/crc32.ts';

export interface DecodedImage {
  width: number;
  height: number;
  /** 1 (gray) or 3 (RGB) channels, 8-bit. */
  channels: 1 | 3;
  pixels: Uint8Array;
  /** 8-bit alpha, present only if the image has transparency. */
  alpha?: Uint8Array;
  ppi?: number;
}

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_PIXELS = 100_000_000;

export function isPng(b: Uint8Array): boolean {
  return SIG.every((v, i) => b[i] === v);
}

export function pngInfo(b: Uint8Array): { width: number; height: number; ppi?: number } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let ppi: number | undefined;
  for (let p = 8; p + 8 <= b.length;) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    if (type === 'pHYs' && b[p + 16] === 1) ppi = Math.round(dv.getUint32(p + 8) * 0.0254);
    if (type === 'IDAT') break;
    p += 12 + len;
  }
  return { width: dv.getUint32(16), height: dv.getUint32(20), ppi };
}

export function decodePng(b: Uint8Array): DecodedImage {
  if (!isPng(b)) throw new Error('Not a PNG file');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let width = 0, height = 0, depth = 0, ctype = 0, interlace = 0;
  let palette: Uint8Array | undefined, trns: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 8 <= b.length;) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    const data = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { width = dv.getUint32(p + 8); height = dv.getUint32(p + 12); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!width || !height || width * height > MAX_PIXELS) throw new Error('PNG dimensions invalid or too large');
  if (interlace) throw new Error('Interlaced PNG is not supported');
  const spp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype as 0 | 2 | 3 | 4 | 6];
  if (!spp) throw new Error(`PNG colour type ${ctype} unsupported`);
  if (ctype === 3 ? ![1, 2, 4, 8].includes(depth) : ![8, 16].includes(depth)) throw new Error(`PNG bit depth ${depth} unsupported for colour type ${ctype}`);
  const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (width * spp * 2 + 1) * height + 1024 });
  const bpp = Math.max(1, (spp * depth) / 8);
  const stride = Math.ceil((width * spp * depth) / 8);
  const out = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      else if (f !== 0) throw new Error(`Bad PNG filter ${f}`);
      cur[i] = v & 255;
    }
    prev = cur;
  }
  const sample = (row: number, idx: number): number => {
    const base = row * stride;
    if (depth === 8) return out[base + idx];
    if (depth === 16) return out[base + idx * 2];
    const perByte = 8 / depth, byte = out[base + Math.floor(idx / perByte)];
    const shift = 8 - depth * ((idx % perByte) + 1);
    return (byte >> shift) & ((1 << depth) - 1);
  };
  const channels: 1 | 3 = ctype === 0 || ctype === 4 ? 1 : 3;
  const pixels = new Uint8Array(width * height * channels);
  let alpha: Uint8Array | undefined;
  const hasAlpha = ctype === 4 || ctype === 6 || !!trns;
  if (hasAlpha) alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * width + x;
      if (ctype === 3) {
        const ix = sample(y, x);
        pixels.set(palette!.subarray(ix * 3, ix * 3 + 3), o * 3);
        if (alpha) alpha[o] = trns && ix < trns.length ? trns[ix] : 255;
      } else {
        for (let c = 0; c < channels; c++) pixels[o * channels + c] = sample(y, x * spp + c);
        if (ctype === 4 || ctype === 6) alpha![o] = sample(y, x * spp + spp - 1);
        else if (alpha) alpha[o] = 255; // tRNS colour-key transparency: treated as opaque (documented limitation)
      }
    }
  }
  return { width, height, channels, pixels, alpha, ppi: pngInfo(b).ppi };
}

/** Encode 8-bit RGB / RGBA. Used by fixture generators and future raster export. */
export function encodePng(width: number, height: number, rgba: Uint8Array, channels: 3 | 4 = 4): Uint8Array {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const chunk = (type: string, data: Uint8Array) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2;
  return new Uint8Array(Buffer.concat([Buffer.from(SIG), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())]));
}
