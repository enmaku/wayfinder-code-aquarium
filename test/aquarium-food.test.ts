import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  createAquariumFood,
  FOOD,
  makeShape,
  pelletLook,
  type FoodNode,
} from '../src/domain/aquarium-food'

interface N extends FoodNode {
  hub: boolean
  map: string | null
  vx: number
  vy: number
}

const node = (id: string, hub: boolean, map: string | null, x = 0, y = 0): N => ({
  id,
  hub,
  map,
  x,
  y,
  vx: 0,
  vy: 0,
  r: hub ? 20 : 6,
})

/** mulberry32: a fixed seed gives the same drops every time. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function make(nodes: N[], clock: { ms: number }) {
  const food = createAquariumFood<N>({
    isHub: (n) => n.hub,
    mapOf: (n) => n.map,
    now: () => clock.ms,
    rand: seeded(3),
  })
  food.force.initialize(nodes)
  return food
}

/** One pellet exactly at (x, y), whole and already landed. */
function plant(food: ReturnType<typeof make>, clock: { ms: number }, x: number, y: number): void {
  food.drop(x, y, 1, 1)
  const p = food.pellets[0]!
  p.x = x
  p.y = y
  p.size = 1 // a pellet is worth exactly one meal
  clock.ms = p.born // landed
}

test('a click drops about half a pellet per map on screen, at least one', () => {
  const clock = { ms: 0 }
  const food = make([], clock)
  assert.equal(food.drop(0, 0, 9, 1), 5)
  assert.equal(food.drop(0, 0, 8, 1), 4)
  assert.equal(food.drop(0, 0, 1, 1), 1)
  assert.equal(food.drop(0, 0, 0, 1), 1)
  assert.equal(food.pellets.length, 11)
})

test('the scatter is the same size on screen at any zoom', () => {
  const far = Math.max(
    ...(() => {
      const f = make([], { ms: 0 })
      f.drop(0, 0, 400, 0.5)
      return f.pellets.map((p) => Math.hypot(p.x, p.y))
    })(),
  )
  const near = Math.max(
    ...(() => {
      const f = make([], { ms: 0 })
      f.drop(0, 0, 400, 2)
      return f.pellets.map((p) => Math.hypot(p.x, p.y))
    })(),
  )
  assert.ok(far <= FOOD.spread / 0.5 && near <= FOOD.spread / 2)
  assert.ok(far > near * 2, 'zoomed out the same screen spread covers more of the graph')
})

test('a hungry hub is steered toward the nearest pellet; tickets are left alone', () => {
  const clock = { ms: 0 }
  const hub = node('m', true, 'm', 0, 0)
  const tail = node('t', false, 'm', 10, 10)
  const food = make([hub, tail], clock)
  plant(food, clock, 200, 0)
  food.force(1)
  assert.ok(hub.vx > 0 && Math.abs(hub.vy) < 1e-9, 'hub pushed toward the food')
  assert.equal(tail.vx, 0)
  assert.equal(tail.vy, 0)
})

test('a longer tail makes the hub push harder, up to a cap', () => {
  const push = (tails: number): number => {
    const clock = { ms: 0 }
    const hub = node('m', true, 'm')
    const ns = [hub, ...Array.from({ length: tails }, (_, i) => node(`t${i}`, false, 'm', 5, 5))]
    const food = make(ns, clock)
    plant(food, clock, 300, 0)
    food.force(1)
    return hub.vx
  }
  assert.ok(push(8) > push(0))
  assert.equal(push(20), push(8))
})

test('a hub being dragged (pinned) is not steered', () => {
  const clock = { ms: 0 }
  const hub = node('m', true, 'm')
  hub.fx = 0
  const food = make([hub], clock)
  plant(food, clock, 200, 0)
  food.force(1)
  assert.equal(hub.vx, 0)
})

test('pellets that have not landed yet are ignored', () => {
  const clock = { ms: 0 }
  const hub = node('m', true, 'm')
  const food = make([hub], clock)
  food.drop(200, 0, 1, 1)
  food.pellets[0]!.born = 1000
  food.force(1)
  assert.equal(hub.vx, 0)
})

test('a hub in reach eats, a pellet that is finished disappears, and the hub is fed', () => {
  const clock = { ms: 0 }
  const hub = node('m', true, 'm', 0, 0)
  const food = make([hub], clock)
  plant(food, clock, 5, 0)
  const before = food.pellets[0]!.food
  clock.ms += 50
  food.force(1)
  assert.ok(food.pellets[0]!.food < before, 'it took a bite')
  for (let i = 0; i < 60 && food.pellets.length; i++) {
    clock.ms += 50
    food.force(1)
  }
  assert.equal(food.pellets.length, 0, 'eaten away')
  assert.ok(food.crumbs.length > 0, 'bites throw crumbs')
})

