/**
 * PROTOTYPE: throwaway. "Feed the fish", round 2: the BEHAVIOUR is settled (free-for-all, hubs lead, max 3
 * pellets per map per 60s, pellets fade after 60s; food floats on the water's surface and ignores the tails; knobs below are the values
 * picked while prototyping). The question now is what the FOOD should look like. The fish are glowing,
 * brightly coloured dots held together by graph lines, so the food should look computery, not like fish food.
 * Four looks, switchable from the bottom bar (←/→ or ?variant=0..3). Runs the real GraphCanvas via the plugin
 * harness; the feeding is a d3 force on its simulation, food is drawn on an overlay canvas in world coordinates.
 *
 *   0 Bits         one glowing dot: a stray node with no edges
 *   1 Packets      spinning glowing squares: data packets
 *   2 Micro-graphs tiny glowing graphs of varied shape (dots + edges); eaten node by node
 *   3 Glyphs       flickering 0/1/hex characters
 */
import "../graph-gravity/plugin-harness";

interface N { x?: number; y?: number; vx?: number; vy?: number; fx?: number | null; fy?: number | null; id: string; r?: number; data: { kind: string; mapId: string | null } }
type Sim = { force(name: string, f?: unknown): unknown; nodes(): N[]; alpha(a?: number): unknown; restart(): unknown };
const sim = (window as unknown as { h: { canvas: { sim: Sim } } }).h.canvas.sim;
const view = (): { x: number; y: number; k: number } => (window as unknown as { h: { canvas: { view: { x: number; y: number; k: number } } } }).h.canvas.view;
const rand = Math.random;
const ACC = 0.004;
const isHub = (n: N): boolean => n.data.kind === "map";
const free = (n: N): boolean => n.fx == null;

/** Settled while prototyping (the sliders' last positions). */
const knobs = { spread: 260, speed: 50, eat: 0.5, drift: 0 };
/** Neon food colours: the map teal and pink from the plugin's palette, a hot white, and a warm orange. */
const PALETTE = ["#39c5bb", "#e45bbd", "#e8fbff", "#ffb680"];

interface Pellet { x: number; y: number; food: number; born: number; ph: number; claimed: string | null; sz: number; c: string; g: number }
let pellets: Pellet[] = [];
interface Crumb { c: string; x: number; y: number; vx: number; vy: number; life: number; max: number }
let crumbs: Crumb[] = [];
interface Ring { x: number; y: number; t: number; c: string }
let rings: Ring[] = [];

// ── dropping food ──────────────────────────────────────────────────────────
function feed(wx: number, wy: number): void {
  const { x: vx, y: vy, k } = view();
  const now = performance.now();
  // about half a pellet per map (hub) currently on screen
  const count = Math.max(1, Math.round(0.5 * sim.nodes().filter((n) => {
    if (!isHub(n)) return false;
    const sx = (n.x ?? 0) * k + vx, sy = (n.y ?? 0) * k + vy;
    return sx >= 0 && sx <= innerWidth && sy >= 0 && sy <= innerHeight;
  }).length));
  for (let i = 0; i < count; i++) {
    // gaussian-ish scatter, in screen px so it looks the same at any zoom
    const a = rand() * 6.283, r = (Math.abs(rand() + rand() + rand() - 1.5) / 1.5) * knobs.spread / k;
    pellets.push({ x: wx + Math.cos(a) * r, y: wy + Math.sin(a) * r, food: 1, born: now + i * 25, ph: rand() * 6.28, claimed: null, sz: 0.7 + rand() * 0.6, c: PALETTE[Math.floor(rand() * PALETTE.length)]!, g: Math.floor(rand() * 1000) });
  }
  rings.push({ x: wx, y: wy, t: now, c: "#e8fbff" });
  sim.alpha(Math.max(Number(sim.alpha()), 0.3));
  sim.restart();
}
const landed = (p: Pellet, now: number): boolean => now >= p.born;

