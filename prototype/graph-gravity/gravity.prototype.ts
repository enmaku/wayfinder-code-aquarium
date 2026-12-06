/**
 * PROTOTYPE: throwaway. Map gravity for the force-directed graph.
 *
 * Question: instead of packing map hubs once and anchoring them (fx/fy), what if hubs
 * stay free and are drawn together by a subtle map-to-map gravity and/or a pull to the
 * centre of the viewport, with drag nudging a map rather than pinning it? How does the
 * layout re-settle after a map completes and leaves?
 *
 * Runs the real d3 simulation setup, mapSeparation, packCircles and the real map-complete
 * Celebrations from src/. The only new physics is `mapGravity()` below; it's the bit worth
 * lifting into src/graph.ts if a variant wins.
 *
 * Build + open: npm run prototype:gravity
 */
import {
  forceLink,
  forceManyBody,
  forceSimulation,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { Celebrations } from "../../src/graph-celebration";
import { mapSeparation } from "../../src/map-separation";

// ── constants copied from src/graph.ts ─────────────────────────────────────
const SVG_NS = "http://www.w3.org/2000/svg";
const R_MAP = 20;
const R_OPEN = 9;
const R_CLOSED = 5;
const RING_BASE = 110;
const RING_STEP = 85;
const DISC_PAD = 60;
const CHARGE_REACH = 450;
const MAP_GAP = 30;
const CELEBRATE_DELAY = 600;
const FADE_MS = 900;
const DRAG_THRESHOLD = 4;

// ── the new physics ────────────────────────────────────────────────────────

export type Falloff = "constant" | "1/d" | "1/d²" | "d";
export type CentreTarget = "viewport" | "origin";

export interface GravitySettings {
  /** Map-to-map attraction, px/tick² for two equal maps at REF distance. */
  mapG: number;
  /** Pull toward the centre, px/tick² once a map is CENTRE_EASE or more away. */
  centreG: number;
  falloff: Falloff;
  /**
   * The viewport's width/height. Shapes only the centre pull: its equipotentials
   * are rounded rectangles of this aspect, so the maps fill the view like a gas in
   * a container. Map-to-map pull stays round (stretching it squashes the group).
   */
  aspect: number;
}

/** Distance at which every falloff gives the same pull, so mapG reads the same across them. */
const REF = 400;
/** Within this distance of the centre the pull eases off linearly (no overshoot at the middle). */
const CENTRE_EASE = 300;
const FALLOFF_CAP = 3;
/** "Grows with distance" (a spring): d / REF, capped so a far-off map isn't flung. */
const GROW_CAP = 5;

interface GravityNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

/**
 * Map gravity, on hubs only. Every pair of maps pulls on each other's hubs with
 * the same force (Newton's third law): 2·ma·mb/(ma+mb) × mapG × falloff(distance).
 * The centre pulls each hub with centreG × its mass. Mass is the map's node count:
 * a hub has to tow its whole cluster through the link and ring forces, and the
 * repulsion on all those tickets comes back to the hub through the tether.
 *
 * Tickets feel no gravity. They keep repelling every node, hubs included, and
 * that repulsion is what holds two maps apart: gravity stops where it balances.
 * Scaled by alpha like every d3 force, so the balance holds as the layout cools.
 */
export function mapGravity<N extends GravityNode>(
  maps: () => { hub: N; mass: number }[],
  settings: () => GravitySettings,
  centre: () => [number, number],
): (alpha: number) => void {
  return (alpha) => {
    const { mapG, centreG, falloff, aspect } = settings();
    if (mapG === 0 && centreG === 0) return;
    const all = maps();
    const [cx, cy] = centre();
    for (const a of all) {
      if (a.hub.fx != null) continue; // being dragged (or anchored)
      const ax0 = a.hub.x ?? 0;
      const ay0 = a.hub.y ?? 0;
      let fx = 0;
      let fy = 0;
      if (mapG > 0) {
        for (const b of all) {
          if (b === a) continue;
          const dx = (b.hub.x ?? 0) - ax0;
          const dy = (b.hub.y ?? 0) - ay0;
          const d = Math.hypot(dx, dy) || 1;
          const pair = a.mass + b.mass > 0 ? (2 * a.mass * b.mass) / (a.mass + b.mass) : 0;
          const f =
            falloff === "constant"
              ? 1
              : falloff === "d"
                ? Math.min(GROW_CAP, d / REF)
                : falloff === "1/d"
                  ? Math.min(FALLOFF_CAP, REF / d)
                  : Math.min(FALLOFF_CAP, (REF / d) ** 2);
          fx += (dx / d) * mapG * pair * f;
          fy += (dy / d) * mapG * pair * f;
        }
      }
      if (centreG > 0) {
        const dx = cx - ax0;
        const dy = cy - ay0;
        // Superellipse "distance" (p = 4): its level sets are rounded rectangles of the
        // viewport's aspect. The pull follows its gradient.
        const u = dx / aspect;
        const dn = (u ** 4 + dy ** 4) ** 0.25;
        if (dn > 1) {
          const f = centreG * a.mass * Math.min(1, dn / CENTRE_EASE);
          const k = dn ** 3;
          fx += ((Math.sign(u) * Math.abs(u) ** 3) / aspect / k) * f;
          fy += ((Math.sign(dy) * Math.abs(dy) ** 3) / k) * f;
        }
      }
      // Applied to the hub alone, undivided: its tickets' repulsion comes back through
      // the tether and grows with the map's size, so the pull must too, or big maps
      // are left far out (they were, when this was divided by mass).
      a.hub.vx = (a.hub.vx ?? 0) + fx * alpha;
      a.hub.vy = (a.hub.vy ?? 0) + fy * alpha;
    }
  };
}

/**
 * The viewport's edges push map hubs inward (tickets are left alone; tethered, they follow their hub). Distance is measured in screen
 * pixels, so the falloff looks the same at any zoom: the push is `strength` at
 * (or past) an edge and decays as exp(-d / reach). Alpha-scaled like the rest.
 */
export function edgeRepulsion<N extends GravityNode>(
  nodes: () => N[],
  frame: () => { l: number; t: number; r: number; b: number; k: number } | null,
  settings: () => { on: boolean; strength: number; reach: number; byLength: boolean },
): (alpha: number) => void {
  return (alpha) => {
    const { on, strength, reach, byLength } = settings();
    const f = frame();
    if (!on || !f || strength === 0) return;
    // With byLength, an edge pushes in proportion to its length: the longest edge at
    // full strength, a shorter one at (its length / the longest's).
    const w = (f.r - f.l) * f.k;
    const h = (f.b - f.t) * f.k;
    const longest = Math.max(w, h, 1);
    const sideScale = byLength ? h / longest : 1; // left and right edges are `h` long
    const capScale = byLength ? w / longest : 1; // top and bottom edges are `w` long
    const push = (dWorld: number, scale: number): number => strength * scale * Math.exp(-Math.max(0, dWorld * f.k) / reach);
    for (const n of nodes()) {
      if (n.fx != null) continue;
      const x = n.x ?? 0;
      const y = n.y ?? 0;
      n.vx = (n.vx ?? 0) + (push(x - f.l, sideScale) - push(f.r - x, sideScale)) * alpha;
      n.vy = (n.vy ?? 0) + (push(y - f.t, capScale) - push(f.b - y, capScale)) * alpha;
    }
  };
}

/**
 * src/map-packing.ts's packCircles, with one change in how a spot is chosen: the
 * free spot that keeps the whole arrangement easiest to fit in a view of `aspect`
 * (the smallest max(width / aspect, height) of everything placed so far), ties
 * going to the spot nearest the middle. So the packing grows into the viewport's
 * shape as a whole, rather than favouring sideways spots one at a time (which
 * lines big discs up in a row).
 */
export function packCircles(
  items: { id: string; r: number }[],
  gap: number,
  aspect: number,
  fixed: { x: number; y: number; r: number }[] = [],
): Map<string, { x: number; y: number }> {
  type C = { x: number; y: number; r: number };
  const placed: C[] = fixed.map((c) => ({ ...c }));
  const out = new Map<string, { x: number; y: number }>();
  const order = [...items].sort((a, b) => b.r - a.r || (a.id < b.id ? -1 : 1));
  for (const item of order) {
    const pos = placed.length === 0 ? { x: 0, y: 0 } : bestSpot(placed, item.r);
    placed.push({ ...pos, r: item.r });
    out.set(item.id, pos);
  }
  return out;

  function bestSpot(placed: C[], r: number): { x: number; y: number } {
    let weight = 0, cx = 0, cy = 0;
    for (const c of placed) {
      const w = c.r * c.r;
      weight += w;
      cx += c.x * w;
      cy += c.y * w;
    }
    cx /= weight || 1;
    cy /= weight || 1;
    const candidates: { x: number; y: number }[] = [];
    for (let i = 0; i < placed.length; i++) {
      const a = placed[i]!;
      const da = a.r + r + gap;
      const toward = Math.atan2(cy - a.y, cx - a.x);
      for (let k = 0; k < 12; k++) {
        const angle = toward + (k * Math.PI) / 6;
        candidates.push({ x: a.x + Math.cos(angle) * da, y: a.y + Math.sin(angle) * da });
      }
      for (let j = i + 1; j < placed.length; j++) {
        const b = placed[j]!;
        const db = b.r + r + gap;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d === 0 || d > da + db || d < Math.abs(da - db)) continue;
        const along = (da * da - db * db + d * d) / (2 * d);
        const h = Math.sqrt(Math.max(0, da * da - along * along));
        const mx = a.x + (dx * along) / d;
        const my = a.y + (dy * along) / d;
        candidates.push({ x: mx + (-dy * h) / d, y: my + (dx * h) / d });
        candidates.push({ x: mx - (-dy * h) / d, y: my - (dx * h) / d });
      }
    }
    let l = Infinity, rr = -Infinity, t = Infinity, b = -Infinity;
    for (const c of placed) {
      l = Math.min(l, c.x - c.r);
      rr = Math.max(rr, c.x + c.r);
      t = Math.min(t, c.y - c.r);
      b = Math.max(b, c.y + c.r);
    }
    let best: { x: number; y: number } | null = null;
    let bestCost = Infinity;
    for (const p of candidates) {
      if (!placed.every((c) => Math.hypot(p.x - c.x, p.y - c.y) >= c.r + r + gap - 1e-6)) continue;
      const w = Math.max(rr, p.x + r) - Math.min(l, p.x - r);
      const h = Math.max(b, p.y + r) - Math.min(t, p.y - r);
      // The change: zoom needed to fit, then (a small tie-break) distance to the middle.
      const cost = Math.max(w / aspect, h) + 0.05 * Math.hypot(p.x - cx, p.y - cy);
      if (cost < bestCost) {
        bestCost = cost;
        best = p;
      }
    }
    if (best) return best;
    const outer = Math.max(...placed.map((c) => Math.hypot(c.x - cx, c.y - cy) + c.r));
    return { x: cx + outer + r + gap, y: cy };
  }
}

