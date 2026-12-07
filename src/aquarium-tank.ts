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

/**
 * How hard a fish may brake and turn away from a wall, in screen px per tick². Lower is a wider,
 * lazier arc that starts further out; higher is a late, sharp turn.
 */
export const WALL_TURN = 0.04;
/** Graph units per tick a fish that is already on a wall is eased outward. */
const RELEASE_SPEED = 0.25;

/**
 * Wall steering. Instead of bouncing off the wall, a fish curves away as it nears it. Each fish (a
 * group, by `groupOf`) may only close on a wall at a speed it can still shed in the room it has left:
 * v_in <= sqrt(2·a·d), d being the gap between its nearest node's extent and the wall. When it is
 * going faster than that, the surplus inward speed is turned into sideways speed (the fish's speed
 * is conserved, and it veers the way it was already drifting, or toward the middle of the wall if it
 * was heading straight in). The allowed speed falls to zero at the wall, so fish approach and arc
 * away without touching. Applied to every free node of the fish alike, so it keeps its shape.
 * Run before confineToFrame, which stays as the backstop. Returns how many fish were steered.
 */
export function steerFromWalls<N extends TankNode>(
  nodes: Iterable<N>,
  f: TankFrame,
  boxOf: (n: N) => TankBox,
  groupOf: (n: N) => string,
  turn: number = WALL_TURN,
): number {
  const a = turn / f.k;
  const pad = TANK_PAD / f.k;
  const groups = new Map<string, N[]>();
  for (const n of nodes) {
    const key = groupOf(n);
    const list = groups.get(key);
    if (list) list.push(n);
    else groups.set(key, [n]);
  }
  let steered = 0;
  for (const list of groups.values()) {
    const free = list.filter((n) => n.fx == null && n.fy == null);
    if (free.length === 0) continue;
    let gap = [Infinity, Infinity, Infinity, Infinity]; // left, right, top, bottom
    let mx = 0;
    let my = 0;
    let cx = 0;
    let cy = 0;
    for (const n of list) {
      const box = boxOf(n);
      const x = n.x ?? 0;
      const y = n.y ?? 0;
      gap = [
        Math.min(gap[0], x + box.l - (f.l + pad)),
        Math.min(gap[1], f.r - pad - (x + box.r)),
        Math.min(gap[2], y + box.t - (f.t + pad)),
        Math.min(gap[3], f.b - pad - (y + box.b)),
      ];
    }
    for (const n of free) {
      mx += n.vx ?? 0;
      my += n.vy ?? 0;
      cx += n.x ?? 0;
      cy += n.y ?? 0;
    }
    mx /= free.length;
    my /= free.length;
    cx /= free.length;
    cy /= free.length;
    let dvx = 0;
    let dvy = 0;
    // Inward speed toward each wall (positive = closing), and which way to veer along it.
    const axes = [
      { d: gap[0], vin: -mx, out: 1, along: "y" as const },
      { d: gap[1], vin: mx, out: -1, along: "y" as const },
      { d: gap[2], vin: -my, out: 1, along: "x" as const },
      { d: gap[3], vin: my, out: -1, along: "x" as const },
    ];
    for (const w of axes) {
      const cap = w.d > 0 ? Math.sqrt(2 * a * w.d) : -RELEASE_SPEED;
      if (w.vin <= cap) continue;
      const shed = w.vin - cap; // inward speed to remove
      const horizontalWall = w.along === "y"; // a left/right wall: veer in y
      const vt = horizontalWall ? my + dvy : mx + dvx;
      const toMiddle = horizontalWall ? (f.t + f.b) / 2 - cy : (f.l + f.r) / 2 - cx;
      const dir = Math.abs(vt) > 1e-6 ? Math.sign(vt) : Math.sign(toMiddle) || 1;
      const kept = Math.max(cap, 0);
      const gain = Math.sqrt(vt * vt + Math.max(0, w.vin * w.vin - kept * kept)) - Math.abs(vt);
      if (horizontalWall) {
        dvx += w.out * shed;
        dvy += dir * gain;
      } else {
        dvy += w.out * shed;
        dvx += dir * gain;
      }
    }
    if (dvx === 0 && dvy === 0) continue;
    steered++;
    for (const n of free) {
      n.vx = (n.vx ?? 0) + dvx;
      n.vy = (n.vy ?? 0) + dvy;
    }
  }
  return steered;
}