// Click in empty space = pointerdown+up, barely moved, not on a node. Capture phase so the canvas's own pan handler is undisturbed.
const host = document.getElementById("host")!;
let down: { x: number; y: number } | null = null;
host.addEventListener("pointerdown", (e) => {
  down = e.button === 0 && !(e.target as Element).closest(".wf-gnode") ? { x: e.clientX, y: e.clientY } : null;
}, true);
host.addEventListener("pointerup", (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  down = null;
  if (moved > 5 || (e.target as Element).closest(".wf-gnode")) return;
  const { x, y, k } = view();
  const rect = host.getBoundingClientRect();
  feed((e.clientX - rect.left - x) / k, (e.clientY - rect.top - y) / k);
}, true);

// ── eating ─────────────────────────────────────────────────────────────────
const lastNibble = new Map<string, number>();
function nibble(n: N, p: Pellet, dt: number, now: number): number {
  const bite = Math.min(p.food, dt / (knobs.eat * p.sz));
  p.food -= bite;
  const last = lastNibble.get(n.id) ?? 0;
  if (now - last > 220) {
    lastNibble.set(n.id, now);
    rings.push({ x: n.x ?? 0, y: n.y ?? 0, t: now, c: p.c });
    for (let i = 0; i < 3; i++) {
      const a = rand() * 6.28;
      crumbs.push({ c: p.c, x: p.x, y: p.y, vx: Math.cos(a) * 0.6, vy: Math.sin(a) * 0.6, life: 0, max: 500 + rand() * 400 });
    }
  }
  return bite;
}
const reach = (n: N): number => (isHub(n) ? (n.r ?? 14) : (n.r ?? 6)) + 8;

