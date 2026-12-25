/**
 * Pure data model for wayfinder trees — no Obsidian imports so it can be
 * smoke-tested with plain Node against the real GitHub API.
 *
 * Semantics (from the wayfinder skill, ~/.agents/skills/wayfinder/SKILL.md):
 *  - A map is an issue labeled `wayfinder:map`; tickets are child issues
 *    whose body contains "Part of #<map>".
 *  - Ticket type is the `wayfinder:*` label. Mode is derived:
 *    research=AFK, prototype/grilling=HITL, task=either (disambiguated by
 *    ready-for-agent / ready-for-human triage labels).
 *  - Blocking uses GitHub's native issue dependencies. The frontier is the
 *    open, unblocked, unassigned tickets.
 *  - A spec (from /to-spec) is an unlabeled native sub-issue of a map; its own
 *    native sub-issues are implementation tickets (from /to-tickets). Both
 *    types come from that structure, not from labels. A spec is a container,
 *    never on the frontier; implementation tickets follow the normal rules.
 */

/** Ticket types read from `wayfinder:*` labels. */
export type LabelType = 'grilling' | 'research' | 'prototype' | 'task'
/** Every ticket type, including the structural spec/impl types. */
export type TicketType = LabelType | 'spec' | 'impl'
export type Mode = 'AFK' | 'HITL' | 'either'

export interface RawIssue {
  number: number
  title: string
  state: 'open' | 'closed'
  body: string | null
  labels: string[]
  assignees: string[]
  html_url: string
  updated_at: string
  /** When the issue was closed; absent on open issues and on snapshots cached before this field. */
  closed_at?: string | null
  /** GitHub's count of this issue's blockers, open and closed; absent when it wasn't reported. */
  blocker_count?: number
}

export interface BlockerRef {
  number: number
  state?: 'open' | 'closed'
  repo?: string
}

export interface DepEntry {
  updatedAt: string
  blockedBy: BlockerRef[]
  /** The issue's `blocker_count` when these edges were fetched; absent if it wasn't known. */
  blockerCount?: number
  unverified?: true
}

export interface Snapshot {
  schemaVersion: 2
  repo: string
  fetchedAt: number
  /** When every dependency edge was last re-fetched regardless of updated_at. */
  lastFullSync?: number
  /**
   * When the last complete sync (every issue in the repo listed) started. A visible
   * sync lists only issues updated since then, so this is its cursor.
   */
  lastCompleteSync?: number
  issues: RawIssue[]
  deps: Record<string, DepEntry>
  /**
   * child issue number -> parent issue number, from GitHub native sub-issues:
   * map -> its tickets and specs, spec -> its implementation tickets.
   */
  parents: Record<string, number>
}

export interface Ticket {
  repo: string
  issue: RawIssue
  type: TicketType
  mode: Mode
  /** Owning map, or for an implementation ticket its spec. */
  parent: number | null
  blockers: BlockerRef[]
  blockedBy: number[]
  openBlockers: BlockerRef[]
  unverified: boolean
  frontier: boolean
  downstreamImpact: number
  layer: number
}

export interface MapTree {
  repo: string
  issue: RawIssue
  tickets: Ticket[]
  layers: Ticket[][]
  resolved: number
  total: number
}

export interface Tally {
  open: number
  total: number
}

export interface Model {
  maps: MapTree[]
  orphans: Ticket[]
  tallies: { type: 'map' | TicketType; tally: Tally }[]
  totalIssues: number
  totalOpen: number
  fetchedAt: number
}

const TYPES: TicketType[] = ['grilling', 'research', 'prototype', 'task', 'spec', 'impl']
const TYPE_PRECEDENCE: ('map' | LabelType)[] = ['map', 'grilling', 'research', 'prototype', 'task']

export function wayfinderType(labels: string[]): 'map' | LabelType | null {
  return TYPE_PRECEDENCE.find((type) => labels.includes(`wayfinder:${type}`)) ?? null
}

export function hasConflictingLabels(labels: string[]): boolean {
  const typeCount = TYPE_PRECEDENCE.filter((type) => labels.includes(`wayfinder:${type}`)).length
  return typeCount > 1 || (labels.includes('ready-for-agent') && labels.includes('ready-for-human'))
}

