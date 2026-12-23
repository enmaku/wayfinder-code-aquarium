import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  confineToFrame,
  steerFromWalls,
  WallUnstick,
  TANK_PAD,
  type TankBox,
  type TankFrame,
  type TankNode,
} from '../src/domain/aquarium-tank'

/** A 1000x600 view at zoom 1, origin top-left. */
const frame: TankFrame = { l: 0, t: 0, r: 1000, b: 600, k: 1 }
const dot: TankBox = { l: -10, r: 10, t: -10, b: 10 }
const n = (x: number, y: number, vx = 0, vy = 0): TankNode => ({ x, y, vx, vy })

test('a node inside the view is left alone', () => {
  const a = n(500, 300, 2, -1)
  assert.equal(
    confineToFrame([a], frame, () => dot),
    0,
  )
  assert.deepEqual([a.x, a.y, a.vx, a.vy], [500, 300, 2, -1])
})

test('a node past any edge is put back inside, whole: its extent, not just its center', () => {
  const left = n(-50, 300)
  const right = n(1200, 300)
  const top = n(500, -9)
  const bottom = n(500, 900)
  assert.equal(
    confineToFrame([left, right, top, bottom], frame, () => dot),
    4,
  )
  assert.equal(left.x, 10 + TANK_PAD)
  assert.equal(right.x, 1000 - 10 - TANK_PAD)
  assert.equal(top.y, 10 + TANK_PAD)
  assert.equal(bottom.y, 600 - 10 - TANK_PAD)
})

test('a wide label keeps the whole label on screen', () => {
  const ticket: TankBox = { l: -8, r: 60, t: -8, b: 8 } // dot plus a label to the right
  const a = n(990, 300)
  confineToFrame([a], frame, () => ticket)
  assert.equal(a.x, 1000 - 60 - TANK_PAD)
})

test('hitting a wall removes the outward speed only, so a node slides along it', () => {
  const a = n(1100, 300, 5, 3)
  confineToFrame([a], frame, () => dot)
  assert.equal(a.vx, 0, 'no more going out')
  assert.equal(a.vy, 3, 'still sliding along the wall')
  const back = n(-30, 300, 4, 0) // moving back inward keeps its speed
  confineToFrame([back], frame, () => dot)
  assert.equal(back.vx, 4)
})

test('held (dragged) nodes are kept inside the view too', () => {
  const a: TankNode = { x: 1100, y: 100, vx: 0, vy: 0, fx: 1100, fy: 100 }
  confineToFrame([a], frame, () => dot)
  assert.equal(a.fx, 1000 - 10 - TANK_PAD)
  assert.equal(a.fy, 100)
})

test('the margin is the same on screen at any zoom', () => {
  for (const k of [0.5, 2]) {
    const a = n(-999, 300 / k)
    confineToFrame([a], { l: 0, t: 0, r: 1000 / k, b: 600 / k, k }, () => ({
      l: 0,
      r: 0,
      t: 0,
      b: 0,
    }))
    assert.ok(Math.abs((a.x ?? 0) * k - TANK_PAD) < 1e-9)
  }
})

test('a view too small for a node centers it instead of flipping it between walls', () => {
  const a = n(5, 5)
  confineToFrame([a], { l: 0, t: 0, r: 20, b: 20, k: 1 }, () => ({ l: -30, r: 30, t: -30, b: 30 }))
  assert.equal(a.x, 10)
  assert.equal(a.y, 10)
})

test("zooming in carries nodes on the wall's side along with it", () => {
  const a = n(900, 300)
  confineToFrame([a], { l: 0, t: 0, r: 500, b: 300, k: 2 }, () => dot)
  assert.ok((a.x ?? 0) <= 500, 'pulled into the smaller view')
})

