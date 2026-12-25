import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  GitHubClient,
  classifyError,
  fetchSnapshot,
  fetchVisible,
  type Http,
  type HttpResponse,
} from '../src/domain/github'
import type { RawIssue, Snapshot } from '../src/domain/model'

const okHeaders: Record<string, string> = {}

function response(status: number, json: unknown, headers = okHeaders): HttpResponse {
  return { status, headers, json }
}

function rawIssue(
  number: number,
  labels: string[] = ['wayfinder:task'],
  options: Partial<RawIssue> = {},
): Record<string, unknown> {
  return {
    number,
    title: `Issue ${number}`,
    state: 'open',
    body: null,
    labels: labels.map((name) => ({ name })),
    assignees: [],
    html_url: `https://github.test/issues/${number}`,
    updated_at: '2026-01-01T00:00:00Z',
    ...options,
  }
}

function client(http: Http, repo = 'owner/repo'): GitHubClient {
  return new GitHubClient(() => ({ token: 'secret', repo }), http)
}

test('listAllIssues paginates, filters pull requests, and stops on a short page', async () => {
  const urls: string[] = []
  const first = Array.from({ length: 100 }, (_, index) => rawIssue(index + 1))
  first[5] = { ...first[5], pull_request: {} }
  const http: Http = async (url) => {
    urls.push(url)
    return response(200, new URL(url).searchParams.get('page') === '1' ? first : [rawIssue(101)])
  }

  const result = await client(http).listAllIssues()

  assert.equal(result.issues.length, 100)
  assert.equal(result.truncated, false)
  assert.equal(urls.length, 2)
  assert.match(urls[1], /per_page=100&page=2$/)
})

test('listAllIssues marks a full 5000-issue cap as truncated', async () => {
  let calls = 0
  const page = Array.from({ length: 100 }, (_, index) => rawIssue(index + 1))
  const result = await client(async () => {
    calls++
    return response(200, page)
  }).listAllIssues()

  assert.equal(result.issues.length, 5000)
  assert.equal(result.truncated, true)
  assert.equal(calls, 50)
})

test('blockedBy, subIssues, and comments paginate independently', async () => {
  const urls: string[] = []
  const hundredNumbers = Array.from({ length: 100 }, (_, index) => ({
    number: index + 1,
    state: 'open',
    repository: { full_name: index === 0 ? 'other/repo' : 'owner/repo' },
  }))
  const hundredComments = Array.from({ length: 100 }, (_, index) => ({
    user: { login: `user-${index}` },
    created_at: '2026-01-01T00:00:00Z',
    body: `comment-${index}`,
  }))
  const http: Http = async (url) => {
    urls.push(url)
    const second = url.includes('page=2')
    if (url.includes('dependencies/blocked_by')) {
      return response(
        200,
        second
          ? [{ number: 101, state: 'closed', repository: { full_name: 'owner/repo' } }]
          : hundredNumbers,
      )
    }
    if (url.includes('sub_issues')) {
      return response(200, second ? [{ number: 201 }] : hundredNumbers)
    }
    return response(
      200,
      second ? [{ user: null, created_at: '2026-01-02T00:00:00Z', body: null }] : hundredComments,
    )
  }
  const gh = client(http)

  const blockers = await gh.blockedBy(7)
  assert.equal(blockers?.length, 101)
  assert.deepEqual(blockers?.[0], { number: 1, state: 'open', repo: 'other/repo' })
  assert.deepEqual(blockers?.at(-1), { number: 101, state: 'closed' })
  assert.equal((await gh.subIssues(7))?.at(-1)?.number, 201)
  const comments = await gh.comments(7)
  assert.equal(comments.length, 101)
  assert.deepEqual(comments.at(-1), {
    author: 'unknown',
    createdAt: '2026-01-02T00:00:00Z',
    body: '',
  })
  assert.equal(urls.filter((url) => url.includes('page=2')).length, 3)
})

