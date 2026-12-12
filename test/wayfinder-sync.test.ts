import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import type { Http, HttpResponse } from '../src/domain/github'
import type { Snapshot } from '../src/domain/model'
import { createFetchHttp } from '../src/services/http'
import { createMemoryStorage, filterSnapshots, parseSettings } from '../src/services/storage'
import { WayfinderSync, type Notify } from '../src/services/wayfinder-sync'

const res = (
  status: number,
  json: unknown,
  headers: Record<string, string> = {},
): HttpResponse => ({
  status,
  headers,
  json,
})

function issue(number: number, labels: string[], extra: Record<string, unknown> = {}) {
  return {
    number,
    title: `Issue ${number}`,
    state: 'open',
    body: null,
    labels: labels.map((name) => ({ name })),
    assignees: [],
    html_url: `https://github.test/${number}`,
    updated_at: '2026-01-01T00:00:00Z',
    ...extra,
  }
}

/** A repo with map #1 and open ticket #2 under it. */
interface Fake {
  http: Http
  calls: string[]
  failRepos: Set<string>
  /** Delay (a promise to await) before listing responses, to hold a sync open. */
  gate: Promise<void> | null
  single: Record<string, unknown> | null | 'hang' | 'throw'
}

function fakeHttp(): Fake {
  const fake: Fake = {
    calls: [],
    failRepos: new Set(),
    gate: null,
    single: null,
    http: async (url) => {
      fake.calls.push(url)
      const repo = url.match(/repos\/([^/]+\/[^/]+)/)?.[1] ?? ''
      if (fake.failRepos.has(repo)) return res(500, {})
      if (/\/issues\/\d+$/.test(url)) {
        if (fake.single === 'hang') return new Promise<HttpResponse>(() => {})
        if (fake.single === 'throw') throw new Error('boom')
        return fake.single ? res(200, fake.single) : res(404, {})
      }
      if (url.includes('/issues?')) {
        if (fake.gate) await fake.gate
        return res(200, [issue(1, ['wayfinder:map']), issue(2, ['wayfinder:task'])])
      }
      if (url.includes('/sub_issues')) return res(200, [{ number: 2 }])
      if (url.includes('/dependencies/')) return res(200, [])
      throw new Error(`Unexpected request: ${url}`)
    },
  }
  return fake
}

function make(
  repos: string[],
  options: { snapshots?: unknown; fullSyncIntervalMinutes?: number } = {},
) {
  const fake = fakeHttp()
  const notices: string[] = []
  const notify: Notify = (message) => notices.push(message)
  const storage = createMemoryStorage({
    settings: {
      repos: repos.map((repo) => ({ repo, token: 'tok' })),
      fullSyncIntervalMinutes: options.fullSyncIntervalMinutes ?? 60,
    },
    snapshots: options.snapshots ?? {},
  })
  const sync = new WayfinderSync({ http: fake.http, storage, notify })
  return { sync, fake, notices, storage }
}

const listings = (calls: string[]) => calls.filter((url) => url.includes('/issues?'))

function snapshot(repo: string, extra: Partial<Snapshot> = {}): Snapshot {
  return {
    schemaVersion: 2,
    repo,
    fetchedAt: 1,
    lastFullSync: 1,
    lastCompleteSync: 1,
    issues: [],
    deps: {},
    parents: {},
    ...extra,
  }
}

test('concurrent sync calls coalesce into one follow-up, full if any asked for full', async () => {
  const { sync, fake } = make(['o/r'])
  await sync.init()
  let release!: () => void
  fake.gate = new Promise((resolve) => (release = resolve))
  const first = sync.sync(false)
  void sync.sync(false)
  void sync.sync(true)
  void sync.sync(false)
  fake.gate = null
  release()
  await first
  // First run + exactly one follow-up run.
  assert.equal(listings(fake.calls).length, 2)
  assert.equal(sync.syncing, false)
})

test('isCompleteDue: full requested, no lastCompleteSync, interval elapsed, visibleScope null', async () => {
  const { sync } = make(['o/r'], { fullSyncIntervalMinutes: 10 })
  await sync.init()
  sync.visibleScope = { 'o/r': { maps: [], tickets: [] } }
  const now = 100 * 60_000
  const fresh = snapshot('o/r', { lastCompleteSync: now - 60_000 })
  assert.equal(sync.isCompleteDue(fresh, false, now), false)
  assert.equal(sync.isCompleteDue(fresh, true, now), true)
  assert.equal(
    sync.isCompleteDue(snapshot('o/r', { lastCompleteSync: undefined }), false, now),
    true,
  )
  assert.equal(sync.isCompleteDue(null, false, now), true)
  assert.equal(
    sync.isCompleteDue(snapshot('o/r', { lastCompleteSync: now - 10 * 60_000 }), false, now),
    true,
  )
  sync.visibleScope = null
  assert.equal(sync.isCompleteDue(fresh, false, now), true)
})

