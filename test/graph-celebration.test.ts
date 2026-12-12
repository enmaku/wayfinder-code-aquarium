import assert from 'node:assert/strict'
import { test } from 'vitest'
import { blastPlan, newlyCompleted } from '../src/canvas/graph-celebration'

const closed = (entries: [string, boolean][]): Map<string, boolean> => new Map(entries)

test('a map whose issue just closed is newly completed', () => {
  const before = closed([
    ['a', false],
    ['b', false],
  ])
  const after = closed([
    ['a', true],
    ['b', false],
  ])
  assert.deepEqual(newlyCompleted(before, after), ['a'])
})

test('nothing to compare on the first render', () => {
  assert.deepEqual(newlyCompleted(null, closed([['a', true]])), [])
})

test("a map that was already closed, or first appears closed, isn't celebrated", () => {
  const before = closed([['a', true]])
  const after = closed([
    ['a', true],
    ['new', true],
  ])
  assert.deepEqual(newlyCompleted(before, after), [])
})

test("resolving every ticket doesn't complete a map whose issue is still open", () => {
  assert.deepEqual(newlyCompleted(closed([['a', false]]), closed([['a', false]])), [])
})

test("a reopened map isn't celebrated", () => {
  assert.deepEqual(newlyCompleted(closed([['a', true]]), closed([['a', false]])), [])
})

test("blasts grow with map size: a small pop, a big map's wave reaches far past its edge", () => {
  const small = blastPlan(4)
  const big = blastPlan(40)
  assert.ok(small.magnitude < 0.2 && big.magnitude === 1)
  assert.ok(big.waves[0]!.wave.reachPad > small.waves[0]!.wave.reachPad * 20)
  assert.ok(big.waves[0]!.wave.kick > small.waves[0]!.wave.kick * 4)
  assert.equal(small.shake, null)
  assert.equal(small.waves.length, 1)
  assert.ok(big.shake && big.waves.length === 2)
})

test('blast size eases off past 40 tickets instead of running away', () => {
  const xl = blastPlan(40).magnitude
  const huge = blastPlan(1000).magnitude
  assert.ok(blastPlan(120).magnitude > xl)
  assert.ok(huge <= 1.1)
  for (let n = 1; n < 300; n++) assert.ok(blastPlan(n + 1).magnitude >= blastPlan(n).magnitude)
})
