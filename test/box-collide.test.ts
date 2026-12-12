import assert from 'node:assert/strict'
import { test } from 'vitest'
import { boxCollide, nodeBox, type BoxNode } from '../src/domain/box-collide'

/** The collision as it was before the grid: every pair, in order. The grid must match it. */
function bruteForce(nodes: BoxNode[], alpha: number, weightOf: (n: BoxNode) => number): void {
  const boxes = nodes.map(nodeBox)
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!,
        b = nodes[j]!,
        ba = boxes[i]!,
        bb = boxes[j]!
      const ax = a.x ?? 0,
        ay = a.y ?? 0,
        bx = b.x ?? 0,
        by = b.y ?? 0
      const ox = Math.min(ax + ba.r, bx + bb.r) - Math.max(ax + ba.l, bx + bb.l)
      const oy = Math.min(ay + ba.b, by + bb.b) - Math.max(ay + ba.t, by + bb.t)
      if (ox <= 0 || oy <= 0) continue
      const aFixed = a.fx != null,
        bFixed = b.fx != null
      if (aFixed && bFixed) continue
      const share = aFixed || bFixed ? 1 : 0.5
      const k = Math.max(0.3, alpha) * 0.9 * weightOf(a) * weightOf(b)
      if (ox < oy) {
        const dir = ax + (ba.l + ba.r) / 2 <= bx + (bb.l + bb.r) / 2 ? -1 : 1
        const push = ox * share * k
        if (!aFixed) a.vx = (a.vx ?? 0) + dir * push
        if (!bFixed) b.vx = (b.vx ?? 0) - dir * push
      } else {
        const dir = ay + (ba.t + ba.b) / 2 <= by + (bb.t + bb.b) / 2 ? -1 : 1
        const push = oy * share * k
        if (!aFixed) a.vy = (a.vy ?? 0) + dir * push
        if (!bFixed) b.vy = (b.vy ?? 0) - dir * push
      }
    }
  }
}

function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Nodes packed densely enough that many boxes overlap, across negative coordinates and cell borders. */
function scatter(count: number, spread: number, seed: number): BoxNode[] {
  const rand = rng(seed)
  return Array.from({ length: count }, (_, i) => {
    const map = i % 9 === 0
    return {
      x: (rand() - 0.5) * spread,
      y: (rand() - 0.5) * spread,
      vx: 0,
      vy: 0,
      fx: rand() < 0.1 ? 0 : null,
      r: map ? 20 : 5 + Math.floor(rand() * 5),
      data: {
        kind: map ? ('map' as const) : ('ticket' as const),
        number: 1 + Math.floor(rand() * 9999),
      },
    }
  })
}

const clone = (nodes: BoxNode[]): BoxNode[] => nodes.map((n) => ({ ...n, data: { ...n.data } }))

test('the grid collision pushes exactly as the all-pairs loop does', () => {
  for (const [count, spread, seed] of [
    [60, 300, 1],
    [200, 900, 2],
    [400, 1500, 3],
    [150, 120, 4],
  ] as const) {
    const weightOf = (n: BoxNode): number => (n.data.number % 7 === 0 ? 0.4 : 1)
    const expected = scatter(count, spread, seed)
    const actual = clone(expected)
    bruteForce(expected, 0.3, weightOf)
    const force = boxCollide<BoxNode>(weightOf)
    force.initialize(actual)
    force(0.3)
    actual.forEach((n, i) => {
      assert.ok(
        Math.abs((n.vx ?? 0) - (expected[i]!.vx ?? 0)) < 1e-9,
        `vx of node ${i} (seed ${seed})`,
      )
      assert.ok(
        Math.abs((n.vy ?? 0) - (expected[i]!.vy ?? 0)) < 1e-9,
        `vy of node ${i} (seed ${seed})`,
      )
    })
    assert.ok(
      expected.some((n) => n.vx !== 0 || n.vy !== 0),
      'the scenario actually collides',
    )
  }
})

test('nodes far apart are left alone', () => {
  const a: BoxNode = { x: 0, y: 0, vx: 0, vy: 0, r: 8, data: { kind: 'ticket', number: 1 } }
  const b: BoxNode = { x: 5000, y: -5000, vx: 0, vy: 0, r: 8, data: { kind: 'ticket', number: 2 } }
  const force = boxCollide<BoxNode>(() => 1)
  force.initialize([a, b])
  force(1)
  assert.deepEqual([a.vx, a.vy, b.vx, b.vy], [0, 0, 0, 0])
})

test('two fixed nodes do not move each other, and a fixed one only pushes the free one', () => {
  const fixedA: BoxNode = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    fx: 0,
    r: 8,
    data: { kind: 'ticket', number: 1 },
  }
  const fixedB: BoxNode = {
    x: 4,
    y: 0,
    vx: 0,
    vy: 0,
    fx: 4,
    r: 8,
    data: { kind: 'ticket', number: 2 },
  }
  const free: BoxNode = { x: 8, y: 0, vx: 0, vy: 0, r: 8, data: { kind: 'ticket', number: 3 } }
  const force = boxCollide<BoxNode>(() => 1)
  force.initialize([fixedA, fixedB, free])
  force(1)
  assert.deepEqual([fixedA.vx, fixedA.vy, fixedB.vx, fixedB.vy], [0, 0, 0, 0])
  assert.ok((free.vx ?? 0) !== 0 || (free.vy ?? 0) !== 0, 'the free node is pushed')
})