test('a map stops hunting after its meals and starts again when the oldest ages out', () => {
  const clock = { ms: 0 }
  const hub = node('m', true, 'm', 0, 0)
  const food = make([hub], clock)
  // Feed it MAX_MEALS pellets, one at a time.
  for (let i = 0; i < FOOD.maxMeals; i++) {
    plant(food, clock, 2, 0)
    for (let k = 0; k < 200 && food.pellets.length; k++) {
      clock.ms += 50
      food.force(1)
    }
    assert.equal(food.pellets.length, 0)
  }
  assert.ok(food.full('m'), 'full')
  hub.vx = 0
  hub.vy = 0
  plant(food, clock, 300, 0)
  clock.ms += 10
  food.force(1)
  assert.equal(hub.vx, 0, 'a full map ignores food')
  clock.ms += FOOD.windowMs
  assert.ok(!food.full('m'), 'meals age out')
})

test('uneaten pellets vanish after the window and fade over the last stretch', () => {
  const clock = { ms: 0 }
  const food = make([node('m', true, 'm', 9999, 9999)], clock)
  plant(food, clock, 0, 0)
  const p = food.pellets[0]!
  assert.equal(pelletLook(p, p.born + 5000).alpha, 1)
  const fading = pelletLook(p, p.born + FOOD.windowMs - FOOD.fadeMs / 2).alpha
  assert.ok(fading > 0 && fading < 1)
  clock.ms = p.born + FOOD.windowMs + 1
  food.force(1)
  assert.equal(food.pellets.length, 0)
})

test("food ignores everything about a map's tail: only hubs are moved", () => {
  const clock = { ms: 0 }
  const tail = node('t', false, 'm', 0, 0)
  const food = make([tail], clock)
  plant(food, clock, 3, 0)
  clock.ms += 100
  food.force(1)
  assert.equal(food.pellets[0]!.food, 1, 'no hub, nothing eats')
  assert.equal(food.pellets[0]!.x, 3)
})

test('every pellet shape is a small connected graph that stays connected as it is eaten', () => {
  const kinds = new Set<string>()
  for (let seed = 0; seed < 1000; seed++) {
    const s = makeShape(seed)
    assert.ok(s.pts.length >= 2 && s.pts.length <= 6, `2 to 6 nodes (seed ${seed})`)
    assert.equal(s.r.length, s.pts.length)
    for (const [a, b] of s.edges) assert.ok(a < s.pts.length && b < s.pts.length && a !== b)
    for (let n = 2; n <= s.pts.length; n++) {
      // Nodes 0..n-1 joined by the edges among them: one component.
      const seen = new Set([0])
      for (let pass = 0; pass < n; pass++) {
        for (const [a, b] of s.edges)
          if (a < n && b < n && (seen.has(a) || seen.has(b))) {
            seen.add(a)
            seen.add(b)
          }
      }
      assert.equal(seen.size, n, `connected prefix of ${n} (seed ${seed})`)
    }
    kinds.add(`${s.pts.length}:${s.edges.length}`)
  }
  assert.ok(kinds.size >= 6, 'a good variety of shapes')
  assert.deepEqual(makeShape(7), makeShape(7), 'deterministic')
})

test('a pellet shows fewer nodes as it is eaten, never fewer than one', () => {
  const clock = { ms: 0 }
  const food = make([], clock)
  plant(food, clock, 0, 0)
  const p = food.pellets[0]!
  const total = p.shape.pts.length
  assert.equal(pelletLook(p, p.born + 1000).nodes, total)
  p.food = 0.5
  assert.ok(pelletLook(p, p.born + 1000).nodes < total)
  p.food = 0.01
  assert.equal(pelletLook(p, p.born + 1000).nodes, 1)
})

test('clear removes food and forgets meals', () => {
  const clock = { ms: 0 }
  const hub = node('m', true, 'm')
  const food = make([hub], clock)
  plant(food, clock, 1, 0)
  food.clear()
  assert.equal(food.pellets.length, 0)
  assert.equal(food.rings.length, 0)
})

test('food lands inside the allowed area, and food outside it (the view moved) is ignored', () => {
  const clock = { ms: 0 }
  let area: { l: number; t: number; r: number; b: number } | null = { l: 0, t: 0, r: 300, b: 300 }
  const hub = node('m', true, 'm', 150, 150)
  const food = createAquariumFood<N>({
    isHub: (n) => n.hub,
    mapOf: (n) => n.map,
    now: () => clock.ms,
    rand: seeded(5),
    area: () => area,
  })
  food.force.initialize([hub])
  food.drop(290, 290, 40, 1) // a click near the corner scatters food well past it
  for (const p of food.pellets)
    assert.ok(p.x >= 0 && p.x <= 300 && p.y >= 0 && p.y <= 300, 'clamped into the area')
  clock.ms = 1000
  food.force(1)
  assert.ok(hub.vx !== 0 || hub.vy !== 0, 'hunts food inside the area')
  hub.vx = 0
  hub.vy = 0
  area = { l: 5000, t: 5000, r: 5100, b: 5100 } // the view moved away
  food.force(1)
  assert.equal(hub.vx, 0)
  assert.equal(hub.vy, 0)
})
