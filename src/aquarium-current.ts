/**
 * The Code Aquarium's water: a slowly changing current that carries whole maps along, with
 * maps that now and then swim. A d3 force, no Obsidian imports, unit-testable in plain Node.
 *
 * What it does, per tick, to every node of every free map:
 *  - Current: a flow field (meandering streams, wandering gyres, or "water", rotating between
 *    them with an occasional pause) pushes map hubs along it. Tail nodes (a map's tickets) feel
 *    it flipped 180°, so the tail trails behind its hub. "Balance" boosts the hub by the tail's
 *    total reversed push, otherwise the many tickets outvote the one hub and the whole map
 *    drifts upstream.
 *  - Swims: at random intervals a map swims for a few seconds, eased in and out, along the
 *    current give or take up to 45° either side. Its hub beats side to side (the wiggle), and
 *    its tail is drawn toward the spot directly behind the hub so it streams out behind.
 *
 * All pushes go straight into node velocity (not scaled by alpha), so they hold at any layout
 * temperature. Timing uses a wall clock, not ticks (the canvas runs several ticks a frame).
 */

export interface AquariumNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export interface AquariumSettings {
  /** Current strength (acceleration per unit of field = strength × ACC, px/tick²). */
  strength: number;
  /** Seconds for the field to change substantially. */
  period: number;
  /** Maps swim from time to time. */
  swims: boolean;
  /** Mean swim length, seconds. */
  swimDur: number;
  /** Swims per minute, per map. */
  swimFreq: number;
  /** Swim push, in the same units as strength. */
  swimStr: number;
  /** How hard a swimming map's tail is drawn behind its hub, % of the swim push. */
  swimTrail: number;
  /** Side-to-side beat of a swimming hub, in the same units as strength. */
  wiggle: number;
  /** How hard the current pushes tail nodes (flipped), % of what hubs feel. */
  tailPct: number;
  /** Boost hubs by the tail's reversed push so maps are still carried downstream. */
  balance: boolean;
  /** Seconds each current lasts before the next one fades in (varied ±50%); pauses last 3-10s. */
  rotate: number;
}

/** The settings the aquarium ships with (the ones settled on while prototyping). */
export const DEFAULT_AQUARIUM: AquariumSettings = {
  strength: 10,
  period: 120,
  swims: true,
  swimDur: 10,
  swimFreq: 30,
  swimStr: 125,
  swimTrail: 150,
  wiggle: 30,
  tailPct: 100,
  balance: true,
  rotate: 30,
};

/** Velocity added per tick per unit of field per unit of strength. */
const ACC = 0.004;
/** Tail-beat rate of a swimming map, Hz. */
const WIGGLE_HZ = 1.6;
/** A swim heads at most this far off the current, either side. */
const MAX_SWIM_OFFSET = Math.PI / 4;

type Field = (x: number, y: number, t: number) => [number, number];

interface Wave {
  kx: number;
  ky: number;
  w: number;
  phi: number;
}

/**
 * Stream function psi = mean of sin(k·x + w·t + phi). The flow (dpsi/dy, -dpsi/dx) is
 * divergence-free, so it meanders without piling nodes up.
 */
function makeWaves(rand: () => number, n: number, wavelength: [number, number]): Wave[] {
  return Array.from({ length: n }, () => {
    const k = (2 * Math.PI) / (wavelength[0] + rand() * (wavelength[1] - wavelength[0]));
    const a = rand() * Math.PI * 2;
    return {
      kx: Math.cos(a) * k,
      ky: Math.sin(a) * k,
      w: ((2 * Math.PI) / 40) * (0.4 + rand()) * (rand() < 0.5 ? -1 : 1),
      phi: rand() * 6.28,
    };
  });
}

function curl(ws: Wave[], x: number, y: number, t: number): [number, number] {
  let u = 0;
  let v = 0;
  for (const wv of ws) {
    const c = Math.cos(wv.kx * x + wv.ky * y + wv.w * t + wv.phi);
    const k = Math.hypot(wv.kx, wv.ky);
    u += (wv.ky / k) * c;
    v -= (wv.kx / k) * c;
  }
  const s = 1 / Math.sqrt(ws.length);
  return [u * s, v * s];
}

interface Current {
  name: string;
  field: Field;
  /** Extra per-node push on top of the field, for tails (fine ripples). */
  ripple?: (x: number, y: number, t: number) => [number, number];
}

