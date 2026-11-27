/** SVG path-data parser producing absolute M/L/C/Z commands (arcs converted). */
import type { PathCmd } from '../scene/types.ts';

export function parsePathData(d: string): PathCmd[] {
  const toks = d.match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const out: PathCmd[] = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lqx = 0, lqy = 0;
  let prev = '';
  const n = () => {
    const t = toks[i++];
    if (t === undefined || /[a-z]/i.test(t)) throw new Error('Malformed path data');
    return Number(t);
  };
  while (i < toks.length) {
    if (/[a-z]/i.test(toks[i])) cmd = toks[i++];
    else if (!cmd) throw new Error('Path data must start with a command');
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ax = (v: number) => (rel ? x + v : v);
    const ay = (v: number) => (rel ? y + v : v);
    switch (C) {
      case 'M': {
        x = ax(n()); y = ay(n()); sx = x; sy = y; out.push({ op: 'M', x, y });
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L': x = ax(n()); y = ay(n()); out.push({ op: 'L', x, y }); break;
      case 'H': x = rel ? x + n() : n(); out.push({ op: 'L', x, y }); break;
      case 'V': y = rel ? y + n() : n(); out.push({ op: 'L', x, y }); break;
      case 'C': {
        const x1 = ax(n()), y1 = ay(n()), x2 = ax(n()), y2 = ay(n()), ex = ax(n()), ey = ay(n());
        out.push({ op: 'C', x1, y1, x2, y2, x: ex, y: ey }); lcx = x2; lcy = y2; x = ex; y = ey; break;
      }
      case 'S': {
        const [x1, y1] = 'CS'.includes(prev) ? [2 * x - lcx, 2 * y - lcy] : [x, y];
        const x2 = ax(n()), y2 = ay(n()), ex = ax(n()), ey = ay(n());
        out.push({ op: 'C', x1, y1, x2, y2, x: ex, y: ey }); lcx = x2; lcy = y2; x = ex; y = ey; break;
      }
      case 'Q': {
        const qx = ax(n()), qy = ay(n()), ex = ax(n()), ey = ay(n());
        out.push(quad(x, y, qx, qy, ex, ey)); lqx = qx; lqy = qy; x = ex; y = ey; break;
      }
      case 'T': {
        const [qx, qy] = 'QT'.includes(prev) ? [2 * x - lqx, 2 * y - lqy] : [x, y];
        const ex = ax(n()), ey = ay(n());
        out.push(quad(x, y, qx, qy, ex, ey)); lqx = qx; lqy = qy; x = ex; y = ey; break;
      }
      case 'A': {
        const rx = n(), ry = n(), rot = n(), large = n(), sweep = n(), ex = ax(n()), ey = ay(n());
        out.push(...arc(x, y, rx, ry, rot, !!large, !!sweep, ex, ey)); x = ex; y = ey; break;
      }
      case 'Z': out.push({ op: 'Z' }); x = sx; y = sy; break;
      default: throw new Error(`Unsupported path command ${cmd}`);
    }
    prev = C;
    if (out.length > 200_000) throw new Error('Path too complex');
  }
  return out;
}

function quad(x0: number, y0: number, qx: number, qy: number, x: number, y: number): PathCmd {
  return { op: 'C', x1: x0 + (2 / 3) * (qx - x0), y1: y0 + (2 / 3) * (qy - y0), x2: x + (2 / 3) * (qx - x), y2: y + (2 / 3) * (qy - y), x, y };
}

/** SVG 1.1 F.6 endpoint-to-center arc conversion, emitted as cubic segments. */
function arc(x1: number, y1: number, rx: number, ry: number, angle: number, large: boolean, sweep: boolean, x2: number, y2: number): PathCmd[] {
  if (rx === 0 || ry === 0) return [{ op: 'L', x: x2, y: y2 }];
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (angle * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.ceil(Math.abs(dt) / (Math.PI / 2));
  const out: PathCmd[] = [];
  const d = dt / segs, k = (4 / 3) * Math.tan(d / 4);
  let t = t1;
  for (let s = 0; s < segs; s++) {
    const c1 = Math.cos(t), s1 = Math.sin(t), c2 = Math.cos(t + d), s2 = Math.sin(t + d);
    const p = (ex: number, ey: number) => [cx + rx * ex * cos - ry * ey * sin, cy + rx * ex * sin + ry * ey * cos];
    const [ax1, ay1] = p(c1 - k * s1, s1 + k * c1);
    const [ax2, ay2] = p(c2 + k * s2, s2 - k * c2);
    const [ex, ey] = p(c2, s2);
    out.push({ op: 'C', x1: ax1, y1: ay1, x2: ax2, y2: ay2, x: ex, y: ey });
    t += d;
  }
  return out;
}

export function transformCmds(cmds: PathCmd[], sx: number, sy: number, tx: number, ty: number): PathCmd[] {
  return cmds.map((c) => {
    switch (c.op) {
      case 'Z': return c;
      case 'C': return { op: 'C', x1: c.x1 * sx + tx, y1: c.y1 * sy + ty, x2: c.x2 * sx + tx, y2: c.y2 * sy + ty, x: c.x * sx + tx, y: c.y * sy + ty };
      default: return { op: c.op, x: c.x * sx + tx, y: c.y * sy + ty };
    }
  });
}

export function rectCmds(x: number, y: number, w: number, h: number, r = 0): PathCmd[] {
  if (r <= 0) return [{ op: 'M', x, y }, { op: 'L', x: x + w, y }, { op: 'L', x: x + w, y: y + h }, { op: 'L', x, y: y + h }, { op: 'Z' }];
  r = Math.min(r, w / 2, h / 2);
  const k = 0.5522847498 * r;
  return [
    { op: 'M', x: x + r, y }, { op: 'L', x: x + w - r, y },
    { op: 'C', x1: x + w - r + k, y1: y, x2: x + w, y2: y + r - k, x: x + w, y: y + r },
    { op: 'L', x: x + w, y: y + h - r },
    { op: 'C', x1: x + w, y1: y + h - r + k, x2: x + w - r + k, y2: y + h, x: x + w - r, y: y + h },
    { op: 'L', x: x + r, y: y + h },
    { op: 'C', x1: x + r - k, y1: y + h, x2: x, y2: y + h - r + k, x, y: y + h - r },
    { op: 'L', x, y: y + r },
    { op: 'C', x1: x, y1: y + r - k, x2: x + r - k, y2: y, x: x + r, y }, { op: 'Z' },
  ];
}

export function ellipseCmds(x: number, y: number, w: number, h: number): PathCmd[] {
  const rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry, kx = 0.5522847498 * rx, ky = 0.5522847498 * ry;
  return [
    { op: 'M', x: cx + rx, y: cy },
    { op: 'C', x1: cx + rx, y1: cy + ky, x2: cx + kx, y2: cy + ry, x: cx, y: cy + ry },
    { op: 'C', x1: cx - kx, y1: cy + ry, x2: cx - rx, y2: cy + ky, x: cx - rx, y: cy },
    { op: 'C', x1: cx - rx, y1: cy - ky, x2: cx - kx, y2: cy - ry, x: cx, y: cy - ry },
    { op: 'C', x1: cx + kx, y1: cy - ry, x2: cx + rx, y2: cy - ky, x: cx + rx, y: cy }, { op: 'Z' },
  ];
}

export function cmdBounds(cmds: PathCmd[]): { x: number; y: number; width: number; height: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const pt = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const c of cmds) {
    if (c.op === 'Z') continue;
    if (c.op === 'C') { pt(c.x1, c.y1); pt(c.x2, c.y2); } // control-point hull: conservative
    pt(c.x, c.y);
  }
  if (x0 === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
