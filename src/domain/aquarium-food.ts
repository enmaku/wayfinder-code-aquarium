/**
 * Feeding the Code Aquarium: click empty water and a scatter of food lands; the maps hunt it.
 * A d3 force plus the food's state, no Obsidian or DOM imports, unit-testable in plain Node.
 *
 * The food is tiny glowing graphs (dots joined by edges), the same stuff the fish are made of.
 * It floats on the surface: it never interacts with the maps' tails, only with their hubs.
 *
 *  - A click drops about half a pellet per map on screen (at least one), scattered round the click.
 *  - Every map's hub hunts the nearest pellet (no claiming, no turns): it is steered toward it,
 *    harder the longer its tail, and eats when it arrives. Several maps may share a pellet.
 *  - A map eats at most MAX_MEALS pellets' worth of food in any WINDOW_MS, then goes back to
 *    swimming with the current until its oldest meal ages out.
 *  - Pellets nobody eats fade out and vanish after WINDOW_MS.
 *
 * Steering is applied on every call (the canvas runs several simulation ticks per frame) and
 * goes straight into node velocity, like the current; eating uses wall-clock time.
 */

export interface FoodNode {
  id: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  /** Node radius; a hub reaches food within its radius plus a margin. */
  r?: number;
}

/** A pellet's little graph: nodes in the order they are eaten away (the prefix of any length stays connected). */
export interface FoodShape {
  pts: [number, number][];
  edges: [number, number][];
  /** Dot radius per node. */
  r: number[];
  /** Rotation rate and direction. */
  spin: number;
}

export interface Pellet {
  x: number;
  y: number;
  /** 1 when whole, down to 0 as it is eaten. */
  food: number;
  /** When it lands (ms): a drop staggers its pellets a little. */
  born: number;
  /** Random phase for bobbing and rotation. */
  phase: number;
  /** 0.7-1.3: some pellets are bigger. */
  size: number;
  /** Index into the food palette (FOOD_COLORS of them). */
  color: number;
  shape: FoodShape;
}

export interface FoodRing {
  x: number;
  y: number;
  t: number;
  color: number;
}

export interface FoodCrumb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  max: number;
  color: number;
}

/** Number of food colours (see .wf-food-c0..3 in styles.css). */
export const FOOD_COLORS = 4;

/** The values settled on while prototyping. */
export const FOOD = {
  /** Scatter radius round a click, screen px. */
  spread: 260,
  /** Steering push, in the same units as the aquarium's current strength (x ACC). */
  speed: 75,
  /** Seconds to eat a whole pellet of size 1. */
  eat: 0.5,
  /** Pellets' worth of food a map eats per window before it stops hunting. */
  maxMeals: 3,
  /** The meal-cap window and the pellets' lifetime, ms. */
  windowMs: 60000,
  /** Uneaten pellets fade over their last this many ms. */
  fadeMs: 10000,
  /** Share of the maps on screen that a click drops pellets for. */
  perMap: 0.5,
  /** Margin past a hub's radius that counts as reaching a pellet, and the slack for starting to eat. */
  reachPad: 8,
  eatSlack: 10,
  /** Steering eases off inside this distance so a hub parks instead of orbiting. */
  easeDist: 40,
  ringMs: 600,
  /** Gap between a node's bites (each makes a ring and some crumbs), ms. */
  biteGapMs: 220,
} as const;

/** Velocity added per tick per unit of steering per unit of speed (the current's ACC). */
const ACC = 0.004;

/** How a pellet looks at time `now`: opacity, size multiplier (it pops in), and how many of its nodes are left. */
export function pelletLook(p: Pellet, now: number): { alpha: number; scale: number; nodes: number; spin: number } {
  const drop = Math.min(1, Math.max(0, (now - p.born) / 350));
  const fade = Math.max(0, Math.min(1, (FOOD.windowMs - (now - p.born)) / FOOD.fadeMs));
  return {
    alpha: (0.25 + 0.75 * drop) * fade,
    scale: 2 * (1 + (1 - drop) * 1.5),
    nodes: Math.max(1, Math.ceil(p.food * p.shape.pts.length - 0.001)),
    spin: p.phase + (now / 2200) * p.shape.spin,
  };
}

/** Half-size of a pellet's graph: it shrinks as it is eaten, never below 0.6. */
export const pelletSize = (p: Pellet): number => Math.max(0.6, Math.max(0.3, p.food) * p.size);