test('dependency 404 maps to empty while sub-issue 404 and other failures map to null', async () => {
  const statuses = [404, 500, 404, 403]
  const gh = client(async () => response(statuses.shift()!, []))

  assert.deepEqual(await gh.blockedBy(1), [])
  assert.equal(await gh.blockedBy(2), null)
  assert.equal(await gh.subIssues(3), null)
  assert.equal(await gh.subIssues(4), null)
})

test('classifyError covers authentication, rate limits, permissions, missing repos, and servers', () => {
  assert.equal(
    classifyError(401, {}),
    'GitHub token is invalid or expired — replace it in Settings → Wayfinder.',
  )
  assert.match(
    classifyError(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' }),
    /^GitHub rate limit hit — resets at .+\.$/,
  )
  assert.equal(
    classifyError(403, {}),
    'Token lacks permission for this repo (needs read-only Issues).',
  )
  assert.equal(
    classifyError(403, { 'retry-after': '30' }),
    'GitHub is rate limiting requests — retry in 30s.',
  )
  assert.equal(
    classifyError(403, {}, 'You have exceeded a secondary rate limit'),
    'GitHub is rate limiting requests — retry shortly.',
  )
  assert.equal(
    classifyError(403, {}, 'Abuse detection mechanism triggered'),
    'GitHub is rate limiting requests — retry shortly.',
  )
  assert.equal(classifyError(429, {}), 'GitHub is rate limiting requests — retry shortly.')
  assert.equal(
    classifyError(404, {}),
    'Repo not found (check owner/name) or token has no access to it.',
  )
  assert.equal(
    classifyError(500, {}),
    'GitHub is having problems (HTTP 500) — will retry on next sync.',
  )
})

test('testConnection rejects when the repo is visible but Issues are not readable', async () => {
  const gh = client(async (url) => {
    if (url.endsWith('/owner/repo')) return response(200, { full_name: 'owner/repo' })
    if (url.includes('/issues?state=all&per_page=1')) {
      return response(403, { message: 'Resource not accessible by personal access token' })
    }
    throw new Error(`Unexpected request: ${url}`)
  })

  await assert.rejects(
    () => gh.testConnection(),
    /Token lacks permission for this repo \(needs read-only Issues\)\./,
  )
})

test('fetchSnapshot reuses unchanged dependency entries and preserves incremental full-sync time', async () => {
  const calls: string[] = []
  const previousDependency = {
    updatedAt: '2026-01-01T00:00:00Z',
    blockedBy: [{ number: 41 }],
  }
  const prev: Snapshot = {
    schemaVersion: 2,
    repo: 'old/repo',
    fetchedAt: 10,
    lastFullSync: 5,
    issues: [],
    deps: { '42': previousDependency },
    parents: { '42': 7 },
  }
  const http: Http = async (url) => {
    calls.push(url)
    if (url.includes('/issues?')) {
      return response(200, [rawIssue(7, ['wayfinder:map']), rawIssue(42)])
    }
    if (url.includes('/sub_issues')) return response(200, [{ number: 42 }])
    throw new Error(`Unexpected request: ${url}`)
  }

  const before = Date.now()
  const snap = await fetchSnapshot(client(http, 'new/repo'), prev, false)
  const after = Date.now()

  assert.equal(
    calls.some((url) => url.includes('/dependencies/')),
    false,
  )
  assert.strictEqual(snap.deps['42'], previousDependency)
  assert.deepEqual(snap.parents, { '42': 7 })
  assert.equal(snap.repo, 'new/repo')
  assert.equal(snap.schemaVersion, 2)
  assert.equal(snap.lastFullSync, 5)
  assert.ok(snap.fetchedAt >= before && snap.fetchedAt <= after)
})

test('fetchSnapshot records a new unverified dependency when no prior entry exists', async () => {
  const warnings: string[] = []
  const http: Http = async (url) => {
    if (url.includes('/issues?')) return response(200, [rawIssue(42)])
    if (url.includes('/dependencies/')) return response(500, [])
    throw new Error(`Unexpected request: ${url}`)
  }

  const snap = await fetchSnapshot(client(http), null, false, (message) => warnings.push(message))

  assert.deepEqual(snap.deps['42'], { updatedAt: '', blockedBy: [], unverified: true })
  assert.equal(snap.lastFullSync, snap.fetchedAt)
  assert.deepEqual(warnings, [
    "Couldn't verify blockers for 1 ticket(s) — shown as unverified (GitHub is having problems (HTTP 500) — will retry on next sync.)",
  ])
})

test('fetchSnapshot preserves cached edges as unverified after a dependency failure', async () => {
  const prev: Snapshot = {
    schemaVersion: 2,
    repo: 'owner/repo',
    fetchedAt: 10,
    issues: [],
    deps: {
      '42': { updatedAt: 'old', blockedBy: [{ number: 41, state: 'open' }] },
    },
    parents: {},
  }
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) {
        return response(200, [rawIssue(42, undefined, { updated_at: 'new' })])
      }
      if (url.includes('/dependencies/')) return response(500, { message: 'server error' })
      throw new Error(`Unexpected request: ${url}`)
    }),
    prev,
    false,
  )

  assert.deepEqual(snap.deps['42'], {
    updatedAt: 'old',
    blockedBy: [{ number: 41, state: 'open' }],
    unverified: true,
  })
})

