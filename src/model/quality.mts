import type { Bead, Point } from './forms.mts';

type XY = [number, number];
function cross(a: XY, b: XY, c: XY) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function chain(points: XY[]) {
  const path: XY[] = [];
  for (const p of points) {
    while (path.length > 1 && cross(path.at(-2)!, path.at(-1)!, p) <= 0) path.pop();
    path.push(p);
  }
  path.pop();
  return path;
}

// Conservative standing check on a level surface. Treat all beads as equal mass
// and use the centers of the lowest beads, not their outer radii, for support.
export function quality(beads: Bead[]) {
  const min: Point = [127, 127, 127], max: Point = [-127, -127, -127];
  const counts = new Map<string, number>();
  const colors = new Map<string, string>();
  let sx = 0, sy = 0;
  for (const { x, y, z, code, ink } of beads) {
    sx += x;
    sy += y;
    counts.set(code, (counts.get(code) ?? 0) + 1);
    colors.set(ink, code);
    [x, y, z].forEach((value, i) => {
      min[i] = Math.min(min[i], value);
      max[i] = Math.max(max[i], value);
    });
  }
  const center: XY = [sx / beads.length, sy / beads.length];
  const points = beads.filter(b => b.z === min[2]).map(({ x, y }): XY => [x, y])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull = [...chain(points), ...chain(points.reverse())];
  // Signed clearance to the most limiting support line, in bead pitches.
  const margin = hull.length < 3 ? null : Math.min(...hull.map((p, i) => {
    const q = hull[(i + 1) % hull.length];
    return cross(p, q, center) / Math.hypot(q[0] - p[0], q[1] - p[1]);
  }));
  const values = [...colors.values()];
  const mergedColors = [...new Set(values.filter((code, i) => values.indexOf(code) !== i))];
  return {
    size: min.map((n, i) => max[i] - n + 1), counts: Object.fromEntries(counts),
    colors: Object.fromEntries(colors), mergedColors, centerInsideBase: margin !== null && margin > 0,
    support: { center, contacts: points.length, margin },
  };
}
