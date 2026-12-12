import { issueKey, type Model, type Ticket } from './model'

/**
 * All modes draw the force-directed graph: hybrid adds the actionability list beside it;
 * aquarium is the same graph with a current and swimming maps, always animated.
 */
export type ViewMode = 'graph' | 'hybrid' | 'aquarium'

/** The completed-maps toggle: hidden, shown beside open maps, or shown alone. */
export type CompletedMapsMode = 'hide' | 'show' | 'only'

/** Codefish "death": issues untouched for longer than this leave the aquarium. */
export type DeathUnit = 'days' | 'weeks' | 'months' | 'years'
export interface DeathRange {
  amount: number
  unit: DeathUnit
}
export const DEFAULT_DEATH_RANGE: DeathRange = { amount: 1, unit: 'years' }

export function parseDeathUnit(value: string | null): DeathUnit | null {
  return value === 'days' || value === 'weeks' || value === 'months' || value === 'years'
    ? value
    : null
}

/** Epoch ms before which an issue counts as dead, counting back from `now` by calendar units. */
export function deathCutoff(range: DeathRange, now: number): number {
  const date = new Date(now)
  const n = Math.max(1, Math.floor(range.amount))
  if (range.unit === 'days') date.setDate(date.getDate() - n)
  else if (range.unit === 'weeks') date.setDate(date.getDate() - 7 * n)
  else if (range.unit === 'months') date.setMonth(date.getMonth() - n)
  else date.setFullYear(date.getFullYear() - n)
  return date.getTime()
}

export interface ViewFilters {
  /** Maps to show (repo-qualified keys); empty shows every eligible map. */
  selectedMapKeys: readonly string[]
  showCompletedMaps: boolean
  /** Show only completed maps (implies showCompletedMaps). */
  onlyCompletedMaps?: boolean
  /** Closed maps to show even when completed maps are hidden (a just-closed map's send-off). */
  keepMaps?: ReadonlySet<string>
  /** Closed nodes closed before this epoch ms turn silver (see isDead); maps with no live node are dropped (aquarium death). */
  deathCutoff?: number
}

export interface ViewProjection {
  model: Model
  /** The requested keys that are actually shown (unknown or filtered-out ones dropped). */
  selectedMapKeys: string[]
}

export interface ActionabilityGroup {
  label: 'Takeable' | 'Claimed' | 'Blocked' | 'Specs' | 'Resolved'
  tickets: Ticket[]
}

export function parseViewMode(value: string | null): ViewMode | null {
  return value === 'graph' || value === 'hybrid' || value === 'aquarium' ? value : null
}

/** A closed node whose closed date is before the cutoff has died; open nodes never do. */
export function isDead(ticket: Ticket, cutoff: number | undefined): boolean {
  if (cutoff === undefined || !ticket.issue.closed_at) return false
  const closedAt = Date.parse(ticket.issue.closed_at)
  return !Number.isNaN(closedAt) && closedAt < cutoff
}

export function projectView(model: Model, filters: ViewFilters): ViewProjection {
  const eligibleMaps = filters.onlyCompletedMaps
    ? model.maps.filter((map) => map.issue.state === 'closed')
    : filters.showCompletedMaps
      ? model.maps
      : model.maps.filter(
          (map) =>
            map.issue.state === 'open' ||
            (filters.keepMaps?.has(issueKey(map.repo, map.issue.number)) ?? false),
        )
  const requested = new Set(filters.selectedMapKeys)
  const focusedMaps = eligibleMaps.filter((map) => requested.has(issueKey(map.repo, map.issue.number)))
  const selectedMapKeys = focusedMaps.map((map) => issueKey(map.repo, map.issue.number))
  let maps = focusedMaps.length > 0 ? focusedMaps : [...eligibleMaps]
  const orphans =
    selectedMapKeys.length > 0 || filters.onlyCompletedMaps ? [] : [...model.orphans]
  const cutoff = filters.deathCutoff
  // Dead nodes stay drawn (silver, see isDead); a map whose every node is dead is not drawn.
  if (cutoff !== undefined) {
    maps = maps.filter((map) => map.tickets.some((ticket) => !isDead(ticket, cutoff)))
  }

  return {
    selectedMapKeys,
    model: { ...model, maps, orphans },
  }
}

export function groupTicketsByActionability(all: Ticket[]): ActionabilityGroup[] {
  // Open specs are containers, not work: they get their own group.
  const openSpecs = all.filter((t) => t.type === 'spec' && t.issue.state === 'open')
  const tickets = all.filter((t) => !(t.type === 'spec' && t.issue.state === 'open'))
  return [
    { label: 'Takeable', tickets: tickets.filter((ticket) => ticket.frontier) },
    {
      label: 'Claimed',
      tickets: tickets.filter(
        (ticket) =>
          ticket.issue.state === 'open' &&
          !ticket.frontier &&
          !ticket.unverified &&
          ticket.openBlockers.length === 0,
      ),
    },
    {
      label: 'Blocked',
      tickets: tickets.filter(
        (ticket) =>
          ticket.issue.state === 'open' && (ticket.openBlockers.length > 0 || ticket.unverified),
      ),
    },
    { label: 'Specs', tickets: openSpecs },
    { label: 'Resolved', tickets: tickets.filter((ticket) => ticket.issue.state === 'closed') },
  ]
}
