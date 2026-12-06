/**
 * PROTOTYPE: throwaway. Make map nodes "swim". Round 1 (random impulses) was rejected; round 2:
 * a continuous current, a vector field that carries nodes along and itself drifts slowly. Four fields plus an Off baseline, switchable from the bottom bar (←/→,
 * or ?variant=0..4). Runs the real GraphCanvas via the plugin harness; the swim is a d3
 * force added to the canvas's simulation after mount.
 *
 * Impulses go straight into node velocity (vx/vy), not through alpha, so they are not
 * scaled down by the layout's cooled alpha. Scheduling uses wall-clock time, not ticks
 * (the canvas runs several ticks per frame), so intervals read the same on any machine.
 */
import "../graph-gravity/plugin-harness";

interface N { x?: number; y?: number; vx?: number; vy?: number; fx?: number | null; fy?: number | null; id: string; data: { kind: string; mapId: string | null } }
type Sim = { force(name: string, f?: unknown): unknown; nodes(): N[] };

const sim = (window as unknown as { h: { canvas: { sim: Sim } } }).h.canvas.sim;

const rand = Math.random;

/** strength: field speed (acceleration per unit field, x0.004 px/tick²). period: seconds for the field to substantially change. */
const knobs = { strength: 10, interval: 120, swimDur: 10, swimFreq: 30, swimStr: 125, rotate: 30, wiggle: 30, tailPct: 100, swimTrail: 150 };
/** Tail-beat rate of a swimming map, Hz. */
const WIGGLE_HZ = 1.6;
/** Swims: occasionally a map (hub + tickets) swims, along the current at its hub give or take a random per-swim offset of up to 45° either side. swimDur seconds, swimFreq per minute per map, swimStr in the same units as strength. */
const swimOn = (): boolean => (document.getElementById("swimon") as HTMLInputElement | null)?.checked ?? false;
interface Swim { start: number; dur: number; amp: number; next: number; phase: number; offset: number }
const swims = new Map<string, Swim>();
const expo = (mean: number): number => -Math.log(1 - rand()) * mean;
const ACC = 0.004;

const isHub = (n: N): boolean => n.data.kind === "map";
const free = (n: N): boolean => n.fx == null;
const push = (n: N, u: number, v: number, w: number): void => {
  n.vx = (n.vx ?? 0) + u * ACC * knobs.strength * w;
  n.vy = (n.vy ?? 0) + v * ACC * knobs.strength * w;
};

/** Field time in "evolution periods x 40s": advances with wall time, scaled by the period slider so changing it never jumps the field. */
let clock = 0;
let lastNow = 0;
function fieldTime(now: number): number {
  if (now !== lastNow) {
    if (lastNow) clock += ((now - lastNow) / 1000) * (40 / knobs.interval);
    lastNow = now;
  }
  return clock;
}

interface Wave { kx: number; ky: number; w: number; phi: number }
/** A stream function psi = mean of sin(k.x + w t + phi); the flow (dpsi/dy, -dpsi/dx) is divergence-free, so it meanders without piling nodes up. */
function waves(n: number, wavelength: [number, number]): Wave[] {
  return Array.from({ length: n }, () => {
    const k = (2 * Math.PI) / (wavelength[0] + rand() * (wavelength[1] - wavelength[0]));
    const a = rand() * Math.PI * 2;
    return { kx: Math.cos(a) * k, ky: Math.sin(a) * k, w: (2 * Math.PI / 40) * (0.4 + rand()) * (rand() < 0.5 ? -1 : 1), phi: rand() * 6.28 };
  });
}
function curl(ws: Wave[], x: number, y: number, t: number): [number, number] {
  let u = 0, v = 0;
  for (const wv of ws) {
    const c = Math.cos(wv.kx * x + wv.ky * y + wv.w * t + wv.phi);
    const k = Math.hypot(wv.kx, wv.ky);
    u += (wv.ky / k) * c;
    v -= (wv.kx / k) * c;
  }
  const s = 1 / Math.sqrt(ws.length);
  return [u * s, v * s];
}