/** A pellet's little graph, made from its seed. Eating from the end of `pts` leaves a connected graph. */
export function makeShape(seed: number): FoodShape {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const kind = ["pair", "path", "triangle", "ring", "star", "tree", "tree"][Math.floor(rnd() * 7)]!;
  const pts: [number, number][] = [];
  const edges: [number, number][] = [];
  const R = 6 + rnd() * 3;
  if (kind === "pair") {
    pts.push([-R * 0.6, 0], [R * 0.6, 0]);
    edges.push([0, 1]);
  } else if (kind === "triangle") {
    for (let i = 0; i < 3; i++) pts.push([Math.cos(i * 2.094) * R, Math.sin(i * 2.094) * R]);
    edges.push([0, 1], [1, 2], [2, 0]);
  } else if (kind === "path") {
    const n = 3 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      pts.push([(i - (n - 1) / 2) * R * 0.75, (i % 2 ? 1 : -1) * R * 0.3 * rnd()]);
      if (i) edges.push([i - 1, i]);
    }
  } else if (kind === "ring") {
    const n = 4 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) {
      pts.push([Math.cos((i / n) * 6.283) * R, Math.sin((i / n) * 6.283) * R]);
      edges.push([i, (i + 1) % n]);
    }
  } else if (kind === "star") {
    const spokes = 3 + Math.floor(rnd() * 3);
    const a0 = rnd() * 6.283;
    pts.push([0, 0]); // the centre is eaten last
    for (let i = 1; i <= spokes; i++) {
      const a = a0 + (i / spokes) * 6.283;
      pts.push([Math.cos(a) * R, Math.sin(a) * R]);
      edges.push([0, i]);
    }
  } else {
    const n = 4 + Math.floor(rnd() * 3);
    pts.push([0, 0]);
    for (let i = 1; i < n; i++) {
      const par = Math.floor(rnd() * i);
      const a = rnd() * 6.283;
      const len = R * (0.7 + rnd() * 0.5);
      pts.push([pts[par]![0] + Math.cos(a) * len, pts[par]![1] + Math.sin(a) * len]);
      edges.push([par, i]);
    }
    const cx = pts.reduce((t, q) => t + q[0], 0) / n;
    const cy = pts.reduce((t, q) => t + q[1], 0) / n;
    for (const q of pts) {
      q[0] -= cx;
      q[1] -= cy;
    }
  }
  const r = pts.map((_, i) => (kind === "star" && i === 0 ? 2.8 : 1.7 + rnd() * 0.7));
  return { pts, edges, r, spin: (rnd() < 0.5 ? -1 : 1) * (0.4 + rnd() * 1.2) };
}

export interface AquariumFoodOptions<N extends FoodNode> {
  isHub(node: N): boolean;
  /** The map a node belongs to (a hub is its own map's id), or null for none. */
  mapOf(node: N): string | null;
  /** Wall clock, ms. */
  now?(): number;
  rand?(): number;
  /**
   * Where food may be, in graph coordinates: the visible water, kept clear of the walls so a hub can
   * reach what it chases. Food is dropped inside it, and a pellet outside it (the view moved) is
   * ignored. Null (or omitted) means anywhere.
   */
  area?(): { l: number; t: number; r: number; b: number } | null;
}

export interface AquariumFood<N extends FoodNode> {
  /** The d3 force: register it on the simulation. */
  force: ((alpha: number) => void) & { initialize: (nodes: N[]) => void };
  readonly pellets: readonly Pellet[];
  readonly rings: readonly FoodRing[];
  readonly crumbs: readonly FoodCrumb[];
  /** Drop food round a world point; returns how many pellets. `zoom` keeps the scatter the same size on screen. */
  drop(x: number, y: number, mapsOnScreen: number, zoom: number): number;
  /** Is this map full (has eaten its fill recently)? */
  full(id: string): boolean;
  /** Remove all food and forget every meal. */
  clear(): void;
}

