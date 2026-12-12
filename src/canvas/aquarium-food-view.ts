/**
 * Draws the aquarium's food (see aquarium-food.ts) as SVG in a layer of the graph's viewport: tiny
 * glowing graphs, the rings and crumbs of bites. Look comes from the .wf-food* classes in styles.css
 * (the glow is the halo circle's gradient fill); only geometry and opacity are set here, per frame. The layer ignores pointer events.
 */
import { FOOD, pelletLook, pelletSize, type AquariumFood, type FoodCrumb, type FoodNode, type FoodRing, type Pellet } from "../domain/aquarium-food";

const SVG_NS = "http://www.w3.org/2000/svg";
const num = (n: number): string => String(Math.round(n * 100) / 100);

function el<T extends SVGElement>(parent: Element, tag: string, cls: string): T {
  const e = document.createElementNS(SVG_NS, tag) as T;
  e.setAttribute("class", cls);
  parent.appendChild(e);
  return e;
}

interface PelletEls {
  g: SVGGElement;
  halo: SVGCircleElement;
  edges: SVGPathElement;
  dots: SVGCircleElement[];
  /** Size and node count last written, so unchanged geometry costs no DOM writes. */
  m: number;
  nodes: number;
}

export class FoodView<N extends FoodNode> {
  private pellets = new Map<Pellet, PelletEls>();
  private rings = new Map<FoodRing, SVGCircleElement>();
  private crumbs = new Map<FoodCrumb, SVGCircleElement>();

  constructor(
    private layer: SVGGElement,
    private food: AquariumFood<N>,
  ) {}

  /** Bring the layer in line with the food's state at time `now` (ms). */
  render(now: number): void {
    const live = new Set<Pellet>();
    for (const p of this.food.pellets) {
      if (now < p.born) continue;
      live.add(p);
      let els = this.pellets.get(p);
      if (!els) {
        const g = el<SVGGElement>(this.layer, "g", `wf-food wf-food-c${p.color}`);
        const halo = el<SVGCircleElement>(g, "circle", "wf-food-halo");
        const edges = el<SVGPathElement>(g, "path", "wf-food-edge");
        const dots = p.shape.pts.map((_, i) => {
          const c = el<SVGCircleElement>(g, "circle", "wf-food-dot");
          c.setAttribute("r", num(p.shape.r[i]!));
          return c;
        });
        els = { g, halo, edges, dots, m: -1, nodes: -1 };
        this.pellets.set(p, els);
      }
      const look = pelletLook(p, now);
      const m = pelletSize(p);
      const bob = Math.sin(now / 600 + p.phase);
      els.g.setAttribute(
        "transform",
        `translate(${num(p.x + bob * 1.2)},${num(p.y + bob * 0.8)}) scale(${num(look.scale)}) rotate(${num((look.spin * 180) / Math.PI)})`,
      );
      els.g.setAttribute("opacity", num(look.alpha));
      if (m !== els.m || look.nodes !== els.nodes) {
        els.m = m;
        els.nodes = look.nodes;
        let d = "";
        for (const [i, j] of p.shape.edges) {
          if (i < look.nodes && j < look.nodes) {
            const a = p.shape.pts[i]!;
            const b = p.shape.pts[j]!;
            d += `M${num(a[0] * m)} ${num(a[1] * m)}L${num(b[0] * m)} ${num(b[1] * m)}`;
          }
        }
        els.edges.setAttribute("d", d);
        let reach = 0;
        els.dots.forEach((c, i) => {
          const pt = p.shape.pts[i]!;
          c.setAttribute("cx", num(pt[0] * m));
          c.setAttribute("cy", num(pt[1] * m));
          c.setAttribute("visibility", i < look.nodes ? "visible" : "hidden");
          if (i < look.nodes) reach = Math.max(reach, Math.hypot(pt[0], pt[1]) * m);
        });
        els.halo.setAttribute("r", num((reach + 4) * 1.5));
      }
    }
    for (const [p, els] of this.pellets) {
      if (!live.has(p)) {
        els.g.remove();
        this.pellets.delete(p);
      }
    }

    const liveRings = new Set<FoodRing>();
    for (const r of this.food.rings) {
      const a = (now - r.t) / FOOD.ringMs;
      if (a < 0 || a >= 1) continue;
      liveRings.add(r);
      let c = this.rings.get(r);
      if (!c) {
        c = el<SVGCircleElement>(this.layer, "circle", `wf-food-ring wf-food-c${r.color}`);
        this.rings.set(r, c);
      }
      c.setAttribute("cx", num(r.x));
      c.setAttribute("cy", num(r.y));
      c.setAttribute("r", num(6 + a * 22));
      c.setAttribute("opacity", num(0.7 * (1 - a)));
    }
    for (const [r, c] of this.rings) {
      if (!liveRings.has(r)) {
        c.remove();
        this.rings.delete(r);
      }
    }

    const liveCrumbs = new Set<FoodCrumb>();
    for (const k of this.food.crumbs) {
      const age = now - k.t;
      if (age < 0 || age >= k.max) continue;
      liveCrumbs.add(k);
      let c = this.crumbs.get(k);
      if (!c) {
        c = el<SVGCircleElement>(this.layer, "circle", `wf-food-crumb wf-food-c${k.color}`);
        c.setAttribute("r", "1.4");
        this.crumbs.set(k, c);
      }
      c.setAttribute("cx", num(k.x + (k.vx * age) / 16.7));
      c.setAttribute("cy", num(k.y + (k.vy * age) / 16.7));
      c.setAttribute("opacity", num(1 - age / k.max));
    }
    for (const [k, c] of this.crumbs) {
      if (!liveCrumbs.has(k)) {
        c.remove();
        this.crumbs.delete(k);
      }
    }
  }

  /** Forget the drawn elements (the layer was rebuilt or is going away). */
  reset(): void {
    this.layer.replaceChildren();
    this.pellets.clear();
    this.rings.clear();
    this.crumbs.clear();
  }
}