interface Variant {
  name: string; blurb: string;
  /** The hub-scale flow at a world point, time t. Also what the overlay draws. */
  field(x: number, y: number, t: number): [number, number];
  /** Extra per-node push on top of the hub field (tickets); default none. */
  extra?(n: N, t: number): [number, number];
  /** Weight of the field on a node (0 = unaffected). */
  weight(n: N): number;
  reset(): void;
}
/**
 * The field carries every node, not just hubs: a hub pushed alone just stretches its tether
 * against the whole map's inertia. But hubs feel it a little more than tickets, so the tail lags.
 */
/** Tail nodes feel the current flipped 180°, at knobs.tailPct % of the strength map nodes feel it, so the tail trails the hub. */
const tailCount = new Map<string, number>();
const balanceOn = (): boolean => (document.getElementById("balance") as HTMLInputElement | null)?.checked ?? false;
const everyNode = (n: N): number => {
  const p = knobs.tailPct / 100;
  // A map has far more tail nodes than hubs, so their reversed push would outweigh the hub's and
  // carry the whole map upstream. "Balance" boosts the hub by the tail's total reversed push, so the
  // map as a whole is still carried at the current's strength while hub and tail pull apart.
  if (isHub(n)) return 1 + (balanceOn() ? p * (tailCount.get(n.id) ?? 0) : 0);
  return -p;
};

function makeVariants(): Variant[] {
  let A = waves(6, [900, 2000]);
  const gy = Array.from({ length: 4 }, (_, i) => ({
    fx: 0.5 + rand(), fy: 0.5 + rand(), px: rand() * 6.28, py: rand() * 6.28,
    ax: 600 + rand() * 500, ay: 450 + rand() * 350, spin: i % 2 ? 1 : -1, r: 450 + rand() * 250,
  }));
  const phiLane = rand() * 6.28;
  let D1 = waves(5, [1000, 2200]);
  let D2 = waves(6, [220, 450]);

  return [
    { name: "Off", blurb: "baseline: gravity only (note it still drifts a little as maps settle)", field: () => [0, 0], weight: () => 0, reset() {} },
    {
      name: "Meandering streams",
      blurb: "divergence-free curl-noise field, ~1000-2000px features, reshapes over the period; whole maps ride it",
      field: (x, y, t) => curl(A, x, y, t),
      weight: everyNode,
      reset: () => { A = waves(6, [900, 2000]); },
    },
    {
      name: "Wandering gyres",
      blurb: "four vortices drift on slow Lissajous paths with alternating spin; maps circle them",
      field(x, y, tt) {
        const t = tt * (2 * Math.PI / 40);
        let u = 0, v = 0;
        for (const g of gy) {
          const dx = x - Math.sin(g.fx * t + g.px) * g.ax, dy = y - Math.sin(g.fy * t + g.py) * g.ay;
          const d = Math.hypot(dx, dy) || 1;
          const s = g.spin * (d / g.r) * Math.exp(1 - d / g.r);
          u += (-dy / d) * s; v += (dx / d) * s;
        }
        return [u, v];
      },
      weight: everyNode,
      reset() {},
    },
    {
      name: "Rotating current + lanes",
      blurb: "one global current whose heading slowly turns, with lanes running against it across the flow",
      field(x, y, tt) {
        const t = tt * (2 * Math.PI / 40);
        const ang = t * 0.35, dx = Math.cos(ang), dy = Math.sin(ang);
        const across = -x * dy + y * dx;
        const along = 0.55 + Math.sin(across / 380 + phiLane + t * 0.5);
        return [dx * along, dy * along];
      },
      weight: everyNode,
      reset() {},
    },
    {
      name: "Water (all nodes)",
      blurb: "arrows show the big stream carrying hubs; fine ripple noise also bends every map's tickets",
      field: (x, y, t) => curl(D1, x, y, t),
      extra(n, t) {
        if (isHub(n)) return [0, 0];
        const [u, v] = curl(D2, n.x ?? 0, n.y ?? 0, t);
        return [u * 0.5, v * 0.5];
      },
      weight: everyNode,
      reset: () => { D1 = waves(5, [1000, 2200]); D2 = waves(6, [220, 450]); },
    },
  ];
}

const variants = makeVariants();

