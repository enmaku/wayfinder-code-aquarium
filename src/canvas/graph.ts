/**
 * Force-directed dependency graph (Gource-style): every map and ticket is a
 * color-coded circle; map hubs anchor their tickets, blockers link outward to
 * what they block. The canvas outlives individual renders — the view rebuilds
 * its DOM on every data change, so node positions, pins and the viewport are
 * kept here and re-applied on each mount.
 */
import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import {
  buildGraph,
  structureKey,
  topologyKey,
  type GraphData,
  type GraphLink,
  type GraphNode,
} from '../domain/graph-model'
import { Celebrations, newlyCompleted } from './graph-celebration'
import { isDead } from '../domain/view-state'
import {
  planPlayback,
  playbackFrame,
  type PlaybackStep,
  type Pulse,
} from '../domain/graph-playback'
import type { HoverCards } from './hover'
import { packCircles } from '../domain/map-packing'
import { aquariumCurrent, DEFAULT_AQUARIUM } from '../domain/aquarium-current'
import { createAquariumFood } from '../domain/aquarium-food'
import { FoodView } from './aquarium-food-view'
import { confineToFrame, steerFromWalls, WallUnstick } from '../domain/aquarium-tank'
import { boxCollide, nodeBox } from '../domain/box-collide'
import { sameMapRelief } from '../domain/map-cohesion'
import { edgeRepulsion, mapGravity } from '../domain/map-gravity'
import { commandName, type MapTree, type RawIssue, type Ticket } from '../domain/model'

/** mdi "account" glyph (24x24), the claimed marker. */
const MDI_ACCOUNT =
  'M12,4A4,4 0 0,1 16,8A4,4 0 0,1 12,12A4,4 0 0,1 8,8A4,4 0 0,1 12,4M12,14C16.42,14 20,15.79 20,18V20H4V18C4,15.79 7.58,14 12,14Z'
const SVG_NS = 'http://www.w3.org/2000/svg'
const WAVE_AMP = 1.6
const R_MAP = 20
const R_OPEN = 9
const R_CLOSED = 5
/** A dead (past the death cutoff) node: smaller than any other ticket. */
const R_DEAD = 3
/** Radial layering: a ticket's ring around its hub is RING_BASE + layer × RING_STEP. */
const RING_BASE = 110
const RING_STEP = 85
/** Map disc margin past its outermost ring, for dots, labels and ring spread. */
const DISC_PAD = 60
const CHARGE_REACH = 500
/** Repulsion reach while tickets relax after their maps are packed, so maps don't shove each other. */
const CHARGE_REACH_SETTLE = 160
/**
 * How the canvas behaves. Graph and Hybrid use CLASSIC; the Code Aquarium uses AQUARIUM.
 * Nothing in CLASSIC may change when tuning the aquarium.
 */
interface GraphProfile {
  /** Scales map gravity (1 = full). */
  gravityScale: number
  /** Scales the map-to-map pull alone (1 = full): the aquarium has none, so maps drift freely. */
  pairGravityScale: number
  /** Share of the repulsion between nodes of the same map that is cancelled, so tails follow loosely. */
  sameMapRelief: number
  /**
   * The camera follows the graph (continuous fit, re-fits on arrivals and resizes). Off, it never moves
   * by itself after the first fit: only the user pans and zooms, and the view's edges are a wall.
   */
  autoCamera: boolean
  /** The aquarium's current and swims. */
  current: boolean
  /** Clicking empty water feeds the maps (see aquarium-food.ts). */
  food: boolean
}
const CLASSIC: GraphProfile = {
  gravityScale: 1,
  pairGravityScale: 1,
  sameMapRelief: 0,
  autoCamera: true,
  current: false,
  food: false,
}
const AQUARIUM: GraphProfile = {
  gravityScale: 0.5,
  pairGravityScale: 0,
  sameMapRelief: 0.65,
  autoCamera: false,
  current: true,
  food: true,
}
/** Clear space between packed maps' discs. */
const MAP_GAP = 30
/**
 * Share of a map's extent its measured disc covers. Below 1, a long tail (a
 * chain of tickets) may reach into the gaps between packed maps instead of
 * inflating the whole disc.
 */
const DISC_COVER = 0.85
const ZOOM_MIN = 0.15
const ZOOM_MAX = 4
const DRAG_THRESHOLD = 4
const HOVER_CTA = 'Click for details + comments · right-click for actions'
/** Let the last ticket's close pulse land before a map's celebration starts. */
const CELEBRATE_DELAY = 600
/** How long a closed map takes to fade off the graph (matches .wf-fading in styles.css). */
const FADE_MS = 900
/** A sync's changes play back one at a time, this far apart (animation on). */
const STEP_GAP = 100
/** How long a newly created node is watched for leaving the view while the layout places it. */
const OFFSCREEN_WATCH = 2000
/** Margin kept around the graph when fitting, in graph units. */
const FIT_PAD = 16
/** The aquarium fits, then backs off by this factor so the codefish have open water around the maps. */
const AQUARIUM_ROOM = 0.66
const FIT_TWEEN = 1800
/**
 * The layout never fully cools: gravity needs a live simulation, so alpha is held at
 * this floor (every force then runs at this share of full strength).
 */
const SIMMER = 0.02
/** Simulation ticks per animation frame: same forces and path, reached sooner. */
const TICKS_PER_FRAME = 5
/** The graph and hybrid modes simmer at half that pace (fractional, carried between frames). */
const CLASSIC_TICK_SCALE = 0.25
/** ...and at a lower temperature: the simmer floor and every reheat peak are scaled by this. */
const CLASSIC_HEAT_SCALE = 0.5
/** ...but no more than this many node-ticks per frame, so a big graph stays smooth. */
const TICK_BUDGET = 3000
/** Heat (alpha target) a reshaped layout eases up to, and how long it takes to come up and cool. */
const HEAT_RESHAPE = 0.12
const HEAT_UP = 400
const HEAT_DOWN = 2500
/** Auto-fit: screen margin kept round the graph, and how fast the view catches up (ms time constants). */
const LIVE_MARGIN = 40
const AUTOFIT_TAU_OUT = 700
const AUTOFIT_TAU_IN = 3200
/** Screen px kept clear of the walls where food may lie, so a hub (dot, label and all) can reach it. */
const FOOD_WALL_INSET = 70
/** A newly placed map's tickets spread out for this long; the fit makes room for most of its disc meanwhile. */
const GROW_MS = 3000
const GROW_REACH = 0.8

interface SimNode extends SimulationNodeDatum {
  id: string
  data: GraphNode
  r: number
}

/**
 * Radial layering: each ticket is pulled to a ring around its map hub whose
 * radius grows with its dependency layer, so blockers sit inside what they
 * block and chains fan outward instead of folding back through the hub. The
 * pull also acts back on the hub (see below).
 */
function radialLayers(byId: () => Map<string, SimNode>): ((alpha: number) => void) & {
  initialize: (nodes: SimNode[]) => void
} {
  let nodes: SimNode[] = []
  const force = (alpha: number): void => {
    const all = byId()
    for (const node of nodes) {
      const { data } = node
      if (data.kind !== 'ticket' || !data.ticket || data.mapId === null) continue
      const hub = all.get(data.mapId)
      if (!hub) continue
      const hx = hub.x ?? 0
      const hy = hub.y ?? 0
      const dx = (node.x ?? 0) - hx
      const dy = (node.y ?? 0) - hy
      const dist = Math.hypot(dx, dy) || 1
      const target = RING_BASE + data.ticket.layer * RING_STEP
      const pull = (target - dist) * 0.12 * alpha
      node.vx = (node.vx ?? 0) + (dx / dist) * pull
      node.vy = (node.vy ?? 0) + (dy / dist) * pull
      // The pull is mutual: each ticket pulled toward its ring pulls its hub back by the
      // same amount, so a hub that gravity moves tows its whole map with it. A held hub
      // (settling at a layout, or being dragged) is left alone.
      if (hub.fx == null) {
        hub.vx = (hub.vx ?? 0) - (dx / dist) * pull
        hub.vy = (hub.vy ?? 0) - (dy / dist) * pull
      }
    }
  }
  force.initialize = (n: SimNode[]): void => {
    nodes = n
  }
  return force
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  data: GraphLink
}

/** One entry of the node context menu; `icon` is an mdi name (e.g. `content-copy`). */
export type NodeMenuItem =
  { label: string; icon: string; action: () => void; disabled?: boolean } | 'separator'