test('fetchSnapshot retries an unchanged cached dependency when it is unverified', async () => {
  let dependencyCalls = 0
  const prev: Snapshot = {
    schemaVersion: 2,
    repo: 'owner/repo',
    fetchedAt: 10,
    issues: [],
    deps: {
      '42': {
        updatedAt: '2026-01-01T00:00:00Z',
        blockedBy: [{ number: 41 }],
        unverified: true,
      },
    },
    parents: {},
  }
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [rawIssue(42)])
      if (url.includes('/dependencies/')) {
        dependencyCalls++
        return response(200, [
          { number: 43, state: 'open', repository: { full_name: 'owner/repo' } },
        ])
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
    prev,
    false,
  )

  assert.equal(dependencyCalls, 1)
  assert.deepEqual(snap.deps['42'], {
    updatedAt: '2026-01-01T00:00:00Z',
    blockedBy: [{ number: 43, state: 'open' }],
  })
})

test('fetchSnapshot warns when only some dependency lookups fail', async () => {
  const warnings: string[] = []
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [rawIssue(41), rawIssue(42)])
      if (url.includes('/issues/41/dependencies/')) return response(200, [])
      if (url.includes('/issues/42/dependencies/')) {
        return response(403, { message: 'forbidden' })
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
    null,
    false,
    (message) => warnings.push(message),
  )

  assert.deepEqual(snap.deps['41'].blockedBy, [])
  assert.equal(snap.deps['42'].unverified, true)
  assert.deepEqual(warnings, [
    "Couldn't verify blockers for 1 ticket(s) — shown as unverified (Token lacks permission for this repo (needs read-only Issues).)",
  ])
})

test('fetchSnapshot carries parent links forward when a map sub-issue lookup fails', async () => {
  const prev: Snapshot = {
    schemaVersion: 2,
    repo: 'owner/repo',
    fetchedAt: 10,
    lastFullSync: 5,
    issues: [],
    deps: { '42': { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [] } },
    parents: { '42': 7, '99': 8 },
  }
  const http: Http = async (url) => {
    if (url.includes('/issues?')) {
      return response(200, [rawIssue(7, ['wayfinder:map']), rawIssue(42)])
    }
    if (url.includes('/sub_issues')) return response(500, [])
    throw new Error(`Unexpected request: ${url}`)
  }

  const warnings: string[] = []
  const snap = await fetchSnapshot(client(http), prev, false, (message) => warnings.push(message))

  assert.deepEqual(snap.parents, { '42': 7 })
  assert.deepEqual(warnings, [
    "Couldn't refresh sub-issues for 1 map(s) — tree structure may be stale",
  ])
})

