import assert from 'node:assert/strict'
import { test } from 'vitest'
import { forceManyBody, forceSimulation } from 'd3-force'
import { sameMapRelief } from '../src/domain/map-cohesion'

interface N {
  id: string
  map: string
  x?: number
  y?: number
  vx?: number
  vy?: number
  fx?: number | null
  fy?: number | null
}

/** Net velocity d3's charge alone gives `a`, with `b` at (100, 0). */
function chargeOnly(withRelief: number, mapB: string): number {
  const a: N = { id: 'a', map: 'm1', x: 0, y: 0, vx: 0, vy: 0 }
  const b: N = { id: 'b', map: mapB, x: 100, y: 0, vx: 0, vy: 0 }
  const sim = forceSimulation<N>([a, b]).stop().alpha(1).velocityDecay(0).force('link', null)
  sim.force('charge', forceManyBody<N>().strength(-340).distanceMax(500))
  sim.force(
    'relief',
    sameMapRelief<N>({
      mapOf: (n) => n.map,
      charge: () => -340,
      relief: () => withRelief,
      reach: () => 500,
    }),
  )
  sim.tick()
  return a.vx ?? 0
}

test('same-map repulsion is cut by the relief fraction', () => {
  const full = chargeOnly(0, 'm1')
  assert.ok(full < 0, 'repelled without relief')
  assert.ok(Math.abs(chargeOnly(0.7, 'm1') - full * 0.3) < 1e-9)
  assert.ok(Math.abs(chargeOnly(1, 'm1')) < 1e-9)
})

test('repulsion between different maps is untouched', () => {
  assert.equal(chargeOnly(0.9, 'm2'), chargeOnly(0, 'm2'))
})
