/**
 * GitHub REST client. HTTP transport is injected so the plugin can use
 * Obsidian's CORS-exempt requestUrl while tests use plain fetch.
 */

import type { BlockerRef, DepEntry, RawIssue, Snapshot } from './model'
import { parentOf, specNumbers, ticketTypeOf, wayfinderType } from './model'

export interface HttpResponse {
  status: number
  headers: Record<string, string>
  json: unknown
}

export type Http = (url: string, headers: Record<string, string>) => Promise<HttpResponse>

export interface GitHubConfig {
  token: string
  repo: string // "owner/name"
}

const API = 'https://api.github.com'

export function classifyError(
  status: number,
  headers: Record<string, string>,
  message?: string,
): string {
  if (status === 401) {
    return 'GitHub token is invalid or expired — replace it in Settings → Wayfinder.'
  }
  if ((status === 403 || status === 429) && headers['x-ratelimit-remaining']?.trim() === '0') {
    const resetSeconds = Number(headers['x-ratelimit-reset'])
    const resetTime = Number.isFinite(resetSeconds)
      ? new Date(resetSeconds * 1000).toLocaleString()
      : 'an unknown time'
    return `GitHub rate limit hit — resets at ${resetTime}.`
  }
  if (status === 429) {
    return 'GitHub is rate limiting requests — retry shortly.'
  }
  if (
    status === 403 &&
    (headers['retry-after'] !== undefined || /secondary rate limit|abuse/i.test(message ?? ''))
  ) {
    const retryAfter = headers['retry-after']?.trim()
    return retryAfter
      ? `GitHub is rate limiting requests — retry in ${retryAfter}s.`
      : 'GitHub is rate limiting requests — retry shortly.'
  }
  if (status === 403) {
    return 'Token lacks permission for this repo (needs read-only Issues).'
  }
  if (status === 404) {
    return 'Repo not found (check owner/name) or token has no access to it.'
  }
  if (status >= 500 && status <= 599) {
    return `GitHub is having problems (HTTP ${status}) — will retry on next sync.`
  }
  return `GitHub request failed (HTTP ${status}).`
}

export interface IssueListResult {
  issues: RawIssue[]
  truncated: boolean
}

export class GitHubClient {
  private dependencyErrorMessage: string | null = null

  constructor(
    private config: () => GitHubConfig,
    private http: Http,
  ) {}

  get repo(): string {
    return this.config().repo
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.config().token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }
  }

  private async get(path: string): Promise<HttpResponse> {
    return this.http(`${API}/repos/${this.config().repo}${path}`, this.headers())
  }

  /**
   * List the repo's issues (pull requests dropped), newest first. With `since`
   * (an ISO time), only issues updated at or after it. Stops after `maxPages`
   * pages of 100 and reports `truncated` if more may remain.
   */
  async listAllIssues(
    options: { since?: string; maxPages?: number } = {},
  ): Promise<IssueListResult> {
    const maxPages = options.maxPages ?? 50
    const since = options.since ? `&since=${encodeURIComponent(options.since)}` : ''
    const issues: RawIssue[] = []
    let truncated = false
    for (let page = 1; page <= maxPages; page++) {
      const res = await this.get(`/issues?state=all${since}&per_page=100&page=${page}`)
      if (res.status !== 200) {
        throw new Error(classifyError(res.status, res.headers, responseMessage(res.json)))
      }
      const batch = res.json as Record<string, unknown>[]
      for (const raw of batch) {
        if ('pull_request' in raw) continue
        issues.push(toRawIssue(raw))
      }
      if (batch.length < 100) break
      if (page === maxPages) truncated = true
    }
    return { issues, truncated }
  }

  async testConnection(): Promise<string> {
    const res = await this.get('')
    if (res.status !== 200) {
      throw new Error(classifyError(res.status, res.headers, responseMessage(res.json)))
    }
    const fullName = (res.json as { full_name: string }).full_name
    const issues = await this.get('/issues?state=all&per_page=1')
    if (issues.status !== 200) {
      throw new Error(classifyError(issues.status, issues.headers, responseMessage(issues.json)))
    }
    return fullName
  }

  /** Fetch a single issue fresh — used for pre-action claim checks. */
  async issue(issueNumber: number): Promise<RawIssue | null> {
    const res = await this.get(`/issues/${issueNumber}`)
    if (res.status !== 200) return null
    return toRawIssue(res.json as Record<string, unknown>)
  }

  async blockedBy(issueNumber: number): Promise<BlockerRef[] | null> {
    const issues: BlockerRef[] = []
    for (let page = 1; page <= 10; page++) {
      const res = await this.get(
        `/issues/${issueNumber}/dependencies/blocked_by?per_page=100&page=${page}`,
      )
      if (res.status === 404) return []
      if (res.status !== 200) {
        this.dependencyErrorMessage ??= classifyError(
          res.status,
          res.headers,
          responseMessage(res.json),
        )
        return null
      }
      const batch = res.json as {
        number: number
        state?: string
        repository?: { full_name?: string } | null
      }[]
      issues.push(
        ...batch.map((issue) => {
          const ref: BlockerRef = { number: issue.number }
          if (issue.state === 'open' || issue.state === 'closed') ref.state = issue.state
          const repo = issue.repository?.full_name
          if (repo && repo !== this.repo) ref.repo = repo
          return ref
        }),
      )
      if (batch.length < 100) break
    }
    return issues
  }

  async subIssues(issueNumber: number): Promise<SubIssueRef[] | null> {
    const issues: SubIssueRef[] = []
    for (let page = 1; page <= 10; page++) {
      const res = await this.get(`/issues/${issueNumber}/sub_issues?per_page=100&page=${page}`)
      if (res.status === 404) return null
      if (res.status !== 200) return null
      const batch = res.json as Record<string, unknown>[]
      issues.push(...batch.map((i) => ({ number: i.number as number, ...blockerCountOf(i) })))
      if (batch.length < 100) break
    }
    return issues
  }

  async comments(issueNumber: number): Promise<IssueComment[]> {
    const comments: IssueComment[] = []
    for (let page = 1; page <= 10; page++) {
      const res = await this.get(`/issues/${issueNumber}/comments?per_page=100&page=${page}`)
      if (res.status !== 200) {
        throw new Error(classifyError(res.status, res.headers, responseMessage(res.json)))
      }
      const batch = res.json as Record<string, unknown>[]
      comments.push(
        ...batch.map((c) => ({
          author: (c.user as { login: string } | null)?.login ?? 'unknown',
          createdAt: c.created_at as string,
          body: (c.body as string | null) ?? '',
        })),
      )
      if (batch.length < 100) break
    }
    return comments
  }

  resetDependencyErrors(): void {
    this.dependencyErrorMessage = null
  }

  dependencyError(): string | null {
    return this.dependencyErrorMessage
  }
}

