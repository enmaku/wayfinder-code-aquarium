/**
 * Demo mode: a canned set of maps and tickets shown when no repository is configured.
 * The data file stores day offsets, not timestamps; `buildDemoSnapshot` anchors them to
 * the current date so the maps always span the last two years.
 */
import type { LabelType, RawIssue, Snapshot, TicketType } from './model'

/** The repos demo data is filed under, in order. Made-up names, never real configured repos. */
export const DEMO_REPOS = ['bubbleworks/gill-tracker', 'finnegan-labs/reef-ops'] as const

export function isDemoRepo(repo: string): boolean {
  return (DEMO_REPOS as readonly string[]).includes(repo)
}

const DAY_MS = 86_400_000

export interface DemoTicket {
  /** Local id, unique within its map; referenced by `blockedBy` and `parent`. */
  key: string
  type: TicketType
  title: string
  body: string
  state: 'open' | 'closed'
  /** Days after the start of the map's month: when it closed (closed) or last changed (open). */
  day: number
  blockedBy?: string[]
  /** Key of the owning spec, for an implementation ticket. */
  parent?: string
  /** Triage label for task and impl tickets. */
  ready?: 'agent' | 'human'
  /** An open ticket that someone is working on. */
  claimed?: boolean
  /** One line on how a closed ticket was settled; listed under the map's "Decisions so far". */
  outcome?: string
}

export interface DemoMap {
  /** Which month the map belongs to: 0 is the current month, 23 is 23 months back. */
  monthsAgo: number
  title: string
  /** Destination and Notes sections; Decisions and Not yet specified are added from the tickets. */
  body: string
  /** Text under "Not yet specified". */
  unspecified: string
  state: 'open' | 'closed'
  /** Days after the start of the month: when the map closed (closed) or last changed (open). */
  day: number
  tickets: DemoTicket[]
}

export interface DemoRepo {
  repo: string
  maps: DemoMap[]
}

export interface DemoData {
  repos: DemoRepo[]
}

/** What opens a ticket body: how /wayfinder links each kind of ticket back to its parent. */
function bodyHeader(type: TicketType, parent: number, mapNumber: number): string {
  if (type === 'spec') return `Source map: #${mapNumber}\n\n`
  if (type === 'impl') return `## Parent\n\n#${parent}\n\n`
  return `Part of #${parent}\n\n`
}

const ASSIGNEE = 'demo-user'

/** Local midnight on the first day of the month `monthsAgo` months before `now`'s month. */
export function monthStart(now: Date, monthsAgo: number): number {
  return new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1).getTime()
}

/** One snapshot per demo repo, keyed by repo name, as of `now`. */
export function buildDemoSnapshots(
  data: DemoData,
  now: Date = new Date(),
): Record<string, Snapshot> {
  return Object.fromEntries(data.repos.map((r) => [r.repo, buildRepoSnapshot(r, now)]))
}

/**
 * Turn one repo's offset data into a snapshot as of `now`. Issue numbers run oldest map first,
 * a map before its tickets. Timestamps are clamped to `now` so the current month has no future.
 */
function buildRepoSnapshot(data: DemoRepo, now: Date): Snapshot {
  const at = (start: number, day: number): string =>
    new Date(Math.min(now.getTime(), start + day * DAY_MS)).toISOString()
  const repo = data.repo
  const issues: RawIssue[] = []
  const deps: Snapshot['deps'] = {}
  const parents: Snapshot['parents'] = {}
  let next = 1

  const maps = [...data.maps].sort((a, b) => b.monthsAgo - a.monthsAgo)
  for (const map of maps) {
    const start = monthStart(now, map.monthsAgo)
    const mapNumber = next++
    const numbers = new Map<string, number>()
    for (const t of map.tickets) numbers.set(t.key, next++)
    const when = (day: number): string => at(start, day)
    const url = (n: number): string => `https://example.com/${repo}/issues/${n}`
    const state = (s: 'open' | 'closed', day: number): Pick<RawIssue, 'state' | 'closed_at'> => ({
      state: s,
      closed_at: s === 'closed' ? when(day) : null,
    })

    const decisions = map.tickets
      .filter((t) => t.outcome && t.state === 'closed')
      .map((t) => `- ${t.title} (#${numbers.get(t.key)}, closed): ${t.outcome}`)
    issues.push({
      number: mapNumber,
      title: map.title,
      body: [
        map.body,
        `## Decisions so far\n\n${decisions.join('\n') || 'None yet. The water is still cloudy.'}`,
        `## Not yet specified\n\n${map.unspecified}`,
      ].join('\n\n'),
      labels: ['wayfinder:map'],
      assignees: [],
      html_url: url(mapNumber),
      updated_at: when(map.day),
      ...state(map.state, map.day),
    })

    for (const t of map.tickets) {
      const number = numbers.get(t.key)!
      const parentKey = t.parent ?? null
      const parent = parentKey ? numbers.get(parentKey)! : mapNumber
      const labels: string[] = []
      if (t.type !== 'spec' && t.type !== 'impl') labels.push(`wayfinder:${t.type as LabelType}`)
      if (t.ready) labels.push(t.ready === 'agent' ? 'ready-for-agent' : 'ready-for-human')
      issues.push({
        number,
        title: t.title,
        body: `${bodyHeader(t.type, parent, mapNumber)}${t.body}`,
        labels,
        assignees: t.claimed && t.state === 'open' ? [ASSIGNEE] : [],
        html_url: url(number),
        updated_at: when(t.day),
        ...state(t.state, t.day),
      })
      parents[String(number)] = parent
      deps[String(number)] = {
        updatedAt: when(t.day),
        blockedBy: (t.blockedBy ?? []).map((key) => {
          const blocker = map.tickets.find((x) => x.key === key)
          return { number: numbers.get(key)!, state: blocker?.state }
        }),
      }
    }
  }

  const fetchedAt = now.getTime()
  return {
    schemaVersion: 2,
    repo,
    fetchedAt,
    lastFullSync: fetchedAt,
    lastCompleteSync: fetchedAt,
    issues,
    deps,
    parents,
  }
}
