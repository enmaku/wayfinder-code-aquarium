/**
 * Force-directed dependency graph (Gource-style): every map and ticket is a
 * colour-coded circle; map hubs anchor their tickets, blockers link outward to
 * what they block. The canvas outlives individual renders — the view rebuilds
 * its DOM on every data change, so node positions, pins and the viewport are
 * kept here and re-applied on each mount.
 */
import { Menu, Platform, getIcon, type App } from "obsidian";
import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import {
  buildGraph,
  structureKey,
  topologyKey,
  type GraphData,
  type GraphLink,
  type GraphNode,
} from "./graph-model";
import { Celebrations, newlyCompleted } from "./graph-celebration";
import { planPlayback, playbackFrame, type PlaybackStep, type Pulse } from "./graph-playback";
import type { HoverCards } from "./hover";
import { packCircles } from "./map-packing";
import { aquariumCurrent, DEFAULT_AQUARIUM } from "./aquarium-current";
import { createAquariumFood } from "./aquarium-food";
import { FoodView } from "./aquarium-food-view";
import { confineToFrame } from "./aquarium-tank";
import { sameMapRelief } from "./map-cohesion";
import { edgeRepulsion, mapGravity } from "./map-gravity";
import type WayfinderPlugin from "./main";
import { TicketModal } from "./modal";
import { commandName, type MapTree, type Ticket } from "./model";

const SVG_NS = "http://www.w3.org/2000/svg";
const WAVE_AMP = 1.6;
const R_MAP = 20;
const R_OPEN = 9;
const R_CLOSED = 5;
/** Radial layering: a ticket's ring around its hub is RING_BASE + layer × RING_STEP. */
const RING_BASE = 110;
const RING_STEP = 85;
/** Map disc margin past its outermost ring, for dots, labels and ring spread. */
const DISC_PAD = 60;
const CHARGE_REACH = 500;
/** Repulsion reach while tickets relax after their maps are packed, so maps don't shove each other. */
const CHARGE_REACH_SETTLE = 160;
/**
 * How the canvas behaves. Dependency graph and Hybrid use CLASSIC; the Code Aquarium uses AQUARIUM.
 * Nothing in CLASSIC may change when tuning the aquarium.
 */
interface GraphProfile {
  /** Scales map gravity (1 = full). */
  gravityScale: number;
  /** Share of the repulsion between nodes of the same map that is cancelled, so tails follow loosely. */
  sameMapRelief: number;
  /**
   * The camera follows the graph (continuous fit, re-fits on arrivals and resizes). Off, it never moves
   * by itself after the first fit: only the user pans and zooms, and the view's edges are a wall.
   */
  autoCamera: boolean;
  /** The aquarium's current and swims. */
  current: boolean;
  /** Clicking empty water feeds the maps (see aquarium-food.ts). */
  food: boolean;
}
const CLASSIC: GraphProfile = { gravityScale: 1, sameMapRelief: 0, autoCamera: true, current: false, food: false };
const AQUARIUM: GraphProfile = { gravityScale: 0.5, sameMapRelief: 0.65, autoCamera: false, current: true, food: true };
/** Clear space between packed maps' discs. */
const MAP_GAP = 30;
/**
 * Share of a map's extent its measured disc covers. Below 1, a long tail (a
 * chain of tickets) may reach into the gaps between packed maps instead of
 * inflating the whole disc.
 */
const DISC_COVER = 0.85;
const ZOOM_MIN = 0.15;
const ZOOM_MAX = 4;
const DRAG_THRESHOLD = 4;
const HOVER_CTA = "Click for details + comments · right-click for actions";
/** Let the last ticket's close pulse land before a map's celebration starts. */
const CELEBRATE_DELAY = 600;
/** How long a closed map takes to fade off the graph (matches .wf-fading in styles.css). */
const FADE_MS = 900;
/** A sync's changes play back one at a time, this far apart (animation on). */
const STEP_GAP = 100;
/** How long a newly created node is watched for leaving the view while the layout places it. */
const OFFSCREEN_WATCH = 2000;
/** Margin kept around the graph when fitting, in graph units. */
const FIT_PAD = 16;
const FIT_TWEEN = 1800;
/**
 * The layout never fully cools: gravity needs a live simulation, so alpha is held at
 * this floor (every force then runs at this share of full strength).
 */
const SIMMER = 0.02;
/** Simulation ticks per animation frame: same forces and path, reached sooner. */
const TICKS_PER_FRAME = 5;
/** The graph and hybrid modes simmer at half that pace (fractional, carried between frames). */
const CLASSIC_TICK_SCALE = 0.25;
/** ...and at a lower temperature: the simmer floor and every reheat peak are scaled by this. */
const CLASSIC_HEAT_SCALE = 0.5;
/** ...but no more than this many node-ticks per frame, so a big graph stays smooth. */
const TICK_BUDGET = 3000;
/** Heat (alpha target) a reshaped layout eases up to, and how long it takes to come up and cool. */
const HEAT_RESHAPE = 0.12;
const HEAT_UP = 400;
const HEAT_DOWN = 2500;
/** Auto-fit: screen margin kept round the graph, and how fast the view catches up (ms time constants). */
const LIVE_MARGIN = 40;
const AUTOFIT_TAU_OUT = 700;
const AUTOFIT_TAU_IN = 3200;
/** Screen px kept clear of the walls where food may lie, so a hub (dot, label and all) can reach it. */
const FOOD_WALL_INSET = 70;
/** A newly placed map's tickets spread out for this long; the fit makes room for most of its disc meanwhile. */
const GROW_MS = 3000;
const GROW_REACH = 0.8;

/** PROTOTYPE flags (prototype/glow-perf): the harness sets globalThis.__wfProto; all off = original behaviour. */
function proto(): { grid?: boolean; edgePath?: boolean; cull?: boolean; gravMul?: number } {
  return (globalThis as unknown as { __wfProto?: { grid?: boolean; edgePath?: boolean; cull?: boolean; gravMul?: number } }).__wfProto ?? {};
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  data: GraphNode;
  r: number;
}