export interface GraphMountOptions {
  /** A node was activated: its ticket (null for a map hub) and its map. */
  onOpenTicket(ticket: Ticket | null, map: MapTree): void
  /** Show the right-click menu for a node. */
  onNodeMenu(event: MouseEvent, items: NodeMenuItem[]): void
  /** Copy the command for a node (the caller does claim-guarding for takeable tickets). */
  onCopy(ticket: Ticket | null, issue: RawIssue): void
  /** Open a node on GitHub (the caller does claim-guarding for takeable tickets). */
  onOpenUrl(ticket: Ticket | null, issue: RawIssue): void
  hoverCards: HoverCards
  /** Wave motion and map-complete celebrations on/off (CSS glow animations are toggled by the view). */
  animate: boolean
  /**
   * This render brings in a sync's new data: its changes play back one at a time
   * (animation on), and new nodes that land outside the view re-fit it.
   */
  fromSync: boolean
  changed(node: GraphNode): boolean
  /** Takeable at the previous render, claimed now. */
  claimedSinceLastRender(ticket: Ticket): boolean
  /** A map's completion celebration has finished playing. */
  celebrated?(mapId: string): void
  /** Ease the view to fit a non-sync render that drops nodes, instead of jumping. */
  smoothFit?: boolean
  /** Code Aquarium: a current and swimming maps, gentler gravity, loose tails, a camera that only the user moves, and the view as a wall. */
  aquarium?: boolean
  /** Draw completed tickets at open size and vibrancy (the aquarium showing only completed maps). */
  vividCompleted?: boolean
  /** Aquarium death: closed tickets closed before this epoch ms are drawn silver. */
  deathCutoff?: number
  /** Aquarium only: draw the #number beside each node (the classic graph always does). */
  nodeLabels?: boolean
}

interface Gesture {
  pointerId: number
  startX: number
  startY: number
  moved: boolean
  node: SimNode | null
  origin: { x: number; y: number }
}

export class GraphCanvas {
  private simNodes = new Map<string, SimNode>()
  private waveTime = 0
  private waving = false
  /** One animation-frame loop serves both wave motion and celebrations. */
  private frameId: number | null = null
  /** Whether each map issue was closed at the last render, to spot maps that just closed. */
  private mapClosed: Map<string, boolean> | null = null
  private fxGroup: SVGGElement | null = null
  /** The aquarium's food: its state and force, and the SVG layer that draws it. */
  private food = createAquariumFood<SimNode>({
    isHub: (node) => node.data.kind === 'map',
    mapOf: (node) => (node.data.kind === 'map' ? node.id : node.data.mapId),
    // The view is the tank (see confine): food stays in the water a hub can actually reach.
    area: () => {
      const f = this.edgeFrame()
      const inset = FOOD_WALL_INSET / (f?.k ?? 1)
      return f ? { l: f.l + inset, t: f.t + inset, r: f.r - inset, b: f.b - inset } : null
    },
  })
  private foodView: FoodView<SimNode> | null = null
  private foodDrawnAt = 0
  private fx = new Celebrations<SimNode>({
    nodes: () => this.simNodes,
    links: () => this.links,
    force: (name, force) => void this.sim.force(name, force),
    reheat: (alpha) => void this.sim.alpha(Math.max(this.sim.alpha(), alpha)).restart(),
    element: (id) => this.nodeEls.get(id),
    layer: () => this.fxGroup,
    position: (node) => {
      const [ox, oy] = this.wobble(node)
      return [(node.x ?? 0) + ox, (node.y ?? 0) + oy]
    },
    requestFrames: () => this.requestFrame(),
  })
  /** Tickets the user dragged into place. Map hubs are never in here: dragging one only moves it. */
  private pinned = new Set<string>()
  // Map hubs are free: gravity and the view's edges move them, and a new map is packed
  // into place by the first layout it appears in. Dragging a hub forces it somewhere
  // and lets go.
  /** Maps fading out, and when each fade began: their forces fade with their opacity (see weightOf). */
  private fading = new Map<string, number>()
  /** Newly placed maps whose tickets are still spreading out, until the given time. */
  private growing = new Map<string, number>()
  /** Hubs the latest reconcile created: the maps the next layout places. */
  private freshHubs = new Set<string>()
  /** Animation on: the layout keeps simmering and the view keeps fitting. */
  private motion = false
  /** A gentle reheat in progress: the alpha target eases up, then back down (see heat). */
  private pulse: { t0: number; up: number; down: number; peak: number; from: number } | null = null
  private lastTickAt = 0
  private sim: Simulation<SimNode, SimLink> = forceSimulation<SimNode, SimLink>()
    .stop()
    .on('tick', () => this.onTick())
  private view = { x: 0, y: 0, k: 1 }
  /** Viewport has been placed (fit or user-moved) at least once. */
  private placed = false
  /** User panned/zoomed since the last fit — don't auto-refit on resize. */
  private userMoved = false
  private lastKey: string | null = null
  private lastTopology: string | null = null
  private lastMapIds = ''
  /** Host size at the last resize notification — re-fit only when it really changes. */
  private lastSize = { width: -1, height: -1 }

  private host: HTMLElement | null = null
  private svg: SVGSVGElement | null = null
  private viewport: SVGGElement | null = null
  private nodeEls = new Map<string, SVGGElement>()
  /** Markup each node element was built with; unchanged nodes are kept across mounts. */
  private nodeSigs = new Map<string, string>()
  private edgesGroup: SVGGElement | null = null
  private nodesGroup: SVGGElement | null = null
  private edgeEls: { link: SimLink; el: SVGPathElement }[] = []
  private links: SimLink[] = []
  private resizeObserver: ResizeObserver | null = null
  private gesture: Gesture | null = null
  private options: GraphMountOptions | null = null
  /** The graph on screen: the synced graph, or a frame part-way through a playback. */
  private shown: GraphData | null = null
  /** Each map as of the latest sync: discs are sized for where a playback is heading. */
  private targetMaps = new Map<string, MapTree>()
  /** Each map's disc radius as measured at the last layout (see measureDiscs). */
  /**
   * d3 reads each node's strength once, when the force is set up, not every tick: while
   * a map fades out onTick sets it again so the map's repulsion fades with it.
   */
  private chargeStrength = (node: SimNode): number => -340 * this.weightOf(node)
  private profile: GraphProfile = CLASSIC
  private chargeForce = forceManyBody<SimNode>()
    .strength(this.chargeStrength)
    .distanceMax(CHARGE_REACH)
  private measuredDiscs = new Map<string, { r: number; dx: number; dy: number }>()
  private playback: {
    from: GraphData
    to: GraphData
    steps: PlaybackStep[]
    played: number
    applied: Set<string>
    timer: number
  } | null = null
  /** Newly created nodes being watched for leaving the view, until the given time. */
  private offscreenWatch = new Map<string, number>()
  /** Fractional simulation ticks carried between frames. */
  private tickDebt = 0

  /** The next render lays the graph out afresh (set when leaving the aquarium). */
  private forceNextLayout = false

  /** An eased re-fit in progress; its target is recomputed each frame as nodes settle. */
  private tween: { from: { x: number; y: number; k: number }; start: number } | null = null

  /** Switch between the classic and aquarium behaviors; the aquarium's current force exists only while it is on. */
  private setProfile(profile: GraphProfile): void {
    if (profile === this.profile) return
    this.profile = profile
    // One canvas serves every mode: leaving the aquarium, drop the speed its swimming built up.
    // The classic camera follows the graph again from here.
    for (const node of this.simNodes.values()) {
      node.vx = 0
      node.vy = 0
    }
    this.tickDebt = 0
    if (profile.autoCamera) this.userMoved = false
    // Either way the camera eases to its new fit (the aquarium's has room to swim); nothing to do before the first layout.
    if (this.placed) this.smoothFit()
    this.sim.force(
      'current',
      profile.current
        ? aquariumCurrent<SimNode>({
            isHub: (node) => node.data.kind === 'map',
            mapOf: (node) => (node.data.kind === 'map' ? node.id : node.data.mapId),
            settings: () => DEFAULT_AQUARIUM,
          })
        : null,
    )
    this.sim.force('feed', profile.food ? this.food.force : null)
    if (!profile.food) {
      this.food.clear()
      this.foodView?.reset()
    }
  }