export interface SubIssueRef {
  number: number
  blocker_count?: number
}

export interface IssueComment {
  author: string
  createdAt: string
  body: string
}

/** The blocker count GitHub includes in every issue payload, or nothing if it is missing. */
function blockerCountOf(raw: Record<string, unknown>): { blocker_count?: number } {
  const summary = raw.issue_dependencies_summary as
    { total_blocked_by?: unknown } | null | undefined
  const count = summary?.total_blocked_by
  return typeof count === 'number' ? { blocker_count: count } : {}
}

/**
 * Whether a ticket's cached edges must be re-fetched. Adding or removing a blocker
 * does not move the issue's `updated_at`, so its blocker count is compared as well.
 * Entries cached without a count are compared by the number of edges they hold.
 * Swapping one blocker for another keeps the count: only a full sync catches that.
 */
function depsAreStale(entry: DepEntry | undefined, issue: RawIssue): boolean {
  if (!entry || entry.unverified || entry.updatedAt !== issue.updated_at) return true
  if (issue.blocker_count === undefined) return false
  return issue.blocker_count !== (entry.blockerCount ?? entry.blockedBy.length)
}

function toRawIssue(raw: Record<string, unknown>): RawIssue {
  return {
    number: raw.number as number,
    title: raw.title as string,
    state: raw.state as 'open' | 'closed',
    body: (raw.body as string | null) ?? null,
    labels: ((raw.labels as { name: string }[]) ?? []).map((l) => l.name),
    assignees: ((raw.assignees as { login: string }[]) ?? []).map((a) => a.login),
    html_url: raw.html_url as string,
    updated_at: raw.updated_at as string,
    closed_at: (raw.closed_at as string | null | undefined) ?? null,
    ...blockerCountOf(raw),
  }
}

function responseMessage(json: unknown): string | undefined {
  if (!json || typeof json !== 'object' || !('message' in json)) return undefined
  const message = (json as { message?: unknown }).message
  return typeof message === 'string' ? message : undefined
}

/**
 * Record each parent's native sub-issues in `parents`. A parent whose lookup
 * fails keeps the children it had in `prev`. Returns the number of failures.
 */
async function collectSubIssues(
  gh: GitHubClient,
  parentIssues: RawIssue[],
  prev: Snapshot | null,
  parents: Record<string, number>,
): Promise<number> {
  let failures = 0
  for (const parent of parentIssues) {
    const children = await gh.subIssues(parent.number)
    if (children === null) {
      failures++
      for (const [child, prevParent] of Object.entries(prev?.parents ?? {})) {
        if (prevParent === parent.number) parents[child] = prevParent
      }
      continue
    }
    for (const child of children) parents[String(child.number)] = parent.number
  }
  return failures
}

