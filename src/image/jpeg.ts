/** JPEG header inspection (dimensions, components, Adobe inversion). Pixels are never decoded. */
export interface JpegInfo {
  width: number;
  height: number;
  components: 1 | 3 | 4;
  bitsPerComponent: number;
  /** Adobe APP14 present: CMYK data is stored inverted (needs /Decode in PDF). */
  adobe: boolean;
  progressive: boolean;
  ppi?: number;
}

export function isJpeg(b: Uint8Array): boolean {
  return b[0] === 0xff && b[1] === 0xd8;
}

export function jpegInfo(b: Uint8Array): JpegInfo {
  if (!isJpeg(b)) throw new Error('Not a JPEG file');
  let p = 2, adobe = false, ppi: number | undefined;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) throw new Error('Corrupt JPEG marker stream');
    const marker = b[p + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (marker === 0xe0 && String.fromCharCode(...b.subarray(p + 4, p + 9)) === 'JFIF\0') {
      const units = b[p + 11], xd = (b[p + 12] << 8) | b[p + 13];
      if (units === 1) ppi = xd; else if (units === 2) ppi = Math.round(xd * 2.54);
    }
    if (marker === 0xee && String.fromCharCode(...b.subarray(p + 4, p + 9)) === 'Adobe') adobe = true;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      const comps = b[p + 9];
      if (![1, 3, 4].includes(comps)) throw new Error(`JPEG with ${comps} components unsupported`);
      return {
        bitsPerComponent: b[p + 4], height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8],
        components: comps as 1 | 3 | 4, adobe, progressive: marker === 0xc2, ppi,
      };
    }
    p += 2 + len;
  }
  throw new Error('JPEG has no frame header');
}
