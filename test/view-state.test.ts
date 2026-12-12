import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { MapTree, Model, RawIssue, Ticket } from '../src/domain/model'
import {
  groupTicketsByActionability,
  isDead,
  parseViewMode,
  projectView,
  type ViewFilters,
} from '../src/domain/view-state'

function issue(number: number, state: 'open' | 'closed' = 'open'): RawIssue {
  return {
    number,
    title: `Issue ${number}`,
    state,
    body: null,
    labels: [],
    assignees: [],
    html_url: `https://github.test/issues/${number}`,
    updated_at: '2026-07-20T00:00:00Z',
  }
}

function ticket(
  repo: string,
  number: number,
  options: {
    state?: 'open' | 'closed'
    frontier?: boolean
    claimed?: boolean
    blocked?: boolean
    unverified?: boolean
  } = {},
): Ticket {
  const raw = issue(number, options.state)
  if (options.claimed) raw.assignees = ['octo']
  return {
    repo,
    issue: raw,
    type: 'task',
    mode: 'either',
    parent: 10,
    blockers: [],
    blockedBy: [],
    openBlockers: options.blocked ? [{ number: 999, state: 'open' }] : [],
    unverified: options.unverified ?? false,
    frontier: options.frontier ?? false,
    downstreamImpact: 0,
    layer: 0,
  }
}

function map(
  repo: string,
  number: number,
  state: 'open' | 'closed',
  tickets: Ticket[],
  layers: Ticket[][] = [tickets],
): MapTree {
  return {
    repo,
    issue: issue(number, state),
    tickets,
    layers,
    resolved: tickets.filter((candidate) => candidate.issue.state === 'closed').length,
    total: tickets.length,
  }
}

function model(): Model {
  const openOne = ticket('owner/one', 101, { frontier: true })
  const closedOne = ticket('owner/one', 102, { state: 'closed' })
  const openTwo = ticket('owner/one', 103, { claimed: true })
  const closedTwo = ticket('owner/one', 104, { state: 'closed' })
  const first = map(
    'owner/one',
    10,
    'open',
    [openOne, closedOne, openTwo, closedTwo],
    [[closedOne, openOne], [closedTwo], [openTwo]],
  )
  const duplicateNumber = map('owner/two', 10, 'open', [ticket('owner/two', 201)])
  const completed = map('owner/one', 30, 'closed', [ticket('owner/one', 301)])
  return {
    maps: [first, duplicateNumber, completed],
    orphans: [ticket('owner/one', 401), ticket('owner/one', 402, { state: 'closed' })],
    tallies: [{ type: 'map', tally: { open: 2, total: 3 } }],
    totalIssues: 12,
    totalOpen: 8,
    fetchedAt: 123,
  }
}

const defaults: ViewFilters = {
  selectedMapKeys: [],
  showCompletedMaps: true,
}

test('parseViewMode accepts every view mode and rejects malformed values', () => {
  assert.equal(parseViewMode('graph'), 'graph')
  assert.equal(parseViewMode('hybrid'), 'hybrid')
  assert.equal(parseViewMode('aquarium'), 'aquarium')
  assert.equal(parseViewMode('tree'), null)
  assert.equal(parseViewMode('list'), null)
  assert.equal(parseViewMode('AQUARIUM'), null)
  assert.equal(parseViewMode('grid'), null)
  assert.equal(parseViewMode(null), null)
})

test('projectView filters completed maps without changing canonical order or tallies', () => {
  const source = model()
  const projected = projectView(source, { ...defaults, showCompletedMaps: false }).model

  assert.deepEqual(
    projected.maps.map((candidate) => `${candidate.repo}#${candidate.issue.number}`),
    ['owner/one#10', 'owner/two#10'],
  )
  assert.strictEqual(projected.tallies, source.tallies)
  assert.equal(projected.totalIssues, 12)
  assert.equal(projected.totalOpen, 8)
})

test('projectView can show only completed maps, with no orphans', () => {
  const source = model()
  const projected = projectView(source, { ...defaults, onlyCompletedMaps: true }).model

  assert.ok(projected.maps.length > 0)
  assert.ok(projected.maps.every((candidate) => candidate.issue.state === 'closed'))
  assert.deepEqual(projected.orphans, [])
})

test('focused map identity is repository-qualified and hides orphans', () => {
  const projection = projectView(model(), {
    ...defaults,
    selectedMapKeys: ['owner/two#10'],
  })

  assert.deepEqual(projection.selectedMapKeys, ['owner/two#10'])
  assert.deepEqual(
    projection.model.maps.map((candidate) => candidate.repo),
    ['owner/two'],
  )
  assert.deepEqual(projection.model.orphans, [])
})

test('several selected maps are shown together, unknown ones dropped, orphans hidden', () => {
  const projection = projectView(model(), {
    ...defaults,
    selectedMapKeys: ['owner/two#10', 'owner/one#10', 'deleted/repo#99'],
  })

  assert.equal(projection.model.maps.length, 2)
  assert.deepEqual([...projection.selectedMapKeys].sort(), ['owner/one#10', 'owner/two#10'])
  assert.deepEqual(projection.model.orphans, [])
})

