/**
 * Forces that gather map hubs in the force-directed graph. No Obsidian imports so
 * they are unit-testable in plain Node.
 *
 * Hubs are free (nothing anchors them). Three forces act on them:
 *  - mapGravity: every hub pulls on every other, and on the centre of the view;
 *  - edgeRepulsion: the view's edges push hubs inward;
 *  - a ticket-to-hub tether (in graph.ts) so a hub tows its whole map.
 *
 * Tickets feel none of these. They repel every node and each other, and that
 * repulsion is what holds two maps apart: gravity stops where it balances.
 *
 * Every force here is scaled by alpha like the d3 forces it works alongside, so the
 * balance between them holds however far the layout has cooled.
 */

export interface GravityNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

/** A map as the gravity sees it: its hub and its weight (its node count, or less while it fades out). */
export interface GravityMap<N extends GravityNode> {
  hub: N;
  mass: number;
}

/** Map-to-map pull at REF distance, for two equal maps. */
export const MAP_GRAVITY = 0.1;
/** Pull toward the centre of the view, per unit of a map's mass, once CENTRE_EASE or more away. */
export const CENTRE_GRAVITY = 2.75;
/** Distance at which the map-to-map pull is MAP_GRAVITY. */
const REF = 400;
/** The pull grows with distance (a spring), up to this many times its strength at REF. */
const GROW_CAP = 5;
/** Within this distance of the centre the pull eases off linearly (no overshoot in the middle). */
const CENTRE_EASE = 300;

/**
 * Map gravity, on hubs only. Every pair of maps pulls on each other's hubs with the
 * same force (Newton's third law): 2·ma·mb/(ma+mb) × MAP_GRAVITY, growing with
 * distance like a spring so far-off maps are pulled harder than near ones. The
 * centre pulls each hub with CENTRE_GRAVITY × its mass, along the gradient of a
 * superellipse whose level sets are rounded rectangles of the view's `aspect`
 * (width / height), so maps fill the view like a gas in a container.
 *
 * The force goes on the hub alone, in proportion to the map's mass: the repulsion
 * on all of the map's tickets comes back to the hub through the tether and grows
 * with the map's size, so a pull that didn't would leave big maps far out.
 */
export function mapGravity<N extends GravityNode>(
  maps: () => GravityMap<N>[],
  centre: () => { x: number; y: number; aspect: number },
  /** Scales the pull toward the centre (1 = full). The Code Aquarium runs it at half. */
  scale: () => number = () => 1,
  /** Scales the map-to-map pull (1 = full); by default the same as `scale`. The Code Aquarium runs it at 0. */
  pairScale: () => number = scale,
): (alpha: number) => void {
  return (alpha) => {
    const gs = scale();
    const ps = pairScale();
    const all = maps();
    const { x: cx, y: cy, aspect } = centre();
    for (const a of all) {
      if (a.hub.fx != null) continue; // held: being dragged, or settling at a layout
      const ax0 = a.hub.x ?? 0;
      const ay0 = a.hub.y ?? 0;
      let fx = 0;
      let fy = 0;
      for (const b of all) {
        if (b === a) continue;
        const dx = (b.hub.x ?? 0) - ax0;
        const dy = (b.hub.y ?? 0) - ay0;
        const d = Math.hypot(dx, dy) || 1;
        const pair = a.mass + b.mass > 0 ? (2 * a.mass * b.mass) / (a.mass + b.mass) : 0;
        const f = MAP_GRAVITY * ps * pair * Math.min(GROW_CAP, d / REF);
        fx += (dx / d) * f;
        fy += (dy / d) * f;
      }
      const dx = cx - ax0;
      const dy = cy - ay0;
      const u = dx / aspect;
      const dn = (u ** 4 + dy ** 4) ** 0.25;
      if (dn > 1) {
        const f = CENTRE_GRAVITY * gs * a.mass * Math.min(1, dn / CENTRE_EASE);
        const k = dn ** 3;
        fx += ((Math.sign(u) * Math.abs(u) ** 3) / aspect / k) * f;
        fy += ((Math.sign(dy) * Math.abs(dy) ** 3) / k) * f;
      }
      a.hub.vx = (a.hub.vx ?? 0) + fx * alpha;
      a.hub.vy = (a.hub.vy ?? 0) + fy * alpha;
    }
  };
}

/** Strength of the push at (or past) an edge. */
export const EDGE_PUSH = 40;
/** How far in from an edge (screen px) the push has decayed to 1/e. */
export const EDGE_REACH = 60;

/** The visible area in world coordinates, and the zoom (screen px per world unit). */
export interface EdgeFrame {
  l: number;
  t: number;
  r: number;
  b: number;
  k: number;
}

/**
 * The view's edges push hubs inward. Distance is measured in screen pixels, so the
 * falloff looks the same at any zoom: the push is EDGE_PUSH at (or past) an edge and
 * decays as exp(-d / EDGE_REACH). An edge pushes in proportion to its length: the
 * longest at full strength, a shorter one at its length over the longest's.
 */
export function edgeRepulsion<N extends GravityNode>(
  hubs: () => N[],
  frame: () => EdgeFrame | null,
): (alpha: number) => void {
  return (alpha) => {
    const f = frame();
    if (!f) return;
    const w = (f.r - f.l) * f.k;
    const h = (f.b - f.t) * f.k;
    const longest = Math.max(w, h, 1);
    const sideScale = h / longest; // the left and right edges are `h` long
    const capScale = w / longest; // the top and bottom edges are `w` long
    const push = (dWorld: number, scale: number): number =>
      EDGE_PUSH * scale * Math.exp(-Math.max(0, dWorld * f.k) / EDGE_REACH);
    for (const hub of hubs()) {
      if (hub.fx != null) continue;
      const x = hub.x ?? 0;
      const y = hub.y ?? 0;
      hub.vx = (hub.vx ?? 0) + (push(x - f.l, sideScale) - push(f.r - x, sideScale)) * alpha;
      hub.vy = (hub.vy ?? 0) + (push(y - f.t, capScale) - push(f.b - y, capScale)) * alpha;
    }
  };
}