// Rotate (5) and Rotate, varied (6): cycle through the movement types above except lanes (including Off),
// crossfading the fields so a change eases in and out instead of snapping. In 5 each phase lasts
// knobs.rotate seconds. In 6 each phase's length is drawn at random when it starts: the slider's
// value varied by up to 50% either way, except Off, which lasts 3-10s.
function addRotor(name: string, varied: boolean): void {
  const parts = variants.filter((v) => v.name !== "Rotating current + lanes" && !v.name.startsWith("Rotate"));
  const first = parts.findIndex((v) => v.name !== "Off"); // start on a real current, not on Off
  const drawMs = (i: number): number =>
    parts[i]!.name === "Off" ? 3000 + rand() * 7000 : knobs.rotate * 1000 * (0.5 + rand());
  const rot = { cur: first, prev: first, at: performance.now(), dur: varied ? drawMs(first) : 0 };
  const smooth = (x: number): number => x * x * (3 - 2 * x);
  /** How long the current phase lasts, ms. */
  const phaseMs = (): number => (varied ? rot.dur : knobs.rotate * 1000);
  const advance = (): number => {
    const now = performance.now();
    if (now - rot.at >= phaseMs()) {
      rot.prev = rot.cur; rot.cur = (rot.cur + 1) % parts.length; rot.at = now;
      if (varied) rot.dur = drawMs(rot.cur);
    }
    const fade = Math.min(4000, phaseMs() * 0.3);
    return smooth(Math.min(1, (now - rot.at) / fade));
  };
  const rotor: Variant & { status(): string } = {
    name,
    blurb: "",
    field(x, y, t) {
      const b = advance();
      const [pu, pv] = parts[rot.prev]!.field(x, y, t);
      const [cu, cv] = parts[rot.cur]!.field(x, y, t);
      return [pu * (1 - b) + cu * b, pv * (1 - b) + cv * b];
    },
    extra(n, t) {
      const b = advance();
      const [pu, pv] = parts[rot.prev]!.extra?.(n, t) ?? [0, 0];
      const [cu, cv] = parts[rot.cur]!.extra?.(n, t) ?? [0, 0];
      return [pu * (1 - b) + cu * b, pv * (1 - b) + cv * b];
    },
    weight: everyNode,
    reset() { rot.cur = rot.prev = first; rot.at = performance.now(); if (varied) rot.dur = drawMs(first); },
    status() {
      const left = Math.max(0, Math.ceil((phaseMs() - (performance.now() - rot.at)) / 1000));
      return `now: ${parts[rot.cur]!.name} · next: ${parts[(rot.cur + 1) % parts.length]!.name} in ${left}s`;
    },
  };
  variants.push(rotor);
}
addRotor("Rotate", false);
addRotor("Rotate (varied)", true);
let current = Math.min(variants.length - 1, Math.max(0, Number(new URLSearchParams(location.search).get("variant") ?? 6)));

