/**
 * Canvas wire routing.
 *
 * One rule for every thread: a smooth cubic between two circle centres,
 * leaving and arriving horizontally so it flows into the dots. When other
 * nodes sit between the ports, the direct curve would slide underneath
 * them — instead the wire detours around the blocking nodes along a clear
 * channel (above or below), with rounded corners so it stays smooth.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Expanded = { l: number; t: number; r: number; b: number };

const MARGIN = 18;
const STUBS = [48, 96];
const CORNER_R = 34;

const expand = (rect: Rect): Expanded => ({
  l: rect.x - MARGIN,
  t: rect.y - MARGIN,
  r: rect.x + rect.w + MARGIN,
  b: rect.y + rect.h + MARGIN,
});

const inExpanded = (p: Pt, r: Expanded): boolean =>
  p.x > r.l && p.x < r.r && p.y > r.t && p.y < r.b;

/** Axis-aligned segment vs expanded rect (touching an edge is not a hit). */
const segmentHits = (a: Pt, b: Pt, r: Expanded): boolean => {
  if (a.x === b.x) {
    if (a.x <= r.l || a.x >= r.r) return false;
    const lo = Math.min(a.y, b.y);
    const hi = Math.max(a.y, b.y);
    return Math.min(hi, r.b) - Math.max(lo, r.t) > 0;
  }
  if (a.y === b.y) {
    if (a.y <= r.t || a.y >= r.b) return false;
    const lo = Math.min(a.x, b.x);
    const hi = Math.max(a.x, b.x);
    return Math.min(hi, r.r) - Math.max(lo, r.l) > 0;
  }
  return false;
};

/** The smooth circle-to-circle cubic between two ports. */
export const curveBetween = (
  a: Pt,
  aDir: 1 | -1,
  b: Pt,
  bDir: 1 | -1,
): string => {
  const off = Math.min(120, Math.max(50, Math.abs(b.x - a.x) / 2));
  return `M ${a.x} ${a.y} C ${a.x + aDir * off} ${a.y}, ${b.x + bDir * off} ${b.y}, ${b.x} ${b.y}`;
};

const cubicPoint = (a: Pt, b: Pt, t: number): Pt => {
  const off = Math.min(120, Math.max(50, Math.abs(b.x - a.x) / 2));
  const c1: Pt = { x: a.x + off, y: a.y };
  const c2: Pt = { x: b.x - off, y: b.y };
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  };
};

/** Polyline → path with rounded corners (points are axis-aligned). */
const roundedPath = (pts: Pt[]): string => {
  if (pts.length < 3) {
    return pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  }
  let d = `M ${pts[0]!.x} ${pts[0]!.y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    const next = pts[i + 1]!;
    const ux1 = Math.sign(cur.x - prev.x);
    const uy1 = Math.sign(cur.y - prev.y);
    const ux2 = Math.sign(next.x - cur.x);
    const uy2 = Math.sign(next.y - cur.y);
    const len1 = Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
    const len2 = Math.abs(next.x - cur.x) + Math.abs(next.y - cur.y);
    const r = Math.min(CORNER_R, len1 / 2, len2 / 2);
    if (r < 1) {
      d += ` L ${cur.x} ${cur.y}`;
      continue;
    }
    d += ` L ${cur.x - ux1 * r} ${cur.y - uy1 * r} Q ${cur.x} ${cur.y} ${cur.x + ux2 * r} ${cur.y + uy2 * r}`;
  }
  const last = pts[pts.length - 1]!;
  return `${d} L ${last.x} ${last.y}`;
};

/**
 * Route from a source out-port (right circle) to a target in-port (left
 * circle) avoiding every obstacle rect. Direct smooth curve when clear;
 * otherwise the best-scoring detour channel (above/below the blockers,
 * stub lengths varied), rounded so it stays smooth.
 */
export const routedPath = (s: Pt, t: Pt, obstacles: Rect[]): string => {
  const expanded = obstacles.map(expand);
  if (expanded.length === 0) return curveBetween(s, 1, t, -1);

  const samples: Pt[] = [];
  for (let i = 0; i <= 20; i++) samples.push(cubicPoint(s, t, i / 20));
  const blockers = expanded.filter((r) => samples.some((p) => inExpanded(p, r)));
  if (blockers.length === 0) return curveBetween(s, 1, t, -1);

  const topY = Math.min(...blockers.map((r) => r.t)) - 6;
  const botY = Math.max(...blockers.map((r) => r.b)) + 6;

  let best: { pts: Pt[]; hits: number; length: number } | null = null;
  for (const channelY of [topY, botY]) {
    for (const stub1 of STUBS) {
      for (const stub2 of STUBS) {
        const raw: Pt[] = [
          s,
          { x: s.x + stub1, y: s.y },
          { x: s.x + stub1, y: channelY },
          { x: t.x - stub2, y: channelY },
          { x: t.x - stub2, y: t.y },
          t,
        ];
        const pts = raw.filter(
          (p, i) => i === 0 || Math.abs(p.x - raw[i - 1]!.x) + Math.abs(p.y - raw[i - 1]!.y) > 0,
        );
        let hits = 0;
        let length = 0;
        for (let i = 1; i < pts.length; i++) {
          length += Math.abs(pts[i]!.x - pts[i - 1]!.x) + Math.abs(pts[i]!.y - pts[i - 1]!.y);
          for (const r of expanded) {
            if (segmentHits(pts[i - 1]!, pts[i]!, r)) hits++;
          }
        }
        if (
          !best ||
          hits < best.hits ||
          (hits === best.hits && length < best.length)
        ) {
          best = { pts, hits, length };
        }
      }
    }
  }
  return best ? roundedPath(best.pts) : curveBetween(s, 1, t, -1);
};
