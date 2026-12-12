import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  aquariumCurrent,
  DEFAULT_AQUARIUM,
  type AquariumSettings,
} from '../src/domain/aquarium-current'

interface N {
  id: string
  hub: boolean
  map: string | null
  x: number
  y: number
  vx: number
  vy: number
  fx?: number | null
}

const node = (id: string, hub: boolean, map: string | null, x = 100, y = 100): N => ({
  id,
  hub,
  map,
  x,
  y,
  vx: 0,
  vy: 0,
})

/** mulberry32: a fixed seed gives the same currents every time. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const quiet: AquariumSettings = {
  ...DEFAULT_AQUARIUM,
  swims: false,
  balance: false,
  strength: 100,
  tailPct: 100,
}

function make(nodes: N[], settings: AquariumSettings, clock: { ms: number }, seed = 1) {
  const f = aquariumCurrent<N>({
    isHub: (n) => n.hub,
    mapOf: (n) => n.map,
    settings: () => settings,
    now: () => clock.ms,
    rand: seeded(seed),
  })
  f.initialize(nodes)
  return f
}

test('the current carries a hub and pushes its tail the opposite way', () => {
  const hub = node('m', true, 'm')
  const tail = node('t', false, 'm')
  make([hub, tail], quiet, { ms: 0 })(1)
  assert.ok(Math.hypot(hub.vx, hub.vy) > 0, 'hub is pushed')
  assert.ok(
    Math.abs(tail.vx + hub.vx) < 1e-12 && Math.abs(tail.vy + hub.vy) < 1e-12,
    'tail gets the opposite push',
  )
})

test("balance boosts the hub by the tail's total reversed push", () => {
  const run = (balance: boolean): number => {
    const hub = node('m', true, 'm')
    const tails = [node('a', false, 'm'), node('b', false, 'm'), node('c', false, 'm')]
    make([hub, ...tails], { ...quiet, balance }, { ms: 0 })(1)
    return hub.vx
  }
  assert.ok(Math.abs(run(true) - 4 * run(false)) < 1e-12)
})

test('held nodes and orphans are left alone', () => {
  const held = { ...node('h', true, 'h'), fx: 5 }
  const orphan = node('o', false, null)
  make([held, orphan], quiet, { ms: 0 })(1)
  assert.deepEqual([held.vx, held.vy, orphan.vx, orphan.vy], [0, 0, 0, 0])
})

test('a swim heads within 45° of the current, and eases in and out', () => {
  // Same seed, so both forces share the same currents. B shows the current's direction at the hub;
  // A (current off, wiggle off, no tail) shows only the swim.
  const swimOnly: AquariumSettings = {
    ...DEFAULT_AQUARIUM,
    strength: 0,
    wiggle: 0,
    swimTrail: 0,
    swims: true,
    swimFreq: 1e6,
    balance: false,
  }
  const currentOnly: AquariumSettings = { ...quiet, strength: 1, tailPct: 0 }
  const hubA = node('m', true, 'm')
  const hubB = node('m', true, 'm')
  const clockA = { ms: 0 }
  const clockB = { ms: 0 }
  const a = make([hubA], swimOnly, clockA, 7)
  const b = make([hubB], currentOnly, clockB, 7)
  let seen = 0
  const speeds: number[] = []
  for (let ms = 0; ms <= 8000; ms += 250) {
    clockA.ms = clockB.ms = ms
    hubA.vx = hubA.vy = hubB.vx = hubB.vy = 0
    a(1)
    b(1)
    const sa = Math.hypot(hubA.vx, hubA.vy)
    speeds.push(sa)
    if (sa < 1e-9) continue
    seen++
    const cos = (hubA.vx * hubB.vx + hubA.vy * hubB.vy) / (sa * Math.hypot(hubB.vx, hubB.vy))
    assert.ok(cos >= Math.cos(Math.PI / 4) - 1e-6, `swim within 45° of the current (cos ${cos})`)
  }
  assert.ok(seen > 5, 'the map swam')
  assert.ok(
    Math.max(...speeds) > 2 * speeds.find((s) => s > 1e-9)!,
    'the push builds up from nothing',
  )
})