let nodes: N[] = [];
const swim = Object.assign(() => {
  const v = variants[current]!;
  tailCount.clear();
  const hubById = new Map<string, N>();
  for (const n of nodes) if (isHub(n)) hubById.set(n.id, n);
  for (const n of nodes) if (!isHub(n) && n.data.mapId !== null) tailCount.set(n.data.mapId, (tailCount.get(n.data.mapId) ?? 0) + 1);
  const nowMs = performance.now();
  const t = fieldTime(nowMs);
  // Swim envelope per map, eased in and out (sin², zero slope at both ends) so the push never snaps on or off.
  const env = new Map<string, [number, number, number]>(); // hub id -> current direction scaled by envelope*amp, and the tail-beat sine
  if (swimOn()) {
    for (const h of nodes) {
      if (!isHub(h) || !free(h)) continue;
      let sw = swims.get(h.id);
      if (!sw) { sw = { start: 0, dur: 0, amp: 0, next: nowMs + expo(60000 / knobs.swimFreq), phase: rand() * 6.28, offset: 0 }; swims.set(h.id, sw); }
      if (sw.dur === 0 && nowMs >= sw.next) {
        sw.start = nowMs;
        sw.dur = knobs.swimDur * 1000 * (0.7 + rand() * 0.6);
        sw.amp = 0.6 + rand() * 0.8;
        sw.offset = (rand() * 2 - 1) * (Math.PI / 4); // this swim heads up to 45° either side of the current
      }
      if (sw.dur > 0) {
        const p = (nowMs - sw.start) / sw.dur;
        if (p >= 1) { sw.dur = 0; sw.next = nowMs + expo(60000 / knobs.swimFreq); continue; }
        const [u, w] = v.field(h.x ?? 0, h.y ?? 0, t); // always with the current; no current (Off) = no swim
        const m = Math.hypot(u, w);
        if (m < 1e-3) continue;
        const e = Math.sin(Math.PI * p) ** 2 * sw.amp;
        const ca = Math.cos(sw.offset), sa = Math.sin(sw.offset);
        const du = (u / m) * ca - (w / m) * sa, dw = (u / m) * sa + (w / m) * ca; // current direction turned by this swim's offset
        env.set(h.id, [du * e, dw * e, Math.sin(2 * Math.PI * WIGGLE_HZ * ((nowMs - sw.start) / 1000) + sw.phase)]);
      }
    }
  }
  for (const n of nodes) {
    if (!free(n)) continue;
    const sd = env.get(isHub(n) ? n.id : (n.data.mapId ?? ""));
    if (sd) {
      // Whole map is carried forward by the swim. (An earlier version shoved the tail backwards and boosted
      // the hub to compensate; a hub given ~60x force whirled round its own tail like a tetherball.)
      n.vx = (n.vx ?? 0) + sd[0] * ACC * knobs.swimStr;
      n.vy = (n.vy ?? 0) + sd[1] * ACC * knobs.swimStr;
      // Tail trails behind: each tail node is drawn toward the spot directly behind the hub, at its own
      // distance from the hub. A restoring pull toward a fixed target, not a push on the hub, so it can't orbit.
      const hub = isHub(n) ? null : hubById.get(n.data.mapId ?? "");
      const e = Math.hypot(sd[0], sd[1]);
      if (hub && e > 1e-3) {
        const dx = sd[0] / e, dy = sd[1] / e;
        const r = Math.hypot((n.x ?? 0) - (hub.x ?? 0), (n.y ?? 0) - (hub.y ?? 0));
        const k = (ACC * knobs.swimStr * (knobs.swimTrail / 100) * e) / 300;
        n.vx = (n.vx ?? 0) + ((hub.x ?? 0) - dx * r - (n.x ?? 0)) * k;
        n.vy = (n.vy ?? 0) + ((hub.y ?? 0) - dy * r - (n.y ?? 0)) * k;
      }
      // The hub beats side to side across its heading (scaled by the same easing), so it visibly
      // paddles and its tail whips behind it through the tether.
      if (isHub(n)) {
        n.vx = (n.vx ?? 0) - sd[1] * sd[2] * ACC * knobs.wiggle;
        n.vy = (n.vy ?? 0) + sd[0] * sd[2] * ACC * knobs.wiggle;
      }
    }
    const w = v.weight(n);
    if (w === 0) continue;
    const [u, vv] = v.field(n.x ?? 0, n.y ?? 0, t);
    push(n, u, vv, w);
    if (v.extra) { const [eu, ev] = v.extra(n, t); push(n, eu, ev, w); }
  }
}, {
  initialize(ns: N[]) { nodes = ns; },
});
sim.force("swim", swim);