test("fetchSnapshot warns on one failed map and preserves only that map's previous parents", async () => {
  const prev: Snapshot = {
    schemaVersion: 2,
    repo: 'owner/repo',
    fetchedAt: 10,
    issues: [],
    deps: {},
    parents: { '41': 7, '42': 8, '99': 9 },
  }
  const warnings: string[] = []
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) {
        return response(200, [rawIssue(7, ['wayfinder:map']), rawIssue(8, ['wayfinder:map'])])
      }
      if (url.includes('/issues/7/sub_issues')) return response(500, [])
      if (url.includes('/issues/8/sub_issues')) return response(200, [{ number: 43 }])
      throw new Error(`Unexpected request: ${url}`)
    }),
    prev,
    false,
    (message) => warnings.push(message),
  )

  assert.deepEqual(snap.parents, { '41': 7, '43': 8 })
  assert.deepEqual(warnings, [
    "Couldn't refresh sub-issues for 1 map(s) — tree structure may be stale",
  ])
})

test('fetchSnapshot follows specs under maps to their impl tickets and checks their blockers', async () => {
  const depLookups: number[] = []
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) {
        return response(200, [
          rawIssue(7, ['wayfinder:map']),
          rawIssue(8, ['ready-for-agent']),
          rawIssue(9),
          rawIssue(20, ['ready-for-agent']),
          rawIssue(21, []),
          rawIssue(30, []),
        ])
      }
      if (url.includes('/issues/7/sub_issues')) return response(200, [{ number: 8 }, { number: 9 }])
      if (url.includes('/issues/8/sub_issues'))
        return response(200, [{ number: 20 }, { number: 21 }])
      const dep = url.match(/issues\/(\d+)\/dependencies\/blocked_by/)
      if (dep) {
        depLookups.push(Number(dep[1]))
        return response(200, [])
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
    null,
    false,
  )

  assert.deepEqual(snap.parents, { '8': 7, '9': 7, '20': 8, '21': 8 })
  assert.deepEqual(
    depLookups.sort((a, b) => a - b),
    [8, 9, 20, 21],
  )
})

test("fetchSnapshot keeps a spec's previous impl tickets when its sub-issue lookup fails", async () => {
  const prev: Snapshot = {
    schemaVersion: 2,
    repo: 'owner/repo',
    fetchedAt: 10,
    issues: [],
    deps: {},
    parents: { '8': 7, '20': 8 },
  }
  const warnings: string[] = []
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) {
        return response(200, [rawIssue(7, ['wayfinder:map']), rawIssue(8, []), rawIssue(20, [])])
      }
      if (url.includes('/issues/7/sub_issues')) return response(200, [{ number: 8 }])
      if (url.includes('/issues/8/sub_issues')) return response(500, [])
      if (url.includes('/dependencies/blocked_by')) return response(200, [])
      throw new Error(`Unexpected request: ${url}`)
    }),
    prev,
    false,
    (message) => warnings.push(message),
  )

  assert.deepEqual(snap.parents, { '8': 7, '20': 8 })
  assert.deepEqual(warnings, [
    "Couldn't refresh sub-issues for 1 spec(s) — implementation tickets may be stale",
  ])
})

test('fetchSnapshot replaces lastFullSync when a full refresh is requested', async () => {
  const prev: Snapshot = {
    schemaVersion: 2,
    repo: 'owner/repo',
    fetchedAt: 10,
    lastFullSync: 5,
    issues: [],
    deps: {},
    parents: {},
  }
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [])
      throw new Error(`Unexpected request: ${url}`)
    }),
    prev,
    true,
  )

  assert.equal(snap.lastFullSync, snap.fetchedAt)
  assert.ok(snap.lastFullSync > 5)
})

test('fetchSnapshot records when the complete listing started as lastCompleteSync', async () => {
  const before = Date.now()
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [])
      throw new Error(`Unexpected request: ${url}`)
    }),
    null,
    false,
  )
  assert.ok(snap.lastCompleteSync !== undefined)
  assert.ok(snap.lastCompleteSync >= before && snap.lastCompleteSync <= snap.fetchedAt)
})

