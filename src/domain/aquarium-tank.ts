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

/** Screen px beyond TANK_PAD within which a node's extent counts as touching a wall. */
export const TOUCH_SLACK = 2;
/** How long a fish may sit on a wall before it is sent swimming away, ms. */
export const STUCK_MS = 2000;
/** How long it then swims directly away, ms. */
export const FLEE_MS = 3000;
/** Graph units per tick a fleeing fish swims away from the wall. */
export const SWIM_AWAY_SPEED = 3;
/** The last fraction of the flee, over which the push eases to nothing. */
const FLEE_EASE = 0.35;

interface Stuck {
  /** When the fish first touched a wall in this unbroken stretch, or null. */
  since: number | null;
  /** While fleeing: when it ends, and the direction (-1/0/1 per axis) away from the walls it was stuck on. */
  until: number;
  sx: number;
  sy: number;
}

/**
 * The backstop to steerFromWalls: if a fish does end up on a wall and stays there (any node
 * touching, unbroken) for STUCK_MS, it swims straight away from that wall for FLEE_MS, at full speed
 * and then easing off, even once clear of the wall. Run after confineToFrame.
 */
export class WallUnstick {
  private state = new Map<string, Stuck>();

  constructor(
    private readonly stuckMs = STUCK_MS,
    private readonly fleeMs = FLEE_MS,
    private readonly speed = SWIM_AWAY_SPEED,
  ) {}

  /** Returns how many fish are fleeing after this step. */
  step<N extends TankNode>(
    nodes: Iterable<N>,
    f: TankFrame,
    boxOf: (n: N) => TankBox,
    groupOf: (n: N) => string,
    now: number,
  ): number {
    const reach = (TANK_PAD + TOUCH_SLACK) / f.k;
    const groups = new Map<string, { list: N[]; l: boolean; r: boolean; t: boolean; b: boolean }>();
    for (const n of nodes) {
      const key = groupOf(n);
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { list: [], l: false, r: false, t: false, b: false }));
      g.list.push(n);
      const box = boxOf(n);
      const x = n.x ?? 0;
      const y = n.y ?? 0;
      if (x + box.l <= f.l + reach) g.l = true;
      if (x + box.r >= f.r - reach) g.r = true;
      if (y + box.t <= f.t + reach) g.t = true;
      if (y + box.b >= f.b - reach) g.b = true;
    }
    let active = 0;
    for (const [key, g] of groups) {
      const touching = g.l || g.r || g.t || g.b;
      let s = this.state.get(key);
      if (!s) {
        if (!touching) continue;
        this.state.set(key, (s = { since: null, until: 0, sx: 0, sy: 0 }));
      }
      if (now >= s.until) {
        // Not fleeing: time the stay on the wall, and start a flight once it has gone on too long.
        if (!touching) {
          this.state.delete(key);
          continue;
        }
        s.since ??= now;
        if (now - s.since < this.stuckMs) continue;
        s.until = now + this.fleeMs;
        s.since = null;
        s.sx = g.l !== g.r ? (g.l ? 1 : -1) : 0;
        s.sy = g.t !== g.b ? (g.t ? 1 : -1) : 0;
      }
      active++;
      const ease = Math.min(1, (s.until - now) / (this.fleeMs * FLEE_EASE));
      const v = this.speed * ease;
      for (const n of g.list) {
        if (s.sx && n.fx == null) n.vx = s.sx > 0 ? Math.max(n.vx ?? 0, v) : Math.min(n.vx ?? 0, -v);
        if (s.sy && n.fy == null) n.vy = s.sy > 0 ? Math.max(n.vy ?? 0, v) : Math.min(n.vy ?? 0, -v);
      }
    }
    for (const key of this.state.keys()) if (!groups.has(key)) this.state.delete(key);
    return active;
  }
}