// ── vector field overlay ───────────────────────────────────────────────────
const cv = document.getElementById("fieldcv") as HTMLCanvasElement;
const ctx = cv.getContext("2d")!;
const showEl = document.getElementById("showfield") as HTMLInputElement;
const view = (): { x: number; y: number; k: number } => (window as unknown as { h: { canvas: { view: { x: number; y: number; k: number } } } }).h.canvas.view;
function drawField(): void {
  requestAnimationFrame(drawField);
  const cur = variants[current] as (Variant & { status?: () => string }) | undefined;
  if (cur?.status) document.getElementById("blurb")!.textContent = cur.status();
  const dpr = devicePixelRatio || 1;
  if (cv.width !== innerWidth * dpr || cv.height !== innerHeight * dpr) { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (!showEl.checked) return;
  const vr = variants[current]!;
  if (vr.name === "Off") return;
  const { x: ox, y: oy, k } = view();
  const t = fieldTime(performance.now());
  const step = 56;
  ctx.lineWidth = 1.5;
  for (let sx = step / 2; sx < innerWidth; sx += step) {
    for (let sy = step / 2; sy < innerHeight; sy += step) {
      const [u, v] = vr.field((sx - ox) / k, (sy - oy) / k, t);
      const m = Math.hypot(u, v);
      if (m < 0.02) continue;
      const len = Math.min(step * 0.9, m * step * 0.7);
      const ex = sx + (u / m) * len, ey = sy + (v / m) * len;
      const a = Math.min(0.75, 0.15 + m * 0.4);
      ctx.strokeStyle = ctx.fillStyle = `rgba(110,200,255,${a})`;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
      const ang = Math.atan2(v, u);
      ctx.beginPath(); ctx.moveTo(ex, ey);
      ctx.lineTo(ex - Math.cos(ang - 0.45) * 6, ey - Math.sin(ang - 0.45) * 6);
      ctx.lineTo(ex - Math.cos(ang + 0.45) * 6, ey - Math.sin(ang + 0.45) * 6);
      ctx.fill();
    }
  }
}
showEl.onchange = () => showEl.blur();
(document.getElementById("balance") as HTMLInputElement).onchange = (e) => (e.currentTarget as HTMLElement).blur();
(document.getElementById("swimon") as HTMLInputElement).onchange = (e) => (e.currentTarget as HTMLElement).blur();
drawField();

// ── scatter ────────────────────────────────────────────────────────────────
/** Throw every map (hub + its tickets, rigidly) to a random spot in the visible area, stop all motion, and let it re-settle. */
function scatter(): void {
  const { x: ox, y: oy, k } = view();
  const m = 120; // screen margin
  const all = sim.nodes();
  for (const hub of all.filter(isHub)) {
    const tx = (m + rand() * (innerWidth - 2 * m) - ox) / k;
    const ty = (m + rand() * (innerHeight - 2 * m) - oy) / k;
    const dx = tx - (hub.x ?? 0), dy = ty - (hub.y ?? 0);
    for (const n of all) {
      if (n !== hub && n.data.mapId !== hub.id) continue;
      n.x = (n.x ?? 0) + dx; n.y = (n.y ?? 0) + dy; n.vx = 0; n.vy = 0;
    }
  }
  (sim as unknown as { alpha(a: number): unknown; restart(): unknown }).alpha(0.3);
  (sim as unknown as { restart(): unknown }).restart();
}
document.getElementById("scatter")!.onclick = (e) => { scatter(); (e.currentTarget as HTMLElement).blur(); };

// ── switcher bar ───────────────────────────────────────────────────────────
const bar = document.getElementById("bar")!;
const label = document.getElementById("label")!;
const blurb = document.getElementById("blurb")!;
function show(): void {
  const v = variants[current]!;
  label.textContent = `${current} (${v.name})`;
  blurb.textContent = v.blurb;
}
function go(i: number): void {
  current = (i + variants.length) % variants.length;
  for (const v of variants) v.reset();
  const u = new URL(location.href);
  u.searchParams.set("variant", String(current));
  history.replaceState(null, "", u);
  show();
}
document.getElementById("prev")!.onclick = () => go(current - 1);
document.getElementById("next")!.onclick = () => go(current + 1);
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).matches("input,textarea,[contenteditable]")) return;
  if (e.key === "ArrowLeft") go(current - 1);
  if (e.key === "ArrowRight") go(current + 1);
});
const looseEl = document.getElementById("loose") as HTMLInputElement;
const looseOut = document.getElementById("loose-v")!;
// The canvas's behaviour profile (private): the prototype tunes it live. Gravity at half, calm camera, loose tails.
const setLoose = (): void => { (window as unknown as { h: { canvas: { profile: unknown } } }).h.canvas.profile = { gravityScale: 0.5, sameMapRelief: Number(looseEl.value), calmCamera: true, current: false }; looseOut.textContent = looseEl.value; };
looseEl.oninput = setLoose;
looseEl.value = "0.65";
setLoose();
for (const [id, key] of [["strength", "strength"], ["interval", "interval"], ["swimdur", "swimDur"], ["swimfreq", "swimFreq"], ["swimstr", "swimStr"], ["rotate", "rotate"], ["wiggle", "wiggle"], ["tailpct", "tailPct"], ["swimtrail", "swimTrail"]] as const) {
  const el = document.getElementById(id) as HTMLInputElement;
  const out = document.getElementById(id + "-v")!;
  el.value = String(knobs[key]);
  const upd = (): void => { knobs[key] = Number(el.value); out.textContent = el.value; };
  el.oninput = upd;
  upd();
}
show();


// debug hook for console checks
(window as unknown as { __field: unknown }).__field = (x: number, y: number): [number, number] => variants[current]!.field(x, y, fieldTime(performance.now()));