/** Run a fish at a wall with d3's velocity decay; returns the closest it got and its final velocity. */
function approach(x0: number, y0: number, vx: number, vy: number, ticks = 600) {
  const a = n(x0, y0, vx, vy)
  let minGap = Infinity
  for (let i = 0; i < ticks; i++) {
    steerFromWalls(
      [a],
      frame,
      () => dot,
      () => 'a',
    )
    a.x! += a.vx!
    a.y! += a.vy!
    a.vx! *= 0.6
    a.vy! *= 0.6
    minGap = Math.min(minGap, 1000 - 10 - TANK_PAD - a.x!)
  }
  return { a, minGap }
}

test('a fish heading straight at a wall slows and stops short of it', () => {
  const { a, minGap } = approach(800, 300, 12, 0)
  assert.ok(minGap > 0, `touched the wall (gap ${minGap})`)
  assert.ok(a.x! < 1000 - 10 - TANK_PAD)
})

test('a fish heading at a wall at an angle arcs away along it, keeping its sideways momentum', () => {
  const a = n(700, 300, 8, 4)
  let minGap = Infinity
  let maxY = 300
  for (let i = 0; i < 80; i++) {
    steerFromWalls(
      [a],
      frame,
      () => dot,
      () => 'a',
    )
    a.x! += a.vx!
    a.y! += a.vy!
    a.vx! *= 0.6
    a.vy! *= 0.6
    minGap = Math.min(minGap, 1000 - 10 - TANK_PAD - a.x!)
    maxY = Math.max(maxY, a.y!)
  }
  assert.ok(minGap > 0, `touched the wall (gap ${minGap})`)
  assert.ok(maxY > 300, 'kept drifting downward along the wall')
})

test('a fish already on a wall is eased outward', () => {
  const a = n(1000 - 10 - TANK_PAD, 300, 1, 0)
  steerFromWalls(
    [a],
    frame,
    () => dot,
    () => 'a',
  )
  assert.ok(a.vx! < 0)
})

test('a fish away from the walls or moving off them is left alone', () => {
  const a = n(500, 300, 1, 1)
  assert.equal(
    steerFromWalls(
      [a],
      frame,
      () => dot,
      () => 'a',
    ),
    0,
  )
  assert.deepEqual([a.vx, a.vy], [1, 1])
  const b = n(990 - 10, 300, -3, 0)
  assert.equal(
    steerFromWalls(
      [b],
      frame,
      () => dot,
      () => 'a',
    ),
    0,
  )
})

test('a fish stuck on a wall for 2s swims directly away, and keeps going once clear', () => {
  const u = new WallUnstick(2000, 3000, 3)
  const a = n(1000 - 10 - TANK_PAD, 300)
  const g = () => 'a'
  assert.equal(
    u.step([a], frame, () => dot, g, 0),
    0,
  )
  assert.equal(
    u.step([a], frame, () => dot, g, 1900),
    0,
  )
  assert.equal(a.vx, 0)
  assert.equal(
    u.step([a], frame, () => dot, g, 2000),
    1,
  )
  assert.equal(a.vx, -3)
  a.x = 500
  a.vx = 0
  assert.equal(
    u.step([a], frame, () => dot, g, 3000),
    1,
  )
  assert.equal(a.vx, -3)
  a.vx = 0
  assert.equal(
    u.step([a], frame, () => dot, g, 5100),
    0,
  )
  assert.equal(a.vx, 0)
})

test('leaving the wall before 2s resets the stuck timer', () => {
  const u = new WallUnstick(2000, 3000, 3)
  const a = n(1000 - 10 - TANK_PAD, 300)
  const g = () => 'a'
  u.step([a], frame, () => dot, g, 0)
  a.x = 500
  u.step([a], frame, () => dot, g, 1500)
  a.x = 1000 - 10 - TANK_PAD
  u.step([a], frame, () => dot, g, 1600)
  assert.equal(
    u.step([a], frame, () => dot, g, 3000),
    0,
  )
  assert.equal(a.vx, 0)
})