function makeCurrents(rand: () => number): Current[] {
  const streams = makeWaves(rand, 6, [900, 2000]);
  const gyres = Array.from({ length: 4 }, (_, i) => ({
    fx: 0.5 + rand(),
    fy: 0.5 + rand(),
    px: rand() * 6.28,
    py: rand() * 6.28,
    ax: 600 + rand() * 500,
    ay: 450 + rand() * 350,
    spin: i % 2 ? 1 : -1,
    r: 450 + rand() * 250,
  }));
  const bigWater = makeWaves(rand, 5, [1000, 2200]);
  const ripples = makeWaves(rand, 6, [220, 450]);
  return [
    { name: "streams", field: (x, y, t) => curl(streams, x, y, t) },
    {
      name: "gyres",
      field(x, y, tt) {
        const t = tt * ((2 * Math.PI) / 40);
        let u = 0;
        let v = 0;
        for (const g of gyres) {
          const dx = x - Math.sin(g.fx * t + g.px) * g.ax;
          const dy = y - Math.sin(g.fy * t + g.py) * g.ay;
          const d = Math.hypot(dx, dy) || 1;
          const s = g.spin * (d / g.r) * Math.exp(1 - d / g.r);
          u += (-dy / d) * s;
          v += (dx / d) * s;
        }
        return [u, v];
      },
    },
    {
      name: "water",
      field: (x, y, t) => curl(bigWater, x, y, t),
      ripple(x, y, t) {
        const [u, v] = curl(ripples, x, y, t);
        return [u * 0.5, v * 0.5];
      },
    },
    { name: "still", field: () => [0, 0] },
  ];
}

interface Swim {
  start: number;
  dur: number;
  amp: number;
  next: number;
  phase: number;
  offset: number;
}

export interface AquariumOptions<N extends AquariumNode> {
  isHub(node: N): boolean;
  /** The map a node belongs to (a hub is its own map's id), or null for none (orphans). */
  mapOf(node: N): string | null;
  /** Read every tick, so settings can change live. */
  settings(): AquariumSettings;
  /** Wall clock, ms. */
  now?(): number;
  rand?(): number;
}

export type AquariumForce<N extends AquariumNode> = ((alpha: number) => void) & {
  initialize: (nodes: N[]) => void;
};