interface Box {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** Bounding box (relative to the node centre) covering the dot AND its label. */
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

/** Rectangular collision force so labels repel each other and other nodes. */
function boxCollide(
  weightOf: (node: SimNode) => number,
): ((alpha: number) => void) & { initialize: (nodes: SimNode[]) => void } {
  let nodes: SimNode[] = [];
  let boxes: Box[] = [];
  const force = (alpha: number): void => {
    boxes = nodes.map(nodeBox);
    // PROTOTYPE spatial grid: only test pairs whose centres are in neighbouring cells.
    let cells: Map<number, number[]> | null = null;
    let cellSize = 1;
    if (proto().grid) {
      let ext = 1;
      for (const b of boxes) ext = Math.max(ext, -b.l, b.r, -b.t, b.b);
      cellSize = ext * 2;
      cells = new Map();
      for (let i = 0; i < nodes.length; i++) {
        const key = Math.floor((nodes[i]!.x ?? 0) / cellSize) * 100003 + Math.floor((nodes[i]!.y ?? 0) / cellSize);
        const list = cells.get(key);
        if (list) list.push(i);
        else cells.set(key, [i]);
      }
    }
    const candidates: number[] = [];
    for (let i = 0; i < nodes.length; i++) {
      let count = nodes.length - i - 1;
      if (cells) {
        candidates.length = 0;
        const cx = Math.floor((nodes[i]!.x ?? 0) / cellSize);
        const cy = Math.floor((nodes[i]!.y ?? 0) / cellSize);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const list = cells.get((cx + dx) * 100003 + (cy + dy));
            if (list) for (const j of list) if (j > i) candidates.push(j);
          }
        }
        count = candidates.length;
      }
      for (let c = 0; c < count; c++) {
        const j = cells ? candidates[c]! : i + 1 + c;
        const a = nodes[i]!;
        const b = nodes[j]!;
        const ba = boxes[i]!;
        const bb = boxes[j]!;
        const ax = (a.x ?? 0), ay = (a.y ?? 0), bx = (b.x ?? 0), by = (b.y ?? 0);
        const ox = Math.min(ax + ba.r, bx + bb.r) - Math.max(ax + ba.l, bx + bb.l);
        const oy = Math.min(ay + ba.b, by + bb.b) - Math.max(ay + ba.t, by + bb.t);
        if (ox <= 0 || oy <= 0) continue;
        const aFixed = a.fx != null;
        const bFixed = b.fx != null;
        if (aFixed && bFixed) continue;
        const share = aFixed || bFixed ? 1 : 0.5;
        // A node of a map that is fading out stops colliding as it fades.
        const k = Math.max(0.3, alpha) * 0.9 * weightOf(a) * weightOf(b);
        if (ox < oy) {
          const dir = (ax + (ba.l + ba.r) / 2) <= (bx + (bb.l + bb.r) / 2) ? -1 : 1;
          const push = ox * share * k;
          if (!aFixed) a.vx = (a.vx ?? 0) + dir * push;
          if (!bFixed) b.vx = (b.vx ?? 0) - dir * push;
        } else {
          const dir = (ay + (ba.t + ba.b) / 2) <= (by + (bb.t + bb.b) / 2) ? -1 : 1;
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
 * Radial layering: each ticket is pulled to a ring around its map hub whose
 * radius grows with its dependency layer, so blockers sit inside what they
 * block and chains fan outward instead of folding back through the hub. The
 * pull also acts back on the hub (see below).
 */
function radialLayers(byId: () => Map<string, SimNode>): ((alpha: number) => void) & {
  initialize: (nodes: SimNode[]) => void;
} {
  let nodes: SimNode[] = [];
  const force = (alpha: number): void => {
    const all = byId();
    for (const node of nodes) {
      const { data } = node;
      if (data.kind !== "ticket" || !data.ticket || data.mapId === null) continue;
      const hub = all.get(data.mapId);
      if (!hub) continue;
      const hx = hub.x ?? 0;
      const hy = hub.y ?? 0;
      const dx = (node.x ?? 0) - hx;
      const dy = (node.y ?? 0) - hy;
      const dist = Math.hypot(dx, dy) || 1;
      const target = RING_BASE + data.ticket.layer * RING_STEP;
      const pull = (target - dist) * 0.12 * alpha;
      node.vx = (node.vx ?? 0) + (dx / dist) * pull;
      node.vy = (node.vy ?? 0) + (dy / dist) * pull;
      // The pull is mutual: each ticket pulled toward its ring pulls its hub back by the
      // same amount, so a hub that gravity moves tows its whole map with it. A held hub
      // (settling at a layout, or being dragged) is left alone.
      if (hub.fx == null) {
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

interface SimLink extends SimulationLinkDatum<SimNode> {
  data: GraphLink;
}

export interface GraphMountOptions {
  app: App;
  plugin: WayfinderPlugin;
  hoverCards: HoverCards;
  /** Wave motion and map-complete celebrations on/off (CSS glow animations are toggled by the view). */
  animate: boolean;
  /**
   * This render brings in a sync's new data: its changes play back one at a time
   * (animation on), and new nodes that land outside the view re-fit it.
   */
  fromSync: boolean;
  changed(node: GraphNode): boolean;
  /** Takeable at the previous render, claimed now. */
  claimedSinceLastRender(ticket: Ticket): boolean;
  /** A map's completion celebration has finished playing. */
  celebrated?(mapId: string): void;
  /** Ease the view to fit a non-sync render that drops nodes, instead of jumping. */
  smoothFit?: boolean;
  /** Code Aquarium: a current and swimming maps, gentler gravity, loose tails, a camera that only the user moves, and the view as a wall. */
  aquarium?: boolean;
  /** Draw completed tickets at open size and vibrancy (showing only completed maps). */
  vividCompleted?: boolean;
}

interface Gesture {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  node: SimNode | null;
  origin: { x: number; y: number };
}

export class GraphCanvas {
  private simNodes = new Map<string, SimNode>();
  private waveTime = 0;
  private waving = false;
  /** One animation-frame loop serves both wave motion and celebrations. */
  private frameId: number | null = null;
  /** Whether each map issue was closed at the last render, to spot maps that just closed. */
  private mapClosed: Map<string, boolean> | null = null;
  private fxGroup: SVGGElement | null = null;
  /** The aquarium's food: its state and force, and the SVG layer that draws it. */
  private food = createAquariumFood<SimNode>({
    isHub: (node) => node.data.kind === "map",
    mapOf: (node) => (node.data.kind === "map" ? node.id : node.data.mapId),
    // The view is the tank (see confine): food stays in the water a hub can actually reach.
    area: () => {
      const f = this.edgeFrame();
      const inset = FOOD_WALL_INSET / (f?.k ?? 1);
      return f ? { l: f.l + inset, t: f.t + inset, r: f.r - inset, b: f.b - inset } : null;
    },
  });
  private foodView: FoodView<SimNode> | null = null;
  private foodDrawnAt = 0;
  private fx = new Celebrations<SimNode>({
    nodes: () => this.simNodes,
    links: () => this.links,
    force: (name, force) => void this.sim.force(name, force),
    reheat: (alpha) => void this.sim.alpha(Math.max(this.sim.alpha(), alpha)).restart(),
    element: (id) => this.nodeEls.get(id),
    layer: () => this.fxGroup,
    position: (node) => {
      const [ox, oy] = this.wobble(node);
      return [(node.x ?? 0) + ox, (node.y ?? 0) + oy];
    },
    requestFrames: () => this.requestFrame(),
  });
  /** Tickets the user dragged into place. Map hubs are never in here: dragging one only moves it. */
  private pinned = new Set<string>();
  // Map hubs are free: gravity and the view's edges move them, and a new map is packed
  // into place by the first layout it appears in. Dragging a hub forces it somewhere
  // and lets go.
  /** Maps fading out, and when each fade began: their forces fade with their opacity (see weightOf). */
  private fading = new Map<string, number>();
  /** Newly placed maps whose tickets are still spreading out, until the given time. */
  private growing = new Map<string, number>();
  /** Hubs the latest reconcile created: the maps the next layout places. */
  private freshHubs = new Set<string>();
  /** Animation on: the layout keeps simmering and the view keeps fitting. */
  private motion = false;
  /** A gentle reheat in progress: the alpha target eases up, then back down (see heat). */
  private pulse: { t0: number; up: number; down: number; peak: number; from: number } | null = null;
  private lastTickAt = 0;
  private sim: Simulation<SimNode, SimLink> = forceSimulation<SimNode, SimLink>()
    .stop()
    .on("tick", () => this.onTick());
  private view = { x: 0, y: 0, k: 1 };
  /** Viewport has been placed (fit or user-moved) at least once. */
  private placed = false;
  /** User panned/zoomed since the last fit — don't auto-refit on resize. */
  private userMoved = false;
  private lastKey: string | null = null;
  private lastTopology: string | null = null;
  private lastMapIds = "";
  /** Host size at the last resize notification — re-fit only when it really changes. */
  private lastSize = { width: -1, height: -1 };

  private host: HTMLElement | null = null;
  private svg: SVGSVGElement | null = null;
  private viewport: SVGGElement | null = null;
  private nodeEls = new Map<string, SVGGElement>();
  /** Markup each node element was built with; unchanged nodes are kept across mounts. */
  private nodeSigs = new Map<string, string>();
  private edgesGroup: SVGGElement | null = null;
  private nodesGroup: SVGGElement | null = null;
  private edgeEls: { link: SimLink; el: SVGLineElement }[] = [];
  private links: SimLink[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private gesture: Gesture | null = null;
  private options: GraphMountOptions | null = null;
  /** The graph on screen: the synced graph, or a frame part-way through a playback. */
  private shown: GraphData | null = null;
  /** Each map as of the latest sync: discs are sized for where a playback is heading. */
  private targetMaps = new Map<string, MapTree>();
  /** Each map's disc radius as measured at the last layout (see measureDiscs). */
  /**
   * d3 reads each node's strength once, when the force is set up, not every tick: while
   * a map fades out onTick sets it again so the map's repulsion fades with it.
   */
  private chargeStrength = (node: SimNode): number => -340 * this.weightOf(node);
  private profile: GraphProfile = CLASSIC;
  private chargeForce = forceManyBody<SimNode>().strength(this.chargeStrength).distanceMax(CHARGE_REACH);
  private measuredDiscs = new Map<string, { r: number; dx: number; dy: number }>();
  private playback: {
    from: GraphData;
    to: GraphData;
    steps: PlaybackStep[];
    played: number;
    applied: Set<string>;
    timer: number;
  } | null = null;
  /** Newly created nodes being watched for leaving the view, until the given time. */
  private offscreenWatch = new Map<string, number>();
  /** Fractional simulation ticks carried between frames. */
  private tickDebt = 0;

  /** An eased re-fit in progress; its target is recomputed each frame as nodes settle. */
  private tween: { from: { x: number; y: number; k: number }; start: number } | null = null;

  /** Switch between the classic and aquarium behaviours; the aquarium's current force exists only while it is on. */
  private setProfile(profile: GraphProfile): void {
    if (profile === this.profile) return;
    this.profile = profile;
    // One canvas serves every mode: leaving the aquarium, drop the speed its swimming built up.
    // The classic camera follows the graph again from here.
    for (const node of this.simNodes.values()) {
      node.vx = 0;
      node.vy = 0;
    }
    this.tickDebt = 0;
    if (profile.autoCamera) this.userMoved = false;
    this.sim.force(
      "current",
      profile.current
        ? aquariumCurrent<SimNode>({
            isHub: (node) => node.data.kind === "map",
            mapOf: (node) => (node.data.kind === "map" ? node.id : node.data.mapId),
            settings: () => DEFAULT_AQUARIUM,
          })
        : null,
    );
    this.sim.force("feed", profile.food ? this.food.force : null);
    if (!profile.food) {
      this.food.clear();
      this.foodView?.reset();
    }
  }

  /** Render `maps`/`orphans` into `host`, keeping layout state from earlier mounts. */
  mount(host: HTMLElement, maps: MapTree[], orphans: Ticket[], options: GraphMountOptions): void {
    this.options = options;
    this.setProfile(options.aquarium ? AQUARIUM : CLASSIC);
    const graph = buildGraph(maps, orphans);
    this.targetMaps = new Map(graph.nodes.flatMap((node) => (node.kind === "map" && node.map ? [[node.id, node.map]] : [])));
    // Pulses are read now: the view's "changed since last render" moves on right after this call.
    const pulses = this.pulsesFor(graph);
    // A sync landing mid-playback carries the unplayed steps' pulses into the new one.
    const pending = this.stopPlayback();
    for (const [id, pulse] of pending) if (!pulses.has(id)) pulses.set(id, pulse);

    // Same host still on screen: update in place so unchanged nodes keep their
    // running CSS animations and the view doesn't flash or re-fit.
    if (host !== this.host || !this.svg?.isConnected) this.buildScaffold(host);
    const motion = options.animate && !prefersReducedMotion();
    this.motion = motion;
    if (!motion) {
      this.food.clear();
      this.foodView?.reset();
    }
    if (!this.pulse && !this.draggingNode()) this.sim.alphaTarget(this.baseTarget());
    if (motion) this.startWaves();
    else {
      this.stopWaves();
      this.fx.stop();
      this.tween = null;
      this.waveTime = 0;
    }

    const from = this.shown;
    if (options.fromSync && from) {
      const steps = planPlayback(from, graph, pulses);
      if (motion && steps.length > 1) {
        this.startPlayback(from, graph, steps);
        return;
      }
      const entering = steps.flatMap((step) => step.entering);
      this.render(graph, pulses, entering, { smoothFit: motion });
      return;
    }
    this.render(graph, pulses, [], { smoothFit: motion && (options.smoothFit ?? false) });
  }

  /** How each node pulses on this render, per the view's change tracking. */
  private pulsesFor(graph: GraphData): Map<string, Pulse> {
    const options = this.options!;
    const pulses = new Map<string, Pulse>();
    for (const node of graph.nodes) {
      const ticket = node.ticket;
      // A claim also bumps updated_at, so it gets the green claim pulse instead of the generic one.
      if (ticket && options.claimedSinceLastRender(ticket)) pulses.set(node.id, "claimed");
      else if (options.changed(node)) pulses.set(node.id, "changed");
    }
    return pulses;
  }

  private startPlayback(from: GraphData, to: GraphData, steps: PlaybackStep[]): void {
    const playback = { from, to, steps, played: 0, applied: new Set<string>(), timer: 0 };
    this.playback = playback;
    const playNext = (): void => {
      const step = steps[playback.played++];
      for (const key of step.keys) playback.applied.add(key);
      const last = playback.played === steps.length;
      if (last) this.playback = null;
      else playback.timer = window.setTimeout(playNext, STEP_GAP);
      // The last frame is exactly the synced graph, side-effect restyles included.
      const frame = last ? to : playbackFrame(from, to, playback.applied);
      this.render(frame, step.pulses, step.entering, { smoothFit: true });
    };
    playNext();
  }

  /** Cancel a running playback where it is; returns the pulses its unplayed steps still owed. */
  private stopPlayback(): Map<string, Pulse> {
    const pending = new Map<string, Pulse>();
    const playback = this.playback;
    if (!playback) return pending;
    window.clearTimeout(playback.timer);
    for (const step of playback.steps.slice(playback.played)) {
      for (const [id, pulse] of step.pulses) pending.set(id, pulse);
    }
    this.playback = null;
    return pending;
  }

  /**
   * Show `graph`: reconcile the layout, update the DOM in place and re-settle as
   * much as the change needs. `entering` nodes grow in and, when this render comes
   * from a sync, are watched for leaving the view.
   */
  private render(
    graph: GraphData,
    pulses: Map<string, Pulse>,
    entering: string[],
    { smoothFit, forceLayout = false }: { smoothFit: boolean; forceLayout?: boolean },
  ): void {
    const options = this.options!;
    this.shown = graph;
    const key = structureKey(graph);
    const mapIds = graph.nodes
      .filter((node) => node.kind === "map")
      .map((node) => node.id)
      .join(",");
    const topology = topologyKey(graph);
    const initial = this.lastKey === null;
    // A map arriving (or the first layout) is placed and pre-settled. Maps only leaving
    // is a reshape: nothing is re-laid, the others just re-settle gently.
    const previousMaps = new Set(this.lastMapIds === "" ? [] : this.lastMapIds.split(","));
    const arrived = graph.nodes.some((node) => node.kind === "map" && !previousMaps.has(node.id));
    const firstLayout = initial || forceLayout || arrived;
    // Tickets or dependencies added/removed: re-settle. Only sizes changed (a ticket
    // closed or reopened): nudge, so the rest of the graph stays where it is.
    const reshaped = !firstLayout && topology !== this.lastTopology;
    const resized = !firstLayout && !reshaped && key !== this.lastKey;
    this.lastKey = key;
    this.lastTopology = topology;
    this.lastMapIds = mapIds;

    this.reconcile(graph);
    this.updateDom(graph, pulses, new Set(entering));
    if (options.fromSync) {
      const until = performance.now() + OFFSCREEN_WATCH;
      for (const id of entering) this.offscreenWatch.set(id, until);
    }
    this.draw();
    const motion = options.animate && !prefersReducedMotion();
    const completed = this.trackClosedMaps(graph);

    if (firstLayout) {
      // Pre-settle so the first paint is already close to its final shape,
      // then anchor any newly placed maps and let the tickets' tail run live.
      // Maps being placed are packed by size and held there while their tickets
      // settle; then packed again by the spread their tickets actually took.
      const fresh = [...this.simNodes.values()].filter(
        (node) => node.data.kind === "map" && this.freshHubs.has(node.id),
      );
      this.packMaps(fresh);
      // Every hub holds still while tickets settle; they are let go afterwards.
      this.holdHubs();
      this.sim.alpha(1);
      for (let i = 0; i < 160; i++) this.sim.tick();
      if (fresh.length > 0) {
        this.measureDiscs();
        this.packMaps(fresh);
        // Let tickets relax after the move; short-reach repulsion so maps don't shove each other.
        this.chargeForce.distanceMax(CHARGE_REACH_SETTLE);
        this.sim.alpha(0.3);
        for (let i = 0; i < 80; i++) this.sim.tick();
        this.chargeForce.distanceMax(CHARGE_REACH);
      }
      this.releaseHubs();
      const until = performance.now() + GROW_MS;
      for (const node of fresh) this.growing.set(node.id, until);
      // The aquarium's camera never moves by itself: only the very first layout is fitted.
      if (!this.profile.autoCamera && this.placed) {
        // arrivals are placed inside the view; the view stays put
      } else if (smoothFit && !initial) this.smoothFit();
      else this.fit();
    } else if (reshaped) {
      this.heat(HEAT_RESHAPE);
    } else if (resized) {
      this.heat(HEAT_RESHAPE / 3);
    }
    this.sim.restart();
    if (motion) {
      for (const id of completed) {
        this.fx.celebrate(id, CELEBRATE_DELAY, () => this.options?.celebrated?.(id));
      }
    }
  }

  /**
   * Fade a map's hub, tickets and edges out, then call `done` (the caller drops
   * the map from the next render). Runs `done` at once if the map isn't shown.
   */
  fadeOutMap(mapId: string, done: () => void): void {
    const ids = new Set(
      [...this.simNodes.values()]
        .filter((node) => node.id === mapId || node.data.mapId === mapId)
        .map((node) => node.id),
    );
    if (ids.size === 0 || prefersReducedMotion()) {
      done();
      return;
    }
    for (const id of ids) this.nodeEls.get(id)?.addClass("wf-fading");
    for (const { link, el } of this.edgeEls) {
      if (ids.has(link.data.source) || ids.has(link.data.target)) el.addClass("wf-fading");
    }
    // Its forces fade with its opacity, so when it finally leaves the simulation nothing
    // pops; the layout warms up gently while it goes. The entry is cleared by the render
    // that drops the map (see reconcile).
    this.fading.set(mapId, performance.now());
    this.heat(HEAT_RESHAPE, FADE_MS);
    window.setTimeout(done, FADE_MS);
  }

  /**
   * Lay the visible maps out again the way a cold load does: every map is packed
   * afresh and every node not pinned by the user is re-seeded around it.
   */
  respread(): void {
    if (!this.options || !this.shown) return;
    // Finish a running playback first, so the layout is for the synced graph.
    const graph = this.playback?.to ?? this.shown;
    this.stopPlayback();
    for (const node of graph.nodes) {
      if (node.kind !== "map") continue;
      this.measuredDiscs.delete(node.id);
    }
    this.simNodes = new Map([...this.simNodes].filter(([id]) => this.pinned.has(id)));
    this.render(graph, new Map(), [], { smoothFit: this.options.animate && !prefersReducedMotion(), forceLayout: true });
  }

  /**
   * Freeze each map's disc at the spread its tickets (dots and labels) actually
   * settled to. Taken once per layout, never live, so the disc can't feed back
   * into the spread. Maps still missing tickets (part-way through a playback)
   * keep the depth-based estimate.
   */
  private measureDiscs(): void {
    const members = new Map<string, SimNode[]>();
    for (const node of this.simNodes.values()) {
      if (node.data.mapId === null) continue;
      let list = members.get(node.data.mapId);
      if (!list) members.set(node.data.mapId, (list = []));
      list.push(node);
    }
    for (const hub of this.simNodes.values()) {
      if (hub.data.kind !== "map") continue;
      const tickets = members.get(hub.id) ?? [];
      const expected = (this.targetMaps.get(hub.id) ?? hub.data.map)?.tickets.length ?? 0;
      if (tickets.length === 0 || tickets.length < expected) continue;
      // Centre the disc on the map's bounding box, not its hub: tickets often fan out to one side.
      // Its radius reaches most of the map's dot and label corners (see DISC_COVER).
      const hx = hub.x ?? 0;
      const hy = hub.y ?? 0;
      const corners: [number, number][] = [];
      for (const node of [hub, ...tickets]) {
        const box = nodeBox(node);
        const x = (node.x ?? 0) - hx;
        const y = (node.y ?? 0) - hy;
        corners.push([x + box.l, y + box.t], [x + box.r, y + box.t], [x + box.l, y + box.b], [x + box.r, y + box.b]);
      }
      const xs = corners.map(([x]) => x);
      const ys = corners.map(([, y]) => y);
      const dx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const dy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const reach = corners.map(([x, y]) => Math.hypot(x - dx, y - dy)).sort((a, b) => a - b);
      const r = reach[Math.floor(DISC_COVER * (reach.length - 1))];
      this.measuredDiscs.set(hub.id, { r, dx, dy });
    }
  }

  /** A map's disc: as measured at the last layout, else estimated from its dependency depth. */
  private discOf(hub: SimNode): { r: number; dx: number; dy: number } {
    const measured = this.measuredDiscs.get(hub.id);
    if (measured) return measured;
    // Sized for the synced map, so a map filling in during a playback isn't crowded.
    const tickets = (this.targetMaps.get(hub.id) ?? hub.data.map)?.tickets ?? [];
    const r = tickets.length === 0 ? R_MAP + DISC_PAD : RING_BASE + Math.max(...tickets.map((t) => t.layer)) * RING_STEP + DISC_PAD;
    return { r, dx: 0, dy: 0 };
  }

  /**
   * Place `hubs` by packing every map's disc (see map-packing.ts) around the maps
   * already there, and hold them there until the layout lets go. Each map moves
   * whole: its tickets shift with the hub, except ones the user pinned.
   */
  private packMaps(hubs: SimNode[]): void {
    if (hubs.length === 0) return;
    const moving = new Set(hubs.map((hub) => hub.id));
    const fixed = [...this.simNodes.values()]
      .filter((node) => node.data.kind === "map" && !moving.has(node.id))
      .map((hub) => {
        const disc = this.discOf(hub);
        return { x: (hub.x ?? 0) + disc.dx, y: (hub.y ?? 0) + disc.dy, r: disc.r };
      });
    // Packed to the shape of the view, so the maps fill a widescreen rather than a circle.
    const rect = this.svg?.getBoundingClientRect();
    const aspect = rect && rect.width > 0 && rect.height > 0 ? rect.width / rect.height : undefined;
    const spots = packCircles(fixed, hubs.map((hub) => ({ id: hub.id, r: this.discOf(hub).r })), MAP_GAP, aspect);
    const shift = new Map<string, [number, number]>();
    for (const hub of hubs) {
      const spot = spots.get(hub.id);
      if (!spot) continue;
      const disc = this.discOf(hub);
      const x = spot.x - disc.dx;
      const y = spot.y - disc.dy;
      shift.set(hub.id, [x - (hub.x ?? 0), y - (hub.y ?? 0)]);
      hub.x = hub.fx = x;
      hub.y = hub.fy = y;
      hub.vx = hub.vy = 0;
    }
    for (const node of this.simNodes.values()) {
      const delta = node.data.mapId !== null ? shift.get(node.data.mapId) : undefined;
      if (!delta || this.pinned.has(node.id)) continue;
      node.x = (node.x ?? 0) + delta[0];
      node.y = (node.y ?? 0) + delta[1];
      node.vx = node.vy = 0;
    }
  }

  /** Record whether each map is closed; returns the maps whose issue closed since the last render. */
  private trackClosedMaps(graph: GraphData): string[] {
    const closed = new Map<string, boolean>();
    for (const node of graph.nodes) {
      if (node.map && node.kind === "map") closed.set(node.id, node.closed);
    }
    const completed = newlyCompleted(this.mapClosed, closed);
    this.mapClosed = closed;
    return completed;
  }

  /** Fix every map hub where it is, so the tickets settle around still hubs. */
  private holdHubs(): void {
    for (const node of this.simNodes.values()) {
      if (node.data.kind !== "map" || node.fx != null) continue;
      node.fx = node.x ?? 0;
      node.fy = node.y ?? 0;
    }
  }

  /** Let every map hub go to the forces (a hub being dragged stays in the user's hand). */
  private releaseHubs(): void {
    for (const node of this.simNodes.values()) {
      if (node.data.kind !== "map" || this.gesture?.node === node) continue;
      node.fx = null;
      node.fy = null;
      node.vx = 0;
      node.vy = 0;
    }
  }

  destroy(): void {
    this.stopPlayback();
    this.tween = null;
    this.stopWaves();
    this.fx.stop();
    if (this.frameId !== null) window.cancelAnimationFrame(this.frameId);
    this.frameId = null;
    this.sim.stop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  zoomBy(factor: number): void {
    const rect = this.svg?.getBoundingClientRect();
    if (!rect) return;
    this.zoomAround(rect.width / 2, rect.height / 2, factor);
  }

  /** Scale and centre so every node is visible. */
  fit(): void {
    const target = this.fitTarget();
    if (!target) return;
    this.tween = null;
    this.view = target.view;
    this.placed = true;
    this.userMoved = false;
    this.applyView();
  }

  /**
   * The view that shows every node's dot and label. `live` is for the continuous
   * fit: a screen margin is kept round the graph, maps fading out no longer count, and
   * a newly placed map counts at most of its whole disc while its tickets spread out.
   * `overflow` says whether anything is at or past the view's edge right now.
   */
  private fitTarget(live = false): { view: { x: number; y: number; k: number }; overflow: boolean } | null {
    const svg = this.svg;
    if (!svg || this.simNodes.size === 0) return null;
    const { width, height } = svg.getBoundingClientRect();
    if (width === 0 || height === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of this.simNodes.values()) {
      if (live && this.weightOf(node) < 1) continue;
      const box = nodeBox(node);
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      minX = Math.min(minX, x + box.l - FIT_PAD);
      maxX = Math.max(maxX, x + box.r + FIT_PAD);
      minY = Math.min(minY, y + box.t - FIT_PAD);
      maxY = Math.max(maxY, y + box.b + FIT_PAD);
    }
    if (live) {
      const now = performance.now();
      for (const [id, until] of this.growing) {
        const hub = this.simNodes.get(id);
        if (!hub || now > until) {
          this.growing.delete(id);
          continue;
        }
        const reach = this.discOf(hub).r * GROW_REACH;
        minX = Math.min(minX, (hub.x ?? 0) - reach);
        maxX = Math.max(maxX, (hub.x ?? 0) + reach);
        minY = Math.min(minY, (hub.y ?? 0) - reach);
        maxY = Math.max(maxY, (hub.y ?? 0) + reach);
      }
    }
    if (minX === Infinity) return null;
    const margin = live ? LIVE_MARGIN : 0;
    const k = clamp(
      Math.min((width - 2 * margin) / (maxX - minX), (height - 2 * margin) / (maxY - minY), 2),
      ZOOM_MIN,
      ZOOM_MAX,
    );
    const view = { k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k };
    const edge = LIVE_MARGIN / 2;
    const overflow =
      this.view.x + minX * this.view.k < edge ||
      this.view.y + minY * this.view.k < edge ||
      this.view.x + maxX * this.view.k > width - edge ||
      this.view.y + maxY * this.view.k > height - edge;
    return { view, overflow };
  }

  /**
   * Keep the view fitted to the graph as it moves, until the user pans or zooms (Fit
   * resumes it). Zoom, in log space, and the graph-space point at the centre ease
   * together so the view glides: fast when something is off the edge or the graph has
   * grown, slow when it has shrunk.
   */
  private stepAutoFit(dt: number): void {
    if (!this.profile.autoCamera || !this.motion || !this.placed || this.userMoved || this.tween || this.gesture) return;
    const rect = this.svg?.getBoundingClientRect();
    const target = this.fitTarget(true);
    if (!rect || !target) return;
    const cx = (rect.width / 2 - this.view.x) / this.view.k;
    const cy = (rect.height / 2 - this.view.y) / this.view.k;
    const tx = (rect.width / 2 - target.view.x) / target.view.k;
    const ty = (rect.height / 2 - target.view.y) / target.view.k;
    const tau = target.overflow || target.view.k < this.view.k ? AUTOFIT_TAU_OUT : AUTOFIT_TAU_IN;
    const a = 1 - Math.exp(-dt / tau);
    const k = Math.exp(Math.log(this.view.k) + (Math.log(target.view.k) - Math.log(this.view.k)) * a);
    const x = cx + (tx - cx) * a;
    const y = cy + (ty - cy) * a;
    this.view = { k, x: rect.width / 2 - x * k, y: rect.height / 2 - y * k };
    this.applyView();
  }

  /** Ease into the fit (instant without animation); the target follows nodes still settling. */
  private smoothFit(): void {
    if (!this.options?.animate || prefersReducedMotion()) {
      this.fit();
      return;
    }
    this.tween = { from: { ...this.view }, start: performance.now() };
    this.placed = true;
    this.userMoved = false;
    this.requestFrame();
  }

  private stepTween(ms: number): void {
    const tween = this.tween;
    const target = this.fitTarget()?.view;
    const rect = this.svg?.getBoundingClientRect();
    if (!tween || !target || !rect) {
      this.tween = null;
      return;
    }
    const p = Math.min(1, Math.max(0, (ms - tween.start) / FIT_TWEEN));
    const e = 1 - Math.pow(1 - p, 3);
    // Ease the world point at the centre and the zoom (geometrically), not the raw translate.
    const cx = (v: { x: number; y: number; k: number }): number => (rect.width / 2 - v.x) / v.k;
    const cy = (v: { x: number; y: number; k: number }): number => (rect.height / 2 - v.y) / v.k;
    const k = tween.from.k * Math.pow(target.k / tween.from.k, e);
    const x = cx(tween.from) + (cx(target) - cx(tween.from)) * e;
    const y = cy(tween.from) + (cy(target) - cy(tween.from)) * e;
    this.view = { k, x: rect.width / 2 - x * k, y: rect.height / 2 - y * k };
    if (p >= 1) this.tween = null;
  }

  /** Re-fit when a node created by a sync has strayed outside the view. */
  private checkOffscreen(): void {
    if (!this.profile.autoCamera || this.offscreenWatch.size === 0 || this.tween || this.gesture) return;
    const rect = this.svg?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const now = performance.now();
    const { x, y, k } = this.view;
    for (const [id, until] of this.offscreenWatch) {
      const node = this.simNodes.get(id);
      if (!node || now > until) {
        this.offscreenWatch.delete(id);
        continue;
      }
      const box = nodeBox(node);
      const nx = node.x ?? 0;
      const ny = node.y ?? 0;
      const outside =
        x + (nx + box.l) * k < -1 ||
        y + (ny + box.t) * k < -1 ||
        x + (nx + box.r) * k > rect.width + 1 ||
        y + (ny + box.b) * k > rect.height + 1;
      if (outside) {
        this.smoothFit();
        return;
      }
    }
  }

  // ── layout state ─────────────────────────────────────────────────────────

  private reconcile(graph: GraphData): void {
    const previous = this.simNodes;
    const next = new Map<string, SimNode>();
    const parentOf = new Map<string, string>();
    for (const link of graph.links) if (!parentOf.has(link.target)) parentOf.set(link.target, link.source);

    const mapNodes = graph.nodes.filter((node) => node.kind === "map");
    const singleMap = mapNodes.length === 1;
    const fresh = new Set<string>();
    const spread = 150 * Math.sqrt(mapNodes.length);

    // Maps first so their tickets can be seeded around them.
    const ordered = [...mapNodes, ...graph.nodes.filter((node) => node.kind !== "map")];
    ordered.forEach((data) => {
      let node = previous.get(data.id);
      if (!node) {
        if (data.kind === "map") fresh.add(data.id);
        node = { id: data.id, data, r: 0 };
        const anchor = next.get(parentOf.get(data.id) ?? "") ?? next.get(data.mapId ?? "");
        if (data.kind === "map") {
          const index = mapNodes.indexOf(data);
          const angle = (index / mapNodes.length) * Math.PI * 2;
          node.x = singleMap ? 0 : Math.cos(angle) * spread;
          node.y = singleMap ? 0 : Math.sin(angle) * spread;
        } else if (anchor) {
          node.x = (anchor.x ?? 0) + jitter(40);
          node.y = (anchor.y ?? 0) + jitter(40);
        } else {
          node.x = jitter(spread + 200);
          node.y = jitter(spread + 200);
        }
      }
      node.data = data;
      node.r =
        data.kind === "map" ? R_MAP : data.closed && !this.options?.vividCompleted ? R_CLOSED : R_OPEN;
      if (data.kind === "map") {
        // Hubs are free; only one being dragged right now is held.
        if (this.gesture?.node !== node) {
          node.fx = null;
          node.fy = null;
        }
      } else if (this.pinned.has(data.id)) {
        node.fx = node.fx ?? node.x;
        node.fy = node.fy ?? node.y;
      } else {
        node.fx = null;
        node.fy = null;
      }
      next.set(data.id, node);
    });
    for (const id of this.pinned) if (!next.has(id)) this.pinned.delete(id);
    for (const id of [...this.fading.keys()]) if (!next.has(id)) this.fading.delete(id);
    for (const id of [...this.growing.keys()]) if (!next.has(id)) this.growing.delete(id);
    this.freshHubs = fresh;
    this.simNodes = next;

    this.links = graph.links.map((data) => ({ data, source: data.source, target: data.target }));
    const hold = (node: SimNode): number => (node.data.kind !== "map" && node.data.mapId === null ? 0.03 : 0);
    this.sim
      .nodes([...next.values()])
      .force(
        "link",
        forceLink<SimNode, SimLink>(this.links)
          .id((node) => node.id)
          .distance((link) => (link.data.kind === "root" ? 70 : 60)),
      )
      .force("radial", radialLayers(() => this.simNodes))
      .force("charge", this.chargeForce)
      .force(
        "cohesion",
        sameMapRelief<SimNode>({
          mapOf: (node) => (node.data.kind === "map" ? node.id : node.data.mapId),
          charge: this.chargeStrength,
          relief: () => this.profile.sameMapRelief,
          reach: () => this.chargeForce.distanceMax(),
        }),
      )
      .force("collide", boxCollide((node) => this.weightOf(node)))
      // Hubs only: tickets feel no gravity. Their repulsion is what keeps maps apart.
      .force(
        "gravity",
        mapGravity(
          () => this.gravityMaps(),
          () => this.viewCentre(),
          () => this.profile.gravityScale * (proto().gravMul ?? 1),
        ),
      )
      .force(
        "edges",
        edgeRepulsion(
          () => this.hubs(),
          () => this.edgeFrame(),
        ),
      )
      // Orphans are held loosely near the origin; tickets have no gravity.
      .force("x", forceX<SimNode>(0).strength(hold))
      .force("y", forceY<SimNode>(0).strength(hold));
  }

  // ── gravity and heat ─────────────────────────────────────────────────────

  /**
   * How much of its force a node still exerts: 1, except for a map fading out, where it
   * follows the CSS fade's opacity (ease-in), so forces go as the picture does.
   */
  private weightOf(node: SimNode): number {
    const began = this.fading.get(node.data.kind === "map" ? node.id : (node.data.mapId ?? ""));
    if (began === undefined) return 1;
    const t = Math.min(1, (performance.now() - began) / FADE_MS);
    return 1 - t * t;
  }

  private hubs(): SimNode[] {
    return [...this.simNodes.values()].filter((node) => node.data.kind === "map");
  }

  /** Each map's hub and weight (its node count, times how much of it is still here). */
  private gravityMaps(): { hub: SimNode; mass: number }[] {
    const maps = new Map<string, { hub: SimNode; mass: number }>();
    for (const node of this.simNodes.values()) {
      if (node.data.kind === "map") maps.set(node.id, { hub: node, mass: 1 });
    }
    for (const node of this.simNodes.values()) {
      const map = node.data.mapId === null ? undefined : maps.get(node.data.mapId);
      if (map) map.mass++;
    }
    for (const map of maps.values()) map.mass *= this.weightOf(map.hub);
    return [...maps.values()];
  }

  /** The middle of the view in graph coordinates, and the view's shape (width / height). */
  private viewCentre(): { x: number; y: number; aspect: number } {
    const rect = this.svg?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0, aspect: 1 };
    return {
      x: (rect.width / 2 - this.view.x) / this.view.k,
      y: (rect.height / 2 - this.view.y) / this.view.k,
      aspect: rect.width / rect.height,
    };
  }

  /** The visible area in graph coordinates. */
  private edgeFrame(): { l: number; t: number; r: number; b: number; k: number } | null {
    const rect = this.svg?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    const { x, y, k } = this.view;
    return { l: -x / k, t: -y / k, r: (rect.width - x) / k, b: (rect.height - y) / k, k };
  }

  /** The alpha the simulation settles at: the simmer floor, or nothing with animation off. */
  private baseTarget(): number {
    return this.motion ? SIMMER * this.heatScale() : 0;
  }

  private heatScale(): number {
    return this.profile.autoCamera ? CLASSIC_HEAT_SCALE : 1;
  }

  private draggingNode(): boolean {
    return !!(this.gesture?.moved && this.gesture.node);
  }

  /**
   * Reheat gently. Setting alpha straight to 0.3 makes every force 15× stronger in one
   * tick; instead the alpha target eases up to `peak` over `up` ms and back down over
   * HEAT_DOWN, so the layout warms and cools smoothly.
   */
  private heat(peak: number, up = HEAT_UP): void {
    // Start from wherever the alpha target is now, so a reheat during a reheat doesn't dip.
    this.pulse = { t0: performance.now(), up, down: HEAT_DOWN, peak: peak * this.heatScale(), from: this.sim.alphaTarget() };
    this.sim.restart();
  }

  private stepHeat(now: number): void {
    const pulse = this.pulse;
    if (!pulse || this.draggingNode()) return;
    const smooth = (x: number): number => x * x * (3 - 2 * x);
    const t = now - pulse.t0;
    const base = this.baseTarget();
    this.sim.alphaTarget(
      t < pulse.up
        ? pulse.from + (pulse.peak - pulse.from) * smooth(t / pulse.up)
        : base + (pulse.peak - base) * (1 - smooth(Math.min(1, (t - pulse.up) / pulse.down))),
    );
    if (t > pulse.up + pulse.down) {
      this.sim.alphaTarget(base);
      this.pulse = null;
    }
  }

  /** One step of the live simulation: extra ticks, the heat envelope, the view's fit, then draw. */
  private onTick(): void {
    const now = performance.now();
    const dt = this.lastTickAt === 0 ? 16 : Math.min(100, now - this.lastTickAt);
    this.lastTickAt = now;
    this.stepHeat(now);
    if (this.fading.size > 0) this.chargeForce.strength(this.chargeStrength);
    let perFrame = 1;
    if (this.motion) {
      const cap = Math.min(TICKS_PER_FRAME, Math.max(1, Math.floor(TICK_BUDGET / Math.max(1, this.simNodes.size))));
      if (this.profile.autoCamera) {
        this.tickDebt += cap * CLASSIC_TICK_SCALE;
        perFrame = Math.max(1, Math.floor(this.tickDebt));
        this.tickDebt = Math.max(0, this.tickDebt - perFrame);
      } else perFrame = cap;
    }
    for (let i = 1; i < perFrame; i++) this.sim.tick();
    this.stepAutoFit(dt);
    this.confine();
    this.draw();
  }

  // ── DOM ──────────────────────────────────────────────────────────────────

  /** A fresh, empty canvas in `host`. */
  private buildScaffold(host: HTMLElement): void {
    this.resizeObserver?.disconnect();
    this.fx.stop();
    this.host = host;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.addClass("wf-graph-svg");
    host.appendChild(svg);
    this.svg = svg;
    const viewport = svgEl(svg, "g", "wf-graph-viewport");
    this.viewport = viewport;
    this.edgesGroup = svgEl(viewport, "g", "wf-graph-edges");
    this.nodesGroup = svgEl(viewport, "g", "wf-graph-nodes");
    this.foodView = new FoodView(svgEl(viewport, "g", "wf-graph-food"), this.food);
    this.fxGroup = svgEl(viewport, "g", "wf-graph-fx");
    this.nodeEls = new Map();
    this.nodeSigs = new Map();

    this.registerGestures(svg);
    this.applyView();
    // A new observer always reports once; only an actual size change re-fits.
    this.resizeObserver = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect;
      if (!box) return;
      const sameSize = box.width === this.lastSize.width && box.height === this.lastSize.height;
      this.lastSize = { width: box.width, height: box.height };
      if (sameSize && this.placed) return;
      if (!this.placed || (this.profile.autoCamera && !this.userMoved)) this.fit();
    });
    this.resizeObserver.observe(host);
  }

  /** Bring the canvas in line with `graph`, replacing only nodes whose markup changed. */
  private updateDom(graph: GraphData, pulses: Map<string, Pulse>, entering: Set<string>): void {
    const edges = this.edgesGroup;
    const nodes = this.nodesGroup;
    if (!edges || !nodes) return;
    const byId = this.simNodes;

    // Edges carry no animation state: rebuild them outright.
    const oldLinks = new Set(this.edgeEls.map(({ link }) => link.data.id));
    const hadEdges = this.edgeEls.length > 0 || this.nodeEls.size > 0;
    edges.replaceChildren();
    if (proto().edgePath) {
      // PROTOTYPE: one <path> per style class instead of one <line> per edge.
      const groups = new Map<string, SVGElement>();
      this.edgeEls = this.links.map((link) => {
        const cls = edgeClass(link.data, byId) + (hadEdges && !oldLinks.has(link.data.id) ? " wf-gedge-enter" : "");
        let el = groups.get(cls);
        if (!el) {
          el = svgEl(edges, "path", cls);
          groups.set(cls, el);
        }
        return { link, el: el as unknown as SVGLineElement };
      });
    } else {
      this.edgeEls = this.links.map((link) => {
        const el = svgEl(edges, "line", edgeClass(link.data, byId));
        if (hadEdges && !oldLinks.has(link.data.id)) el.addClass("wf-gedge-enter");
        return { link, el };
      });
    }

    const nextEls = new Map<string, SVGGElement>();
    const nextSigs = new Map<string, string>();
    // Draw maps last so hubs sit on top of their spokes.
    const order = [...graph.nodes].sort(
      (a, b) => Number(a.kind === "map") - Number(b.kind === "map") || Number(b.closed) - Number(a.closed),
    );
    for (const data of order) {
      const node = byId.get(data.id);
      if (!node) continue;
      const fresh = this.buildNode(node);
      const sig = fresh.outerHTML;
      const existing = this.nodeEls.get(data.id);
      let el: SVGGElement;
      if (existing && this.nodeSigs.get(data.id) === sig) {
        el = existing;
      } else {
        if (existing) existing.replaceWith(fresh);
        else if (data.kind === "map") nodes.appendChild(fresh);
        else nodes.insertBefore(fresh, nodes.querySelector(":scope > .wf-gnode-map"));
        this.attachNodeHandlers(fresh, node);
        el = fresh;
      }
      el.toggleClass("wf-gnode-pinned", this.pinned.has(data.id));
      if (entering.has(data.id)) el.addClass("wf-gnode-enter");
      const pulse = pulses.get(data.id);
      if (pulse) this.addPulse(el, node, pulse);
      nextEls.set(data.id, el);
      nextSigs.set(data.id, sig);
    }
    for (const [id, el] of this.nodeEls) if (!nextEls.has(id)) el.remove();
    this.nodeEls = nextEls;
    this.nodeSigs = nextSigs;
    this.options?.hoverCards.clearIfDetached();
  }

  /** Restart a node's pulse ring. */
  private addPulse(el: SVGGElement, node: SimNode, kind: Pulse): void {
    el.querySelector(":scope > .wf-gnode-pulse")?.remove();
    const pulse = document.createElementNS(SVG_NS, "circle");
    pulse.setAttribute("class", kind === "claimed" ? "wf-gnode-pulse wf-gnode-pulse-claimed" : "wf-gnode-pulse");
    pulse.setAttribute("r", String(node.r + 2));
    el.insertBefore(pulse, el.querySelector(":scope > .wf-gnode-dot"));
  }

  /**
   * A node's markup, without event handlers, pin state or pulse: those are applied
   * separately so the markup alone says whether an existing element is still current.
   */
  private buildNode(node: SimNode): SVGGElement {
    const options = this.options!;
    const data = node.data;
    const ticket = data.ticket;
    const classes = ["wf-gnode", `wf-t-${ticket ? ticket.type : "map"}`];
    if (data.kind === "map") classes.push("wf-gnode-map");
    if (data.closed) classes.push("wf-gnode-closed");
    if (ticket?.frontier) classes.push("wf-gnode-frontier");
    if (!data.closed || options.vividCompleted) classes.push("wf-gnode-open");
    if (data.closed && options.vividCompleted) classes.push("wf-gnode-vivid");
    if (ticket && !data.closed && (ticket.openBlockers.length > 0 || ticket.unverified)) {
      classes.push("wf-gnode-blocked");
    }

    const g = document.createElementNS(SVG_NS, "g");
    g.setAttribute("class", classes.join(" "));
    g.dataset.id = data.id;
    g.setAttr("tabindex", "0");
    g.setAttr("role", "button");
    const issue = ticket ? ticket.issue : data.map?.issue;
    g.setAttr("aria-label", `#${data.number} ${issue?.title ?? ""}`);

    if (data.kind === "map" && data.map) {
      const ringR = node.r + 5;
      svgEl(g, "circle", "wf-gnode-track").setAttr("r", String(ringR));
      const progress = svgEl(g, "circle", "wf-gnode-progress");
      progress.setAttr("r", String(ringR));
      const circumference = 2 * Math.PI * ringR;
      const pct = data.map.total ? data.map.resolved / data.map.total : 0;
      progress.setAttr("stroke-dasharray", `${circumference * pct} ${circumference}`);
      progress.setAttr("transform", "rotate(-90)");
    }
    if (ticket?.frontier || data.kind === "ticket") {
      svgEl(g, "circle", "wf-gnode-halo").setAttr("r", String(node.r + 3));
    }
    svgEl(g, "circle", "wf-gnode-dot").setAttr("r", String(node.r));
    if (ticket && !data.closed && ticket.issue.assignees.length > 0) {
      const icon = getIcon("user");
      if (icon) {
        const size = node.r * 1.3;
        // Obsidian's .svg-icon sizes icons via CSS, which would override these attributes.
        icon.removeClass("svg-icon");
        icon.addClass("wf-gnode-claimed");
        icon.setAttr("x", String(-size / 2));
        icon.setAttr("y", String(-size / 2));
        icon.setAttr("width", String(size));
        icon.setAttr("height", String(size));
        g.appendChild(icon);
      }
    }

    const label = svgEl(g, "text", "wf-gnode-label");
    if (data.kind === "map") {
      label.textContent = `#${data.number}`;
      label.setAttr("text-anchor", "middle");
      label.setAttr("y", String(node.r + 22));
    } else {
      label.textContent = `#${data.number}`;
      label.setAttr("x", String(node.r + 4));
      label.setAttr("dy", "0.35em");
    }

    return g;
  }

  private attachNodeHandlers(g: SVGGElement, node: SimNode): void {
    const options = this.options!;
    if (!Platform.isMobile) {
      // Live lookup: a kept element must show the latest data, not what it was built with.
      options.hoverCards.attachLive(
        g,
        () => ({ ticket: node.data.ticket ?? null, map: node.data.map ?? null }),
        HOVER_CTA,
      );
    }
    g.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      this.activate(node);
    });
    g.addEventListener("contextmenu", (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      options.hoverCards.clear();
      this.showMenu(event, node);
    });
  }

  /** Visual-only "liquid" offset: slow travelling waves; the simulation never sees it. */
  private wobble(node: SimNode): [number, number] {
    if (!this.waving) return [0, 0];
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    const t = this.waveTime;
    const a = x * 0.011 + y * 0.007 - t * 0.9;
    const b = y * 0.013 - x * 0.006 - t * 0.65;
    return [WAVE_AMP * (Math.sin(a) + 0.5 * Math.sin(b + 1.7)), WAVE_AMP * (Math.cos(b) + 0.5 * Math.cos(a + 0.9))];
  }

  private startWaves(): void {
    this.waving = true;
    this.svg?.addClass("is-waving");
    this.requestFrame();
  }

  private stopWaves(): void {
    this.waving = false;
    this.svg?.removeClass("is-waving");
  }

  private requestFrame(): void {
    if (this.frameId === null) this.frameId = window.requestAnimationFrame((ms) => this.onFrame(ms));
  }

  private onFrame(ms: number): void {
    this.frameId = null;
    if (this.waving) this.waveTime = ms / 1000;
    const celebrating = this.fx.animating;
    if (celebrating) this.fx.frame(ms);
    const tweening = this.tween !== null;
    if (tweening) this.stepTween(ms);
    this.draw();
    // Shake rides on the viewport; also re-apply once after it ends to settle it.
    if (celebrating || this.fx.animating || tweening) this.applyView();
    if (this.waving || this.fx.animating || this.tween) this.requestFrame();
  }

  private lastTransform = new WeakMap<Element, string>();

  private draw(): void {
    const flags = proto();
    // PROTOTYPE cull: skip nodes outside the viewport (+margin) and writes that would not change anything.
    let vx0 = -Infinity, vy0 = -Infinity, vx1 = Infinity, vy1 = Infinity;
    if (flags.cull && this.svg) {
      const { x, y, k } = this.view;
      const w = this.svg.clientWidth, h = this.svg.clientHeight, m = 120;
      vx0 = (-x - m) / k; vy0 = (-y - m) / k; vx1 = (w - x + m) / k; vy1 = (h - y + m) / k;
    }
    for (const [id, el] of this.nodeEls) {
      const node = this.simNodes.get(id);
      if (!node) continue;
      if (flags.cull && ((node.x ?? 0) < vx0 || (node.x ?? 0) > vx1 || (node.y ?? 0) < vy0 || (node.y ?? 0) > vy1)) continue;
      const [ox, oy] = this.wobble(node);
      const scale = this.fx.scale(id);
      const value = `translate(${round((node.x ?? 0) + ox)},${round((node.y ?? 0) + oy)})${scale !== 1 ? ` scale(${scale.toFixed(3)})` : ""}`;
      if (flags.cull) {
        if (this.lastTransform.get(el) === value) continue;
        this.lastTransform.set(el, value);
      }
      el.setAttr("transform", value);
    }
    if (flags.edgePath) {
      const ds = new Map<SVGLineElement, string>();
      for (const { link, el } of this.edgeEls) {
        const source = link.source as SimNode;
        const target = link.target as SimNode;
        if (typeof source !== "object" || typeof target !== "object") continue;
        const [sx, sy] = this.wobble(source);
        const [tx, ty] = this.wobble(target);
        ds.set(el, (ds.get(el) ?? "") + `M${round((source.x ?? 0) + sx)} ${round((source.y ?? 0) + sy)}L${round((target.x ?? 0) + tx)} ${round((target.y ?? 0) + ty)}`);
      }
      for (const [el, d] of ds) el.setAttribute("d", d);
    } else {
      for (const { link, el } of this.edgeEls) {
        const source = link.source as SimNode;
        const target = link.target as SimNode;
        if (typeof source !== "object" || typeof target !== "object") continue;
        const [sx, sy] = this.wobble(source);
        const [tx, ty] = this.wobble(target);
        el.setAttr("x1", String(round((source.x ?? 0) + sx)));
        el.setAttr("y1", String(round((source.y ?? 0) + sy)));
        el.setAttr("x2", String(round((target.x ?? 0) + tx)));
        el.setAttr("y2", String(round((target.y ?? 0) + ty)));
      }
    }
    this.checkOffscreen();
    this.drawFood();
  }

  /** The aquarium's walls: the edges of the view hold every node inside (see aquarium-tank.ts). */
  private confine(): void {
    if (this.profile.autoCamera || !this.placed || this.tween) return;
    const frame = this.edgeFrame();
    if (frame) confineToFrame(this.simNodes.values(), frame, nodeBox);
  }

  /** Redraw the food, at most once per ~frame: draw() runs after every simulation tick. */
  private drawFood(): void {
    const now = performance.now();
    if (!this.foodView || now - this.foodDrawnAt < 8) return;
    this.foodDrawnAt = now;
    this.foodView.render(now);
  }

  /** A click on empty water: drop food there, about half a pellet per map on screen. */
  private feed(event: PointerEvent): void {
    const rect = this.svg?.getBoundingClientRect();
    const frame = this.edgeFrame();
    if (!this.profile.food || !this.motion || !rect || !frame) return;
    const { x, y, k } = this.view;
    let maps = 0;
    for (const node of this.simNodes.values()) {
      const nx = node.x ?? 0;
      const ny = node.y ?? 0;
      if (node.data.kind === "map" && nx >= frame.l && nx <= frame.r && ny >= frame.t && ny <= frame.b) maps++;
    }
    this.food.drop((event.clientX - rect.left - x) / k, (event.clientY - rect.top - y) / k, maps, k);
    this.sim.alpha(Math.max(this.sim.alpha(), 0.3)).restart();
  }

  private applyView(): void {
    const [sx, sy] = this.fx.shake();
    this.viewport?.setAttr(
      "transform",
      `translate(${round(this.view.x + sx)},${round(this.view.y + sy)}) scale(${this.view.k})`,
    );
  }

  private zoomAround(px: number, py: number, factor: number): void {
    const k = clamp(this.view.k * factor, ZOOM_MIN, ZOOM_MAX);
    const ratio = k / this.view.k;
    this.view = { k, x: px - (px - this.view.x) * ratio, y: py - (py - this.view.y) * ratio };
    this.placed = true;
    this.userMoved = true;
    this.applyView();
  }

  // ── interaction ──────────────────────────────────────────────────────────

  private registerGestures(svg: SVGSVGElement): void {
    svg.addEventListener(
      "wheel",
      (event: WheelEvent) => {
        event.preventDefault();
        event.stopPropagation();
        this.tween = null;
        const rect = svg.getBoundingClientRect();
        // Trackpad pinch arrives as ctrl+wheel with small deltas.
        const speed = event.ctrlKey ? 0.01 : 0.0015;
        this.zoomAround(event.clientX - rect.left, event.clientY - rect.top, Math.exp(-event.deltaY * speed));
      },
      { passive: false },
    );

    svg.addEventListener("pointerdown", (event: PointerEvent) => {
      if (event.button !== 0) return;
      const nodeEl = (event.target as Element).closest<SVGGElement>(".wf-gnode");
      const node = nodeEl ? this.simNodes.get(nodeEl.dataset.id ?? "") ?? null : null;
      this.tween = null;
      this.gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        node,
        origin: { x: this.view.x, y: this.view.y },
      };
      svg.setPointerCapture(event.pointerId);
    });

    svg.addEventListener("pointermove", (event: PointerEvent) => {
      const gesture = this.gesture;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (!gesture.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        gesture.moved = true;
        this.options?.hoverCards.clear();
        svg.addClass("is-dragging");
        if (gesture.node) this.sim.alphaTarget(0.25).restart();
      }
      if (gesture.node) {
        const rect = svg.getBoundingClientRect();
        gesture.node.fx = (event.clientX - rect.left - this.view.x) / this.view.k;
        gesture.node.fy = (event.clientY - rect.top - this.view.y) / this.view.k;
      } else {
        this.view = { ...this.view, x: gesture.origin.x + dx, y: gesture.origin.y + dy };
        this.placed = true;
        this.userMoved = true;
        this.applyView();
      }
    });

    const end = (event: PointerEvent, cancelled: boolean): void => {
      const gesture = this.gesture;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      this.gesture = null;
      svg.removeClass("is-dragging");
      if (gesture.node && gesture.moved) {
        const node = gesture.node;
        if (node.data.kind === "map") {
          // A hub is forced where the user put it, then let go: gravity, the edges and
          // repulsion take over from there.
          node.fx = null;
          node.fy = null;
          node.vx = 0;
          node.vy = 0;
        } else {
          this.pinned.add(node.id);
          this.nodeEls.get(node.id)?.addClass("wf-gnode-pinned");
        }
        this.sim.alphaTarget(this.baseTarget());
      } else if (gesture.node && !cancelled) {
        this.activate(gesture.node);
      } else if (!gesture.node && !gesture.moved && !cancelled) {
        this.feed(event);
      }
    };
    svg.addEventListener("pointerup", (event: PointerEvent) => end(event, false));
    svg.addEventListener("pointercancel", (event: PointerEvent) => end(event, true));
  }

  private activate(node: SimNode): void {
    const options = this.options;
    if (!options) return;
    options.hoverCards.clear();
    const { ticket, map } = node.data;
    if (ticket) {
      new TicketModal(options.app, options.plugin, ticket, map).open();
    } else if (map) {
      new TicketModal(options.app, options.plugin, null, map).open();
    }
  }

  private showMenu(event: MouseEvent, node: SimNode): void {
    const options = this.options;
    if (!options) return;
    const { plugin } = options;
    const { ticket, map, repo, number } = node.data;
    const issue = ticket ? ticket.issue : map?.issue;
    if (!issue) return;
    const guarded = (action: () => void, overrideLabel?: string): void => {
      if (ticket?.frontier) void plugin.guardedAction(repo, number, action, overrideLabel);
      else action();
    };

    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle(`Copy ${commandName(ticket?.type ?? null)} command`)
        .setIcon("copy")
        .onClick(() =>
          guarded(() => plugin.copyCommand(issue.html_url, ticket?.type ?? null), "Copy anyway"),
        ),
    );
    menu.addItem((item) =>
      item
        .setTitle("Open on GitHub")
        .setIcon("external-link")
        .onClick(() =>
          guarded(() => {
            window.open(issue.html_url, "_blank");
          }, "Open anyway"),
        ),
    );
    if (map && node.data.kind === "map" && map.issue.state === "closed" && this.options?.animate) {
      menu.addItem((item) =>
        item
          .setTitle("Celebrate again")
          .setIcon("party-popper")
          .onClick(() => {
            if (!prefersReducedMotion()) this.fx.celebrate(node.id);
          }),
      );
    }
    if (this.pinned.size > 0) menu.addSeparator();
    if (this.pinned.has(node.id)) {
      menu.addItem((item) => item.setTitle("Unpin").setIcon("pin-off").onClick(() => this.unpin([node.id])));
    }
    if (this.pinned.size > 0) {
      menu.addItem((item) =>
        item.setTitle("Unpin all").setIcon("pin-off").onClick(() => this.unpin([...this.pinned])),
      );
    }
    menu.showAtMouseEvent(event);
  }

  /** Release dragged tickets. */
  private unpin(ids: string[]): void {
    for (const id of ids) {
      this.pinned.delete(id);
      this.nodeEls.get(id)?.removeClass("wf-gnode-pinned");
      const node = this.simNodes.get(id);
      if (!node || node.data.kind === "map") continue;
      node.fx = null;
      node.fy = null;
    }
    this.heat(HEAT_RESHAPE);
  }
}

function edgeClass(link: GraphLink, nodes: Map<string, SimNode>): string {
  const source = nodes.get(link.source)?.data;
  const target = nodes.get(link.target)?.data;
  const classes = ["wf-gedge"];
  if (link.kind === "root") {
    classes.push("wf-gedge-root");
  } else if (source && !source.closed) {
    classes.push("wf-gedge-blocking");
  }
  if (target?.ticket?.frontier) classes.push("wf-gedge-frontier");
  else if (source?.closed && target?.closed) classes.push("wf-gedge-closed");
  else classes.push("wf-gedge-open");
  return classes.join(" ");
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  parent: Element,
  tag: K,
  cls: string,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  el.setAttribute("class", cls);
  parent.appendChild(el);
  return el;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function jitter(spread: number): number {
  return (Math.random() - 0.5) * spread;
}

function round(value: number | undefined): number {
  return Math.round((value ?? 0) * 10) / 10;
}