export function createAquariumFood<N extends FoodNode>(opts: AquariumFoodOptions<N>): AquariumFood<N> {
  const now = opts.now ?? ((): number => performance.now());
  const rand = opts.rand ?? Math.random;
  let nodes: N[] = [];
  let pellets: Pellet[] = [];
  let rings: FoodRing[] = [];
  let crumbs: FoodCrumb[] = [];
  /** Per map: when it finished each recent pellet, and the part-pellet it is working through. */
  const meals = new Map<string, number[]>();
  const partial = new Map<string, number>();
  const lastBite = new Map<string, number>();
  let lastT = 0;

  const recent = (id: string, t: number): number[] => (meals.get(id) ?? []).filter((m) => t - m < FOOD.windowMs);
  const full = (id: string, t: number): boolean => recent(id, t).length >= FOOD.maxMeals;

  const nearest = (n: N, t: number): Pellet | null => {
    const area = opts.area?.() ?? null;
    let best: Pellet | null = null;
    let bd = Infinity;
    for (const p of pellets) {
      if (t < p.born || p.food <= 0) continue;
      if (area && (p.x < area.l || p.x > area.r || p.y < area.t || p.y > area.b)) continue;
      const d = Math.hypot(p.x - (n.x ?? 0), p.y - (n.y ?? 0));
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  };

  /** Push a node toward a point: unit direction, eased off close in. Returns the distance. */
  const steer = (n: N, tx: number, ty: number, weight: number): number => {
    const dx = tx - (n.x ?? 0);
    const dy = ty - (n.y ?? 0);
    const d = Math.hypot(dx, dy) || 1;
    const k = ACC * FOOD.speed * Math.min(1, d / FOOD.easeDist) * weight;
    n.vx = (n.vx ?? 0) + (dx / d) * k;
    n.vy = (n.vy ?? 0) + (dy / d) * k;
    return d;
  };

  /** Eat for `dt` seconds. Returns how much of a pellet's worth was swallowed. */
  const bite = (n: N, p: Pellet, dt: number, t: number): number => {
    const amount = Math.min(p.food, dt / (FOOD.eat * p.size));
    p.food -= amount;
    if (t - (lastBite.get(n.id) ?? -Infinity) > FOOD.biteGapMs) {
      lastBite.set(n.id, t);
      rings.push({ x: n.x ?? 0, y: n.y ?? 0, t, color: p.color });
      for (let i = 0; i < 3; i++) {
        const a = rand() * 6.28;
        crumbs.push({ x: p.x, y: p.y, vx: Math.cos(a) * 0.6, vy: Math.sin(a) * 0.6, t, max: 500 + rand() * 400, color: p.color });
      }
    }
    return amount;
  };

  const force = (): void => {
    const t = now();
    const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0.016;
    lastT = t;
    pellets = pellets.filter((p) => p.food > 0 && t - p.born < FOOD.windowMs);
    rings = rings.filter((r) => t - r.t < FOOD.ringMs);
    crumbs = crumbs.filter((c) => t - c.t < c.max);
    if (pellets.length === 0) return;

    const tails = new Map<string, number>();
    for (const n of nodes) {
      if (opts.isHub(n) || n.fx != null) continue;
      const id = opts.mapOf(n);
      if (id !== null) tails.set(id, (tails.get(id) ?? 0) + 1);
    }
    for (const h of nodes) {
      if (!opts.isHub(h) || h.fx != null || full(h.id, t)) continue;
      const p = nearest(h, t);
      if (!p) continue;
      // A longer tail is more to tow, so the hub is pushed harder.
      const d = steer(h, p.x, p.y, 2 + 0.5 * Math.min(8, tails.get(h.id) ?? 0));
      if (d >= (h.r ?? 14) + FOOD.reachPad + FOOD.eatSlack) continue;
      // A meal is one pellet's worth of eating, however many pellets it was nibbled from.
      let m = (partial.get(h.id) ?? 0) + bite(h, p, dt, t) * p.size;
      if (m >= 1) {
        m -= 1;
        meals.set(h.id, [...recent(h.id, t), t]);
      }
      partial.set(h.id, m);
    }
  };

  return {
    force: Object.assign(force, {
      initialize(ns: N[]): void {
        nodes = ns;
      },
    }),
    get pellets() {
      return pellets;
    },
    get rings() {
      return rings;
    },
    get crumbs() {
      return crumbs;
    },
    drop(x, y, mapsOnScreen, zoom) {
      const t = now();
      const count = Math.max(1, Math.round(FOOD.perMap * mapsOnScreen));
      const area = opts.area?.() ?? null;
      const inside = (v: number, lo: number, hi: number): number => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
      for (let i = 0; i < count; i++) {
        // Gaussian-ish scatter, in screen px so a drop looks the same at any zoom.
        const a = rand() * 6.283;
        const r = ((Math.abs(rand() + rand() + rand() - 1.5) / 1.5) * FOOD.spread) / zoom;
        pellets.push({
          x: area ? inside(x + Math.cos(a) * r, area.l, area.r) : x + Math.cos(a) * r,
          y: area ? inside(y + Math.sin(a) * r, area.t, area.b) : y + Math.sin(a) * r,
          food: 1,
          born: t + i * 25,
          phase: rand() * 6.28,
          size: 0.7 + rand() * 0.6,
          color: Math.floor(rand() * FOOD_COLORS),
          shape: makeShape(Math.floor(rand() * 1000)),
        });
      }
      rings.push({ x, y, t, color: 2 });
      return count;
    },
    full: (id) => full(id, now()),
    clear() {
      pellets = [];
      rings = [];
      crumbs = [];
      meals.clear();
      partial.clear();
      lastBite.clear();
    },
  };
}