/**
 * Fetch a full snapshot. Dependency lookups are the expensive part (one
 * request per ticket), so entries are reused from `prev` when neither the issue's
 * updated_at nor its blocker count has moved (see `depsAreStale`) — unless `full`
 * forces a re-fetch of everything.
 */
export async function fetchSnapshot(
  gh: GitHubClient,
  prev: Snapshot | null,
  full: boolean,
  onWarning?: (message: string) => void,
): Promise<Snapshot> {
  // Taken before listing, so an issue edited mid-listing is still caught by the
  // next visible sync's `since` cursor.
  const startedAt = Date.now()
  const { issues, truncated } = await gh.listAllIssues()
  if (truncated) onWarning?.('Repo has more than 5000 issues — view may be incomplete')
  // Native sub-issues are the canonical parent relationship ("Part of #N" in
  // the body is only a fallback). One request per map, then one per spec found
  // under a map (an unlabeled sub-issue) for its implementation tickets.
  const parents: Record<string, number> = {}
  const maps = issues.filter((i) => wayfinderType(i.labels) === 'map')
  const mapFailures = await collectSubIssues(gh, maps, prev, parents)
  const specs = specNumbers(issues, parents)
  const specFailures = await collectSubIssues(
    gh,
    issues.filter((i) => specs.has(i.number)),
    prev,
    parents,
  )
  if (mapFailures > 0) {
    onWarning?.(
      `Couldn't refresh sub-issues for ${mapFailures} map(s) — tree structure may be stale`,
    )
  }
  if (specFailures > 0) {
    onWarning?.(
      `Couldn't refresh sub-issues for ${specFailures} spec(s) — implementation tickets may be stale`,
    )
  }

  const targets = issues.filter((i) => {
    const t = ticketTypeOf(i, parents, specs)
    return t !== null && t !== 'map'
  })

  const deps: Record<string, DepEntry> = {}
  const stale = targets.filter((i) => {
    const prevDep = prev?.deps[String(i.number)]
    if (!full && prevDep && !depsAreStale(prevDep, i)) {
      deps[String(i.number)] = prevDep
      return false
    }
    return true
  })
  await refreshDeps(gh, stale, prev?.deps ?? {}, deps, onWarning)

  const fetchedAt = Date.now()
  return {
    schemaVersion: 2,
    repo: gh.repo,
    fetchedAt,
    lastFullSync: full || !prev ? fetchedAt : prev.lastFullSync,
    lastCompleteSync: startedAt,
    issues,
    deps,
    parents,
  }
}

/**
 * Re-fetch `stale` tickets' blockers into `deps`, ten at a time. A failed lookup
 * fails closed: the ticket keeps its previous edges (if any) marked unverified.
 */
async function refreshDeps(
  gh: GitHubClient,
  stale: RawIssue[],
  prevDeps: Record<string, DepEntry>,
  deps: Record<string, DepEntry>,
  onWarning?: (message: string) => void,
): Promise<void> {
  // Small concurrency pool — polite to the API, fast enough for ~60 tickets.
  gh.resetDependencyErrors()
  let dependencyFailures = 0
  const queue = [...stale]
  const workers = Array.from({ length: 10 }, async () => {
    for (let issue = queue.shift(); issue; issue = queue.shift()) {
      const key = String(issue.number)
      const blockedBy = await gh.blockedBy(issue.number)
      if (blockedBy === null) dependencyFailures++
      deps[key] =
        blockedBy === null
          ? { ...(prevDeps[key] ?? { updatedAt: '', blockedBy: [] }), unverified: true }
          : {
              updatedAt: issue.updated_at,
              blockedBy,
              ...(issue.blocker_count === undefined ? {} : { blockerCount: issue.blocker_count }),
            }
    }
  })
  await Promise.all(workers)

  if (dependencyFailures > 0) {
    const message = gh.dependencyError()
    onWarning?.(
      `Couldn't verify blockers for ${dependencyFailures} ticket(s) — shown as unverified${
        message ? ` (${message})` : ''
      }`,
    )
  }
}

/** What the view has on screen for one repo. */
export interface VisibleScope {
  /** Map issues on screen. */
  maps: number[]
  /** Tickets on screen: those under the maps, plus any orphans. */
  tickets: number[]
}

/**
 * How far before the last complete sync a visible sync looks back, to absorb
 * clock skew between this machine and GitHub. Costs nothing: it only widens
 * the one `since` listing.
 */
const SINCE_SLACK_MS = 5 * 60_000

/** Pages of changes a visible sync will read before it falls back to a complete sync. */
const VISIBLE_MAX_PAGES = 10

