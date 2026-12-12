import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  CENTRE_GRAVITY,
  EDGE_PUSH,
  edgeRepulsion,
  mapGravity,
  type GravityNode,
} from '../src/domain/map-gravity'

const hub = (x: number, y: number): GravityNode => ({ x, y, vx: 0, vy: 0 })
const middle =
  (aspect = 1) =>
  () => ({ x: 0, y: 0, aspect })

test('two equal maps are pulled toward each other and toward the center', () => {
  const a = hub(-500, 0)
  const b = hub(500, 0)
  mapGravity(
    () => [
      { hub: a, mass: 10 },
      { hub: b, mass: 10 },
    ],
    middle(),
  )(1)
  assert.ok(a.vx! > 0 && b.vx! < 0, 'both move inward')
  assert.ok(Math.abs(a.vx! + b.vx!) < 1e-9, 'equal and opposite')
  assert.equal(a.vy, 0)
})

test('a map is pulled in proportion to its size, so big maps are not left behind', () => {
  const big = hub(-600, 0)
  const small = hub(600, 0)
  // Only the center acts on a lone map each: compare each against the same pull.
  mapGravity(() => [{ hub: big, mass: 20 }], middle())(1)
  mapGravity(() => [{ hub: small, mass: 2 }], middle())(1)
  assert.ok(Math.abs(big.vx! / -small.vx! - 10) < 1e-9)
})

test('the pull between maps grows with distance', () => {
  const near = hub(400, 0)
  const far = hub(800, 0)
  const anchor = (): GravityNode => hub(0, 0) // at the center, so the center adds nothing
  const a1 = anchor()
  const a2 = anchor()
  mapGravity(
    () => [
      { hub: a1, mass: 10 },
      { hub: near, mass: 10 },
    ],
    middle(),
  )(1)
  mapGravity(
    () => [
      { hub: a2, mass: 10 },
      { hub: far, mass: 10 },
    ],
    middle(),
  )(1)
  assert.ok(Math.abs(a2.vx! / a1.vx! - 2) < 1e-9, 'twice as far, twice the pull')
})

test('the center pull is shaped like the view: weaker sideways in a wide view', () => {
  const aspect = 2
  const side = hub(aspect * 600, 0)
  const above = hub(0, 600)
  mapGravity(() => [{ hub: side, mass: 5 }], middle(aspect))(1)
  mapGravity(() => [{ hub: above, mass: 5 }], middle(aspect))(1)
  assert.ok(Math.abs(-side.vx! / -above.vy! - 1 / aspect) < 1e-9)
  assert.ok(Math.abs(side.vy!) < 1e-9 && Math.abs(above.vx!) < 1e-9)
})

test('the center pull eases off near the middle and is capped by mass far away', () => {
  const near = hub(30, 0)
  const far = hub(5000, 0)
  mapGravity(() => [{ hub: near, mass: 1 }], middle())(1)
  mapGravity(() => [{ hub: far, mass: 1 }], middle())(1)
  assert.ok(-near.vx! < -far.vx! * 0.2)
  assert.ok(Math.abs(-far.vx! - CENTRE_GRAVITY) < 1e-9)
})

test('a held hub is left alone, and the force scales with alpha', () => {
  const held = { ...hub(-500, 0), fx: -500, fy: 0 }
  const free = hub(500, 0)
  const free2 = hub(500, 0)
  mapGravity(
    () => [
      { hub: held, mass: 4 },
      { hub: free, mass: 4 },
    ],
    middle(),
  )(1)
  mapGravity(
    () => [
      { hub: { ...held }, mass: 4 },
      { hub: free2, mass: 4 },
    ],
    middle(),
  )(0.5)
  assert.equal(held.vx, 0)
  assert.ok(Math.abs(free2.vx! * 2 - free.vx!) < 1e-9)
})

test('a map that has faded to nothing neither pulls nor is pulled', () => {
  const ghost = hub(-500, 0)
  const stay = hub(500, 0)
  mapGravity(
    () => [
      { hub: ghost, mass: 0 },
      { hub: stay, mass: 10 },
    ],
    middle(),
  )(1)
  assert.equal(ghost.vx, 0)
  // Only the center acts on the one that stays: nothing from the ghost.
  const alone = hub(500, 0)
  mapGravity(() => [{ hub: alone, mass: 10 }], middle())(1)
  assert.ok(Math.abs(stay.vx! - alone.vx!) < 1e-9)
})

const frame = { l: 0, t: 0, r: 2000, b: 1000, k: 1 }

test('edges push hubs inward, hardest at the edge and fading fast', () => {
  const atEdge = hub(0, 500)
  const inside = hub(120, 500)
  const deep = hub(1000, 500)
  edgeRepulsion(
    () => [atEdge, inside, deep],
    () => frame,
  )(1)
  assert.ok(atEdge.vx! > inside.vx! && inside.vx! > 0)
  assert.ok(Math.abs(deep.vx!) < 1e-4, 'the middle feels the two sides equally')
  assert.ok(
    Math.abs(atEdge.vx! - EDGE_PUSH * 0.5) < 1e-4,
    'a side edge of a 2:1 view pushes at half strength',
  )
})

test('a longer edge pushes harder than a shorter one', () => {
  const side = hub(0, 500) // left edge: 1000 long
  const top = hub(1000, 0) // top edge: 2000 long
  edgeRepulsion(
    () => [side, top],
    () => frame,
  )(1)
  assert.ok(Math.abs(top.vy! / side.vx! - 2) < 1e-4, 'twice the length, twice the push')
})

test('a hub past the edge is pushed back, and a held one is not', () => {
  const out = hub(-300, 500)
  const held = { ...hub(-300, 500), fx: -300, fy: 500 }
  edgeRepulsion(
    () => [out, held],
    () => frame,
  )(1)
  assert.ok(out.vx! > 0)
  assert.equal(held.vx, 0)
})

test('no frame (view not laid out), no push', () => {
  const h = hub(0, 0)
  edgeRepulsion(
    () => [h],
    () => null,
  )(1)
  assert.equal(h.vx, 0)
})

test('a scale of one is the classic pull, and half of it is half the pull', () => {
  const run = (scale?: () => number): number => {
    const a = hub(-500, 0)
    const b = hub(500, 0)
    mapGravity(
      () => [
        { hub: a, mass: 10 },
        { hub: b, mass: 10 },
      ],
      middle(),
      scale,
    )(1)
    return a.vx!
  }
  const classic = run()
  assert.equal(
    run(() => 1),
    classic,
  )
  assert.ok(Math.abs(run(() => 0.5) - classic / 2) < 1e-9)
})

test('the map-to-map pull has its own scale: at 0 a hub moves as if it were alone', () => {
  const together: GravityNode = hub(-300, 80)
  const other: GravityNode = hub(400, -60)
  const alone: GravityNode = hub(-300, 80)
  mapGravity(
    () => [
      { hub: together, mass: 10 },
      { hub: other, mass: 10 },
    ],
    middle(),
    () => 1,
    () => 0,
  )(1)
  mapGravity(
    () => [{ hub: alone, mass: 10 }],
    middle(),
    () => 1,
  )(1)
  assert.equal(together.vx, alone.vx)
  assert.equal(together.vy, alone.vy)
  assert.ok(alone.vx! > 0, 'and the center still pulls it')
  const paired: GravityNode = hub(-300, 80)
  mapGravity(
    () => [
      { hub: paired, mass: 10 },
      { hub: hub(400, -60), mass: 10 },
    ],
    middle(),
    () => 1,
  )(1)
  assert.notEqual(paired.vx, alone.vx, 'with the default pair scale the other map does pull')
})