  /** Render `maps`/`orphans` into `host`, keeping layout state from earlier mounts. */
  mount(host: HTMLElement, maps: MapTree[], orphans: Ticket[], options: GraphMountOptions): void {
    this.options = options
    const leavingAquarium = !options.aquarium && this.profile === AQUARIUM
    this.setProfile(options.aquarium ? AQUARIUM : CLASSIC)
    // The tank's drifted layout is not a graph layout: lay the maps out afresh, as Spread does.
    if (leavingAquarium && this.shown) {
      this.forgetLayout(this.shown)
      this.forceNextLayout = true
    }
    host.classList.toggle('wf-hide-node-labels', !!options.aquarium && !options.nodeLabels)
    const graph = buildGraph(maps, orphans)
    this.targetMaps = new Map(
      graph.nodes.flatMap((node) => (node.kind === 'map' && node.map ? [[node.id, node.map]] : [])),
    )
    // Pulses are read now: the view's "changed since last render" moves on right after this call.
    const pulses = this.pulsesFor(graph)
    // A sync landing mid-playback carries the unplayed steps' pulses into the new one.
    const pending = this.stopPlayback()
    for (const [id, pulse] of pending) if (!pulses.has(id)) pulses.set(id, pulse)

    // Same host still on screen: update in place so unchanged nodes keep their
    // running CSS animations and the view doesn't flash or re-fit.
    if (host !== this.host || !this.svg?.isConnected) this.buildScaffold(host)
    const motion = options.animate && !prefersReducedMotion()
    this.motion = motion
    if (!motion) {
      this.food.clear()
      this.foodView?.reset()
    }
    if (!this.pulse && !this.draggingNode()) this.sim.alphaTarget(this.baseTarget())
    if (motion) this.startWaves()
    else {
      this.stopWaves()
      this.fx.stop()
      this.tween = null
      this.waveTime = 0
    }

    const from = this.shown
    if (options.fromSync && from) {
      const steps = planPlayback(from, graph, pulses)
      if (motion && steps.length > 1) {
        this.startPlayback(from, graph, steps)
        return
      }
      const entering = steps.flatMap((step) => step.entering)
      this.render(graph, pulses, entering, { smoothFit: motion })
      return
    }
    this.render(graph, pulses, [], { smoothFit: motion && (options.smoothFit ?? false) })
  }

  /** How each node pulses on this render, per the view's change tracking. */
  private pulsesFor(graph: GraphData): Map<string, Pulse> {
    const options = this.options!
    const pulses = new Map<string, Pulse>()
    for (const node of graph.nodes) {
      const ticket = node.ticket
      // A claim also bumps updated_at, so it gets the green claim pulse instead of the generic one.
      if (ticket && options.claimedSinceLastRender(ticket)) pulses.set(node.id, 'claimed')
      else if (options.changed(node)) pulses.set(node.id, 'changed')
    }
    return pulses
  }

  private startPlayback(from: GraphData, to: GraphData, steps: PlaybackStep[]): void {
    const playback = { from, to, steps, played: 0, applied: new Set<string>(), timer: 0 }
    this.playback = playback
    const playNext = (): void => {
      const step = steps[playback.played++]
      for (const key of step.keys) playback.applied.add(key)
      const last = playback.played === steps.length
      if (last) this.playback = null
      else playback.timer = window.setTimeout(playNext, STEP_GAP)
      // The last frame is exactly the synced graph, side-effect restyles included.
      const frame = last ? to : playbackFrame(from, to, playback.applied)
      this.render(frame, step.pulses, step.entering, { smoothFit: true })
    }
    playNext()
  }