// ── variants ───────────────────────────────────────────────────────────────

interface Variant {
  key: string;
  name: string;
  blurb: string;
  /** Today's behaviour: hubs packed once, then held by fx/fy; dragging moves the anchor. */
  anchored: boolean;
  mapG: number;
  centreG: number;
  simmer: number;
  falloff: Falloff;
}

const VARIANTS: Variant[] = [
  {
    key: "A",
    name: "Today: packed + anchored",
    blurb: "Baseline (plus packing to the viewport's shape). Hubs are packed by size once, then held still. Dragging a map moves its anchor. A removed map leaves a hole.",
    anchored: true,
    mapG: 0,
    centreG: 0,
    simmer: 0,
    falloff: "1/d",
  },
  {
    key: "B",
    name: "Map-to-map gravity",
    blurb: "Hubs are free and feel gravity; tickets don't. Every hub pulls on every other one (bigger maps pull harder), towing its tethered tickets, until the tickets' repulsion pushes back. No pull to the centre.",
    anchored: false,
    mapG: 1,
    centreG: 0,
    simmer: 0.02,
    falloff: "1/d",
  },
  {
    key: "C",
    name: "Centre gravity",
    blurb: "Hubs are free and pulled toward the centre of the viewport, towing their tethered tickets; tickets' repulsion keeps maps apart.",
    anchored: false,
    mapG: 0,
    centreG: 2,
    simmer: 0.02,
    falloff: "1/d",
  },
  {
    key: "D",
    name: "Both",
    blurb: "Hubs are free; they attract each other and are pulled toward the centre of the viewport. Tickets only repel, and hold maps apart.",
    anchored: false,
    mapG: 0.4,
    centreG: 1.2,
    simmer: 0.02,
    falloff: "1/d",
  },
];

// ── data: a seeded set of fake maps ────────────────────────────────────────

type TType = "grilling" | "research" | "prototype" | "task" | "spec" | "impl";
const TYPES: TType[] = ["grilling", "research", "prototype", "task", "spec", "impl"];
const MAP_SIZES = [38, 21, 15, 12, 9, 7, 5, 4, 3];

interface NodeData {
  kind: "map" | "ticket";
  mapId: string | null;
  number: number;
  closed: boolean;
  ticket: { layer: number; type: TType; blockers: string[]; frontier: boolean } | null;
  total: number;
  resolved: number;
}
interface SimNode extends SimulationNodeDatum {
  id: string;
  data: NodeData;
  r: number;
}
interface SimLink extends SimulationLinkDatum<SimNode> {
  id: string;
  kind: "root" | "block";
}