export function parentOf(body: string | null): number | null {
  const m = body?.match(/^\s*part of #(\d+)\s*$/im)
  return m ? parseInt(m[1], 10) : null
}

export function modeOf(type: TicketType, labels: string[]): Mode {
  if (type === 'research') return 'AFK'
  if (type === 'prototype' || type === 'grilling') return 'HITL'
  if (labels.includes('ready-for-agent')) return 'AFK'
  if (labels.includes('ready-for-human')) return 'HITL'
  return 'either'
}

/**
 * Specs: unlabeled issues whose native parent is a map. (A spec labeled with a
 * wayfinder type would just be that type.)
 */
export function specNumbers(issues: RawIssue[], parents: Record<string, number>): Set<number> {
  const maps = new Set(issues.filter((i) => wayfinderType(i.labels) === 'map').map((i) => i.number))
  const specs = new Set<number>()
  for (const issue of issues) {
    const parent = parents[String(issue.number)]
    if (wayfinderType(issue.labels) === null && parent !== undefined && maps.has(parent)) {
      specs.add(issue.number)
    }
  }
  return specs
}

/**
 * The ticket type of an issue, or null if it is not part of any tree. A native
 * sub-issue of a spec is an implementation ticket whatever its labels; a map
 * stays a map.
 */
export function ticketTypeOf(
  issue: RawIssue,
  parents: Record<string, number>,
  specs: Set<number>,
): 'map' | TicketType | null {
  const labelType = wayfinderType(issue.labels)
  if (labelType === 'map') return 'map'
  const parent = parents[String(issue.number)]
  if (parent !== undefined && specs.has(parent)) return 'impl'
  if (specs.has(issue.number)) return 'spec'
  return labelType
}

/** The slash command a ticket's copy action uses, for labels. */
export function commandName(type: TicketType | null): string {
  if (type === 'spec') return '/implement-spec'
  if (type === 'impl') return '/implement'
  return '/wayfinder'
}

/** The command a ticket's copy action puts on the clipboard. */
export function commandFor(type: TicketType, url: string, template: string): string {
  if (type === 'spec') return `/implement-spec ${url}`
  if (type === 'impl') return `/implement ${url}`
  return template.replace('{url}', url)
}

export function blockerLabel(blocker: BlockerRef): string {
  return `${blocker.repo ? `${blocker.repo}#` : '#'}${blocker.number}`
}

export function issueKey(repo: string, number: number): string {
  return `${repo}#${number}`
}

/** The ticket body minus the "Part of #N" line — used for hover excerpts. */
export function descriptionOf(body: string | null): string {
  if (!body) return ''
  return body
    .replace(/^\s*part of #\d+\s*$/gim, '')
    .replace(/^#+\s*question\s*$/gim, '')
    .replace(/^#+\s*destination\s*$/gim, '')
    .trim()
}

export function buildModel(snap: Snapshot): Model {
  const byNumber = new Map(snap.issues.map((i) => [i.number, i]))
  const mapIssues = snap.issues.filter((i) => wayfinderType(i.labels) === 'map')
  const mapNumbers = new Set(mapIssues.map((i) => i.number))
  const parents = snap.parents ?? {}
  const specs = specNumbers(snap.issues, parents)

  const tickets: Ticket[] = []
  for (const issue of snap.issues) {
    const type = ticketTypeOf(issue, parents, specs)
    if (!type || type === 'map') continue
    const dep = snap.deps[String(issue.number)]
    const blockers = dep?.blockedBy ?? []
    const blockedBy = blockers.filter((ref) => !ref.repo).map((ref) => ref.number)
    const openBlockers = blockers.filter((ref) => {
      const localIssue = ref.repo ? undefined : byNumber.get(ref.number)
      if (localIssue) return localIssue.state === 'open'
      return ref.state !== 'closed'
    })
    const unverified = dep?.unverified === true
    tickets.push({
      repo: snap.repo,
      issue,
      type,
      mode: hasConflictingLabels(issue.labels) ? 'HITL' : modeOf(type, issue.labels),
      parent: parents[String(issue.number)] ?? parentOf(issue.body),
      blockers,
      blockedBy,
      openBlockers,
      unverified,
      frontier:
        type !== 'spec' &&
        !unverified &&
        issue.state === 'open' &&
        openBlockers.length === 0 &&
        issue.assignees.length === 0,
      downstreamImpact: 0,
      layer: 0,
    })
  }

  const byMap = new Map<number, Ticket[]>()
  const orphans: Ticket[] = []
  for (const t of tickets) {
    // An implementation ticket belongs to its spec's map.
    const owner =
      t.type === 'impl' && t.parent !== null ? (parents[String(t.parent)] ?? null) : t.parent
    if (owner !== null && mapNumbers.has(owner)) {
      let arr = byMap.get(owner)
      if (!arr) byMap.set(owner, (arr = []))
      arr.push(t)
    } else {
      orphans.push(t)
    }
  }

  const maps: MapTree[] = mapIssues.map((issue) => {
    const kids = (byMap.get(issue.number) ?? []).sort((a, b) => a.issue.number - b.issue.number)
    assignDownstreamImpact(kids)
    assignLayers(kids)
    const layers: Ticket[][] = []
    for (const t of kids) (layers[t.layer] ??= []).push(t)
    orderWithinLayers(layers)
    return {
      repo: snap.repo,
      issue,
      tickets: kids,
      layers,
      resolved: kids.filter((t) => t.issue.state === 'closed').length,
      total: kids.length,
    }
  })

  // Open maps first, newest effort on top; then closed maps, newest first.
  maps.sort((a, b) => {
    if (a.issue.state !== b.issue.state) return a.issue.state === 'open' ? -1 : 1
    return b.issue.number - a.issue.number
  })

  const tallyMap = new Map<'map' | TicketType, Tally>([
    ['map', { open: 0, total: 0 }],
    ...TYPES.map((t): ['map' | TicketType, Tally] => [t, { open: 0, total: 0 }]),
  ])
  let totalOpen = 0
  for (const issue of snap.issues) {
    if (issue.state === 'open') totalOpen++
    const type = ticketTypeOf(issue, parents, specs)
    if (!type) continue
    const tally = tallyMap.get(type)!
    tally.total++
    if (issue.state === 'open') tally.open++
  }

  return {
    maps,
    orphans: orphans.sort((a, b) => b.issue.number - a.issue.number),
    tallies: [...tallyMap.entries()].map(([type, tally]) => ({ type, tally })),
    totalIssues: snap.issues.length,
    totalOpen,
    fetchedAt: snap.fetchedAt,
  }
}

function compareModelEntries(
  a: { repo: string; issue: RawIssue },
  b: { repo: string; issue: RawIssue },
): number {
  if (a.issue.state !== b.issue.state) return a.issue.state === 'open' ? -1 : 1
  return b.issue.number - a.issue.number || a.repo.localeCompare(b.repo)
}

export function mergeModels(models: Model[]): Model {
  const tallyMap = new Map<'map' | TicketType, Tally>(
    ['map' as const, ...TYPES].map((type) => [type, { open: 0, total: 0 }]),
  )
  for (const model of models) {
    for (const { type, tally } of model.tallies) {
      const total = tallyMap.get(type)!
      total.open += tally.open
      total.total += tally.total
    }
  }

  return {
    maps: models.flatMap((model) => model.maps).sort(compareModelEntries),
    orphans: models.flatMap((model) => model.orphans).sort(compareModelEntries),
    tallies: [...tallyMap.entries()].map(([type, tally]) => ({ type, tally })),
    totalIssues: models.reduce((total, model) => total + model.totalIssues, 0),
    totalOpen: models.reduce((total, model) => total + model.totalOpen, 0),
    fetchedAt: models.length > 0 ? Math.min(...models.map((model) => model.fetchedAt)) : 0,
  }
}

/** Count unique open descendants in the map's inverted blocking graph. */
function assignDownstreamImpact(tickets: Ticket[]): void {
  const open = new Map(
    tickets.filter((t) => t.issue.state === 'open').map((t) => [t.issue.number, t]),
  )
  const dependents = new Map<number, number[]>()
  for (const ticket of open.values()) {
    for (const blocker of ticket.blockedBy) {
      if (!open.has(blocker)) continue
      let blocked = dependents.get(blocker)
      if (!blocked) dependents.set(blocker, (blocked = []))
      blocked.push(ticket.issue.number)
    }
  }

  for (const ticket of tickets) {
    if (ticket.issue.state !== 'open') {
      ticket.downstreamImpact = 0
      continue
    }
    const seen = new Set<number>([ticket.issue.number])
    const queue = [...(dependents.get(ticket.issue.number) ?? [])]
    for (let number = queue.shift(); number !== undefined; number = queue.shift()) {
      if (seen.has(number)) continue
      seen.add(number)
      queue.push(...(dependents.get(number) ?? []))
    }
    ticket.downstreamImpact = seen.size - 1
  }
}

/**
 * What a ticket is laid out after: its blockers, and for an implementation
 * ticket also its spec, so the spec's tickets hang below it.
 */
function layerPreds(ticket: Ticket): number[] {
  return ticket.type === 'impl' && ticket.parent !== null
    ? [...ticket.blockedBy, ticket.parent]
    : ticket.blockedBy
}

/** Longest-path layering over in-map blocking edges; cycles share one layer. */
function assignLayers(tickets: Ticket[]): void {
  const inMap = new Map(tickets.map((t) => [t.issue.number, t]))
  const indices = new Map<number, number>()
  const lowLinks = new Map<number, number>()
  const stack: number[] = []
  const onStack = new Set<number>()
  const componentOf = new Map<number, number>()
  const components: number[][] = []
  let nextIndex = 0

  const visit = (number: number): void => {
    const index = nextIndex++
    indices.set(number, index)
    lowLinks.set(number, index)
    stack.push(number)
    onStack.add(number)

    for (const blocker of layerPreds(inMap.get(number)!)) {
      if (!inMap.has(blocker)) continue
      if (!indices.has(blocker)) {
        visit(blocker)
        lowLinks.set(number, Math.min(lowLinks.get(number)!, lowLinks.get(blocker)!))
      } else if (onStack.has(blocker)) {
        lowLinks.set(number, Math.min(lowLinks.get(number)!, indices.get(blocker)!))
      }
    }

    if (lowLinks.get(number) !== index) return
    const component: number[] = []
    for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
      onStack.delete(member)
      componentOf.set(member, components.length)
      component.push(member)
      if (member === number) break
    }
    components.push(component)
  }

  for (const ticket of tickets) {
    if (!indices.has(ticket.issue.number)) visit(ticket.issue.number)
  }

  const memo = new Map<number, number>()
  const layerOf = (component: number): number => {
    const cached = memo.get(component)
    if (cached !== undefined) return cached
    let layer = 0
    for (const number of components[component]) {
      for (const blocker of layerPreds(inMap.get(number)!)) {
        const blockerComponent = componentOf.get(blocker)
        if (blockerComponent !== undefined && blockerComponent !== component) {
          layer = Math.max(layer, layerOf(blockerComponent) + 1)
        }
      }
    }
    memo.set(component, layer)
    return layer
  }

  for (const ticket of tickets) ticket.layer = layerOf(componentOf.get(ticket.issue.number)!)
}

/** Sort each layer so children sit near the mean position of their blockers. */
function orderWithinLayers(layers: Ticket[][]): void {
  const pos = new Map<number, number>()
  layers[0]?.forEach((t, i) => pos.set(t.issue.number, i))
  for (let l = 1; l < layers.length; l++) {
    const layer = layers[l]
    if (!layer) continue
    const key = (t: Ticket): number => {
      const ps = layerPreds(t)
        .map((b) => pos.get(b))
        .filter((p): p is number => p !== undefined)
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : t.issue.number
    }
    layer.sort((a, b) => key(a) - key(b) || a.issue.number - b.issue.number)
    layer.forEach((t, i) => pos.set(t.issue.number, i))
  }
}