test('a visible sync lists only changes since the cursor; a complete sync lists everything', async () => {
  const { sync, fake } = make(['o/r'])
  await sync.init()
  sync.visibleScope = { 'o/r': { maps: [1], tickets: [2] } }
  await sync.sync(true)
  assert.equal(
    listings(fake.calls).every((url) => !url.includes('since=')),
    true,
  )
  fake.calls.length = 0
  await sync.sync(false)
  const lists = listings(fake.calls)
  assert.equal(lists.length, 1)
  assert.match(lists[0], /since=/)
})

test('a hidden repo (no visibleScope entry) is skipped by a visible sync', async () => {
  const { sync, fake } = make(['a/one', 'b/two'])
  await sync.init()
  sync.visibleScope = { 'a/one': { maps: [1], tickets: [2] }, 'b/two': { maps: [1], tickets: [2] } }
  await sync.sync(true)
  fake.calls.length = 0
  sync.visibleScope = { 'a/one': { maps: [1], tickets: [2] } }
  await sync.sync(false)
  assert.equal(
    fake.calls.some((url) => url.includes('b/two')),
    false,
  )
  assert.equal(
    fake.calls.some((url) => url.includes('a/one')),
    true,
  )
  assert.ok(sync.snapshots['b/two'])
})

test('a fetch error is recorded for its repo without clobbering the others', async () => {
  const { sync, fake, notices } = make(['a/one', 'b/two'])
  await sync.init()
  await sync.sync(true)
  const before = sync.snapshots['b/two']
  assert.ok(before && sync.snapshots['a/one'])
  fake.failRepos.add('b/two')
  await sync.sync(true)
  assert.match(sync.errors['b/two'], /HTTP 500|problems/)
  assert.equal(sync.errors['a/one'], undefined)
  assert.strictEqual(sync.snapshots['b/two'], before)
  assert.ok(sync.snapshots['a/one'])
  assert.equal(notices.length, 1)
  assert.match(notices[0], /b\/two/)
  assert.doesNotMatch(notices[0], /tok/)
})

test('no valid repo config sets configError and does not hit the network', async () => {
  const { sync, fake, storage } = make([])
  storage.saveSettings({ ...storage.loadSettings(), repos: [{ repo: 'a/one', token: '' }] })
  await sync.init()
  await sync.sync(true)
  assert.ok(sync.configError)
  assert.equal(fake.calls.length, 0)
})

test('verifyTakeable: ok, lost (resolved or claimed), unverifiable (timeout, throw, 404)', async () => {
  const cached = snapshot('o/r', {
    issues: [
      issue(2, ['wayfinder:task']),
      issue(3, ['wayfinder:task'], { assignees: ['x'] }),
    ] as never,
  })
  const { sync, fake } = make(['o/r'], { snapshots: { 'o/r': cached } })
  await sync.init()
  let updates = 0
  sync.events.on('updated', () => updates++)

  // Not takeable in the cache -> nothing to verify.
  assert.deepEqual(await sync.verifyTakeable('o/r', 3), { status: 'ok' })

  fake.single = issue(2, ['wayfinder:task'])
  assert.deepEqual(await sync.verifyTakeable('o/r', 2), { status: 'ok' })

  fake.single = issue(2, ['wayfinder:task'], { assignees: [{ login: 'bob' }] })
  const claimed = await sync.verifyTakeable('o/r', 2)
  assert.equal(claimed.status, 'lost')
  assert.match((claimed as { warning: string }).warning, /claimed by bob/)
  assert.equal(updates, 1)
  assert.deepEqual(sync.snapshots['o/r'].issues[0].assignees, ['bob'])

  sync.snapshots['o/r'].issues[0] = issue(2, ['wayfinder:task']) as never
  fake.single = issue(2, ['wayfinder:task'], { state: 'closed' })
  const closed = await sync.verifyTakeable('o/r', 2)
  assert.match((closed as { warning: string }).warning, /resolved/)

  sync.snapshots['o/r'].issues[0] = issue(2, ['wayfinder:task']) as never
  fake.single = null
  assert.deepEqual(await sync.verifyTakeable('o/r', 2), { status: 'unverifiable' })
  fake.single = 'throw'
  assert.deepEqual(await sync.verifyTakeable('o/r', 2), { status: 'unverifiable' })
})