  /** Cancel a running playback where it is; returns the pulses its unplayed steps still owed. */
  private stopPlayback(): Map<string, Pulse> {
    const pending = new Map<string, Pulse>()
    const playback = this.playback
    if (!playback) return pending
    window.clearTimeout(playback.timer)
    for (const step of playback.steps.slice(playback.played)) {
      for (const [id, pulse] of step.pulses) pending.set(id, pulse)
    }
    this.playback = null
    return pending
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
    const options = this.options!
    this.shown = graph
    const key = structureKey(graph)
    const mapIds = graph.nodes
      .filter((node) => node.kind === 'map')
      .map((node) => node.id)
      .join(',')
    const topology = topologyKey(graph)
    const initial = this.lastKey === null
    // A map arriving (or the first layout) is placed and pre-settled. Maps only leaving
    // is a reshape: nothing is re-laid, the others just re-settle gently.
    const previousMaps = new Set(this.lastMapIds === '' ? [] : this.lastMapIds.split(','))
    const arrived = graph.nodes.some((node) => node.kind === 'map' && !previousMaps.has(node.id))
    const firstLayout = initial || forceLayout || arrived || this.forceNextLayout
    this.forceNextLayout = false
    // Tickets or dependencies added/removed: re-settle. Only sizes changed (a ticket
    // closed or reopened): nudge, so the rest of the graph stays where it is.
    const reshaped = !firstLayout && topology !== this.lastTopology
    const resized = !firstLayout && !reshaped && key !== this.lastKey
    this.lastKey = key
    this.lastTopology = topology
    this.lastMapIds = mapIds

    this.reconcile(graph)
    this.updateDom(graph, pulses, new Set(entering))
    if (options.fromSync) {
      const until = performance.now() + OFFSCREEN_WATCH
      for (const id of entering) this.offscreenWatch.set(id, until)
    }
    this.draw()
    const motion = options.animate && !prefersReducedMotion()
    const completed = this.trackClosedMaps(graph)

    if (firstLayout) {
      // Pre-settle so the first paint is already close to its final shape,
      // then anchor any newly placed maps and let the tickets' tail run live.
      // Maps being placed are packed by size and held there while their tickets
      // settle; then packed again by the spread their tickets actually took.
      const fresh = [...this.simNodes.values()].filter(
        (node) => node.data.kind === 'map' && this.freshHubs.has(node.id),
      )
      this.packMaps(fresh)
      // Every hub holds still while tickets settle; they are let go afterwards.
      this.holdHubs()
      this.sim.alpha(1)
      for (let i = 0; i < 160; i++) this.sim.tick()
      if (fresh.length > 0) {
        this.measureDiscs()
        this.packMaps(fresh)
        // Let tickets relax after the move; short-reach repulsion so maps don't shove each other.
        this.chargeForce.distanceMax(CHARGE_REACH_SETTLE)
        this.sim.alpha(0.3)
        for (let i = 0; i < 80; i++) this.sim.tick()
        this.chargeForce.distanceMax(CHARGE_REACH)
      }
      this.releaseHubs()
      const until = performance.now() + GROW_MS
      for (const node of fresh) this.growing.set(node.id, until)
      // The aquarium's camera never moves by itself: only the very first layout is fitted.
      if (!this.profile.autoCamera && this.placed) {
        // arrivals are placed inside the view; the view stays put
      } else if (smoothFit && !initial) this.smoothFit()
      else this.fit()
    } else if (reshaped) {
      this.heat(HEAT_RESHAPE)
    } else if (resized) {
      this.heat(HEAT_RESHAPE / 3)
    }
    this.sim.restart()
    if (motion) {
      for (const id of completed) {
        this.fx.celebrate(id, CELEBRATE_DELAY, () => this.options?.celebrated?.(id))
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
    )
    if (ids.size === 0 || prefersReducedMotion()) {
      done()
      return
    }
    for (const id of ids) this.nodeEls.get(id)?.classList.add('wf-fading')
    // Edges share a <path> per look, so the fading map's edges move to paths of their own.
    const fadingPaths = new Map<SVGPathElement, SVGPathElement>()
    for (const edge of this.edgeEls) {
      if (!ids.has(edge.link.data.source) && !ids.has(edge.link.data.target)) continue
      let own = fadingPaths.get(edge.el)
      if (!own) {
        own = svgEl(
          this.edgesGroup ?? edge.el.parentElement!,
          'path',
          `${edge.el.getAttribute('class') ?? ''} wf-fading`,
        )
        fadingPaths.set(edge.el, own)
      }
      edge.el = own
    }
    // Its forces fade with its opacity, so when it finally leaves the simulation nothing
    // pops; the layout warms up gently while it goes. The entry is cleared by the render
    // that drops the map (see reconcile).
    this.fading.set(mapId, performance.now())
    this.heat(HEAT_RESHAPE, FADE_MS)
    window.setTimeout(done, FADE_MS)
  }

  /**
   * Lay the visible maps out again the way a cold load does: every map is packed
   * afresh and every node not pinned by the user is re-seeded around it.
   */
  respread(): void {
    if (!this.options || !this.shown) return
    // Finish a running playback first, so the layout is for the synced graph.
    const graph = this.playback?.to ?? this.shown
    this.stopPlayback()
    this.forgetLayout(graph)
    this.render(graph, new Map(), [], {
      smoothFit: this.options.animate && !prefersReducedMotion(),
      forceLayout: true,
    })
  }

  /** Drop every node's position (but not the user's pins) so the next layout starts afresh. */
  private forgetLayout(graph: GraphData): void {
    for (const node of graph.nodes) {
      if (node.kind !== 'map') continue
      this.measuredDiscs.delete(node.id)
    }
    this.simNodes = new Map([...this.simNodes].filter(([id]) => this.pinned.has(id)))
  }

  /**
   * Freeze each map's disc at the spread its tickets (dots and labels) actually
   * settled to. Taken once per layout, never live, so the disc can't feed back
   * into the spread. Maps still missing tickets (part-way through a playback)
   * keep the depth-based estimate.
   */
  private measureDiscs(): void {
    const members = new Map<string, SimNode[]>()
    for (const node of this.simNodes.values()) {
      if (node.data.mapId === null) continue
      let list = members.get(node.data.mapId)
      if (!list) members.set(node.data.mapId, (list = []))
      list.push(node)
    }
    for (const hub of this.simNodes.values()) {
      if (hub.data.kind !== 'map') continue
      const tickets = members.get(hub.id) ?? []
      const expected = (this.targetMaps.get(hub.id) ?? hub.data.map)?.tickets.length ?? 0
      if (tickets.length === 0 || tickets.length < expected) continue
      // Center the disc on the map's bounding box, not its hub: tickets often fan out to one side.
      // Its radius reaches most of the map's dot and label corners (see DISC_COVER).
      const hx = hub.x ?? 0
      const hy = hub.y ?? 0
      const corners: [number, number][] = []
      for (const node of [hub, ...tickets]) {
        const box = nodeBox(node)
        const x = (node.x ?? 0) - hx
        const y = (node.y ?? 0) - hy
        corners.push(
          [x + box.l, y + box.t],
          [x + box.r, y + box.t],
          [x + box.l, y + box.b],
          [x + box.r, y + box.b],
        )
      }
      const xs = corners.map(([x]) => x)
      const ys = corners.map(([, y]) => y)
      const dx = (Math.min(...xs) + Math.max(...xs)) / 2
      const dy = (Math.min(...ys) + Math.max(...ys)) / 2
      const reach = corners.map(([x, y]) => Math.hypot(x - dx, y - dy)).sort((a, b) => a - b)
      const r = reach[Math.floor(DISC_COVER * (reach.length - 1))]
      this.measuredDiscs.set(hub.id, { r, dx, dy })
    }
  }

  /** A map's disc: as measured at the last layout, else estimated from its dependency depth. */
  private discOf(hub: SimNode): { r: number; dx: number; dy: number } {
    const measured = this.measuredDiscs.get(hub.id)
    if (measured) return measured
    // Sized for the synced map, so a map filling in during a playback isn't crowded.
    const tickets = (this.targetMaps.get(hub.id) ?? hub.data.map)?.tickets ?? []
    const r =
      tickets.length === 0
        ? R_MAP + DISC_PAD
        : RING_BASE + Math.max(...tickets.map((t) => t.layer)) * RING_STEP + DISC_PAD
    return { r, dx: 0, dy: 0 }
  }

  /**
   * Place `hubs` by packing every map's disc (see map-packing.ts) around the maps
   * already there, and hold them there until the layout lets go. Each map moves
   * whole: its tickets shift with the hub, except ones the user pinned.
   */
  private packMaps(hubs: SimNode[]): void {
    if (hubs.length === 0) return
    const moving = new Set(hubs.map((hub) => hub.id))
    const fixed = [...this.simNodes.values()]
      .filter((node) => node.data.kind === 'map' && !moving.has(node.id))
      .map((hub) => {
        const disc = this.discOf(hub)
        return { x: (hub.x ?? 0) + disc.dx, y: (hub.y ?? 0) + disc.dy, r: disc.r }
      })
    // Packed to the shape of the view, so the maps fill a widescreen rather than a circle.
    const rect = this.viewSize()
    const aspect = rect && rect.width > 0 && rect.height > 0 ? rect.width / rect.height : undefined
    const spots = packCircles(
      fixed,
      hubs.map((hub) => ({ id: hub.id, r: this.discOf(hub).r })),
      MAP_GAP,
      aspect,
    )
    const shift = new Map<string, [number, number]>()
    for (const hub of hubs) {
      const spot = spots.get(hub.id)
      if (!spot) continue
      const disc = this.discOf(hub)
      const x = spot.x - disc.dx
      const y = spot.y - disc.dy
      shift.set(hub.id, [x - (hub.x ?? 0), y - (hub.y ?? 0)])
      hub.x = hub.fx = x
      hub.y = hub.fy = y
      hub.vx = hub.vy = 0
    }
    for (const node of this.simNodes.values()) {
      const delta = node.data.mapId !== null ? shift.get(node.data.mapId) : undefined
      if (!delta || this.pinned.has(node.id)) continue
      node.x = (node.x ?? 0) + delta[0]
      node.y = (node.y ?? 0) + delta[1]
      node.vx = node.vy = 0
    }
  }

  /** Record whether each map is closed; returns the maps whose issue closed since the last render. */
  private trackClosedMaps(graph: GraphData): string[] {
    const closed = new Map<string, boolean>()
    for (const node of graph.nodes) {
      if (node.map && node.kind === 'map') closed.set(node.id, node.closed)
    }
    const completed = newlyCompleted(this.mapClosed, closed)
    this.mapClosed = closed
    return completed
  }

  /** Fix every map hub where it is, so the tickets settle around still hubs. */
  private holdHubs(): void {
    for (const node of this.simNodes.values()) {
      if (node.data.kind !== 'map' || node.fx != null) continue
      node.fx = node.x ?? 0
      node.fy = node.y ?? 0
    }
  }

  /** Let every map hub go to the forces (a hub being dragged stays in the user's hand). */
  private releaseHubs(): void {
    for (const node of this.simNodes.values()) {
      if (node.data.kind !== 'map' || this.gesture?.node === node) continue
      node.fx = null
      node.fy = null
      node.vx = 0
      node.vy = 0
    }
  }

  destroy(): void {
    this.stopPlayback()
    this.tween = null
    this.stopWaves()
    this.fx.stop()
    if (this.frameId !== null) window.cancelAnimationFrame(this.frameId)
    this.frameId = null
    this.sim.stop()
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
  }

  zoomBy(factor: number): void {
    const rect = this.viewSize()
    if (!rect) return
    this.zoomAround(rect.width / 2, rect.height / 2, factor)
  }

  /** Scale and center so every node is visible. */
  fit(): void {
    const target = this.fitTarget()
    if (!target) return
    this.tween = null
    this.view = this.profile.autoCamera ? target.view : this.withRoom(target.view)
    this.placed = true
    this.userMoved = false
    this.applyView()
  }

  /** Zoom a fitted view out about the center of the screen, leaving swimming room. */
  private withRoom(view: { x: number; y: number; k: number }): { x: number; y: number; k: number } {
    const rect = this.viewSize()
    if (!rect) return view
    const k = clamp(view.k * AQUARIUM_ROOM, ZOOM_MIN, ZOOM_MAX)
    const f = k / view.k
    return {
      k,
      x: rect.width / 2 - (rect.width / 2 - view.x) * f,
      y: rect.height / 2 - (rect.height / 2 - view.y) * f,
    }
  }

  /**
   * The view that shows every node's dot and label. `live` is for the continuous
   * fit: a screen margin is kept round the graph, maps fading out no longer count, and
   * a newly placed map counts at most of its whole disc while its tickets spread out.
   * `overflow` says whether anything is at or past the view's edge right now.
   */
  private fitTarget(
    live = false,
  ): { view: { x: number; y: number; k: number }; overflow: boolean } | null {
    const svg = this.svg
    if (!svg || this.simNodes.size === 0) return null
    const { width, height } = this.viewSize() ?? { width: 0, height: 0 }
    if (width === 0 || height === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const node of this.simNodes.values()) {
      if (live && this.weightOf(node) < 1) continue
      const box = nodeBox(node)
      const x = node.x ?? 0
      const y = node.y ?? 0
      minX = Math.min(minX, x + box.l - FIT_PAD)
      maxX = Math.max(maxX, x + box.r + FIT_PAD)
      minY = Math.min(minY, y + box.t - FIT_PAD)
      maxY = Math.max(maxY, y + box.b + FIT_PAD)
    }
    if (live) {
      const now = performance.now()
      for (const [id, until] of this.growing) {
        const hub = this.simNodes.get(id)
        if (!hub || now > until) {
          this.growing.delete(id)
          continue
        }
        const reach = this.discOf(hub).r * GROW_REACH
        minX = Math.min(minX, (hub.x ?? 0) - reach)
        maxX = Math.max(maxX, (hub.x ?? 0) + reach)
        minY = Math.min(minY, (hub.y ?? 0) - reach)
        maxY = Math.max(maxY, (hub.y ?? 0) + reach)
      }
    }
    if (minX === Infinity) return null
    const margin = live ? LIVE_MARGIN : 0
    const k = clamp(
      Math.min((width - 2 * margin) / (maxX - minX), (height - 2 * margin) / (maxY - minY), 2),
      ZOOM_MIN,
      ZOOM_MAX,
    )
    const view = {
      k,
      x: width / 2 - ((minX + maxX) / 2) * k,
      y: height / 2 - ((minY + maxY) / 2) * k,
    }
    const edge = LIVE_MARGIN / 2
    const overflow =
      this.view.x + minX * this.view.k < edge ||
      this.view.y + minY * this.view.k < edge ||
      this.view.x + maxX * this.view.k > width - edge ||
      this.view.y + maxY * this.view.k > height - edge
    return { view, overflow }
  }

  /**
   * Keep the view fitted to the graph as it moves, until the user pans or zooms (Fit
   * resumes it). Zoom, in log space, and the graph-space point at the center ease
   * together so the view glides: fast when something is off the edge or the graph has
   * grown, slow when it has shrunk.
   */
  private stepAutoFit(dt: number): void {
    if (
      !this.profile.autoCamera ||
      !this.motion ||
      !this.placed ||
      this.userMoved ||
      this.tween ||
      this.gesture
    )
      return
    const rect = this.viewSize()
    const target = this.fitTarget(true)
    if (!rect || !target) return
    const cx = (rect.width / 2 - this.view.x) / this.view.k
    const cy = (rect.height / 2 - this.view.y) / this.view.k
    const tx = (rect.width / 2 - target.view.x) / target.view.k
    const ty = (rect.height / 2 - target.view.y) / target.view.k
    const tau = target.overflow || target.view.k < this.view.k ? AUTOFIT_TAU_OUT : AUTOFIT_TAU_IN
    const a = 1 - Math.exp(-dt / tau)
    const k = Math.exp(
      Math.log(this.view.k) + (Math.log(target.view.k) - Math.log(this.view.k)) * a,
    )
    const x = cx + (tx - cx) * a
    const y = cy + (ty - cy) * a
    this.view = { k, x: rect.width / 2 - x * k, y: rect.height / 2 - y * k }
    this.applyView()
  }

  /** Ease into the fit (instant without animation); the target follows nodes still settling. */
  private smoothFit(): void {
    if (!this.options?.animate || prefersReducedMotion()) {
      this.fit()
      return
    }
    this.tween = { from: { ...this.view }, start: performance.now() }
    this.placed = true
    this.userMoved = false
    this.requestFrame()
  }

  private stepTween(ms: number): void {
    const tween = this.tween
    const fitted = this.fitTarget()?.view
    const target = fitted && !this.profile.autoCamera ? this.withRoom(fitted) : fitted
    const rect = this.viewSize()
    if (!tween || !target || !rect) {
      this.tween = null
      return
    }
    const p = Math.min(1, Math.max(0, (ms - tween.start) / FIT_TWEEN))
    const e = 1 - Math.pow(1 - p, 3)
    // Ease the world point at the center and the zoom (geometrically), not the raw translate.
    const cx = (v: { x: number; y: number; k: number }): number => (rect.width / 2 - v.x) / v.k
    const cy = (v: { x: number; y: number; k: number }): number => (rect.height / 2 - v.y) / v.k
    const k = tween.from.k * Math.pow(target.k / tween.from.k, e)
    const x = cx(tween.from) + (cx(target) - cx(tween.from)) * e
    const y = cy(tween.from) + (cy(target) - cy(tween.from)) * e
    this.view = { k, x: rect.width / 2 - x * k, y: rect.height / 2 - y * k }
    if (p >= 1) this.tween = null
  }

  /** Re-fit when a node created by a sync has strayed outside the view. */
  private checkOffscreen(): void {
    if (!this.profile.autoCamera || this.offscreenWatch.size === 0 || this.tween || this.gesture)
      return
    const rect = this.viewSize()
    if (!rect || rect.width === 0) return
    const now = performance.now()
    const { x, y, k } = this.view
    for (const [id, until] of this.offscreenWatch) {
      const node = this.simNodes.get(id)
      if (!node || now > until) {
        this.offscreenWatch.delete(id)
        continue
      }
      const box = nodeBox(node)
      const nx = node.x ?? 0
      const ny = node.y ?? 0
      const outside =
        x + (nx + box.l) * k < -1 ||
        y + (ny + box.t) * k < -1 ||
        x + (nx + box.r) * k > rect.width + 1 ||
        y + (ny + box.b) * k > rect.height + 1
      if (outside) {
        this.smoothFit()
        return
      }
    }
  }

  // ── layout state ─────────────────────────────────────────────────────────

  private reconcile(graph: GraphData): void {
    const previous = this.simNodes
    const next = new Map<string, SimNode>()
    const parentOf = new Map<string, string>()
    for (const link of graph.links)
      if (!parentOf.has(link.target)) parentOf.set(link.target, link.source)

    const mapNodes = graph.nodes.filter((node) => node.kind === 'map')
    const singleMap = mapNodes.length === 1
    const fresh = new Set<string>()
    const spread = 150 * Math.sqrt(mapNodes.length)

    // Maps first so their tickets can be seeded around them.
    const ordered = [...mapNodes, ...graph.nodes.filter((node) => node.kind !== 'map')]
    ordered.forEach((data) => {
      let node = previous.get(data.id)
      if (!node) {
        if (data.kind === 'map') fresh.add(data.id)
        node = { id: data.id, data, r: 0 }
        const anchor = next.get(parentOf.get(data.id) ?? '') ?? next.get(data.mapId ?? '')
        if (data.kind === 'map') {
          const index = mapNodes.indexOf(data)
          const angle = (index / mapNodes.length) * Math.PI * 2
          node.x = singleMap ? 0 : Math.cos(angle) * spread
          node.y = singleMap ? 0 : Math.sin(angle) * spread
        } else if (anchor) {
          node.x = (anchor.x ?? 0) + jitter(40)
          node.y = (anchor.y ?? 0) + jitter(40)
        } else {
          node.x = jitter(spread + 200)
          node.y = jitter(spread + 200)
        }
      }
      node.data = data
      node.r =
        data.kind === 'map'
          ? R_MAP
          : data.ticket && isDead(data.ticket, this.options?.deathCutoff)
            ? R_DEAD
            : data.closed && !this.options?.vividCompleted
              ? R_CLOSED
              : R_OPEN
      if (data.kind === 'map') {
        // Hubs are free; only one being dragged right now is held.
        if (this.gesture?.node !== node) {
          node.fx = null
          node.fy = null
        }
      } else if (this.pinned.has(data.id)) {
        node.fx = node.fx ?? node.x
        node.fy = node.fy ?? node.y
      } else {
        node.fx = null
        node.fy = null
      }
      next.set(data.id, node)
    })
    for (const id of this.pinned) if (!next.has(id)) this.pinned.delete(id)
    for (const id of [...this.fading.keys()]) if (!next.has(id)) this.fading.delete(id)
    for (const id of [...this.growing.keys()]) if (!next.has(id)) this.growing.delete(id)
    this.freshHubs = fresh
    this.simNodes = next

    this.links = graph.links.map((data) => ({ data, source: data.source, target: data.target }))
    const hold = (node: SimNode): number =>
      node.data.kind !== 'map' && node.data.mapId === null ? 0.03 : 0
    this.sim
      .nodes([...next.values()])
      .force(
        'link',
        forceLink<SimNode, SimLink>(this.links)
          .id((node) => node.id)
          .distance((link) => (link.data.kind === 'root' ? 70 : 60)),
      )
      .force(
        'radial',
        radialLayers(() => this.simNodes),
      )
      .force('charge', this.chargeForce)
      .force(
        'cohesion',
        sameMapRelief<SimNode>({
          mapOf: (node) => (node.data.kind === 'map' ? node.id : node.data.mapId),
          charge: this.chargeStrength,
          relief: () => this.profile.sameMapRelief,
          reach: () => this.chargeForce.distanceMax(),
        }),
      )
      .force(
        'collide',
        boxCollide((node) => this.weightOf(node)),
      )
      // Hubs only: tickets feel no gravity. Their repulsion is what keeps maps apart.
      .force(
        'gravity',
        mapGravity(
          () => this.gravityMaps(),
          () => this.viewCentre(),
          () => this.profile.gravityScale,
          () => this.profile.pairGravityScale,
        ),
      )
      .force(
        'edges',
        edgeRepulsion(
          () => this.hubs(),
          () => this.edgeFrame(),
        ),
      )
      // Orphans are held loosely near the origin; tickets have no gravity.
      .force('x', forceX<SimNode>(0).strength(hold))
      .force('y', forceY<SimNode>(0).strength(hold))
  }

  // ── gravity and heat ─────────────────────────────────────────────────────

  /**
   * How much of its force a node still exerts: 1, except for a map fading out, where it
   * follows the CSS fade's opacity (ease-in), so forces go as the picture does.
   */
  private weightOf(node: SimNode): number {
    const began = this.fading.get(node.data.kind === 'map' ? node.id : (node.data.mapId ?? ''))
    if (began === undefined) return 1
    const t = Math.min(1, (performance.now() - began) / FADE_MS)
    return 1 - t * t
  }

  private hubs(): SimNode[] {
    return [...this.simNodes.values()].filter((node) => node.data.kind === 'map')
  }

  /** Each map's hub and weight (its node count, times how much of it is still here). */
  private gravityMaps(): { hub: SimNode; mass: number }[] {
    const maps = new Map<string, { hub: SimNode; mass: number }>()
    for (const node of this.simNodes.values()) {
      if (node.data.kind === 'map') maps.set(node.id, { hub: node, mass: 1 })
    }
    for (const node of this.simNodes.values()) {
      const map = node.data.mapId === null ? undefined : maps.get(node.data.mapId)
      if (map) map.mass++
    }
    for (const map of maps.values()) map.mass *= this.weightOf(map.hub)
    return [...maps.values()]
  }

  /**
   * The view's size, from the ResizeObserver rather than getBoundingClientRect: the forces
   * and the frame loop ask many times per frame, and a rect read after the previous tick's
   * transform writes forces a synchronous layout of the whole SVG each time.
   */
  private viewSize(): { width: number; height: number } | undefined {
    if (!this.svg) return undefined
    if (this.lastSize.width > 0 && this.lastSize.height > 0) return this.lastSize
    const rect = this.svg.getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  }

  /** The middle of the view in graph coordinates, and the view's shape (width / height). */
  private viewCentre(): { x: number; y: number; aspect: number } {
    const rect = this.viewSize()
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0, aspect: 1 }
    return {
      x: (rect.width / 2 - this.view.x) / this.view.k,
      y: (rect.height / 2 - this.view.y) / this.view.k,
      aspect: rect.width / rect.height,
    }
  }

