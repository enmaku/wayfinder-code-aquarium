/**
 * The tank's hard walls: the edges of the visible water are a wall nothing can pass. No Obsidian or
 * DOM imports, unit-testable in plain Node.
 *
 * The aquarium's camera never moves on its own (only the user pans and zooms it), so the view is the
 * tank. After every simulation step each node is put back inside the view, whole: its dot and its label
 * stay on screen. A node pushed against a wall loses its outward speed, so it slides along the wall
 * instead of piling up; pinned nodes are held inside too. The walls move with the view: panning or
 * zooming in carries whatever is on the wall's side along with it.
 */

export interface TankNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

/** The visible area in graph coordinates, and the zoom (screen px per graph unit). */
export interface TankFrame {
  l: number;
  t: number;
  r: number;
  b: number;
  k: number;
}

/** A node's extent relative to its centre: its dot and its label. */
export interface TankBox {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** Screen px kept clear between a node's extent and the view's edge, so its glow isn't cut off. */
export const TANK_PAD = 6;

/** Clamp `v` into [lo, hi]; if the room is smaller than the node, centre it. */
const clamp = (v: number, lo: number, hi: number): number => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));

/** Put every node back inside the frame. Returns how many had to be moved. */
export function confineToFrame<N extends TankNode>(nodes: Iterable<N>, f: TankFrame, boxOf: (n: N) => TankBox): number {
  const pad = TANK_PAD / f.k;
  let moved = 0;
  for (const n of nodes) {
    const box = boxOf(n);
    const loX = f.l + pad - box.l;
    const hiX = f.r - pad - box.r;
    const loY = f.t + pad - box.t;
    const hiY = f.b - pad - box.b;
    let hit = false;
    const x = n.x ?? 0;
    const nx = clamp(x, loX, hiX);
    if (nx !== x) {
      n.x = nx;
      if ((nx > x && (n.vx ?? 0) < 0) || (nx < x && (n.vx ?? 0) > 0)) n.vx = 0;
      hit = true;
    }
    const y = n.y ?? 0;
    const ny = clamp(y, loY, hiY);
    if (ny !== y) {
      n.y = ny;
      if ((ny > y && (n.vy ?? 0) < 0) || (ny < y && (n.vy ?? 0) > 0)) n.vy = 0;
      hit = true;
    }
    if (n.fx != null) n.fx = clamp(n.fx, loX, hiX);
    if (n.fy != null) n.fy = clamp(n.fy, loY, hiY);
    if (hit) moved++;
  }
  return moved;
}