export function aquariumCurrent<N extends AquariumNode>(opts: AquariumOptions<N>): AquariumForce<N> {
  const now = opts.now ?? ((): number => performance.now());
  const rand = opts.rand ?? Math.random;
  const expo = (mean: number): number => -Math.log(1 - rand()) * mean;
  const smooth = (x: number): number => x * x * (3 - 2 * x);

  const currents = makeCurrents(rand);
  const first = 0; // start on a real current, not on the pause
  const stillIdx = currents.findIndex((c) => c.name === "still");

  // Field clock: advances with wall time scaled by the period, so changing the period never jumps the field.
  let clock = 0;
  let lastNow = 0;
  const fieldTime = (ms: number, period: number): number => {
    if (ms !== lastNow) {
      if (lastNow) clock += ((ms - lastNow) / 1000) * (40 / period);
      lastNow = ms;
    }
    return clock;
  };

  // The rotation: each phase's length is drawn when it starts (the setting ±50%; the pause 3-10s).
  const drawMs = (i: number, rotate: number): number =>
    i === stillIdx ? 3000 + rand() * 7000 : rotate * 1000 * (0.5 + rand());
  const rot = { cur: first, prev: first, at: now(), dur: 0, drawn: false };
  const blend = (ms: number, rotate: number): number => {
    if (!rot.drawn) {
      rot.dur = drawMs(rot.cur, rotate);
      rot.drawn = true;
    }
    if (ms - rot.at >= rot.dur) {
      rot.prev = rot.cur;
      rot.cur = (rot.cur + 1) % currents.length;
      rot.at = ms;
      rot.dur = drawMs(rot.cur, rotate);
    }
    return smooth(Math.min(1, (ms - rot.at) / Math.min(4000, rot.dur * 0.3)));
  };

  let nodes: N[] = [];
  const swims = new Map<string, Swim>();

  const force = (): void => {
    const s = opts.settings();
    const ms = now();
    const t = fieldTime(ms, s.period);
    const b = blend(ms, s.rotate);
    const prev = currents[rot.prev]!;
    const cur = currents[rot.cur]!;
    const field: Field = (x, y, tt) => {
      const [pu, pv] = prev.field(x, y, tt);
      const [cu, cv] = cur.field(x, y, tt);
      return [pu * (1 - b) + cu * b, pv * (1 - b) + cv * b];
    };
    const ripple = (x: number, y: number, tt: number): [number, number] => {
      const [pu, pv] = prev.ripple?.(x, y, tt) ?? [0, 0];
      const [cu, cv] = cur.ripple?.(x, y, tt) ?? [0, 0];
      return [pu * (1 - b) + cu * b, pv * (1 - b) + cv * b];
    };

    const hubById = new Map<string, N>();
    const tailCount = new Map<string, number>();
    for (const n of nodes) {
      if (opts.isHub(n)) {
        const id = opts.mapOf(n);
        if (id !== null) hubById.set(id, n);
      } else {
        const id = opts.mapOf(n);
        if (id !== null) tailCount.set(id, (tailCount.get(id) ?? 0) + 1);
      }
    }

    // Swim envelope per map, eased in and out (sin², zero slope at both ends): hub id -> heading scaled by
    // envelope × amplitude, plus the tail-beat sine.
    const env = new Map<string, [number, number, number]>();
    if (s.swims) {
      for (const [id, h] of hubById) {
        if (h.fx != null) continue;
        let sw = swims.get(id);
        if (!sw) {
          sw = { start: 0, dur: 0, amp: 0, next: ms + expo(60000 / s.swimFreq), phase: rand() * 6.28, offset: 0 };
          swims.set(id, sw);
        }
        if (sw.dur === 0 && ms >= sw.next) {
          sw.start = ms;
          sw.dur = s.swimDur * 1000 * (0.7 + rand() * 0.6);
          sw.amp = 0.6 + rand() * 0.8;
          sw.offset = (rand() * 2 - 1) * MAX_SWIM_OFFSET;
        }
        if (sw.dur > 0) {
          const p = (ms - sw.start) / sw.dur;
          if (p >= 1) {
            sw.dur = 0;
            sw.next = ms + expo(60000 / s.swimFreq);
            continue;
          }
          const [u, w] = field(h.x ?? 0, h.y ?? 0, t);
          const m = Math.hypot(u, w);
          if (m < 1e-3) continue; // no current, no swim
          const e = Math.sin(Math.PI * p) ** 2 * sw.amp;
          const ca = Math.cos(sw.offset);
          const sa = Math.sin(sw.offset);
          const du = (u / m) * ca - (w / m) * sa;
          const dw = (u / m) * sa + (w / m) * ca;
          env.set(id, [du * e, dw * e, Math.sin(2 * Math.PI * WIGGLE_HZ * ((ms - sw.start) / 1000) + sw.phase)]);
        }
      }
    }

    const p = s.tailPct / 100;
    const trail = s.swimTrail / 100;
    for (const n of nodes) {
      if (n.fx != null) continue;
      const id = opts.mapOf(n);
      if (id === null) continue;
      const hub = opts.isHub(n);

      const sd = env.get(id);
      if (sd) {
        n.vx = (n.vx ?? 0) + sd[0] * ACC * s.swimStr;
        n.vy = (n.vy ?? 0) + sd[1] * ACC * s.swimStr;
        if (hub) {
          // The hub beats side to side across its heading, so it paddles and its tail whips behind.
          n.vx = (n.vx ?? 0) - sd[1] * sd[2] * ACC * s.wiggle;
          n.vy = (n.vy ?? 0) + sd[0] * sd[2] * ACC * s.wiggle;
        } else {
          // Tail trails: drawn toward the spot directly behind the hub, at its own distance from it.
          // A restoring pull toward a fixed target (not a push on the hub), so it cannot orbit.
          const h = hubById.get(id);
          const e = Math.hypot(sd[0], sd[1]);
          if (h && e > 1e-3) {
            const dx = sd[0] / e;
            const dy = sd[1] / e;
            const r = Math.hypot((n.x ?? 0) - (h.x ?? 0), (n.y ?? 0) - (h.y ?? 0));
            const k = (ACC * s.swimStr * trail * e) / 300;
            n.vx = (n.vx ?? 0) + ((h.x ?? 0) - dx * r - (n.x ?? 0)) * k;
            n.vy = (n.vy ?? 0) + ((h.y ?? 0) - dy * r - (n.y ?? 0)) * k;
          }
        }
      }

      // The current. Hubs go with it; tails feel it flipped (and, as water, a fine ripple too).
      const w = hub ? 1 + (s.balance ? p * (tailCount.get(id) ?? 0) : 0) : -p;
      const [u, v] = field(n.x ?? 0, n.y ?? 0, t);
      n.vx = (n.vx ?? 0) + u * ACC * s.strength * w;
      n.vy = (n.vy ?? 0) + v * ACC * s.strength * w;
      if (!hub) {
        const [ru, rv] = ripple(n.x ?? 0, n.y ?? 0, t);
        n.vx = (n.vx ?? 0) + ru * ACC * s.strength * w;
        n.vy = (n.vy ?? 0) + rv * ACC * s.strength * w;
      }
    }
  };

  return Object.assign(force, {
    initialize(ns: N[]): void {
      nodes = ns;
    },
  });
}