test('missing, hidden-repository, and completed-filtered focus falls back to All maps', () => {
  const source = model()
  for (const missing of ['deleted/repo#99', 'hidden/repo#10']) {
    const projection = projectView(source, { ...defaults, selectedMapKeys: [missing] })
    assert.deepEqual(projection.selectedMapKeys, [])
    assert.equal(projection.model.maps.length, 3)
    assert.equal(projection.model.orphans.length, 2)
  }

  const filtered = projectView(source, {
    ...defaults,
    selectedMapKeys: ['owner/one#30'],
    showCompletedMaps: false,
  })
  assert.deepEqual(filtered.selectedMapKeys, [])
  assert.deepEqual(
    filtered.model.maps.map((candidate) => candidate.issue.number),
    [10, 10],
  )
})

test('projectView never mutates source models, maps, tickets, or arrays', () => {
  const source = model()
  const before = structuredClone(source)
  const sourceMaps = source.maps
  const sourceTickets = source.maps[0].tickets
  const projection = projectView(source, { ...defaults, showCompletedMaps: false })

  assert.deepEqual(source, before)
  assert.strictEqual(source.maps, sourceMaps)
  assert.strictEqual(source.maps[0].tickets, sourceTickets)
  assert.notStrictEqual(projection.model.maps, sourceMaps)
  assert.strictEqual(projection.model.maps[0].tickets, sourceTickets)
})

test('actionability grouping preserves fail-closed unverified behavior', () => {
  const tickets = [
    ticket('owner/one', 1, { frontier: true }),
    ticket('owner/one', 2, { claimed: true }),
    ticket('owner/one', 3, { blocked: true }),
    ticket('owner/one', 4, { unverified: true }),
    ticket('owner/one', 5, { state: 'closed' }),
  ]
  const groups = groupTicketsByActionability(tickets)

  assert.deepEqual(
    groups.map((group) => [group.label, group.tickets.map((item) => item.issue.number)]),
    [
      ['Takeable', [1]],
      ['Claimed', [2]],
      ['Blocked', [3, 4]],
      ['Specs', []],
      ['Resolved', [5]],
    ],
  )
})

test('open specs get their own group; closed specs count as resolved', () => {
  const openSpec = { ...ticket('owner/one', 1), type: 'spec' as const }
  const closedSpec = { ...ticket('owner/one', 2, { state: 'closed' }), type: 'spec' as const }
  const groups = groupTicketsByActionability([
    openSpec,
    closedSpec,
    ticket('owner/one', 3, { frontier: true }),
  ])

  assert.deepEqual(
    groups.map((group) => [group.label, group.tickets.map((item) => item.issue.number)]),
    [
      ['Takeable', [3]],
      ['Claimed', []],
      ['Blocked', []],
      ['Specs', [1]],
      ['Resolved', [2]],
    ],
  )
})

test('a kept closed map stays visible while completed maps are hidden', () => {
  const hidden = projectView(model(), { ...defaults, showCompletedMaps: false }).model
  const kept = projectView(model(), {
    ...defaults,
    showCompletedMaps: false,
    keepMaps: new Set(['owner/one#30']),
  }).model

  assert.deepEqual(
    hidden.maps.map((m) => `${m.repo}#${m.issue.number}`),
    ['owner/one#10', 'owner/two#10'],
  )
  assert.deepEqual(
    kept.maps.map((m) => `${m.repo}#${m.issue.number}`),
    ['owner/one#10', 'owner/two#10', 'owner/one#30'],
  )
})

test('death: dead nodes stay in the model; a map with no live node is dropped', () => {
  const closedAt = (t: Ticket, at: string): Ticket => ({
    ...t,
    issue: { ...t.issue, state: 'closed', closed_at: at },
  })
  const OLD = '2020-01-01T00:00:00Z'
  const NEW = '2026-07-01T00:00:00Z'
  const cutoff = Date.parse('2025-01-01')
  const mixed = map('a/b', 1, 'open', [
    closedAt(ticket('a/b', 2), OLD),
    closedAt(ticket('a/b', 3), NEW),
  ])
  const openOnly = map('a/b', 5, 'open', [ticket('a/b', 6)])
  const allOld = map('a/b', 10, 'open', [closedAt(ticket('a/b', 11), OLD)])
  const empty = map('a/b', 20, 'open', [])
  const orphan = closedAt(ticket('a/b', 99), OLD)
  const m = { maps: [mixed, openOnly, allOld, empty], orphans: [orphan] } as unknown as Model
  const out = projectView(m, { selectedMapKeys: [], showCompletedMaps: true, deathCutoff: cutoff })
  assert.deepEqual(
    out.model.maps.map((x) => x.issue.number),
    [1, 5],
  )
  assert.equal(out.model.maps[0].tickets.length, 2)
  assert.equal(out.model.orphans.length, 1)
  assert.equal(isDead(mixed.tickets[0], cutoff), true)
  assert.equal(isDead(mixed.tickets[1], cutoff), false)
  assert.equal(isDead(openOnly.tickets[0], cutoff), false)
  assert.equal(isDead(mixed.tickets[0], undefined), false)
})