  /** The visible area in graph coordinates. */
  private edgeFrame(): { l: number; t: number; r: number; b: number; k: number } | null {
    const rect = this.viewSize()
    if (!rect || rect.width === 0 || rect.height === 0) return null
    const { x, y, k } = this.view
    return { l: -x / k, t: -y / k, r: (rect.width - x) / k, b: (rect.height - y) / k, k }
  }

  /** The alpha the simulation settles at: the simmer floor, or nothing with animation off. */
  private baseTarget(): number {
    return this.motion ? SIMMER * this.heatScale() : 0
  }

  private heatScale(): number {
    return this.profile.autoCamera ? CLASSIC_HEAT_SCALE : 1
  }

  private draggingNode(): boolean {
    return !!(this.gesture?.moved && this.gesture.node)
  }

  /**
   * Reheat gently. Setting alpha straight to 0.3 makes every force 15× stronger in one
   * tick; instead the alpha target eases up to `peak` over `up` ms and back down over
   * HEAT_DOWN, so the layout warms and cools smoothly.
   */
  private heat(peak: number, up = HEAT_UP): void {
    // Start from wherever the alpha target is now, so a reheat during a reheat doesn't dip.
    this.pulse = {
      t0: performance.now(),
      up,
      down: HEAT_DOWN,
      peak: peak * this.heatScale(),
      from: this.sim.alphaTarget(),
    }
    this.sim.restart()
  }

