/**
 * Generates the placeholder portrait used by the funeral-announcement example
 * (a neutral silhouette, so no real person's photo ships with the repo).
 * Usage: node scripts/make-placeholder-portrait.ts <out.png> [width] [height]
 */
import { writeFileSync } from 'node:fs';
import { encodePng } from '../src/image/png.ts';

const [out, w = '480', h = '630'] = process.argv.slice(2);
const W = Number(w), H = Number(h);
const px = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const nx = (x - W / 2) / W, ny = y / H;
  let v = 200 - 60 * ny; // soft vertical gradient
  const head = ((nx) / 0.19) ** 2 + ((ny - 0.38) / 0.17) ** 2 <= 1;
  const shoulders = ny > 0.6 && ((nx) / 0.42) ** 2 + ((ny - 1.02) / 0.42) ** 2 <= 1;
  if (head || shoulders) v = 92;
  const o = (y * W + x) * 3;
  px[o] = px[o + 1] = px[o + 2] = Math.round(v);
}
writeFileSync(out, encodePng(W, H, px, 3));
console.log(`${out} ${W}x${H}`);