function rng(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One fake map: a hub, `n` tickets in dependency layers, some closed. Numbers start at `number`. */
function makeMap(mapId: string, n: number, rand: () => number, number: number): { nodes: SimNode[]; links: SimLink[]; next: number } {
  const nodes: SimNode[] = [];
  const links: SimLink[] = [];
  const hub: SimNode = {
    id: mapId,
    r: R_MAP,
    data: { kind: "map", mapId: null, number: number++, closed: false, ticket: null, total: n, resolved: 0 },
  };
  nodes.push(hub);
  const maxLayer = n < 5 ? 1 : n < 10 ? 2 : n < 20 ? 3 : 4;
  const layer0 = Math.max(1, Math.round(n * 0.3));
  const layers: SimNode[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (let i = 0; i < n; i++) {
    const layer = i < layer0 ? 0 : 1 + ((i - layer0) % maxLayer);
    const blockers: string[] = [];
    if (layer > 0) {
      const prev = layers[layer - 1]!;
      blockers.push(prev[Math.floor(rand() * prev.length)]!.id);
      if (rand() < 0.2 && prev.length > 1) {
        const extra = prev[Math.floor(rand() * prev.length)]!.id;
        if (!blockers.includes(extra)) blockers.push(extra);
      }
    }
    const node: SimNode = {
      id: `${mapId}-t${i}`,
      r: R_OPEN,
      data: {
        kind: "ticket",
        mapId,
        number: number++,
        closed: false,
        ticket: { layer, type: TYPES[Math.floor(rand() * TYPES.length)]!, blockers, frontier: false },
        total: 0,
        resolved: 0,
      },
    };
    layers[layer]!.push(node);
    nodes.push(node);
    if (layer === 0) links.push({ id: `${mapId}>${node.id}`, source: mapId, target: node.id, kind: "root" });
    for (const b of blockers) links.push({ id: `${b}>${node.id}`, source: b, target: node.id, kind: "block" });
  }
  // Close some tickets (only ones whose blockers are closed), then mark the frontier.
  const local = new Map(nodes.map((nd) => [nd.id, nd]));
  for (const layer of layers) {
    for (const t of layer) {
      const ok = t.data.ticket!.blockers.every((b) => local.get(b)!.data.closed);
      if (ok && rand() < 0.45 - t.data.ticket!.layer * 0.12) t.data.closed = true;
    }
  }
  for (const layer of layers) {
    for (const t of layer) {
      t.r = t.data.closed ? R_CLOSED : R_OPEN;
      t.data.ticket!.frontier = !t.data.closed && t.data.ticket!.blockers.every((b) => local.get(b)!.data.closed);
      if (t.data.closed) hub.data.resolved++;
    }
  }
  return { nodes, links, next: number };
}

function makeData(rand: () => number): { nodes: SimNode[]; links: SimLink[] } {
  const nodes: SimNode[] = [];
  const links: SimLink[] = [];
  let number = 100;
  MAP_SIZES.forEach((n, k) => {
    const made = makeMap(`m${k}`, n, rand, number);
    nodes.push(...made.nodes);
    links.push(...made.links);
    number = made.next;
  });
  nextMap = { index: MAP_SIZES.length, number };
  return { nodes, links };
}

/**
 * Maps fading out, and when each fade began. Their forces fade with their opacity
 * (see weight()), so nothing pops when the map finally leaves the simulation.
 */
const fading = new Map<string, number>();

/** 1 for a node that is staying; for one of a leaving map, its opacity as the CSS fade draws it (ease-in). */
function weight(n: SimNode): number {
  const t0 = fading.get(n.data.kind === "map" ? n.id : n.data.mapId ?? "");
  if (t0 === undefined) return 1;
  const t = Math.min(1, (performance.now() - t0) / FADE_MS);
  return 1 - t * t;
}

/** Maps just added whose tickets are still spreading out. */
const growing = new Set<string>();

/** Where added maps' ids and issue numbers continue from. */
let nextMap = { index: 0, number: 100 };

// ── forces copied from src/graph.ts ───────────────────────────────────────

interface Box {
  l: number;
  r: number;
  t: number;
  b: number;
}
function nodeBox(node: SimNode): Box {
  const pad = 4;
  if (node.data.kind === "map") {
    const half = (`#${node.data.number}`.length * 6.6) / 2 + pad;
    return { l: -half, r: half, t: -node.r - pad, b: node.r + 22 + 6 + pad };
  }
  const width = `#${node.data.number}`.length * 6.2;
  const h = Math.max(node.r, 7) + pad;
  return { l: -node.r - pad, r: node.r + 4 + width + pad, t: -h, b: h };
}
function boxCollide(weightOf: (n: SimNode) => number): ((alpha: number) => void) & { initialize: (nodes: SimNode[]) => void } {
  let nodes: SimNode[] = [];
  const force = (alpha: number): void => {
    const boxes = nodes.map(nodeBox);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        const ba = boxes[i]!;
        const bb = boxes[j]!;
        const ax = a.x ?? 0, ay = a.y ?? 0, bx = b.x ?? 0, by = b.y ?? 0;
        const ox = Math.min(ax + ba.r, bx + bb.r) - Math.max(ax + ba.l, bx + bb.l);
        const oy = Math.min(ay + ba.b, by + bb.b) - Math.max(ay + ba.t, by + bb.t);
        if (ox <= 0 || oy <= 0) continue;
        const aFixed = a.fx != null;
        const bFixed = b.fx != null;
        if (aFixed && bFixed) continue;
        const share = aFixed || bFixed ? 1 : 0.5;
        // A leaving node's collisions fade with it (prototype change).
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
    }
  };
  force.initialize = (n: SimNode[]): void => {
    nodes = n;
  };
  return force;
}
/**
 * With `tether` on (prototype change), the pull is mutual: each ticket pulled toward
 * its ring pulls its hub back by the same amount (Newton's third law). Without it the hub feels nothing from its tickets, so anything pulling on
 * the hub (gravity) tows it out of its own cluster.
 */
function radialLayers(
  byId: () => Map<string, SimNode>,
  tether: () => boolean,
): ((alpha: number) => void) & { initialize: (n: SimNode[]) => void } {
  let nodes: SimNode[] = [];
  const force = (alpha: number): void => {
    const all = byId();
    const mutual = tether();
    for (const node of nodes) {
      const { data } = node;
      if (data.kind !== "ticket" || !data.ticket || data.mapId === null) continue;
      const hub = all.get(data.mapId);
      if (!hub) continue;
      const dx = (node.x ?? 0) - (hub.x ?? 0);
      const dy = (node.y ?? 0) - (hub.y ?? 0);
      const dist = Math.hypot(dx, dy) || 1;
      const pull = (RING_BASE + data.ticket.layer * RING_STEP - dist) * 0.12 * alpha;
      node.vx = (node.vx ?? 0) + (dx / dist) * pull;
      node.vy = (node.vy ?? 0) + (dy / dist) * pull;
      if (mutual && hub.fx == null) {
        hub.vx = (hub.vx ?? 0) - (dx / dist) * pull;
        hub.vy = (hub.vy ?? 0) - (dy / dist) * pull;
      }
    }
  };
  force.initialize = (n: SimNode[]): void => {
    nodes = n;
  };
  return force;
}

// ── state ──────────────────────────────────────────────────────────────────

let variant = VARIANTS[0]!;
const settings: Omit<GravitySettings, "aspect"> & { simmer: number; centre: CentreTarget; separation: boolean; tether: boolean; speed: number; edges: boolean; edgeStrength: number; edgeReach: number; edgeByLength: boolean } = {
  mapG: 0,
  centreG: 0,
  falloff: "1/d",
  separation: false,
  tether: true,
  speed: 1,
  edges: false,
  edgeStrength: 10,
  edgeReach: 120,
  edgeByLength: false,
  simmer: 0,
  centre: "viewport",
};
let nodes: SimNode[] = [];
let links: SimLink[] = [];
let byId = new Map<string, SimNode>();
let discs = new Map<string, number>();
const removing = new Set<string>();
let selectedMap: string | null = null;
const view = { x: 0, y: 0, k: 0.5 };
let watch: { label: string; since: number; calmSince: number | null } | null = null;
const log: string[] = [];

const svg = document.getElementById("graph") as unknown as SVGSVGElement;
const viewport = svgEl(svg, "g", "viewport");
const edgeLayer = svgEl(viewport, "g", "edges");
const discLayer = svgEl(viewport, "g", "discs");
const nodeLayer = svgEl(viewport, "g", "nodes");
const fxLayer = svgEl(viewport, "g", "wf-graph-fx");
const centreMark = svgEl(viewport, "g", "centre-mark");
const nodeEls = new Map<string, SVGGElement>();
const edgeEls = new Map<string, SVGLineElement>();
const discEls = new Map<string, SVGCircleElement>();

const separation = mapSeparation<SimNode>(
  (n) => (n.data.kind === "map" ? { map: n.id, hub: true } : n.data.mapId !== null ? { map: n.data.mapId, hub: false } : null),
  (hub) => discs.get(hub.id) ?? R_MAP + DISC_PAD,
);
const chargeForce = forceManyBody<SimNode>().strength((n) => -340 * weight(n)).distanceMax(CHARGE_REACH);
const linkForce = forceLink<SimNode, SimLink>([])
  .id((n) => n.id)
  .distance((l) => (l.kind === "root" ? 70 : 60));
const sim: Simulation<SimNode, SimLink> = forceSimulation<SimNode, SimLink>()
  .stop()
  .force("link", linkForce)
  .force("radial", radialLayers(() => byId, () => !variant.anchored && settings.tether))
  .force("charge", chargeForce)
  .force("collide", boxCollide(weight))
  .force(
    "separate",
    // Today's disc separation: always on in A, a checkbox in the gravity variants.
    Object.assign((alpha: number) => (variant.anchored || settings.separation) && separation(alpha), {
      initialize: (n: SimNode[]) => separation.initialize(n),
    }),
  )
  .force(
    "gravity",
    mapGravity(
      clusters,
      () => (variant.anchored ? { mapG: 0, centreG: 0, falloff: settings.falloff, aspect: 1 } : { ...settings, aspect: aspect() }),
      centre,
    ),
  );

sim.force(
  "edges",
  edgeRepulsion(
    () => nodes.filter((n) => n.data.kind === "map"),
    visibleFrame,
    () => ({ on: settings.edges, strength: settings.edgeStrength, reach: settings.edgeReach, byLength: settings.edgeByLength }),
  ),
);

/** The visible graph area (above the variant bar) in world coordinates, plus the zoom. */
function visibleFrame(): { l: number; t: number; r: number; b: number; k: number } | null {
  const rect = svg.getBoundingClientRect();
  if (rect.width === 0) return null;
  return {
    l: -view.x / view.k,
    t: -view.y / view.k,
    r: (rect.width - view.x) / view.k,
    b: (rect.height - BAR_SPACE - view.y) / view.k,
    k: view.k,
  };
}

const fx = new Celebrations<SimNode>({
  nodes: () => byId,
  links: () => links,
  force: (name, f) => void sim.force(name, f),
  reheat: (a) => void sim.alpha(Math.max(sim.alpha(), a)).restart(),
  element: (id) => nodeEls.get(id),
  layer: () => fxLayer,
  position: (n) => [n.x ?? 0, n.y ?? 0],
  requestFrames: () => {},
});

function clusters(): { hub: SimNode; members: SimNode[]; r: number; mass: number }[] {
  const out = new Map<string, { hub: SimNode; members: SimNode[]; r: number; mass: number }>();
  for (const n of nodes) {
    if (n.data.kind === "map") out.set(n.id, { hub: n, members: [n], r: discs.get(n.id) ?? R_MAP + DISC_PAD, mass: 1 });
  }
  for (const n of nodes) {
    const c = n.data.mapId ? out.get(n.data.mapId) : undefined;
    if (c) {
      c.members.push(n);
      c.mass++;
    }
  }
  // A leaving map's pull fades with it.
  for (const c of out.values()) c.mass *= weight(c.hub);
  return [...out.values()];
}

/** The metric's stretch: the measured width/height of the visible graph area (above the variant bar). */
function aspect(): number {
  const rect = svg.getBoundingClientRect();
  const h = rect.height - BAR_SPACE;
  return h > 0 ? rect.width / h : 1;
}

function centre(): [number, number] {
  if (settings.centre === "origin") return [0, 0];
  const rect = svg.getBoundingClientRect();
  return [(rect.width / 2 - view.x) / view.k, (rect.height / 2 - view.y) / view.k];
}

// ── layout: the "original state" every variant starts from ────────────────

function reset(): void {
  fx.stop();
  sim.stop();
  removing.clear();
  fading.clear();
  pulse = null;
  selectedMap = null;
  watch = null;
  const rand = rng(7);
  ({ nodes, links } = makeData(rand));
  byId = new Map(nodes.map((n) => [n.id, n]));
  const hubs = nodes.filter((n) => n.data.kind === "map");
  // Seed tickets around a provisional hub spot, as graph.ts does.
  discs = new Map(hubs.map((h) => [h.id, estimateDisc(h)]));
  pack(hubs);
  for (const n of nodes) {
    if (n.data.kind === "map") continue;
    const hub = byId.get(n.data.mapId!)!;
    n.x = (hub.x ?? 0) + (rand() - 0.5) * 80;
    n.y = (hub.y ?? 0) + (rand() - 0.5) * 80;
  }
  // Let tickets settle around held hubs, measure each map's real spread, pack again.
  sim.nodes(nodes);
  linkForce.links(links);
  sim.alpha(1).alphaTarget(0);
  for (let i = 0; i < 300; i++) sim.tick();
  for (const hub of hubs) measureDisc(hub);
  const before = new Map(hubs.map((h) => [h.id, [h.x ?? 0, h.y ?? 0]]));
  pack(hubs);
  for (const n of nodes) {
    if (n.data.kind === "map") continue;
    const hub = byId.get(n.data.mapId!)!;
    const [bx, by] = before.get(hub.id)!;
    n.x = (n.x ?? 0) + (hub.x ?? 0) - bx;
    n.y = (n.y ?? 0) + (hub.y ?? 0) - by;
    n.vx = n.vy = 0;
  }
  for (const hub of hubs) {
    if (!variant.anchored) hub.fx = hub.fy = null;
  }
  buildDom();
  fit();
  sim.alpha(0.3).alphaTarget(variant.anchored ? 0 : settings.simmer).restart();
  note(`Reset: ${hubs.length} maps, ${nodes.length - hubs.length} tickets.`);
  renderPanel();
}

/** A map's disc before its tickets have settled: from its dependency depth, as graph.ts does. */
function estimateDisc(hub: SimNode): number {
  const maxLayer = Math.max(0, ...nodes.filter((n) => n.data.mapId === hub.id).map((n) => n.data.ticket!.layer));
  return RING_BASE + maxLayer * RING_STEP + DISC_PAD;
}

/** A map's disc from where its tickets actually are. */
function measureDisc(hub: SimNode): void {
  const spread = Math.max(
    0,
    ...nodes.filter((n) => n.data.mapId === hub.id).map((n) => Math.hypot((n.x ?? 0) - (hub.x ?? 0), (n.y ?? 0) - (hub.y ?? 0))),
  );
  discs.set(hub.id, Math.max(R_MAP + DISC_PAD, spread + 40));
}

/**
 * A new map arrives (a sync found it): packed into the free spot nearest the middle
 * of the maps already there, tickets grown in around its hub. In A it is anchored
 * there; in the gravity variants it is free from the start.
 */
function addMap(): void {
  const rand = rng(Math.floor(Math.random() * 1e9));
  const sizes = [3, 4, 6, 9, 12, 18, 25];
  const n = sizes[Math.floor(rand() * sizes.length)]!;
  const made = makeMap(`m${nextMap.index++}`, n, rand, nextMap.number);
  nextMap.number = made.next;
  const hub = made.nodes[0]!;
  nodes.push(...made.nodes);
  links.push(...made.links);
  byId = new Map(nodes.map((nd) => [nd.id, nd]));
  discs.set(hub.id, estimateDisc(hub));
  const fixed = clusters()
    .filter((c) => c.hub !== hub)
    .map((c) => ({ x: c.hub.x ?? 0, y: c.hub.y ?? 0, r: c.r }));
  const spot = packCircles([{ id: hub.id, r: discs.get(hub.id)! }], MAP_GAP, aspect(), fixed).get(hub.id)!;
  hub.x = spot.x;
  hub.y = spot.y;
  if (variant.anchored) {
    hub.fx = spot.x;
    hub.fy = spot.y;
  }
  for (const t of made.nodes.slice(1)) {
    t.x = spot.x + (rand() - 0.5) * 80;
    t.y = spot.y + (rand() - 0.5) * 80;
  }
  sim.nodes(nodes);
  linkForce.links(links);
  reheat(500, 0.15);
  addDom(made.nodes, made.links);
  for (const nd of made.nodes) nodeEls.get(nd.id)?.classList.add("wf-gnode-enter");
  for (const l of made.links) edgeEls.get(l.id)?.classList.add("wf-gedge-enter");
  // Once its tickets have spread out, size its disc from where they are; until then
  // auto-fit makes room for the whole estimated disc, so nothing grows off the edge.
  growing.add(hub.id);
  window.setTimeout(() => {
    growing.delete(hub.id);
    if (byId.get(hub.id) === hub) measureDisc(hub);
  }, 3000);
  note(`#${hub.data.number} added (${n} tickets)`);
  watchSettle(`adding #${hub.data.number}`);
  renderPanel();
}

function pack(hubs: SimNode[]): void {
  const spots = packCircles(hubs.map((h) => ({ id: h.id, r: discs.get(h.id)! })), MAP_GAP, aspect());
  for (const h of hubs) {
    const s = spots.get(h.id)!;
    h.x = h.fx = s.x;
    h.y = h.fy = s.y;
    h.vx = h.vy = 0;
  }
}

/** Throw every map to a random spot (keeping its shape) to watch gravity gather them. */
function scatter(): void {
  const rand = rng(Math.floor(Math.random() * 1e9));
  for (const c of clusters()) {
    const dx = (rand() - 0.5) * 3000;
    const dy = (rand() - 0.5) * 2000;
    for (const n of c.members) {
      n.x = (n.x ?? 0) + dx;
      n.y = (n.y ?? 0) + dy;
      if (n.fx != null) {
        n.fx += dx;
        n.fy = (n.fy ?? 0) + dy;
      }
      n.vx = n.vy = 0;
    }
  }
  sim.alpha(0.5).restart();
  watchSettle("scatter");
  fit();
}

// ── completing a map ──────────────────────────────────────────────────────

function complete(mapId: string, animate: boolean): void {
  if (removing.has(mapId)) return;
  removing.add(mapId);
  const hub = byId.get(mapId)!;
  hub.data.closed = true;
  hub.data.resolved = hub.data.total;
  for (const n of nodes) {
    if (n.data.mapId !== mapId) continue;
    n.data.closed = true;
    n.r = R_CLOSED;
    n.data.ticket!.frontier = false;
  }
  for (const n of nodes) if (n.id === mapId || n.data.mapId === mapId) replaceNodeEl(n);
  for (const l of links) edgeEls.get(l.id)?.setAttribute("class", edgeClass(l));
  note(`#${hub.data.number} completed${animate ? ", celebrating…" : ""}`);
  renderPanel();
  if (animate) fx.celebrate(mapId, CELEBRATE_DELAY, () => remove(mapId));
  else remove(mapId);
}

function remove(mapId: string): void {
  const ids = new Set(nodes.filter((n) => n.id === mapId || n.data.mapId === mapId).map((n) => n.id));
  for (const id of ids) nodeEls.get(id)?.classList.add("wf-fading");
  discEls.get(mapId)?.classList.add("wf-fading");
  for (const l of links) if (ids.has(endId(l.source)) || ids.has(endId(l.target))) edgeEls.get(l.id)?.classList.add("wf-fading");
  // Its forces fade with its opacity, and the layout warms up gently while it goes.
  fading.set(mapId, performance.now());
  reheat(FADE_MS);
  window.setTimeout(() => {
    const number = byId.get(mapId)?.data.number;
    const gone = links.filter((l) => ids.has(endId(l.source)) || ids.has(endId(l.target)));
    nodes = nodes.filter((n) => !ids.has(n.id));
    links = links.filter((l) => !gone.includes(l));
    byId = new Map(nodes.map((n) => [n.id, n]));
    discs.delete(mapId);
    removing.delete(mapId);
    fading.delete(mapId);
    if (selectedMap === mapId) selectedMap = null;
    // Its forces are already ~0, so dropping it from the simulation changes nothing.
    sim.nodes(nodes);
    linkForce.links(links);
    // Take out only its own elements; everything else stays untouched.
    for (const id of ids) {
      nodeEls.get(id)?.remove();
      nodeEls.delete(id);
    }
    for (const l of gone) {
      edgeEls.get(l.id)?.remove();
      edgeEls.delete(l.id);
    }
    discEls.get(mapId)?.remove();
    discEls.delete(mapId);
    note(`#${number} removed; re-settling…`);
    watchSettle(`removing #${number}`);
    renderPanel();
  }, FADE_MS);
}

function endId(end: SimLink["source"]): string {
  return typeof end === "object" ? end.id : String(end);
}

// ── DOM ────────────────────────────────────────────────────────────────────

function svgEl<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, cls: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  el.setAttribute("class", cls);
  parent.appendChild(el);
  return el;
}

