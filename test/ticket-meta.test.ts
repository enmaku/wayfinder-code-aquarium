import { describe, expect, it } from 'vitest'
import { claimedIdleAge, ticketMetaText } from '../src/domain/ticket-meta'
import type { MapTree, Ticket } from '../src/domain/model'

const NOW = Date.parse('2026-01-10T00:00:00Z')
const iso = (hoursAgo: number): string => new Date(NOW - hoursAgo * 3600_000).toISOString()

function ticket(over: Record<string, unknown> = {}, issue: Record<string, unknown> = {}): Ticket {
  return {
    repo: 'o/r',
    type: 'impl',
    mode: 'AFK',
    frontier: false,
    unverified: false,
    openBlockers: [],
    blockers: [],
    downstreamImpact: 0,
    parent: null,
    issue: { number: 5, state: 'open', assignees: [], updated_at: iso(1), ...issue },
    ...over,
  } as unknown as Ticket
}
const map = (tickets: Ticket[]): MapTree => ({ tickets }) as unknown as MapTree

describe('claimedIdleAge', () => {
  it('is null within 24h and invalid dates', () => {
    expect(claimedIdleAge(iso(24), NOW)).toBeNull()
    expect(claimedIdleAge('nope', NOW)).toBeNull()
  })
  it('rounds to days once past 24h', () => {
    expect(claimedIdleAge(iso(25), NOW)).toBe('1d')
    expect(claimedIdleAge(iso(72), NOW)).toBe('3d')
  })
})

describe('ticketMetaText', () => {
  it('takeable', () => {
    expect(ticketMetaText(ticket(), map([]), NOW)).toBe('● open · takeable now')
  })
  it('takeable with unblocks', () => {
    expect(ticketMetaText(ticket({ downstreamImpact: 2 }), map([]), NOW)).toBe(
      '● open · takeable now · unblocks 2',
    )
  })
  it('claimed with idle', () => {
    const t = ticket({}, { assignees: ['a', 'b'], updated_at: iso(48) })
    expect(ticketMetaText(t, map([]), NOW)).toBe('● claimed by a, b · idle 2d')
    expect(ticketMetaText(ticket({}, { assignees: ['a'] }), map([]), NOW)).toBe('● claimed by a')
  })
  it('resolved and unverified', () => {
    expect(ticketMetaText(ticket({}, { state: 'closed' }), map([]), NOW)).toBe('✓ resolved')
    expect(ticketMetaText(ticket({ unverified: true }), map([]), NOW)).toBe('⚠ blockers unverified')
  })
  it('spec progress', () => {
    const spec = ticket({ type: 'spec' }, { number: 1 })
    const kids = [
      ticket({ parent: 1 }, { number: 2, state: 'closed' }),
      ticket({ parent: 1 }, { number: 3 }),
    ]
    expect(ticketMetaText(spec, map([spec, ...kids]), NOW)).toBe('● spec · 1/2 tickets done')
    expect(ticketMetaText(spec, map([spec]), NOW)).toBe('● spec · no tickets yet')
    const done = ticket({ type: 'spec' }, { number: 1, state: 'closed' })
    expect(ticketMetaText(done, map([done]), NOW)).toBe('✓ implemented · no tickets yet')
  })
})
