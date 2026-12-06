/**
 * Loosens a map's tail. The graph's many-body charge repels every node from every other,
 * including a map's own tickets from each other and from their hub; d3 cannot tell them
 * apart. This force hands back a fraction of that repulsion between nodes of the SAME map
 * (it applies the opposite of the charge, on the same terms), so a map's tickets follow
 * its hub loosely. Repulsion between nodes of different maps is untouched and stays high,
 * which is what keeps maps from colliding and crossing. No Obsidian imports: unit-testable
 * in plain Node.
 */

export interface CohesionNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export interface CohesionOptions<N extends CohesionNode> {
  /** The map a node belongs to (a hub is its own map's id), or null for none. */
  mapOf(node: N): string | null;
  /** The many-body charge of a node (negative repels), as given to forceManyBody. */
  charge(node: N): number;
  /** Fraction of same-map repulsion to cancel: 0 = none, 1 = all of it. Read every tick. */
  relief(): number;
  /** The many-body force's distanceMax: past it d3 applies no charge, so nor do we. */
  reach(): number;
}

/** Mirrors d3's forceManyBody falloff: v += dx · charge · alpha / d² (d clamped to at least 1). */
export function sameMapRelief<N extends CohesionNode>(
  opts: CohesionOptions<N>,
): ((alpha: number) => void) & { initialize: (nodes: N[]) => void } {
  let nodes: N[] = [];
  const force = (alpha: number): void => {
    const f = opts.relief();
    if (f <= 0) return;
    const reach2 = opts.reach() ** 2;
    const byMap = new Map<string, N[]>();
    for (const n of nodes) {
      const id = opts.mapOf(n);
      if (id === null) continue;
      const list = byMap.get(id);
      if (list) list.push(n);
      else byMap.set(id, [n]);
    }
    for (const group of byMap.values()) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i]!;
          const b = group[j]!;
          const dx = (b.x ?? 0) - (a.x ?? 0);
          const dy = (b.y ?? 0) - (a.y ?? 0);
          const d2 = dx * dx + dy * dy;
          if (d2 >= reach2) continue;
          const l = d2 < 1 ? 1 : d2;
          // d3 moves a by dx·charge(b)·alpha/l (away from b when charge < 0) and b likewise by charge(a).
          // Cancel `f` of that: pull each toward the other by the same amount.
          if (a.fx == null) {
            const k = (f * opts.charge(b) * alpha) / l;
            a.vx = (a.vx ?? 0) - dx * k;
            a.vy = (a.vy ?? 0) - dy * k;
          }
          if (b.fx == null) {
            const k = (f * opts.charge(a) * alpha) / l;
            b.vx = (b.vx ?? 0) + dx * k;
            b.vy = (b.vy ?? 0) + dy * k;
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