function edgeClass(l: SimLink): string {
  if (l.kind === "root") return "wf-gedge wf-gedge-root";
  const src = byId.get(endId(l.source));
  const tgt = byId.get(endId(l.target));
  if (src?.data.closed) return tgt?.data.ticket?.frontier ? "wf-gedge wf-gedge-frontier" : "wf-gedge wf-gedge-closed";
  return "wf-gedge wf-gedge-open wf-gedge-blocking";
}

function buildNode(n: SimNode): SVGGElement {
  const d = n.data;
  const cls = ["wf-gnode", `wf-t-${d.ticket ? d.ticket.type : "map"}`];
  if (d.kind === "map") cls.push("wf-gnode-map");
  if (d.closed) cls.push("wf-gnode-closed");
  else cls.push("wf-gnode-open");
  if (d.ticket?.frontier) cls.push("wf-gnode-frontier");
  if (d.ticket && !d.closed && !d.ticket.frontier) cls.push("wf-gnode-blocked");
  if (n.id === selectedMap) cls.push("is-selected");
  const g = document.createElementNS(SVG_NS, "g");
  g.setAttribute("class", cls.join(" "));
  g.dataset.id = n.id;
  if (d.kind === "map") {
    const ringR = n.r + 5;
    svgEl(g, "circle", "wf-gnode-track").setAttribute("r", String(ringR));
    const p = svgEl(g, "circle", "wf-gnode-progress");
    p.setAttribute("r", String(ringR));
    const c = 2 * Math.PI * ringR;
    p.setAttribute("stroke-dasharray", `${(c * d.resolved) / Math.max(1, d.total)} ${c}`);
    p.setAttribute("transform", "rotate(-90)");
    svgEl(g, "circle", "wf-gnode-sel").setAttribute("r", String(n.r + 11));
  } else {
    svgEl(g, "circle", "wf-gnode-halo").setAttribute("r", String(n.r + 3));
  }
  svgEl(g, "circle", "wf-gnode-dot").setAttribute("r", String(n.r));
  const label = svgEl(g, "text", "wf-gnode-label");
  label.textContent = `#${d.number}`;
  if (d.kind === "map") {
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("y", String(n.r + 22));
  } else {
    label.setAttribute("x", String(n.r + 4));
    label.setAttribute("dy", "0.35em");
  }
  return g;
}

