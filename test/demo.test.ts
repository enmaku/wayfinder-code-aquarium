import assert from 'node:assert/strict'
import { test } from 'vitest'
import demoJson from '../src/data/demo.json'
import { DEMO_REPO, buildDemoSnapshot, monthStart, type DemoData } from '../src/domain/demo'
import { buildModel } from '../src/domain/model'
import { isDead } from '../src/domain/view-state'
import { WayfinderSync } from '../src/services/wayfinder-sync'
import { createMemoryStorage } from '../src/services/storage'

const data = demoJson as unknown as DemoData
const now = new Date(2026, 11, 12, 15, 0)

test('24 maps, one per month for the last two years', () => {
  const model = buildModel(buildDemoSnapshot(data, now))
  assert.equal(model.maps.length, 24)
  assert.deepEqual(
    data.maps.map((m) => m.monthsAgo).sort((a, b) => a - b),
    [...Array(24).keys()],
  )
  for (const map of model.maps) assert.ok(map.total > 0)
})

test('timestamps follow the given date and never lie in the future', () => {
  for (const at of [now, new Date(2027, 2, 1, 0, 5), new Date(2028, 0, 31, 23, 0)]) {
    const snap = buildDemoSnapshot(data, at)
    for (const issue of snap.issues) {
      assert.ok(Date.parse(issue.updated_at) <= at.getTime())
      if (issue.closed_at) assert.ok(Date.parse(issue.closed_at) <= at.getTime())
    }
    const oldest = snap.issues[0]
    assert.equal(new Date(oldest.updated_at).getMonth(), new Date(monthStart(at, 23)).getMonth())
  }
})

test('closed tickets are spread across their month', () => {
  const snap = buildDemoSnapshot(data, now)
  const byNumber = new Map(snap.issues.map((i) => [i.number, i]))
  const model = buildModel(snap)
  const sizable = model.maps.filter((m) => m.total >= 8 && m.issue.state === 'closed')
  assert.ok(sizable.length > 0)
  for (const map of sizable) {
    const days = map.tickets.map((t) =>
      new Date(byNumber.get(t.issue.number)!.closed_at!).getDate(),
    )
    assert.ok(Math.max(...days) - Math.min(...days) >= 10, map.issue.title)
  }
})

test('blockers close before what they block; structure is varied', () => {
  const snap = buildDemoSnapshot(data, now)
  const model = buildModel(snap)
  const sizes = new Set(model.maps.map((m) => m.total))
  assert.ok(sizes.size >= 8)
  assert.ok(model.maps.some((m) => m.tickets.some((t) => t.type === 'spec')))
  assert.ok(model.maps.some((m) => m.tickets.some((t) => t.type === 'impl')))
  for (const map of model.maps) {
    for (const t of map.tickets) {
      for (const n of t.blockedBy) {
        const blocker = map.tickets.find((x) => x.issue.number === n)!
        if (t.issue.state === 'closed') {
          assert.equal(blocker.issue.state, 'closed')
          assert.ok(
            Date.parse(blocker.issue.closed_at!) <= Date.parse(t.issue.closed_at!),
            t.issue.title,
          )
        }
      }
    }
  }
})

test('there is a live frontier, a claimed ticket, and the death filter has an effect', () => {
  const model = buildModel(buildDemoSnapshot(data, now))
  const all = model.maps.flatMap((m) => m.tickets)
  assert.ok(all.some((t) => t.frontier))
  assert.ok(all.some((t) => t.issue.assignees.length > 0))
  const cutoff = now.getTime() - 90 * 86_400_000
  const dead = all.filter((t) => isDead(t, cutoff)).length
  assert.ok(dead > 0 && dead < all.length)
})

test('sync service shows demo data with no repos and drops it once a repo is configured', async () => {
  const sync = new WayfinderSync({
    http: async () => {
      throw new Error('no network in demo mode')
    },
    storage: createMemoryStorage(),
    now: () => now.getTime(),
    setTimeout: () => 0,
  })
  await sync.init()
  assert.equal(sync.demo, true)
  assert.deepEqual(Object.keys(sync.snapshots), [DEMO_REPO])
  await sync.sync(true)
  assert.equal(sync.configError, null)
  assert.equal((await sync.guard(DEMO_REPO, 1)).status, 'proceed')
  assert.equal(sync.pickNextTakeable().status, 'pick')

  sync.saveSettings({ ...sync.settings, repos: [{ repo: 'a/b', token: '' }] })
  await sync.sync(true)
  assert.equal(sync.demo, false)
  assert.deepEqual(Object.keys(sync.snapshots), [])
})

test('demo data is rebuilt on every load and never persisted', async () => {
  const storage = createMemoryStorage({
    snapshots: {
      [DEMO_REPO]: {
        schemaVersion: 2,
        repo: DEMO_REPO,
        fetchedAt: 1,
        issues: [],
        deps: {},
        parents: {},
      },
    },
  })
  const sync = new WayfinderSync({
    http: async () => {
      throw new Error('offline')
    },
    storage,
    now: () => now.getTime(),
    setTimeout: () => 0,
  })
  await sync.init()
  assert.ok(sync.snapshots[DEMO_REPO].issues.length > 0)
  assert.equal(sync.snapshots[DEMO_REPO].fetchedAt, now.getTime())
  sync.saveSettings({ ...sync.settings, repos: [{ repo: 'a/b', token: 'x' }] })
  await sync.sync(true).catch(() => {})
  assert.equal(JSON.stringify(storage.snapshots).includes(DEMO_REPO), false)
})
