import { isJpeg, jpegInfo } from './jpeg.ts';
import { isPng, pngInfo } from './png.ts';

export function imageInfo(b: Uint8Array): { width: number; height: number; format: 'png' | 'jpeg'; ppi?: number } {
  if (isPng(b)) return { ...pngInfo(b), format: 'png' };
  if (isJpeg(b)) { const j = jpegInfo(b); return { width: j.width, height: j.height, ppi: j.ppi, format: 'jpeg' }; }
  throw new Error('Unsupported image format (PNG and JPEG are supported)');
}