function replaceNodeEl(n: SimNode): void {
  const old = nodeEls.get(n.id);
  const g = buildNode(n);
  if (old) old.replaceWith(g);
  else nodeLayer.appendChild(g);
  nodeEls.set(n.id, g);
}

/** Add elements for these nodes and links, leaving everything already drawn alone. */
function addDom(newNodes: SimNode[], newLinks: SimLink[]): void {
  for (const l of newLinks) edgeEls.set(l.id, svgEl(edgeLayer, "line", edgeClass(l)));
  for (const n of newNodes) {
    if (n.data.kind === "map") discEls.set(n.id, svgEl(discLayer, "circle", "disc"));
    replaceNodeEl(n);
  }
}

function buildDom(): void {
  edgeLayer.replaceChildren();
  nodeLayer.replaceChildren();
  discLayer.replaceChildren();
  nodeEls.clear();
  edgeEls.clear();
  discEls.clear();
  addDom(nodes, links);
  centreMark.replaceChildren();
  svgEl(centreMark, "line", "").setAttribute("x1", "-14");
  centreMark.lastElementChild!.setAttribute("x2", "14");
  svgEl(centreMark, "line", "").setAttribute("y1", "-14");
  centreMark.lastElementChild!.setAttribute("y2", "14");
}

function draw(): void {
  for (const n of nodes) {
    const el = nodeEls.get(n.id);
    if (!el) continue;
    const s = fx.scale(n.id);
    el.setAttribute("transform", `translate(${(n.x ?? 0).toFixed(1)},${(n.y ?? 0).toFixed(1)})${s !== 1 ? ` scale(${s.toFixed(3)})` : ""}`);
  }
  for (const l of links) {
    const el = edgeEls.get(l.id);
    const s = l.source as SimNode;
    const t = l.target as SimNode;
    if (!el || typeof s !== "object" || typeof t !== "object") continue;
    el.setAttribute("x1", (s.x ?? 0).toFixed(1));
    el.setAttribute("y1", (s.y ?? 0).toFixed(1));
    el.setAttribute("x2", (t.x ?? 0).toFixed(1));
    el.setAttribute("y2", (t.y ?? 0).toFixed(1));
  }
  const showDiscs = (document.getElementById("show-discs") as HTMLInputElement).checked;
  discLayer.style.display = showDiscs ? "" : "none";
  for (const [id, el] of discEls) {
    const hub = byId.get(id);
    if (!hub) continue;
    el.setAttribute("cx", (hub.x ?? 0).toFixed(1));
    el.setAttribute("cy", (hub.y ?? 0).toFixed(1));
    el.setAttribute("r", String(discs.get(id) ?? 0));
  }
  const [cx, cy] = centre();
  centreMark.setAttribute("transform", `translate(${cx},${cy})`);
  centreMark.style.display = !variant.anchored && settings.centreG > 0 ? "" : "none";
  const [sx, sy] = fx.shake();
  viewport.setAttribute("transform", `translate(${view.x + sx},${view.y + sy}) scale(${view.k})`);
}

