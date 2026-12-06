/**
 * PROTOTYPE harness: mounts the plugin's real GraphCanvas (src/graph.ts) on fake maps in
 * a plain browser page, with `obsidian` stubbed, to check its behaviour without Obsidian.
 */
import { GraphCanvas } from "../../src/graph";
import type { MapTree, Ticket, TicketType } from "../../src/model";

// Obsidian adds these to every Element.
const proto = Element.prototype as unknown as Record<string, unknown>;
proto.addClass = function (this: Element, c: string) { this.classList.add(c); };
proto.removeClass = function (this: Element, c: string) { this.classList.remove(c); };
proto.toggleClass = function (this: Element, c: string, on: boolean) { this.classList.toggle(c, on); };
proto.setAttr = function (this: Element, k: string, v: string) { this.setAttribute(k, v); };

function rng(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
    if (layer > 0) {
      const prev = layers[layer - 1]!;
      blockedBy.push(prev[Math.floor(rand() * prev.length)]!.issue.number);
    }
    const number = firstTicket + i;
    const ticket: Ticket = {
      repo,
      issue: { number, title: `t${number}`, state: "open", body: null, labels: [], assignees: [], html_url: "", updated_at: iso },
      type: TYPES[Math.floor(rand() * TYPES.length)]!,
      mode: "either",
      parent: mapNumber,
      blockers: blockedBy.map((b) => ({ number: b })),
      blockedBy,
      openBlockers: blockedBy.map((b) => ({ number: b })),
      unverified: false,
      frontier: layer === 0,
      downstreamImpact: 0,
      layer,
    };
    layers[layer]!.push(ticket);
    tickets.push(ticket);
  }
  return {
    repo,
    issue: { number: mapNumber, title: `map ${mapNumber}`, state: "open", body: null, labels: ["wayfinder:map"], assignees: [], html_url: "", updated_at: iso },
    tickets,
    layers,
    resolved: 0,
    total: n,
  };
}

const SIZES = [38, 21, 15, 12, 9, 7, 5, 4, 3];
export function makeMaps(sizes = SIZES): MapTree[] {
  const rand = rng(7);
  let next = 1000;
  return sizes.map((n, i) => {
    const map = makeMap("o/r", 100 + i, n, rand, next);
    next += n + 10;
    return map;
  });
}

const host = document.getElementById("host") as HTMLElement;
const canvas = new GraphCanvas();
let maps = makeMaps();
const dropped = new Set<number>();
const log: string[] = [];

function mount(): void {
  canvas.mount(host, maps.filter((m) => !dropped.has(m.issue.number)), [], {
    app: {} as never,
    plugin: {} as never,
    hoverCards: { attachLive() {}, clear() {}, clearIfDetached() {} } as never,
    selectionMode: false,
    animate: true,
    aquarium: new URLSearchParams(location.search).has("aquarium"),
    fromSync: false,
    selected: () => false,
    changed: () => false,
    claimedSinceLastRender: () => false,
    select() {},
    smoothFit: true,
    celebrated: (id) => {
      log.push(`celebrated ${id}`);
      canvas.fadeOutMap(id, () => {
        dropped.add(Number(id.split("#")[1]));
        log.push(`dropped ${id}`);
        mount();
      });
    },
  });
}

/** Close a map (and its tickets) as a sync would, so the canvas celebrates it, fades it out and drops it. */
function complete(number: number): void {
  maps = maps.map((m) =>
    m.issue.number !== number
      ? m
      : { ...m, issue: { ...m.issue, state: "closed" as const }, tickets: m.tickets.map((t) => ({ ...t, issue: { ...t.issue, state: "closed" as const } })) },
  );
  mount();
}

(window as unknown as { h: unknown }).h = { canvas, complete, mount, log, get maps() { return maps; }, add(n: number) { const rand = rng(Math.floor(Math.random() * 1e9)); const num = 200 + maps.length + Math.floor(rand() * 500); maps = [...maps, makeMap("o/r", num, n, rand, 5000 + num * 100)]; mount(); } };
mount();