function nearest(n: N, now: number, skip?: (p: Pellet) => boolean): Pellet | null {
  let best: Pellet | null = null, bd = Infinity;
  for (const p of pellets) {
    if (!landed(p, now) || p.food <= 0 || (skip && skip(p))) continue;
    const d = Math.hypot(p.x - (n.x ?? 0), p.y - (n.y ?? 0));
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
/** Steer a node toward a point: unit direction, eased off near the target so it parks instead of orbiting. */
function steer(n: N, tx: number, ty: number, w: number): number {
  const dx = tx - (n.x ?? 0), dy = ty - (n.y ?? 0), d = Math.hypot(dx, dy) || 1;
  const ease = Math.min(1, d / 40);
  n.vx = (n.vx ?? 0) + (dx / d) * ACC * knobs.speed * ease * w;
  n.vy = (n.vy ?? 0) + (dy / d) * ACC * knobs.speed * ease * w;
  return d;
}

interface Variant { name: string; blurb: string; tick(nodes: N[], now: number, dt: number): void; reset(): void }

/** Per hub: the times (ms) it finished a pellet, for the rolling cap, and the part-pellet it is working through. */
const meals = new Map<string, number[]>();
const partial = new Map<string, number>();
const MAX_MEALS = 3;
/** Cap window and pellet lifetime, ms: the same period. */
const WINDOW = 60000;
const FADE = 10000;
const full = (id: string, now: number): boolean => (meals.get(id) ?? []).filter((t) => now - t < WINDOW).length >= MAX_MEALS;

const variants: Variant[] = [
  {
    name: "Free-for-all, capped",
    blurb: "Hubs lead's smooth steering, everyone hunts the nearest pellet (no claiming, no turns). A map stops hunting once it has eaten 3 pellets in the last 60s and rejoins the current until one ages out. Uneaten pellets fade away after 60s.",
    tick(nodes, now, dt) {
      const tails = new Map<string, N[]>();
      for (const n of nodes) if (!isHub(n) && free(n)) { const l = tails.get(n.data.mapId ?? "") ?? []; l.push(n); tails.set(n.data.mapId ?? "", l); }
      for (const h of nodes) {
        if (!isHub(h) || !free(h) || full(h.id, now)) continue;
        const p = nearest(h, now);
        if (!p) continue;
        const d = steer(h, p.x, p.y, 2 + 0.5 * Math.min(8, tails.get(h.id)?.length ?? 0));
        if (d < reach(h) + 10) {
          // Count a pellet's worth of eating as one meal, however many pellets it was nibbled from.
          let m = (partial.get(h.id) ?? 0) + nibble(h, p, dt, now) * p.sz;
          if (m >= 1) { m -= 1; const l = (meals.get(h.id) ?? []).filter((t) => now - t < WINDOW); l.push(now); meals.set(h.id, l); }
          partial.set(h.id, m);
        }
      }
    },
    reset() { meals.clear(); partial.clear(); },
  },
];
const behaviour = variants[0]!;
let current = Math.min(3, Math.max(0, Number(new URLSearchParams(location.search).get("variant") ?? 0)));

let nodes: N[] = [];
let lastT = 0;
const force = Object.assign(() => {
  const now = performance.now();
  // the canvas runs several ticks per frame; use wall time for eating, once per frame
  if (now === lastT) return;
  const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0.016;
  lastT = now;
  if (pellets.length === 0) return;
  // The current carries the food, harder than it carries the maps, so a drop spreads out as it lingers.
  const cur = (sim.force("current") as { sample?: (x: number, y: number) => [number, number] } | undefined);
  if (cur?.sample) {
    for (const p of pellets) {
      if (!landed(p, now)) continue;
      const [u, v] = cur.sample(p.x, p.y);
      p.x += u * knobs.drift * p.sz * dt;
      p.y += v * knobs.drift * p.sz * dt;
    }
  }
  behaviour.tick(nodes, now, dt);
}, { initialize(ns: N[]) { nodes = ns; } });
// NB: wall-time guard above makes movement run once per frame, not per tick. Fine for a prototype.
sim.force("feed", force);

// ── drawing ────────────────────────────────────────────────────────────────
const cv = document.getElementById("foodcv") as HTMLCanvasElement;
const ctx = cv.getContext("2d")!;
const status = document.getElementById("status")!;
interface Look { name: string; blurb: string; draw(p: Pellet, now: number, sc: number): void }
const glow = (c: string, blur: number): void => { ctx.shadowColor = c; ctx.shadowBlur = blur * (devicePixelRatio || 1); };
const GLYPHS = "01010101ABCDEF<>/{}#";

interface Shape { pts: [number, number][]; edges: [number, number][]; r: number[]; spin: number }
const shapes = new WeakMap<Pellet, Shape>();
/** A pellet's little graph, made once from its seed. Nodes are ordered so that eating from the end leaves a connected graph. */
function shapeOf(p: Pellet): Shape {
  let sh = shapes.get(p);
  if (sh) return sh;
  let seed = p.g * 2654435761 + 12345;
  const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const kind = ["pair", "path", "triangle", "ring", "star", "tree", "tree"][Math.floor(rnd() * 7)]!;
  const pts: [number, number][] = [];
  const edges: [number, number][] = [];
  const R = 6 + rnd() * 3;
  if (kind === "pair") { pts.push([-R * 0.6, 0], [R * 0.6, 0]); edges.push([0, 1]); }
  else if (kind === "triangle") { for (let i = 0; i < 3; i++) pts.push([Math.cos(i * 2.094) * R, Math.sin(i * 2.094) * R]); edges.push([0, 1], [1, 2], [2, 0]); }
  else if (kind === "path") {
    const n = 3 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) { pts.push([(i - (n - 1) / 2) * R * 0.75, (i % 2 ? 1 : -1) * R * 0.3 * rnd()]); if (i) edges.push([i - 1, i]); }
  } else if (kind === "ring") {
    const n = 4 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) { pts.push([Math.cos((i / n) * 6.283) * R, Math.sin((i / n) * 6.283) * R]); edges.push([i, (i + 1) % n]); }
    // order so that eating from the end leaves a path, not stray dots: already consecutive around the ring
  } else if (kind === "star") {
    const spokes = 3 + Math.floor(rnd() * 3), a0 = rnd() * 6.283;
    for (let i = 1; i <= spokes; i++) { const a = a0 + (i / spokes) * 6.283; pts.push([Math.cos(a) * R, Math.sin(a) * R]); }
    pts.unshift([0, 0]); // centre is index 0: eaten last
    for (let i = 1; i <= spokes; i++) edges.push([0, i]);
  } else {
    const n = 4 + Math.floor(rnd() * 3);
    pts.push([0, 0]);
    for (let i = 1; i < n; i++) {
      const par = Math.floor(rnd() * i), a = rnd() * 6.283, len = R * (0.7 + rnd() * 0.5);
      pts.push([pts[par]![0] + Math.cos(a) * len, pts[par]![1] + Math.sin(a) * len]); edges.push([par, i]);
    }
    const cx = pts.reduce((t, q) => t + q[0], 0) / n, cy = pts.reduce((t, q) => t + q[1], 0) / n;
    for (const q of pts) { q[0] -= cx; q[1] -= cy; }
  }
  const r = pts.map((_, i) => (kind === "star" && i === 0 ? 2.8 : 1.7 + rnd() * 0.7));
  sh = { pts, edges, r, spin: (rnd() < 0.5 ? -1 : 1) * (0.4 + rnd() * 1.2) };
  shapes.set(p, sh);
  return sh;
}
const looks: Look[] = [
  {
    name: "Bits", blurb: "A single glowing dot with a pulsing halo: a stray node that hasn't been connected to anything yet. Shrinks as it's eaten.",
    draw(p, now, sc) {
      const pulse = 0.8 + 0.2 * Math.sin(now / 350 + p.ph);
      const r = 3.6 * sc * pulse;
      glow(p.c, 16); ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283); ctx.fill();
      glow(p.c, 6); ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, 6.283); ctx.fill();
    },
  },
  {
    name: "Packets", blurb: "Small spinning squares with a bright core, like data packets in transit. Outlines, not blobs; they tumble slowly and shrink as they're eaten.",
    draw(p, now, sc) {
      const h = 3.6 * sc;
      ctx.rotate(p.ph + now / 900 * (p.g % 2 ? 1 : -1));
      glow(p.c, 14); ctx.strokeStyle = p.c; ctx.lineWidth = 1.6; ctx.strokeRect(-h, -h, h * 2, h * 2);
      ctx.globalAlpha *= 0.35; ctx.fillStyle = p.c; ctx.fillRect(-h, -h, h * 2, h * 2); ctx.globalAlpha /= 0.35;
      glow(p.c, 6); ctx.fillStyle = "#fff"; ctx.fillRect(-h * 0.25, -h * 0.25, h * 0.5, h * 0.5);
    },
  },
  {
    name: "Micro-graphs", blurb: "Tiny glowing graphs of every shape: pairs, paths, triangles, rings, stars and little trees, 2 to 6 nodes each, each spinning at its own pace. A diner eats one node at a time, the edges retracting with it.",
    draw(p, now, sc) {
      const g = shapeOf(p);
      const n = Math.max(1, Math.ceil(p.food * g.pts.length - 0.001));
      ctx.rotate(p.ph + (now / 2200) * g.spin);
      const m = Math.max(0.6, sc);
      glow(p.c, 8); ctx.strokeStyle = p.c; ctx.lineWidth = 1; ctx.globalAlpha *= 0.8;
      ctx.beginPath();
      for (const [i, j] of g.edges) if (i < n && j < n) { ctx.moveTo(g.pts[i]![0] * m, g.pts[i]![1] * m); ctx.lineTo(g.pts[j]![0] * m, g.pts[j]![1] * m); }
      ctx.stroke();
      ctx.globalAlpha /= 0.8;
      for (let i = 0; i < n; i++) { glow(p.c, 12); ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(g.pts[i]![0] * m, g.pts[i]![1] * m, g.r[i]!, 0, 6.283); ctx.fill(); }
    },
  },
  {
    name: "Glyphs", blurb: "A flickering 0, 1 or hex character in monospace, glitching to a new symbol every fraction of a second, faster as it's eaten. Food as raw data.",
    draw(p, now, sc) {
      const rate = 380 - 280 * (1 - Math.max(0, p.food));
      const ch = GLYPHS[(Math.floor(now / rate) * 7 + p.g) % GLYPHS.length]!;
      ctx.font = `700 ${Math.round(13 * sc)}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.globalAlpha *= 0.75 + 0.25 * Math.sin(now / 90 + p.ph * 5);
      glow(p.c, 12); ctx.fillStyle = p.c; ctx.fillText(ch, 0, 0);
    },
  },
];
function drawPellet(p: Pellet, now: number): void {
  const sc = Math.max(0.3, p.food) * p.sz;
  const bob = Math.sin(now / 600 + p.ph);
  const drop = Math.min(1, (now - p.born) / 350); // lands with a small settle
  ctx.save();
  ctx.translate(p.x + bob * 1.2, p.y + bob * 0.8);
  ctx.globalAlpha = (0.25 + 0.75 * drop) * Math.max(0, Math.min(1, (WINDOW - (now - p.born)) / FADE));
  const big = 2 * (1 + (1 - drop) * 1.5); // food is drawn at 2x so it reads against the nodes
  ctx.scale(big, big);
  looks[current]!.draw(p, now, sc);
  ctx.restore();
}
function frame(): void {
  requestAnimationFrame(frame);
  const now = performance.now();
  const dpr = devicePixelRatio || 1;
  if (cv.width !== innerWidth * dpr || cv.height !== innerHeight * dpr) { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  pellets = pellets.filter((p) => p.food > 0 && now - p.born < WINDOW); // uneaten pellets fade out over the last 10s of 60s
  crumbs = crumbs.filter((c) => (c.life += 16) < c.max);
  rings = rings.filter((r) => now - r.t < 600);
  const { x: ox, y: oy, k } = view();
  ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
  for (const r of rings) {
    const a = (now - r.t) / 600;
    ctx.globalAlpha = 0.7 * (1 - a); ctx.strokeStyle = r.c; ctx.lineWidth = 1.2; glow(r.c, 8);
    ctx.beginPath(); ctx.arc(r.x, r.y, 6 + a * 22, 0, 6.283); ctx.stroke(); ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  }
  for (const p of pellets) drawPellet(p, now);
  ctx.shadowBlur = 0;
  for (const c of crumbs) {
    c.x += c.vx; c.y += c.vy;
    ctx.globalAlpha = 1 - c.life / c.max; ctx.fillStyle = c.c; glow(c.c, 8);
    ctx.beginPath(); ctx.arc(c.x, c.y, 1.4, 0, 6.283); ctx.fill(); ctx.globalAlpha = 1; ctx.shadowBlur = 0;
  }
  const left = pellets.reduce((s, p) => s + Math.max(0, p.food), 0);
  status.textContent = pellets.length ? `${pellets.length} pellets left (${left.toFixed(1)} food) · ${nodes.filter((n) => isHub(n) && full(n.id, now)).length} maps full` : "no food: click empty space to feed";
}
frame();

// ── switcher bar ───────────────────────────────────────────────────────────
const label = document.getElementById("label")!;
const blurb = document.getElementById("blurb")!;
function show(): void { const v = looks[current]!; label.textContent = `${current} (${v.name})`; blurb.textContent = v.blurb; }
function go(i: number): void {
  current = (i + looks.length) % looks.length;
  const u = new URL(location.href); u.searchParams.set("variant", String(current)); history.replaceState(null, "", u);
  show();
}
document.getElementById("prev")!.onclick = () => go(current - 1);
document.getElementById("next")!.onclick = () => go(current + 1);
addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") go(current - 1);
  if (e.key === "ArrowRight") go(current + 1);
});
// Same canvas profile the swim prototype settled on: half gravity, calm camera, loose tails, no built-in current.
(window as unknown as { h: { canvas: { profile: unknown } } }).h.canvas.profile = { gravityScale: 0.5, sameMapRelief: 0.65, calmCamera: true, current: false };
show();
(window as unknown as { __pellets: () => Pellet[] }).__pellets = () => pellets;