/** Screen-space room kept clear around the graph, and under it for the variant bar. */
const FIT_MARGIN = 40;
const BAR_SPACE = 70;
/** Auto-fit easing time constants: catch up fast when something would leave the view, zoom in slowly. */
const TAU_OUT = 150;
const TAU_IN = 1400;

/** The view that fits every node (dot and label): its zoom, and the world point at the middle of the free area. */
function fitTarget(): { k: number; cx: number; cy: number; overflow: boolean } | null {
  if (nodes.length === 0) return null;
  let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
  for (const n of nodes) {
    if (weight(n) < 1) continue; // leaving: the view already fits what stays
    const box = nodeBox(n);
    l = Math.min(l, (n.x ?? 0) + box.l);
    r = Math.max(r, (n.x ?? 0) + box.r);
    t = Math.min(t, (n.y ?? 0) + box.t);
    b = Math.max(b, (n.y ?? 0) + box.b);
  }
  for (const id of growing) {
    const hub = byId.get(id);
    if (!hub) continue;
    const reach = (discs.get(id) ?? 0) * 0.8;
    l = Math.min(l, (hub.x ?? 0) - reach);
    r = Math.max(r, (hub.x ?? 0) + reach);
    t = Math.min(t, (hub.y ?? 0) - reach);
    b = Math.max(b, (hub.y ?? 0) + reach);
  }
  if (l === Infinity) return null;
  const rect = svg.getBoundingClientRect();
  const w = rect.width - 2 * FIT_MARGIN;
  const h = rect.height - 2 * FIT_MARGIN - BAR_SPACE;
  const k = Math.min(2, w / Math.max(1, r - l), h / Math.max(1, b - t));
  // Is anything outside the free area at the current view?
  const sx = (x: number): number => x * view.k + view.x;
  const sy = (y: number): number => y * view.k + view.y;
  const overflow =
    sx(l) < FIT_MARGIN / 2 ||
    sx(r) > rect.width - FIT_MARGIN / 2 ||
    sy(t) < FIT_MARGIN / 2 ||
    sy(b) > rect.height - BAR_SPACE - FIT_MARGIN / 2;
  return { k, cx: (l + r) / 2, cy: (t + b) / 2, overflow };
}

/** Screen point the fitted graph is centred on. */
function fitAnchor(): [number, number] {
  const rect = svg.getBoundingClientRect();
  return [rect.width / 2, (rect.height - BAR_SPACE) / 2];
}

function fit(): void {
  const target = fitTarget();
  if (!target) return;
  const [ax, ay] = fitAnchor();
  view.k = target.k;
  view.x = ax - target.cx * view.k;
  view.y = ay - target.cy * view.k;
}

/**
 * Ease the view toward the fit: zoom (in log space) and the world point at the
 * centre move together, so the view glides rather than swims. Fast when something
 * is off the edge or the graph has grown, slow when it has shrunk.
 */