test('verifyTakeable times out after 2s as unverifiable', async () => {
  vi.useFakeTimers()
  try {
    const cached = snapshot('o/r', { issues: [issue(2, ['wayfinder:task'])] as never })
    const { sync, fake } = make(['o/r'], { snapshots: { 'o/r': cached } })
    await sync.init()
    fake.single = 'hang'
    const pending = sync.verifyTakeable('o/r', 2)
    await vi.advanceTimersByTimeAsync(2000)
    assert.deepEqual(await pending, { status: 'unverifiable' })
    assert.equal((await sync.guard('o/r', 99)).status, 'proceed')
  } finally {
    vi.useRealTimers()
  }
})

test('saveSettings persists, emits, and debounces one full sync', async () => {
  vi.useFakeTimers()
  try {
    const { sync, fake, storage } = make([])
    await sync.init()
    let emitted = 0
    sync.events.on('settings', () => emitted++)
    const base = { ...sync.settings }
    sync.saveSettings({ ...base, repos: [{ repo: 'o/r', token: 't' }] })
    sync.saveSettings({ ...base, repos: [{ repo: 'o/r', token: 'tk' }] })
    assert.equal(emitted, 2)
    assert.equal(fake.calls.length, 0)
    await vi.advanceTimersByTimeAsync(800)
    assert.equal(listings(fake.calls).length, 1)
    assert.equal((storage.settings as { repos: { token: string }[] }).repos[0].token, 'tk')
  } finally {
    vi.useRealTimers()
  }
})

test('pickNextTakeable returns the newest frontier ticket without copying', async () => {
  const { sync } = make(['o/r'])
  await sync.init()
  assert.deepEqual(sync.pickNextTakeable(), { status: 'no-data' })
  await sync.sync(true)
  const pick = sync.pickNextTakeable()
  assert.equal(pick.status, 'pick')
  assert.equal(pick.status === 'pick' && pick.ticket.issue.number, 2)
  assert.match(sync.commandText('https://x/2'), /\/wayfinder https:\/\/x\/2/)
})

test('storage: snapshots are filtered by repo, schema and key', () => {
  const good = snapshot('a/one')
  const filtered = filterSnapshots(
    {
      'a/one': good,
      'b/two': snapshot('b/two'),
      'c/three': { ...snapshot('c/three'), schemaVersion: 1 },
      'd/four': snapshot('other/repo'),
      'e/five': null,
    },
    ['a/one', 'c/three', 'd/four', 'e/five'],
  )
  assert.deepEqual(Object.keys(filtered), ['a/one'])
  assert.deepEqual(filterSnapshots('nope', ['a/one']), {})
})

test('storage: settings are sanitized and corrupt JSON resets to defaults', () => {
  const settings = parseSettings(
    JSON.stringify({ repos: [{ repo: ' a/b ', token: ' t ' }, 5], pollIntervalMinutes: 9999 }),
  )
  assert.deepEqual(settings.repos, [{ repo: 'a/b', token: 't' }])
  assert.equal(settings.pollIntervalMinutes, 120)
  assert.deepEqual(parseSettings('{not json').repos, [])
  assert.deepEqual(parseSettings(null).repos, [])
})

test('fetch http adapter lower-cases headers, tolerates non-2xx, never leaks the token', async () => {
  const ok = createFetchHttp(
    (async () =>
      new Response('{"a":1}', {
        status: 403,
        headers: { 'X-RateLimit-Remaining': '0' },
      })) as typeof fetch,
  )
  const response = await ok('https://api.github.com/x', { Authorization: 'Bearer SECRET' })
  assert.equal(response.status, 403)
  assert.equal(response.headers['x-ratelimit-remaining'], '0')
  assert.deepEqual(response.json, { a: 1 })

  const notJson = createFetchHttp(
    (async () => new Response('<html>', { status: 502 })) as typeof fetch,
  )
  assert.equal((await notJson('u', {})).json, null)

  const failing = createFetchHttp((async () => {
    throw new TypeError('Failed to fetch Bearer SECRET')
  }) as typeof fetch)
  await assert.rejects(failing('u', { Authorization: 'Bearer SECRET' }), (e: Error) => {
    assert.doesNotMatch(e.message, /SECRET/)
    return true
  })
})