  private stepHeat(now: number): void {
    const pulse = this.pulse
    if (!pulse || this.draggingNode()) return
    const smooth = (x: number): number => x * x * (3 - 2 * x)
    const t = now - pulse.t0
    const base = this.baseTarget()
    this.sim.alphaTarget(
      t < pulse.up
        ? pulse.from + (pulse.peak - pulse.from) * smooth(t / pulse.up)
        : base + (pulse.peak - base) * (1 - smooth(Math.min(1, (t - pulse.up) / pulse.down))),
    )
    if (t > pulse.up + pulse.down) {
      this.sim.alphaTarget(base)
      this.pulse = null
    }
  }

  /** One step of the live simulation: extra ticks, the heat envelope, the view's fit, then draw. */
  private onTick(): void {
    const now = performance.now()
    const dt = this.lastTickAt === 0 ? 16 : Math.min(100, now - this.lastTickAt)
    this.lastTickAt = now
    this.stepHeat(now)
    if (this.fading.size > 0) this.chargeForce.strength(this.chargeStrength)
    let perFrame = 1
    if (this.motion) {
      const cap = Math.min(
        TICKS_PER_FRAME,
        Math.max(1, Math.floor(TICK_BUDGET / Math.max(1, this.simNodes.size))),
      )
      if (this.profile.autoCamera) {
        this.tickDebt += cap * CLASSIC_TICK_SCALE
        perFrame = Math.max(1, Math.floor(this.tickDebt))
        this.tickDebt = Math.max(0, this.tickDebt - perFrame)
      } else perFrame = cap
    }
    for (let i = 1; i < perFrame; i++) this.sim.tick()
    this.stepAutoFit(dt)
    this.confine()
    this.draw()
  }

  // ── DOM ──────────────────────────────────────────────────────────────────