function autoFit(dt: number): void {
  const target = fitTarget();
  if (!target) return;
  const [ax, ay] = fitAnchor();
  const tau = target.overflow || target.k < view.k ? TAU_OUT : TAU_IN;
  const a = 1 - Math.exp(-dt / tau);
  const cx = (ax - view.x) / view.k;
  const cy = (ay - view.y) / view.k;
  const k = Math.exp(Math.log(view.k) + (Math.log(target.k) - Math.log(view.k)) * a);
  const ncx = cx + (target.cx - cx) * a;
  const ncy = cy + (target.cy - cy) * a;
  view.k = k;
  view.x = ax - ncx * k;
  view.y = ay - ncy * k;
}

function autoFitOn(): boolean {
  return ($("auto-fit") as HTMLInputElement).checked;
}

function autoFitOff(reason: string): void {
  if (!autoFitOn()) return;
  ($("auto-fit") as HTMLInputElement).checked = false;
  note(`Auto-fit off (${reason})`);
}

// ── stats ─────────────────────────────────────────────────────────────────

/**
 * Spread: how far the farthest node is from the middle of the graph.
 * Mixed in: tickets closer to another map's hub than to their own (clusters bleeding together).
 * Hub off-centre: mean distance from a hub to the centre of its own tickets (a hub towed out of its cluster).
 */
function stats(): { spread: number; mixed: number; tickets: number; offCentre: number; speed: number; shape: number } {
  const cs = clusters();
  const zero = { spread: 0, mixed: 0, tickets: 0, offCentre: 0, speed: 0, shape: 0 };
  if (cs.length === 0) return zero;
  let mx = 0, my = 0;
  for (const n of nodes) {
    mx += n.x ?? 0;
    my += n.y ?? 0;
  }
  mx /= nodes.length;
  my /= nodes.length;
  let spread = 0;
  for (const n of nodes) spread = Math.max(spread, Math.hypot((n.x ?? 0) - mx, (n.y ?? 0) - my));
  let mixed = 0, tickets = 0, offCentre = 0, speed = 0;
  for (const c of cs) {
    speed += Math.hypot(c.hub.vx ?? 0, c.hub.vy ?? 0);
    const ts = c.members.filter((m) => m !== c.hub);
    if (ts.length > 0) {
      const tx = ts.reduce((acc, t) => acc + (t.x ?? 0), 0) / ts.length;
      const ty = ts.reduce((acc, t) => acc + (t.y ?? 0), 0) / ts.length;
      offCentre += Math.hypot((c.hub.x ?? 0) - tx, (c.hub.y ?? 0) - ty);
    }
    for (const t of ts) {
      tickets++;
      const own = Math.hypot((t.x ?? 0) - (c.hub.x ?? 0), (t.y ?? 0) - (c.hub.y ?? 0));
      if (cs.some((o) => o !== c && Math.hypot((t.x ?? 0) - (o.hub.x ?? 0), (t.y ?? 0) - (o.hub.y ?? 0)) < own)) mixed++;
    }
  }
  let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
  for (const n of nodes) {
    l = Math.min(l, n.x ?? 0);
    r = Math.max(r, n.x ?? 0);
    t = Math.min(t, n.y ?? 0);
    b = Math.max(b, n.y ?? 0);
  }
  return { spread, mixed, tickets, offCentre: offCentre / cs.length, speed: speed / cs.length, shape: (r - l) / Math.max(1, b - t) };
}

function watchSettle(label: string): void {
  watch = { label, since: performance.now(), calmSince: null };
}

function note(msg: string): void {
  const t = new Date();
  log.unshift(`${t.toLocaleTimeString([], { hour12: false })}  ${msg}`);
  log.length = Math.min(log.length, 12);
}

// ── panel ─────────────────────────────────────────────────────────────────

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function renderPanel(): void {
  $("variant-name").textContent = `${variant.key} · ${variant.name}`;
  $("variant-blurb").textContent = variant.blurb;
  $("bar-label").textContent = `${variant.key} (${variant.name})`;
  const disabled = variant.anchored;
  for (const id of ["mapG", "centreG", "simmer", "falloff", "centre", "separation", "tether"]) ($(id) as HTMLInputElement).disabled = disabled;
  ($("mapG") as HTMLInputElement).value = String(settings.mapG);
  ($("centreG") as HTMLInputElement).value = String(settings.centreG);
  ($("simmer") as HTMLInputElement).value = String(settings.simmer);
  $("aspect-v").textContent = `${aspect().toFixed(2)} : 1`;
  ($("falloff") as HTMLSelectElement).value = settings.falloff;
  ($("centre") as HTMLSelectElement).value = settings.centre;
  $("mapG-v").textContent = settings.mapG.toFixed(2);
  $("centreG-v").textContent = settings.centreG.toFixed(2);
  $("simmer-v").textContent = settings.simmer.toFixed(3);
  const list = $("maps");
  list.replaceChildren();
  for (const n of nodes.filter((nd) => nd.data.kind === "map")) {
    const row = document.createElement("div");
    row.className = "map-row" + (n.id === selectedMap ? " sel" : "");
    const name = document.createElement("span");
    name.textContent = `#${n.data.number} · ${n.data.total} tickets`;
    name.onclick = () => select(n.id);
    const go = document.createElement("button");
    go.textContent = removing.has(n.id) ? "…" : "Complete";
    go.disabled = removing.has(n.id);
    go.onclick = () => complete(n.id, !($("skip-anim") as HTMLInputElement).checked);
    row.append(name, go);
    list.appendChild(row);
  }
}

