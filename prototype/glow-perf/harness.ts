import { GraphCanvas } from "../../src/graph";
import type { MapTree, Ticket, TicketType } from "../../src/model";

const proto = Element.prototype as unknown as Record<string, unknown>;
proto.addClass = function (this: Element, c: string) { this.classList.add(c); };
proto.removeClass = function (this: Element, c: string) { this.classList.remove(c); };
proto.toggleClass = function (this: Element, c: string, on: boolean) { this.classList.toggle(c, on); };
proto.setAttr = function (this: Element, k: string, v: string) { this.setAttribute(k, v); };
// Obsidian helpers possibly used
for (const [n, f] of Object.entries({
  createEl: function (this: Element, tag: string, o?: { cls?: string; text?: string }) { const e = document.createElement(tag); if (o?.cls) e.className = o.cls; if (o?.text) e.textContent = o.text; this.appendChild(e); return e; },
  createSvg: function (this: Element, tag: string, o?: { cls?: string }) { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); if (o?.cls) e.setAttribute("class", o.cls); this.appendChild(e); return e; },
  empty: function (this: Element) { this.replaceChildren(); },
  setCssStyles: function (this: HTMLElement, s: Record<string, string>) { Object.assign(this.style, s); },
  setText: function (this: Element, t: string) { this.textContent = t; },
})) if (!proto[n]) proto[n] = f;