/**
 * A cheap sync of only what is on screen. One listing of the issues changed
 * since the last complete sync (all merged in: they cost nothing extra), then
 * sub-issues for the maps on screen and their specs, then blockers for on-screen
 * tickets whose `updated_at` or blocker count moved. The counts come with the
 * sub-issues, since `since` does not list a ticket for a changed blocker. Off-screen tickets keep their cached edges
 * until the next complete sync; a new one is recorded as unverified.
 *
 * Returns null when it cannot stand in for a complete sync (no cursor yet, or
 * too many changes to list cheaply): the caller should run `fetchSnapshot`.
 */
export async function fetchVisible(
  gh: GitHubClient,
  prev: Snapshot,
  scope: VisibleScope,
  onWarning?: (message: string) => void,
): Promise<Snapshot | null> {
  if (prev.lastCompleteSync === undefined || prev.repo !== gh.repo) return null
  const since = new Date(prev.lastCompleteSync - SINCE_SLACK_MS).toISOString()
  const changed = await gh.listAllIssues({ since, maxPages: VISIBLE_MAX_PAGES })
  if (changed.truncated) return null

  // Changed issues replace their old copies in place; new ones go first, as the
  // newest-first listing would have put them.
  const updates = new Map(changed.issues.map((issue) => [issue.number, issue]))
  const known = new Set(prev.issues.map((issue) => issue.number))
  let issues = [
    ...changed.issues.filter((issue) => !known.has(issue.number)),
    ...prev.issues.map((issue) => updates.get(issue.number) ?? issue),
  ]

  const parents = { ...prev.parents }
  const mapNumbers = new Set(
    issues.filter((i) => wayfinderType(i.labels) === 'map').map((i) => i.number),
  )
  const shownMaps = scope.maps.filter((n) => mapNumbers.has(n))
  const blockerCounts = new Map<number, number>()
  const mapFailures = await replaceSubIssues(gh, shownMaps, parents, blockerCounts)
  const shownMapSet = new Set(shownMaps)
  const specs = specNumbers(issues, parents)
  const shownSpecs = [...specs].filter((n) => shownMapSet.has(parents[String(n)]))
  const specFailures = await replaceSubIssues(gh, shownSpecs, parents, blockerCounts)
  if (mapFailures > 0) {
    onWarning?.(
      `Couldn't refresh sub-issues for ${mapFailures} map(s) — tree structure may be stale`,
    )
  }
  if (specFailures > 0) {
    onWarning?.(
      `Couldn't refresh sub-issues for ${specFailures} spec(s) — implementation tickets may be stale`,
    )
  }

  issues = issues.map((issue) => {
    const count = blockerCounts.get(issue.number)
    return count === undefined || count === issue.blocker_count
      ? issue
      : { ...issue, blocker_count: count }
  })

  // On screen: what the view listed, plus anything now under a shown map or spec
  // (a ticket created since the last render, by sub-issue or "Part of #N").
  const shownParents = new Set([...shownMaps, ...shownSpecs])
  const shown = new Set(scope.tickets)
  for (const issue of issues) {
    const parent = parents[String(issue.number)] ?? parentOf(issue.body)
    if (parent !== null && shownParents.has(parent)) shown.add(issue.number)
  }

  const deps = { ...prev.deps }
  const stale: RawIssue[] = []
  for (const issue of issues) {
    const type = ticketTypeOf(issue, parents, specs)
    if (type === null || type === 'map') continue
    const key = String(issue.number)
    const prevDep = prev.deps[key]
    if (!shown.has(issue.number)) {
      // Fail closed: an off-screen ticket with no edges yet is unverified, never "no blockers".
      if (!prevDep) deps[key] = { updatedAt: '', blockedBy: [], unverified: true }
      continue
    }
    if (depsAreStale(prevDep, issue)) stale.push(issue)
  }
  await refreshDeps(gh, stale, prev.deps, deps, onWarning)

  return { ...prev, repo: gh.repo, fetchedAt: Date.now(), issues, deps, parents }
}

/**
 * Re-read each parent's native sub-issues into `parents`, replacing the
 * children recorded for it before, and note the children's blocker counts. A parent whose lookup fails keeps its old
 * children. Returns the number of failures.
 */
async function replaceSubIssues(
  gh: GitHubClient,
  parentNumbers: number[],
  parents: Record<string, number>,
  blockerCounts: Map<number, number>,
): Promise<number> {
  let failures = 0
  for (const parent of parentNumbers) {
    const children = await gh.subIssues(parent)
    if (children === null) {
      failures++
      continue
    }
    for (const [child, recorded] of Object.entries(parents)) {
      if (recorded === parent) delete parents[child]
    }
    for (const child of children) {
      parents[String(child.number)] = parent
      if (child.blocker_count !== undefined) blockerCounts.set(child.number, child.blocker_count)
    }
  }
  return failures
}