function renderStats(): void {
  const s = stats();
  const now = performance.now();
  if (watch) {
    if (s.speed < 0.05) watch.calmSince ??= now;
    else watch.calmSince = null;
    if (watch.calmSince !== null && now - watch.calmSince > 800) {
      note(`settled ${((watch.calmSince - watch.since) / 1000).toFixed(1)}s after ${watch.label}`);
      watch = null;
    }
  }
  $("stats").innerHTML = [
    ["Maps", String(clusters().length)],
    ["Spread (farthest node from middle)", `${Math.round(s.spread)}`],
    ["Layout aspect (viewport)", `${s.shape.toFixed(2)} (${aspect().toFixed(2)})`],
    ["Tickets nearer another map's hub", `${s.mixed} / ${s.tickets}`],
    ["Hub off its cluster's centre (mean)", `${Math.round(s.offCentre)}`],
    ["Mean map speed (px/tick)", s.speed.toFixed(3)],
    ["Simulation heat (alpha)", sim.alpha().toFixed(3)],
    ["Status", watch ? `re-settling after ${watch.label}…` : sim.alpha() < sim.alphaMin() ? "stopped" : "running"],
  ]
    .map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`)
    .join("");
  $("log").textContent = log.join("\n");
}

function select(id: string | null): void {
  selectedMap = id;
  for (const [nid, el] of nodeEls) el.classList.toggle("is-selected", nid === id);
  renderPanel();
}

function setVariant(v: Variant): void {
  variant = v;
  settings.mapG = v.mapG;
  settings.centreG = v.centreG;
  settings.simmer = v.simmer;
  settings.falloff = v.falloff;
  settings.separation = false;
  ($("separation") as HTMLInputElement).checked = false;
  const url = new URL(location.href);
  url.searchParams.set("variant", v.key);
  history.replaceState(null, "", url);
  log.length = 0;
  note(`Variant ${v.key}: ${v.name}`);
  reset();
}

function step(dir: number): void {
  const i = VARIANTS.indexOf(variant);
  setVariant(VARIANTS[(i + dir + VARIANTS.length) % VARIANTS.length]!);
}

// ── wiring ────────────────────────────────────────────────────────────────

function onSlider(id: "mapG" | "centreG" | "simmer"): void {
  $(id).addEventListener("input", (e) => {
    settings[id] = Number((e.target as HTMLInputElement).value);
    if (id === "simmer") sim.alphaTarget(settings.simmer);
    sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
    renderPanel();
  });
}
onSlider("mapG");
onSlider("centreG");
onSlider("simmer");
$("reach").addEventListener("input", (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  chargeForce.distanceMax(v);
  $("reach-v").textContent = String(v);
  sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
});
$("speed").addEventListener("input", (e) => {
  settings.speed = Number((e.target as HTMLInputElement).value);
  $("speed-v").textContent = `${settings.speed}×`;
});
$("edge-length").addEventListener("change", (e) => {
  settings.edgeByLength = (e.target as HTMLInputElement).checked;
  sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
});
$("edges").addEventListener("change", (e) => {
  settings.edges = (e.target as HTMLInputElement).checked;
  note(`Edge repulsion ${settings.edges ? "on" : "off"}`);
  sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
});
for (const [id, key] of [["edgeStrength", "edgeStrength"], ["edgeReach", "edgeReach"]] as const) {
  $(id).addEventListener("input", (e) => {
    settings[key] = Number((e.target as HTMLInputElement).value);
    $(`${id}-v`).textContent = String(settings[key]);
    sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
  });
}
$("tether").addEventListener("change", (e) => {
  settings.tether = (e.target as HTMLInputElement).checked;
  sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
});
$("separation").addEventListener("change", (e) => {
  settings.separation = (e.target as HTMLInputElement).checked;
  sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
});
$("falloff").addEventListener("change", (e) => {
  settings.falloff = (e.target as HTMLSelectElement).value as Falloff;
  sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
});
$("centre").addEventListener("change", (e) => {
  settings.centre = (e.target as HTMLSelectElement).value as CentreTarget;
  sim.alpha(Math.max(sim.alpha(), 0.1)).restart();
});
window.addEventListener("resize", () => ($("aspect-v").textContent = `${aspect().toFixed(2)} : 1`));
$("reset").onclick = () => reset();
$("scatter").onclick = () => scatter();
$("fit").onclick = () => fit();
$("add").onclick = () => addMap();
$("complete-sel").onclick = () => {
  if (selectedMap) complete(selectedMap, !($("skip-anim") as HTMLInputElement).checked);
};
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
window.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  if (e.key === "ArrowLeft") step(-1);
  if (e.key === "ArrowRight") step(1);
});

// Pan, zoom, drag. Drag in the gravity variants forces a map (or ticket) where you put
// it, then lets go: nothing is pinned. Variant A keeps today's behaviour.
let gesture: { node: SimNode | null; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null;
svg.addEventListener("pointerdown", (e) => {
  const el = (e.target as Element).closest(".wf-gnode") as SVGGElement | null;
  const node = el ? byId.get(el.dataset.id!) ?? null : null;
  gesture = { node, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
  svg.setPointerCapture(e.pointerId);
});
svg.addEventListener("pointermove", (e) => {
  if (!gesture) return;
  const dx = e.clientX - gesture.sx;
  const dy = e.clientY - gesture.sy;
  if (!gesture.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
  if (!gesture.moved) {
    gesture.moved = true;
    svg.classList.add("is-dragging");
    if (gesture.node) sim.alphaTarget(0.25).restart();
  }
  if (gesture.node) {
    const rect = svg.getBoundingClientRect();
    gesture.node.fx = (e.clientX - rect.left - view.x) / view.k;
    gesture.node.fy = (e.clientY - rect.top - view.y) / view.k;
  } else {
    autoFitOff("you panned");
    view.x = gesture.vx + dx;
    view.y = gesture.vy + dy;
  }
});
svg.addEventListener("pointerup", () => {
  if (!gesture) return;
  const { node, moved } = gesture;
  gesture = null;
  svg.classList.remove("is-dragging");
  if (!moved) {
    select(node?.data.kind === "map" ? node.id : null);
    return;
  }
  if (!node) return;
  sim.alphaTarget(variant.anchored ? 0 : settings.simmer);
  if (!variant.anchored) {
    node.fx = node.fy = null;
    node.vx = node.vy = 0;
    note(`Dragged #${node.data.number}; released to the forces`);
    watchSettle(`dragging #${node.data.number}`);
  }
});
svg.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    autoFitOff("you zoomed");
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const k = Math.min(4, Math.max(0.08, view.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
    view.x = mx - ((mx - view.x) * k) / view.k;
    view.y = my - ((my - view.y) * k) / view.k;
    view.k = k;
  },
  { passive: false },
);

/**
 * Gentle reheating. Setting alpha straight to 0.3 makes every force 15× stronger in
 * one tick (gravity included). Instead the alpha *target* is eased up over `up` ms
 * and back down over `down` ms, so the simulation warms and cools smoothly.
 */
let pulse: { t0: number; up: number; down: number; peak: number } | null = null;
function reheat(up: number, peak = 0.12, down = 2500): void {
  pulse = { t0: performance.now(), up, down, peak };
  sim.restart();
}
function pulseTick(now: number): void {
  if (!pulse || (gesture && gesture.moved && gesture.node)) return;
  const base = variant.anchored ? 0 : settings.simmer;
  const t = now - pulse.t0;
  const ease = (x: number): number => x * x * (3 - 2 * x);
  const e = t < pulse.up ? ease(t / pulse.up) : Math.max(0, 1 - ease(Math.min(1, (t - pulse.up) / pulse.down)));
  sim.alphaTarget(base + (pulse.peak - base) * e);
  if (t > pulse.up + pulse.down) {
    sim.alphaTarget(base);
    pulse = null;
  }
}

let lastStats = 0;
let lastFrame: number | null = null;
function frame(ms: number): void {
  const dt = lastFrame === null ? 16 : Math.min(100, ms - lastFrame);
  lastFrame = ms;
  fx.frame(ms);
  pulseTick(performance.now());
  // Simulation speed: extra ticks per frame. Same forces, same path, just sooner.
  if (settings.speed > 1 && sim.alpha() >= sim.alphaMin()) {
    for (let i = 1; i < settings.speed; i++) sim.tick();
  }
  // Hold the view still while a gesture is in progress, so a dragged node stays under the cursor.
  if (autoFitOn() && !gesture) autoFit(dt);
  draw();
  if (ms - lastStats > 200) {
    lastStats = ms;
    renderStats();
  }
  requestAnimationFrame(frame);
}

const initial = VARIANTS.find((v) => v.key === new URL(location.href).searchParams.get("variant")) ?? VARIANTS[0]!;
setVariant(initial);
requestAnimationFrame(frame);

// Debug handle for tuning from the console.
(window as unknown as { proto: unknown }).proto = { sim, settings, reset, stats, scatter, setVariant, VARIANTS };