  /** A fresh, empty canvas in `host`. */
  private buildScaffold(host: HTMLElement): void {
    this.resizeObserver?.disconnect()
    this.fx.stop()
    this.host = host
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.classList.add('wf-graph-svg')
    host.appendChild(svg)
    this.svg = svg
    appendBloomDefs(svg)
    const viewport = svgEl(svg, 'g', 'wf-graph-viewport')
    this.viewport = viewport
    this.edgesGroup = svgEl(viewport, 'g', 'wf-graph-edges')
    this.nodesGroup = svgEl(viewport, 'g', 'wf-graph-nodes')
    this.foodView = new FoodView(svgEl(viewport, 'g', 'wf-graph-food'), this.food)
    this.fxGroup = svgEl(viewport, 'g', 'wf-graph-fx')
    this.nodeEls = new Map()
    this.nodeSigs = new Map()

    this.registerGestures(svg)
    this.applyView()
    // A new observer always reports once; only an actual size change re-fits.
    this.resizeObserver = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect
      if (!box) return
      const sameSize = box.width === this.lastSize.width && box.height === this.lastSize.height
      this.lastSize = { width: box.width, height: box.height }
      if (sameSize && this.placed) return
      if (!this.placed || (this.profile.autoCamera && !this.userMoved)) this.fit()
    })
    this.resizeObserver.observe(host)
  }

  /** Bring the canvas in line with `graph`, replacing only nodes whose markup changed. */
  private updateDom(graph: GraphData, pulses: Map<string, Pulse>, entering: Set<string>): void {
    const edges = this.edgesGroup
    const nodes = this.nodesGroup
    if (!edges || !nodes) return
    const byId = this.simNodes

    // Edges carry no animation state: rebuild them outright.
    const oldLinks = new Set(this.edgeEls.map(({ link }) => link.data.id))
    const hadEdges = this.edgeEls.length > 0 || this.nodeEls.size > 0
    edges.replaceChildren()
    // One <path> per look (and one for the edges that are new this render, which animate in
    // together): thousands of <line> elements made the browser the slowest part of a frame.
    const groups = new Map<string, SVGPathElement>()
    this.edgeEls = this.links.map((link) => {
      const cls =
        edgeClass(link.data, byId) +
        (hadEdges && !oldLinks.has(link.data.id) ? ' wf-gedge-enter' : '')
      let el = groups.get(cls)
      if (!el) {
        el = svgEl(edges, 'path', cls)
        groups.set(cls, el)
      }
      return { link, el }
    })

    const nextEls = new Map<string, SVGGElement>()
    const nextSigs = new Map<string, string>()
    // Draw maps last so hubs sit on top of their spokes.
    const order = [...graph.nodes].sort(
      (a, b) =>
        Number(a.kind === 'map') - Number(b.kind === 'map') || Number(b.closed) - Number(a.closed),
    )
    for (const data of order) {
      const node = byId.get(data.id)
      if (!node) continue
      const fresh = this.buildNode(node)
      const sig = fresh.outerHTML
      const existing = this.nodeEls.get(data.id)
      let el: SVGGElement
      if (existing && this.nodeSigs.get(data.id) === sig) {
        el = existing
      } else {
        if (existing) existing.replaceWith(fresh)
        else if (data.kind === 'map') nodes.appendChild(fresh)
        else nodes.insertBefore(fresh, nodes.querySelector(':scope > .wf-gnode-map'))
        this.attachNodeHandlers(fresh, node)
        el = fresh
      }
      el.classList.toggle('wf-gnode-pinned', this.pinned.has(data.id))
      if (entering.has(data.id)) el.classList.add('wf-gnode-enter')
      const pulse = pulses.get(data.id)
      if (pulse) this.addPulse(el, node, pulse)
      nextEls.set(data.id, el)
      nextSigs.set(data.id, sig)
    }
    for (const [id, el] of this.nodeEls) if (!nextEls.has(id)) el.remove()
    this.nodeEls = nextEls
    this.nodeSigs = nextSigs
    this.options?.hoverCards.clearIfDetached()
  }

  /** Restart a node's pulse ring. */
  private addPulse(el: SVGGElement, node: SimNode, kind: Pulse): void {
    el.querySelector(':scope > .wf-gnode-pulse')?.remove()
    const pulse = document.createElementNS(SVG_NS, 'circle')
    pulse.setAttribute(
      'class',
      kind === 'claimed' ? 'wf-gnode-pulse wf-gnode-pulse-claimed' : 'wf-gnode-pulse',
    )
    pulse.setAttribute('r', String(node.r + 2))
    el.insertBefore(pulse, el.querySelector(':scope > .wf-gnode-dot'))
  }

  /**
   * A node's markup, without event handlers, pin state or pulse: those are applied
   * separately so the markup alone says whether an existing element is still current.
   */
  private buildNode(node: SimNode): SVGGElement {
    const options = this.options!
    const data = node.data
    const ticket = data.ticket
    const classes = ['wf-gnode', `wf-t-${ticket ? ticket.type : 'map'}`]
    if (data.kind === 'map') classes.push('wf-gnode-map')
    if (data.closed) classes.push('wf-gnode-closed')
    if (ticket?.frontier) classes.push('wf-gnode-frontier')
    if (!data.closed || options.vividCompleted) classes.push('wf-gnode-open')
    if (data.closed && options.vividCompleted) classes.push('wf-gnode-vivid')
    if (ticket && isDead(ticket, options.deathCutoff)) classes.push('wf-gnode-dead')
    if (ticket && !data.closed && (ticket.openBlockers.length > 0 || ticket.unverified)) {
      classes.push('wf-gnode-blocked')
    }

    const g = document.createElementNS(SVG_NS, 'g')
    g.setAttribute('class', classes.join(' '))
    g.dataset.id = data.id
    g.setAttribute('tabindex', '0')
    g.setAttribute('role', 'button')
    const issue = ticket ? ticket.issue : data.map?.issue
    g.setAttribute('aria-label', `#${data.number} ${issue?.title ?? ''}`)

    if (data.kind === 'map' && data.map) {
      const ringR = node.r + 5
      svgEl(g, 'circle', 'wf-gnode-track').setAttribute('r', String(ringR))
      const progress = svgEl(g, 'circle', 'wf-gnode-progress')
      progress.setAttribute('r', String(ringR))
      const circumference = 2 * Math.PI * ringR
      const pct = data.map.total ? data.map.resolved / data.map.total : 0
      progress.setAttribute('stroke-dasharray', `${circumference * pct} ${circumference}`)
      progress.setAttribute('transform', 'rotate(-90)')
    }
    if (ticket?.frontier || data.kind === 'ticket') {
      svgEl(g, 'circle', 'wf-gnode-halo').setAttribute('r', String(node.r + 3))
    }
    svgEl(g, 'circle', 'wf-gnode-dot').setAttribute('r', String(node.r))
    if (ticket && !data.closed && ticket.issue.assignees.length > 0) {
      const size = node.r * 1.3
      const icon = svgEl(g, 'svg', 'wf-gnode-claimed')
      icon.setAttribute('viewBox', '0 0 24 24')
      icon.setAttribute('x', String(-size / 2))
      icon.setAttribute('y', String(-size / 2))
      icon.setAttribute('width', String(size))
      icon.setAttribute('height', String(size))
      svgEl(icon, 'path', 'wf-gnode-claimed-path').setAttribute('d', MDI_ACCOUNT)
    }

    const label = svgEl(g, 'text', 'wf-gnode-label')
    if (data.kind === 'map') {
      label.textContent = `#${data.number}`
      label.setAttribute('text-anchor', 'middle')
      label.setAttribute('y', String(node.r + 22))
    } else {
      label.textContent = `#${data.number}`
      label.setAttribute('x', String(node.r + 4))
      label.setAttribute('dy', '0.35em')
    }

    return g
  }

  private attachNodeHandlers(g: SVGGElement, node: SimNode): void {
    const options = this.options!
    // Live lookup: a kept element must show the latest data, not what it was built with.
    options.hoverCards.attachLive(
      g,
      () => ({ ticket: node.data.ticket ?? null, map: node.data.map ?? null }),
      HOVER_CTA,
    )
    g.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      this.activate(node)
    })
    g.addEventListener('contextmenu', (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      options.hoverCards.clear()
      this.showMenu(event, node)
    })
  }

  /** Visual-only "liquid" offset: slow travelling waves; the simulation never sees it. */
  private wobble(node: SimNode): [number, number] {
    if (!this.waving) return [0, 0]
    const x = node.x ?? 0
    const y = node.y ?? 0
    const t = this.waveTime
    const a = x * 0.011 + y * 0.007 - t * 0.9
    const b = y * 0.013 - x * 0.006 - t * 0.65
    return [
      WAVE_AMP * (Math.sin(a) + 0.5 * Math.sin(b + 1.7)),
      WAVE_AMP * (Math.cos(b) + 0.5 * Math.cos(a + 0.9)),
    ]
  }

  private startWaves(): void {
    this.waving = true
    this.svg?.classList.add('is-waving')
    this.requestFrame()
  }

  private stopWaves(): void {
    this.waving = false
    this.svg?.classList.remove('is-waving')
  }

  private requestFrame(): void {
    if (this.frameId === null) this.frameId = window.requestAnimationFrame((ms) => this.onFrame(ms))
  }

  private onFrame(ms: number): void {
    this.frameId = null
    if (this.waving) this.waveTime = ms / 1000
    const celebrating = this.fx.animating
    if (celebrating) this.fx.frame(ms)
    const tweening = this.tween !== null
    if (tweening) this.stepTween(ms)
    this.draw()
    // Shake rides on the viewport; also re-apply once after it ends to settle it.
    if (celebrating || this.fx.animating || tweening) this.applyView()
    if (this.waving || this.fx.animating || this.tween) this.requestFrame()
  }

  /** What each node element's transform was last set to: unchanged nodes cost no DOM write. */
  private drawnTransform = new WeakMap<Element, string>()

  private draw(): void {
    for (const [id, el] of this.nodeEls) {
      const node = this.simNodes.get(id)
      if (!node) continue
      const [ox, oy] = this.wobble(node)
      const scale = this.fx.scale(id)
      const value = `translate(${round((node.x ?? 0) + ox)},${round((node.y ?? 0) + oy)})${scale !== 1 ? ` scale(${scale.toFixed(3)})` : ''}`
      if (this.drawnTransform.get(el) === value) continue
      this.drawnTransform.set(el, value)
      el.setAttribute('transform', value)
    }
    const paths = new Map<SVGPathElement, string>()
    for (const { link, el } of this.edgeEls) {
      const source = link.source as SimNode
      const target = link.target as SimNode
      if (typeof source !== 'object' || typeof target !== 'object') continue
      const [sx, sy] = this.wobble(source)
      const [tx, ty] = this.wobble(target)
      paths.set(
        el,
        `${paths.get(el) ?? ''}M${round((source.x ?? 0) + sx)} ${round((source.y ?? 0) + sy)}L${round((target.x ?? 0) + tx)} ${round((target.y ?? 0) + ty)}`,
      )
    }
    for (const [el, d] of paths) el.setAttribute('d', d)
    this.checkOffscreen()
    this.drawFood()
  }

  private readonly wallUnstick = new WallUnstick()

  /** The aquarium's walls: the edges of the view hold every node inside (see aquarium-tank.ts). */
  private confine(): void {
    if (this.profile.autoCamera || !this.placed || this.tween) return
    const frame = this.edgeFrame()
    if (!frame) return
    const fishOf = (node: SimNode): string =>
      node.data.kind === 'map' ? node.id : (node.data.mapId ?? node.id)
    // Curve fish away from the walls before they arrive; the clamp is only the backstop.
    steerFromWalls(this.simNodes.values(), frame, nodeBox, fishOf)
    confineToFrame(this.simNodes.values(), frame, nodeBox)
    // A fish that still ends up stuck on a wall is sent straight away from it after a couple of seconds.
    this.wallUnstick.step(this.simNodes.values(), frame, nodeBox, fishOf, performance.now())
  }

  /** Redraw the food, at most once per ~frame: draw() runs after every simulation tick. */
  private drawFood(): void {
    const now = performance.now()
    if (!this.foodView || now - this.foodDrawnAt < 8) return
    this.foodDrawnAt = now
    this.foodView.render(now)
  }

  /** A click on empty water: drop food there, about half a pellet per map on screen. */
  private feed(event: PointerEvent): void {
    const rect = this.svg?.getBoundingClientRect()
    const frame = this.edgeFrame()
    if (!this.profile.food || !this.motion || !rect || !frame) return
    const { x, y, k } = this.view
    let maps = 0
    for (const node of this.simNodes.values()) {
      const nx = node.x ?? 0
      const ny = node.y ?? 0
      if (
        node.data.kind === 'map' &&
        nx >= frame.l &&
        nx <= frame.r &&
        ny >= frame.t &&
        ny <= frame.b
      )
        maps++
    }
    this.food.drop((event.clientX - rect.left - x) / k, (event.clientY - rect.top - y) / k, maps, k)
    this.sim.alpha(Math.max(this.sim.alpha(), 0.3)).restart()
  }

  private applyView(): void {
    const [sx, sy] = this.fx.shake()
    this.viewport?.setAttribute(
      'transform',
      `translate(${round(this.view.x + sx)},${round(this.view.y + sy)}) scale(${this.view.k})`,
    )
  }

  private zoomAround(px: number, py: number, factor: number): void {
    const k = clamp(this.view.k * factor, ZOOM_MIN, ZOOM_MAX)
    const ratio = k / this.view.k
    this.view = { k, x: px - (px - this.view.x) * ratio, y: py - (py - this.view.y) * ratio }
    this.placed = true
    this.userMoved = true
    this.applyView()
  }

  // ── interaction ──────────────────────────────────────────────────────────

  private registerGestures(svg: SVGSVGElement): void {
    svg.addEventListener(
      'wheel',
      (event: WheelEvent) => {
        event.preventDefault()
        event.stopPropagation()
        this.tween = null
        const rect = svg.getBoundingClientRect()
        // Trackpad pinch arrives as ctrl+wheel with small deltas.
        const speed = event.ctrlKey ? 0.01 : 0.0015
        this.zoomAround(
          event.clientX - rect.left,
          event.clientY - rect.top,
          Math.exp(-event.deltaY * speed),
        )
      },
      { passive: false },
    )

    svg.addEventListener('pointerdown', (event: PointerEvent) => {
      if (event.button !== 0) return
      const nodeEl = (event.target as Element).closest<SVGGElement>('.wf-gnode')
      const node = nodeEl ? (this.simNodes.get(nodeEl.dataset.id ?? '') ?? null) : null
      this.tween = null
      this.gesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        node,
        origin: { x: this.view.x, y: this.view.y },
      }
      svg.setPointerCapture(event.pointerId)
    })

    svg.addEventListener('pointermove', (event: PointerEvent) => {
      const gesture = this.gesture
      if (!gesture || gesture.pointerId !== event.pointerId) return
      const dx = event.clientX - gesture.startX
      const dy = event.clientY - gesture.startY
      if (!gesture.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        gesture.moved = true
        this.options?.hoverCards.clear()
        svg.classList.add('is-dragging')
        if (gesture.node) this.sim.alphaTarget(0.25).restart()
      }
      if (gesture.node) {
        const rect = svg.getBoundingClientRect()
        gesture.node.fx = (event.clientX - rect.left - this.view.x) / this.view.k
        gesture.node.fy = (event.clientY - rect.top - this.view.y) / this.view.k
      } else {
        this.view = { ...this.view, x: gesture.origin.x + dx, y: gesture.origin.y + dy }
        this.placed = true
        this.userMoved = true
        this.applyView()
      }
    })

    const end = (event: PointerEvent, cancelled: boolean): void => {
      const gesture = this.gesture
      if (!gesture || gesture.pointerId !== event.pointerId) return
      this.gesture = null
      svg.classList.remove('is-dragging')
      if (gesture.node && gesture.moved) {
        const node = gesture.node
        if (node.data.kind === 'map') {
          // A hub is forced where the user put it, then let go: gravity, the edges and
          // repulsion take over from there.
          node.fx = null
          node.fy = null
          node.vx = 0
          node.vy = 0
        } else {
          this.pinned.add(node.id)
          this.nodeEls.get(node.id)?.classList.add('wf-gnode-pinned')
        }
        this.sim.alphaTarget(this.baseTarget())
      } else if (gesture.node && !cancelled) {
        this.activate(gesture.node)
      } else if (!gesture.node && !gesture.moved && !cancelled) {
        this.feed(event)
      }
    }
    svg.addEventListener('pointerup', (event: PointerEvent) => end(event, false))
    svg.addEventListener('pointercancel', (event: PointerEvent) => end(event, true))
  }

  private activate(node: SimNode): void {
    const options = this.options
    if (!options) return
    options.hoverCards.clear()
    const { ticket, map } = node.data
    if (map) options.onOpenTicket(ticket ?? null, map)
  }

  private showMenu(event: MouseEvent, node: SimNode): void {
    const options = this.options
    if (!options) return
    const { ticket, map } = node.data
    const issue = ticket ? ticket.issue : map?.issue
    if (!issue) return

    const items: NodeMenuItem[] = [
      {
        label: `Copy ${commandName(ticket?.type ?? null)} command`,
        icon: 'content-copy',
        action: () => options.onCopy(ticket ?? null, issue),
      },
      {
        label: 'Open on GitHub',
        icon: 'open-in-new',
        action: () => options.onOpenUrl(ticket ?? null, issue),
      },
    ]
    if (map && node.data.kind === 'map' && map.issue.state === 'closed' && options.animate) {
      items.push({
        label: 'Celebrate again',
        icon: 'party-popper',
        action: () => {
          if (!prefersReducedMotion()) this.fx.celebrate(node.id)
        },
      })
    }
    if (this.pinned.size > 0) items.push('separator')
    if (this.pinned.has(node.id)) {
      items.push({ label: 'Unpin', icon: 'pin-off-outline', action: () => this.unpin([node.id]) })
    }
    if (this.pinned.size > 0) {
      items.push({
        label: 'Unpin all',
        icon: 'pin-off-outline',
        action: () => this.unpin([...this.pinned]),
      })
    }
    options.onNodeMenu(event, items)
  }

  /** Release dragged tickets. */
  private unpin(ids: string[]): void {
    for (const id of ids) {
      this.pinned.delete(id)
      this.nodeEls.get(id)?.classList.remove('wf-gnode-pinned')
      const node = this.simNodes.get(id)
      if (!node || node.data.kind === 'map') continue
      node.fx = null
      node.fy = null
    }
    this.heat(HEAT_RESHAPE)
  }
}