const T0 = Date.parse('2026-06-01T12:00:00Z')

/** A parsed (snapshot-shaped) issue, as opposed to rawIssue's API shape. */
function issue(number: number, labels: string[] = ['wayfinder:task']): RawIssue {
  return {
    number,
    title: `Issue ${number}`,
    state: 'open',
    body: null,
    labels,
    assignees: [],
    html_url: `https://github.test/issues/${number}`,
    updated_at: '2026-01-01T00:00:00Z',
  }
}

function visiblePrev(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    schemaVersion: 2,
    repo: 'owner/repo',
    fetchedAt: T0,
    lastFullSync: T0,
    lastCompleteSync: T0,
    // Map 7 (on screen) holds 41 and 42; map 8 (off screen) holds 50.
    issues: [
      issue(7, ['wayfinder:map']),
      issue(8, ['wayfinder:map']),
      issue(41),
      issue(42),
      issue(50),
    ],
    deps: {
      '41': { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [] },
      '42': { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [{ number: 41 }] },
      '50': { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [] },
    },
    parents: { '41': 7, '42': 7, '50': 8 },
    ...overrides,
  }
}

test('fetchVisible lists only changes since the last complete sync and touches only shown maps', async () => {
  const calls: string[] = []
  const snap = await fetchVisible(
    client(async (url) => {
      calls.push(url)
      if (url.includes('/issues?')) {
        // 42 (shown) and 50 (off screen) changed; 43 is new under the shown map.
        return response(200, [
          rawIssue(43, undefined, { updated_at: '2026-06-01T12:30:00Z' }),
          rawIssue(42, undefined, { updated_at: '2026-06-01T12:30:00Z', state: 'closed' }),
          rawIssue(50, undefined, { updated_at: '2026-06-01T12:30:00Z' }),
        ])
      }
      if (url.includes('/issues/7/sub_issues')) {
        return response(200, [{ number: 41 }, { number: 42 }, { number: 43 }])
      }
      if (url.match(/issues\/4[23]\/dependencies\/blocked_by/)) return response(200, [])
      throw new Error(`Unexpected request: ${url}`)
    }),
    visiblePrev(),
    { maps: [7], tickets: [41, 42] },
  )

  assert.ok(snap)
  const since = new URL(calls[0]).searchParams.get('since')
  assert.equal(since, new Date(T0 - 5 * 60_000).toISOString())
  // No requests for the off-screen map 8 or its ticket 50, nor for unchanged 41.
  assert.equal(
    calls.some((url) => /issues\/(8|50|41)\//.test(url)),
    false,
  )
  assert.deepEqual(
    snap.issues.map((i) => i.number),
    [43, 7, 8, 41, 42, 50],
  )
  assert.equal(snap.issues.find((i) => i.number === 42)?.state, 'closed')
  assert.deepEqual(snap.parents, { '41': 7, '42': 7, '43': 7, '50': 8 })
  assert.deepEqual(snap.deps['42'], { updatedAt: '2026-06-01T12:30:00Z', blockedBy: [] })
  assert.deepEqual(snap.deps['43'], { updatedAt: '2026-06-01T12:30:00Z', blockedBy: [] })
  // Off screen: merged issue data, but its cached edges wait for the complete sync.
  assert.deepEqual(snap.deps['50'], { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [] })
  assert.equal(snap.lastCompleteSync, T0)
  assert.equal(snap.lastFullSync, T0)
})

test('fetchVisible records a new off-screen ticket as unverified, never as unblocked', async () => {
  const snap = await fetchVisible(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [rawIssue(60)])
      if (url.includes('/issues/7/sub_issues'))
        return response(200, [{ number: 41 }, { number: 42 }])
      throw new Error(`Unexpected request: ${url}`)
    }),
    visiblePrev(),
    { maps: [7], tickets: [41, 42] },
  )

  assert.deepEqual(snap?.deps['60'], { updatedAt: '', blockedBy: [], unverified: true })
})

