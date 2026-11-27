/**
 * Scene digest: a stable hash per page of the laid-out geometry, rounded to
 * 1/100 pt. Used for structural visual-regression tests that do not depend on
 * a rasterizer: if the digest is unchanged, every glyph, path and image
 * placement is unchanged.
 */
import { sha256 } from '../util/hash.ts';
import type { Scene, SceneItem } from './types.ts';

const r = (n: number) => Math.round(n * 100) / 100;

function canon(it: SceneItem): unknown {
  switch (it.kind) {
    case 'path': return ['p', it.node, it.cmds.map((c) => (c.op === 'Z' ? 'Z' : c.op === 'C' ? [c.op, r(c.x1), r(c.y1), r(c.x2), r(c.y2), r(c.x), r(c.y)] : [c.op, r(c.x), r(c.y)])), it.fill, it.stroke, it.opacity];
    case 'text': return ['t', it.node, it.color, it.runs.map((run) => [run.face.sha256.slice(0, 16), r(run.size), run.glyphs.map((g) => [g.gid, r(g.x), r(g.y)])])];
    case 'image': return ['i', it.node, it.asset, r(it.placement.x), r(it.placement.y), r(it.placement.width), r(it.placement.height), it.clipShape];
    case 'group': return ['g', it.node, it.clip && [r(it.clip.x), r(it.clip.y), r(it.clip.width), r(it.clip.height)], it.opacity, it.items.map(canon)];
  }
}

export function sceneDigest(scene: Scene): { pages: { id: string; items: number; digest: string }[]; digest: string } {
  const pages = scene.pages.map((p) => ({ id: p.id, items: p.items.length, digest: sha256(JSON.stringify([r(p.width), r(p.height), r(p.bleed), p.background, p.items.map(canon)])).slice(0, 16) }));
  return { pages, digest: sha256(pages.map((p) => p.digest).join('')).slice(0, 16) };
}
