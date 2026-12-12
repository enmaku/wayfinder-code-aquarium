import assert from 'node:assert/strict'
import { test } from 'vitest'
import demoJson from '../src/data/demo.json'
import { DEMO_REPOS, buildDemoSnapshots, monthStart, type DemoData } from '../src/domain/demo'
import { buildModel, mergeModels } from '../src/domain/model'
import { isDead } from '../src/domain/view-state'
import { WayfinderSync } from '../src/services/wayfinder-sync'
import { createMemoryStorage } from '../src/services/storage'

const data = demoJson as unknown as DemoData
const now = new Date(2026, 11, 12, 15, 0)

/** Every demo repo's snapshot, as a list. */
const snapshotsAt = (at: Date) => Object.values(buildDemoSnapshots(data, at))
/** Both repos merged into one model, like the graph shows them. */
const modelAt = (at: Date) => mergeModels(snapshotsAt(at).map(buildModel))

test('two repos with the expected names', () => {
  assert.deepEqual(
    data.repos.map((r) => r.repo),
    [...DEMO_REPOS],
  )
  assert.ok(data.repos.every((r) => r.maps.length >= 5))
})

test('24 maps, one per month for the last two years', () => {
  const model = modelAt(now)
  assert.equal(model.maps.length, 24)
  assert.deepEqual(
    data.repos
      .flatMap((r) => r.maps)
      .map((m) => m.monthsAgo)
      .sort((a, b) => a - b),
    [...Array(24).keys()],
  )
  for (const map of model.maps) assert.ok(map.total > 0)
})

test('timestamps follow the given date and never lie in the future', () => {
  for (const at of [now, new Date(2027, 2, 1, 0, 5), new Date(2028, 0, 31, 23, 0)]) {
    const issues = snapshotsAt(at).flatMap((snap) => snap.issues)
    for (const issue of issues) {
      assert.ok(Date.parse(issue.updated_at) <= at.getTime())
      if (issue.closed_at) assert.ok(Date.parse(issue.closed_at) <= at.getTime())
    }
    const oldest = Math.min(...issues.map((i) => Date.parse(i.updated_at)))
    assert.equal(new Date(oldest).getMonth(), new Date(monthStart(at, 23)).getMonth())
  }
})

test('closed tickets are spread across their month', () => {
  const byKey = new Map(
    snapshotsAt(now).flatMap((snap) => snap.issues.map((i) => [`${snap.repo}#${i.number}`, i])),
  )
  const model = modelAt(now)
  const sizable = model.maps.filter((m) => m.total >= 8 && m.issue.state === 'closed')
  assert.ok(sizable.length > 0)
  for (const map of sizable) {
    const days = map.tickets.map((t) =>
      new Date(byKey.get(`${t.repo}#${t.issue.number}`)!.closed_at!).getDate(),
    )
    assert.ok(Math.max(...days) - Math.min(...days) >= 10, map.issue.title)
  }
})

test('blockers close before what they block; structure is varied', () => {
  const model = modelAt(now)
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
  const model = modelAt(now)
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
  assert.deepEqual(Object.keys(sync.snapshots).sort(), [...DEMO_REPOS].sort())
  await sync.sync(true)
  assert.equal(sync.configError, null)
  assert.equal((await sync.guard(DEMO_REPOS[0], 1)).status, 'proceed')
  assert.equal(sync.pickNextTakeable().status, 'pick')

  sync.saveSettings({ ...sync.settings, repos: [{ repo: 'a/b', token: '' }] })
  await sync.sync(true)
  assert.equal(sync.demo, false)
  assert.deepEqual(Object.keys(sync.snapshots), [])
})

test('demo data is rebuilt on every load and never persisted', async () => {
  const storage = createMemoryStorage({
    snapshots: {
      [DEMO_REPOS[0]]: {
        schemaVersion: 2,
        repo: DEMO_REPOS[0],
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
  for (const repo of DEMO_REPOS) assert.ok(sync.snapshots[repo].issues.length > 0)
  assert.equal(sync.snapshots[DEMO_REPOS[0]].fetchedAt, now.getTime())
  sync.saveSettings({ ...sync.settings, repos: [{ repo: 'a/b', token: 'x' }] })
  await sync.sync(true).catch(() => {})
  for (const repo of DEMO_REPOS)
    assert.equal(JSON.stringify(storage.snapshots).includes(repo), false)
})

test('bodies follow the /wayfinder shapes', () => {
  const snaps = snapshotsAt(now)
  const issues = snaps.flatMap((snap) => snap.issues)
  const model = modelAt(now)
  for (const issue of issues) assert.ok(issue.body && issue.body.length > 80, issue.title)
  const impl = issues.find((i) => i.body?.startsWith('## Parent'))!
  assert.match(impl.body!, /## What to build[\s\S]*## Acceptance criteria/)
  const spec = issues.find((i) => i.body?.startsWith('Source map: #'))!
  assert.match(spec.body!, /## User Stories/)
  const map = model.maps.find((m) => m.issue.title.includes('command palette'))!
  assert.match(map.issue.body!, /## Decisions so far[\s\S]*## Not yet specified/)
})