test('fetchVisible drops children removed from a shown map and keeps them when the lookup fails', async () => {
  const removed = await fetchVisible(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [])
      if (url.includes('/issues/7/sub_issues')) return response(200, [{ number: 41 }])
      throw new Error(`Unexpected request: ${url}`)
    }),
    visiblePrev(),
    { maps: [7], tickets: [41, 42] },
  )
  assert.deepEqual(removed?.parents, { '41': 7, '50': 8 })

  const warnings: string[] = []
  const failed = await fetchVisible(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [])
      if (url.includes('/issues/7/sub_issues')) return response(500, [])
      throw new Error(`Unexpected request: ${url}`)
    }),
    visiblePrev(),
    { maps: [7], tickets: [41, 42] },
    (message) => warnings.push(message),
  )
  assert.deepEqual(failed?.parents, { '41': 7, '42': 7, '50': 8 })
  assert.deepEqual(warnings, [
    "Couldn't refresh sub-issues for 1 map(s) — tree structure may be stale",
  ])
})

test("fetchVisible follows a shown map's specs to their impl tickets", async () => {
  const depLookups: number[] = []
  const prev = visiblePrev({
    issues: [issue(7, ['wayfinder:map']), issue(9, [])],
    deps: { '9': { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [] } },
    parents: { '9': 7 },
  })
  const snap = await fetchVisible(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [rawIssue(20, [])])
      if (url.includes('/issues/7/sub_issues')) return response(200, [{ number: 9 }])
      if (url.includes('/issues/9/sub_issues')) return response(200, [{ number: 20 }])
      const dep = url.match(/issues\/(\d+)\/dependencies\/blocked_by/)
      if (dep) {
        depLookups.push(Number(dep[1]))
        return response(200, [])
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
    prev,
    { maps: [7], tickets: [9] },
  )

  assert.deepEqual(snap?.parents, { '9': 7, '20': 9 })
  assert.deepEqual(depLookups, [20])
})

test('fetchVisible skips sub-issues when no map is shown but still merges changes', async () => {
  const calls: string[] = []
  const snap = await fetchVisible(
    client(async (url) => {
      calls.push(url)
      if (url.includes('/issues?')) return response(200, [rawIssue(9, ['wayfinder:map'])])
      throw new Error(`Unexpected request: ${url}`)
    }),
    visiblePrev(),
    { maps: [], tickets: [] },
  )
  assert.equal(calls.length, 1)
  assert.equal(snap?.issues[0].number, 9)
})

test('fetchVisible gives up when there is no cursor or too many changes', async () => {
  const noCursor = await fetchVisible(
    client(async () => {
      throw new Error('should not request')
    }),
    visiblePrev({ lastCompleteSync: undefined }),
    { maps: [7], tickets: [] },
  )
  assert.equal(noCursor, null)

  let pages = 0
  const fullPage = Array.from({ length: 100 }, (_, index) => rawIssue(1000 + index))
  const overflow = await fetchVisible(
    client(async () => {
      pages++
      return response(200, fullPage)
    }),
    visiblePrev(),
    { maps: [7], tickets: [] },
  )
  assert.equal(overflow, null)
  assert.equal(pages, 10)
})

/** The part of GitHub's issue payload that counts blockers. */
function withBlockers(count: number): Record<string, unknown> {
  return { issue_dependencies_summary: { blocked_by: count, total_blocked_by: count } }
}

/**
 * A visible sync of map 7 (tickets 41 and 42) in which no issue's updated_at moved.
 * `counts` are the blocker counts GitHub reports, `blockers` what a lookup returns.
 */
async function syncUnchanged(
  prev: Snapshot,
  counts: Record<number, number>,
  blockers: Record<number, number[]> = {},
): Promise<{ snap: Snapshot; lookups: number[] }> {
  const lookups: number[] = []
  const snap = await fetchVisible(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [])
      if (url.includes('/issues/7/sub_issues')) {
        return response(
          200,
          [41, 42].map((number) => ({ number, ...withBlockers(counts[number]) })),
        )
      }
      const dep = url.match(/issues\/(\d+)\/dependencies\/blocked_by/)
      if (dep) {
        const number = Number(dep[1])
        lookups.push(number)
        return response(
          200,
          (blockers[number] ?? []).map((n) => ({ number: n, state: 'open' })),
        )
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
    prev,
    { maps: [7], tickets: [41, 42] },
  )
  assert.ok(snap)
  return { snap, lookups }
}