function edgeClass(link: GraphLink, nodes: Map<string, SimNode>): string {
  const source = nodes.get(link.source)?.data
  const target = nodes.get(link.target)?.data
  const classes = ['wf-gedge']
  if (link.kind === 'root') {
    classes.push('wf-gedge-root')
  } else if (source && !source.closed) {
    classes.push('wf-gedge-blocking')
  }
  if (target?.ticket?.frontier) classes.push('wf-gedge-frontier')
  else if (source?.closed && target?.closed) classes.push('wf-gedge-closed')
  else classes.push('wf-gedge-open')
  return classes.join(' ')
}

/** Ticket types and food colors that get a soft bloom: one radial gradient each. */
const BLOOM_TYPES = [
  'grilling',
  'research',
  'prototype',
  'task',
  'spec',
  'impl',
  'food0',
  'food1',
  'food2',
  'food3',
  'dead',
] as const
/** Bloom falloff from the center outwards: [offset %, opacity]. Colors come from the CSS (.wf-bloom-*). */
const BLOOM_STOPS: [number, number][] = [
  [0, 0.75],
  [35, 0.32],
  [70, 0.09],
  [100, 0],
]

/** The glow is a gradient fill, not a CSS filter: filters on moving nodes repaint every frame. */
function appendBloomDefs(svg: SVGSVGElement): void {
  const defs = svgEl(svg, 'defs', 'wf-bloom-defs')
  for (const type of BLOOM_TYPES) {
    const gradient = svgEl(defs, 'radialGradient', `wf-bloom-${type}`)
    gradient.setAttribute('id', `wf-bloom-${type}`)
    for (const [offset, opacity] of BLOOM_STOPS) {
      const stop = document.createElementNS(SVG_NS, 'stop')
      stop.setAttribute('offset', `${offset}%`)
      stop.setAttribute('stop-opacity', String(opacity))
      gradient.appendChild(stop)
    }
  }
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  parent: Element,
  tag: K,
  cls: string,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  el.setAttribute('class', cls)
  parent.appendChild(el)
  return el
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function jitter(spread: number): number {
  return (Math.random() - 0.5) * spread
}

function round(value: number | undefined): number {
  return Math.round((value ?? 0) * 10) / 10
}
