/**
 * Rectangular collision for the force-directed graph: every node's box covers its dot
 * AND its label, and overlapping boxes push apart. No Obsidian imports so it is
 * unit-testable in plain Node.
 */

/** The parts of a simulation node the collision reads and moves. */
export interface BoxNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  r: number;
  data: { kind: "map" | "ticket"; number: number };
}

export interface Box {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** Bounding box (relative to the node centre) covering the dot AND its label. */
export function nodeBox(node: BoxNode): Box {
  const pad = 4;
  if (node.data.kind === "map") {
    const half = (`#${node.data.number}`.length * 6.6) / 2 + pad;
    return { l: -half, r: half, t: -node.r - pad, b: node.r + 22 + 6 + pad };
  }
  const width = `#${node.data.number}`.length * 6.2;
  const h = Math.max(node.r, 7) + pad;
  return { l: -node.r - pad, r: node.r + 4 + width + pad, t: -h, b: h };
}

/** Grid key for a cell. Cell coordinates stay far below the multiplier, so keys are unique. */
const cellKey = (cx: number, cy: number): number => cx * 100003 + cy;

/**
 * Rectangular collision force so labels repel each other and other nodes.
 *
 * Only nodes whose centres sit in neighbouring grid cells are tested: the cell is twice the
 * largest box extent, and two boxes can only overlap if their centres are closer than that
 * on both axes. Pushes are added to velocities, so the order pairs are visited in doesn't
 * change the result.
 */
export function boxCollide<N extends BoxNode>(
  weightOf: (node: N) => number,
): ((alpha: number) => void) & { initialize: (nodes: N[]) => void } {
  let nodes: N[] = [];
  const force = (alpha: number): void => {
    const boxes = nodes.map(nodeBox);
    let extent = 1;
    for (const b of boxes) extent = Math.max(extent, -b.l, b.r, -b.t, b.b);
    const cell = extent * 2;
    const cells = new Map<number, number[]>();
    for (let i = 0; i < nodes.length; i++) {
      const key = cellKey(Math.floor((nodes[i]!.x ?? 0) / cell), Math.floor((nodes[i]!.y ?? 0) / cell));
      const list = cells.get(key);
      if (list) list.push(i);
      else cells.set(key, [i]);
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]!;
      const ba = boxes[i]!;
      const ax = a.x ?? 0;
      const ay = a.y ?? 0;
      const cx = Math.floor(ax / cell);
      const cy = Math.floor(ay / cell);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const list = cells.get(cellKey(cx + dx, cy + dy));
          if (!list) continue;
          for (const j of list) {
            if (j <= i) continue;
            collidePair(a, ba, nodes[j]!, boxes[j]!, alpha, weightOf);
          }
        }
      }
    }
  };
  force.initialize = (n: N[]): void => {
    nodes = n;
  };
  return force;
}

function collidePair<N extends BoxNode>(
  a: N,
  ba: Box,
  b: N,
  bb: Box,
  alpha: number,
  weightOf: (node: N) => number,
): void {
  const ax = a.x ?? 0, ay = a.y ?? 0, bx = b.x ?? 0, by = b.y ?? 0;
  const ox = Math.min(ax + ba.r, bx + bb.r) - Math.max(ax + ba.l, bx + bb.l);
  const oy = Math.min(ay + ba.b, by + bb.b) - Math.max(ay + ba.t, by + bb.t);
  if (ox <= 0 || oy <= 0) return;
  const aFixed = a.fx != null;
  const bFixed = b.fx != null;
  if (aFixed && bFixed) return;
  const share = aFixed || bFixed ? 1 : 0.5;
  // A node of a map that is fading out stops colliding as it fades.
  const k = Math.max(0.3, alpha) * 0.9 * weightOf(a) * weightOf(b);
  if (ox < oy) {
    const dir = ax + (ba.l + ba.r) / 2 <= bx + (bb.l + bb.r) / 2 ? -1 : 1;
    const push = ox * share * k;
    if (!aFixed) a.vx = (a.vx ?? 0) + dir * push;
    if (!bFixed) b.vx = (b.vx ?? 0) - dir * push;
  } else {
    const dir = ay + (ba.t + ba.b) / 2 <= by + (bb.t + bb.b) / 2 ? -1 : 1;
    const push = oy * share * k;
    if (!aFixed) a.vy = (a.vy ?? 0) + dir * push;
    if (!bFixed) b.vy = (b.vy ?? 0) - dir * push;
  }
}