test('fetchVisible picks up a blocker added without moving updated_at', async () => {
  const { snap, lookups } = await syncUnchanged(visiblePrev(), { 41: 1, 42: 1 }, { 41: [50] })

  assert.deepEqual(lookups, [41])
  assert.deepEqual(snap.deps['41'].blockedBy, [{ number: 50, state: 'open' }])
  assert.deepEqual(snap.deps['42'].blockedBy, [{ number: 41 }])

  const next = await syncUnchanged(snap, { 41: 1, 42: 1 })
  assert.deepEqual(next.lookups, [])
})

test('fetchVisible picks up a blocker removed without moving updated_at', async () => {
  const { snap, lookups } = await syncUnchanged(visiblePrev(), { 41: 0, 42: 0 })

  assert.deepEqual(lookups, [42])
  assert.deepEqual(snap.deps['42'].blockedBy, [])
})

test('fetchVisible makes no blocker lookups when the counts are unchanged', async () => {
  const { lookups } = await syncUnchanged(visiblePrev(), { 41: 0, 42: 1 })
  assert.deepEqual(lookups, [])
})

test('a count that disagrees with the blockers GitHub returns is not looked up every sync', async () => {
  // For example, a blocker in a repo the token cannot read.
  const first = await syncUnchanged(visiblePrev(), { 41: 2, 42: 1 }, { 41: [50] })
  assert.deepEqual(first.lookups, [41])

  const second = await syncUnchanged(first.snap, { 41: 2, 42: 1 }, { 41: [50] })
  assert.deepEqual(second.lookups, [])
})

test('fetchVisible follows blocker counts on impl tickets under a shown spec', async () => {
  const lookups: string[] = []
  const snap = await fetchVisible(
    client(async (url) => {
      if (url.includes('/issues?')) return response(200, [])
      if (url.includes('/issues/7/sub_issues')) return response(200, [{ number: 9 }])
      if (url.includes('/issues/9/sub_issues')) {
        return response(200, [{ number: 20, ...withBlockers(1) }])
      }
      if (url.includes('/issues/20/dependencies/blocked_by')) {
        lookups.push(url)
        return response(200, [{ number: 21, state: 'open' }])
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
    visiblePrev({
      issues: [issue(7, ['wayfinder:map']), issue(9, []), issue(20, [])],
      deps: {
        '9': { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [] },
        '20': { updatedAt: '2026-01-01T00:00:00Z', blockedBy: [] },
      },
      parents: { '9': 7, '20': 9 },
    }),
    { maps: [7], tickets: [9, 20] },
  )

  assert.equal(lookups.length, 1)
  assert.deepEqual(snap?.deps['20'].blockedBy, [{ number: 21, state: 'open' }])
})

test('fetchSnapshot re-fetches edges when only the blocker count moved', async () => {
  const lookups: string[] = []
  const snap = await fetchSnapshot(
    client(async (url) => {
      if (url.includes('/issues?')) {
        return response(200, [
          { ...rawIssue(41), ...withBlockers(0) },
          { ...rawIssue(42), ...withBlockers(2) },
        ])
      }
      if (url.includes('/issues/42/dependencies/blocked_by')) {
        lookups.push(url)
        return response(200, [
          { number: 41, state: 'open' },
          { number: 50, state: 'open' },
        ])
      }
      throw new Error(`Unexpected request: ${url}`)
    }),
    visiblePrev(),
    false,
  )

  assert.equal(lookups.length, 1)
  assert.deepEqual(
    snap.deps['42'].blockedBy.map((b) => b.number),
    [41, 50],
  )
})