function rng(seed: number): () => number {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const TYPES: TicketType[] = ["grilling", "research", "prototype", "task"];
const iso = "2026-01-01T00:00:00Z";
function makeMap(repo: string, mapNumber: number, n: number, rand: () => number, firstTicket: number): MapTree {
  const maxLayer = n < 5 ? 1 : n < 10 ? 2 : n < 20 ? 3 : 4;
  const layer0 = Math.max(1, Math.round(n * 0.3));
  const tickets: Ticket[] = [];
  const layers: Ticket[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (let i = 0; i < n; i++) {
    const layer = i < layer0 ? 0 : 1 + ((i - layer0) % maxLayer);
    const blockedBy: number[] = [];
    if (layer > 0) { const prev = layers[layer - 1]!; blockedBy.push(prev[Math.floor(rand() * prev.length)]!.issue.number); }
    const number = firstTicket + i;
    const ticket: Ticket = {
      repo, issue: { number, title: `ticket ${number}`, state: "open", body: null, labels: [], assignees: [], html_url: "", updated_at: iso },
      type: TYPES[Math.floor(rand() * TYPES.length)]!, mode: "either", parent: mapNumber,
      blockers: blockedBy.map((b) => ({ number: b })), blockedBy, openBlockers: blockedBy.map((b) => ({ number: b })),
      unverified: false, frontier: layer === 0, downstreamImpact: 0, layer,
    };
    layers[layer]!.push(ticket); tickets.push(ticket);
  }
  return { repo, issue: { number: mapNumber, title: `map ${mapNumber}`, state: "open", body: null, labels: ["wayfinder:map"], assignees: [], html_url: "", updated_at: iso }, tickets, layers, resolved: 0, total: n };
}

// PROTOTYPE glow-perf: ?variant=A..D (glow style, live) and ?grid&path&cull (perf flags, reload to change).
const q = new URLSearchParams(location.search);
(globalThis as any).__wfProto = { grid: q.has("grid"), edgePath: q.has("path"), cull: q.has("cull"), gravMul: q.has("grav") ? Number(q.get("grav")) : 1 };

const nMaps = Number(q.get("maps") ?? 20), size = Number(q.get("size") ?? 20);
const rand = rng(7);
const maps: MapTree[] = [];
let next = 1000;
for (let i = 0; i < nMaps; i++) { const n = Math.max(3, Math.round(size * (0.4 + rand() * 1.2))); maps.push(makeMap("o/r", 100 + i, n, rand, next)); next += n + 10; }
const nodeCount = maps.reduce((s, m) => s + m.tickets.length + 1, 0);

const host = document.getElementById("host") as HTMLElement;
const canvas = new GraphCanvas();
canvas.mount(host, maps, [], {
  app: {} as never, plugin: {} as never,
  hoverCards: { attachLive() {}, clear() {}, clearIfDetached() {} } as never,
  selectionMode: false, animate: true, aquarium: q.has("aquarium"), fromSync: false,
  selected: () => false, changed: () => false, claimedSinceLastRender: () => false, select() {}, smoothFit: true,
} as never);

// ── instrumentation ──
const acc: Record<string, { ms: number; n: number }> = {};
function wrap<T extends object>(obj: T, key: string, label: string) {
  const o = obj as Record<string, (...a: unknown[]) => unknown>;
  const orig = o[key]!;
  o[key] = function (this: unknown, ...a: unknown[]) { const t = performance.now(); const r = orig.apply(this, a); const s = (acc[label] ??= { ms: 0, n: 0 }); s.ms += performance.now() - t; s.n++; return r; };
}
const c = canvas as unknown as Record<string, any>;
wrap(c, "draw", "draw (DOM writes)");
wrap(c, "onTick", "onTick total");
wrap(c, "stepAutoFit", "stepAutoFit");
wrap(c, "confine", "confine");
wrap(c, "checkOffscreen", "checkOffscreen");
wrap(c, "drawFood", "drawFood");
function wrapForces() {
  const sim = c.sim;
  for (const name of ["radial", "charge", "link", "collide", "x", "y", "feed", "gravity", "cohesion", "current"]) {
    const f = sim.force(name);
    if (!f || f.__w) continue;
    const w: any = function (a: number) { const t = performance.now(); f(a); const s = (acc["force:" + name] ??= { ms: 0, n: 0 }); s.ms += performance.now() - t; s.n++; };
    for (const k of Object.keys(f)) w[k] = f[k];
    for (const k of Object.getOwnPropertyNames(f)) if (!(k in w)) try { w[k] = f[k]; } catch {}
    w.initialize = (n: unknown, r: unknown) => f.initialize?.(n, r);
    w.__w = true;
    sim.force(name, w);
  }
}
let frames: number[] = [];
let last = 0;
function loop(ms: number) { if (last) frames.push(ms - last); last = ms; requestAnimationFrame(loop); }
requestAnimationFrame(loop);

(window as any).perf = {
  nodeCount, maps: nMaps,
  start() { wrapForces(); for (const k of Object.keys(acc)) delete acc[k]; frames = []; },
  report() {
    const f = frames.slice().sort((a, b) => a - b);
    const avg = f.reduce((s, x) => s + x, 0) / (f.length || 1);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(acc)) out[k] = `${(v.ms / (frames.length || 1)).toFixed(2)} ms/frame (${(v.n / (frames.length || 1)).toFixed(1)} calls/frame)`;
    return { nodes: nodeCount, svgEls: document.querySelectorAll("svg *").length, frames: f.length, avgFrameMs: +avg.toFixed(1), fps: +(1000 / avg).toFixed(1), p95: +(f[Math.floor(f.length * 0.95)] ?? 0).toFixed(1), perFrame: out };
  },
};

// ── switcher bar ──
const VARIANTS: Record<string, string> = { A: "Current: drop-shadow filters", B: "Rings: translucent stroke halo", C: "Bloom: radial-gradient halo", D: "Flat neon: no glow, crisp ring" };
const keys = Object.keys(VARIANTS);
let variant = keys.includes(q.get("variant") ?? "") ? q.get("variant")! : "A";
function setVariant(v: string) { variant = v; document.body.dataset.glow = v; const u = new URL(location.href); u.searchParams.set("variant", v); history.replaceState(null, "", u); label.textContent = `${v} (${VARIANTS[v]})`; }
const bar = document.createElement("div"); bar.className = "proto-bar";
const prev = document.createElement("button"); prev.textContent = "←";
const nextBtn = document.createElement("button"); nextBtn.textContent = "→";
const label = document.createElement("span");
const hud = document.createElement("span"); hud.className = "proto-hud";
const hint = document.createElement("span"); hint.textContent = "click empty water to feed"; hint.style.color = "#777";
bar.append(prev, label, nextBtn, hud, hint);
const flagBox = document.createElement("span");
for (const f of ["grid", "path", "cull"]) {
  const l = document.createElement("label"); const c = document.createElement("input"); c.type = "checkbox"; c.checked = q.has(f);
  c.onchange = () => { const u = new URL(location.href); c.checked ? u.searchParams.set(f, "") : u.searchParams.delete(f); location.href = u.href; };
  l.append(c, f === "grid" ? " grid-collide" : f === "path" ? " path-edges" : " cull"); flagBox.append(l);
}
bar.append(flagBox);
const gl = document.createElement("label"); const gr = document.createElement("input"); gr.type = "range"; gr.min = "0"; gr.max = "2"; gr.step = "0.05";
gr.value = String((globalThis as any).__wfProto.gravMul); const gv = document.createElement("span");
const showG = () => { gv.textContent = ` gravity ×${Number(gr.value).toFixed(2)}${Number(gr.value) === 0 ? " (off)" : ""}`; };
gr.oninput = () => { (globalThis as any).__wfProto.gravMul = Number(gr.value); showG(); const u = new URL(location.href); u.searchParams.set("grav", gr.value); history.replaceState(null, "", u); (canvas as any).sim.alpha(Math.max((canvas as any).sim.alpha(), 0.3)).restart(); };
showG(); gl.append(gr, gv); bar.append(gl);
document.body.append(bar);
const cycle = (d: number) => setVariant(keys[(keys.indexOf(variant) + d + keys.length) % keys.length]!);
prev.onclick = () => cycle(-1); nextBtn.onclick = () => cycle(1);
addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") cycle(-1); if (e.key === "ArrowRight") cycle(1); });
setVariant(variant);
// Bloom gradients, one per type colour (gradient stops resolve vars where the gradient lives, so they read the root vars).
const NS = "http://www.w3.org/2000/svg";
const defs = document.createElementNS(NS, "defs");
for (const [t, v] of Object.entries({ grilling: "--wf-grilling,#3fb950", research: "--wf-research,#58a6ff", prototype: "--wf-prototype,#e3b341", task: "--wf-task,#f85149", spec: "--wf-spec,#39c5bb", impl: "--wf-impl,#e45bbd", map: "--wf-map,#a371f7", food0: "--wf-spec,#39c5bb", food1: "--wf-impl,#e45bbd", food2: "--text-normal,#dcddde", food3: "--wf-hitl,#ffb680" })) {
  defs.insertAdjacentHTML("beforeend", `<radialGradient id="bloom-${t}"><stop offset="0%" style="stop-color:var(${v});stop-opacity:.75"/><stop offset="35%" style="stop-color:var(${v});stop-opacity:.32"/><stop offset="70%" style="stop-color:var(${v});stop-opacity:.09"/><stop offset="100%" style="stop-color:var(${v});stop-opacity:0"/></radialGradient>`);
}
host.querySelector("svg")?.prepend(defs);
// live readout: frame ms and fps, once a second
let acc2: number[] = []; let lastT = 0;
(function tickHud(t: number) { if (lastT) acc2.push(t - lastT); lastT = t; requestAnimationFrame(tickHud); })(0);
setInterval(() => { if (!acc2.length) return; const a = acc2.reduce((x, y) => x + y, 0) / acc2.length; hud.textContent = `${nodeCount} nodes · ${a.toFixed(0)} ms/frame · ${(1000 / a).toFixed(0)} fps`; acc2 = []; }, 1000);

