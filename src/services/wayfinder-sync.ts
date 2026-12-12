/**
 * UI-free sync service: settings and snapshot state, sync coalescing, the complete-vs-visible
 * decision, the 24 h full re-fetch, the claim guard and next-takeable selection. Results and
 * notices are reported through return values, events and the injected `notify` callback.
 * Relationship-fetch failures fail closed (see the GitHub client): never treat an error as
 * "no blockers". The token is a secret and never goes into messages from here.
 */
import {
  DEFAULT_SETTINGS,
  isValidRepoConfig,
  type RepoConfig,
  type WayfinderSettings,
} from '../domain/config'
import {
  GitHubClient,
  fetchSnapshot,
  fetchVisible,
  type Http,
  type IssueComment,
  type VisibleScope,
} from '../domain/github'
import { DEMO_REPOS, buildDemoSnapshots, isDemoRepo, type DemoData } from '../domain/demo'
import {
  buildModel,
  commandFor,
  type RawIssue,
  type Snapshot,
  type Ticket,
  type TicketType,
} from '../domain/model'
import { Emitter } from './emitter'
import type { WayfinderStorage } from './storage'

/** Every dependency edge is re-fetched at least this often, changed or not. */
export const FULL_SYNC_MAX_AGE = 24 * 60 * 60 * 1000
export const VERIFY_TIMEOUT_MS = 2000
export const SETTINGS_SYNC_DEBOUNCE_MS = 800

export type TakeableVerification =
  { status: 'ok' } | { status: 'unverifiable' } | { status: 'lost'; warning: string }

/** What a guarded action (copy / open) should do: go ahead, stop with a warning, or ask. */
export type GuardResult =
  | { status: 'proceed' }
  | { status: 'blocked'; warning: string }
  | { status: 'unverifiable'; message: string }

export type NextTakeable =
  { status: 'no-data' } | { status: 'none' } | { status: 'pick'; repo: string; ticket: Ticket }

export interface NotifyOptions {
  /** Auto-dismiss after this many ms. */
  timeout?: number
  type?: 'info' | 'warning' | 'error'
}
export type Notify = (message: string, options?: NotifyOptions) => void

export interface SyncEvents extends Record<string, unknown[]> {
  updated: []
  settings: []
}

export interface WayfinderSyncDeps {
  http: Http
  storage: WayfinderStorage
  now?: () => number
  /** Load the demo data shown when no repo is configured; defaults to the bundled JSON. */
  loadDemoData?: () => Promise<DemoData>
  notify?: Notify
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

export class WayfinderSync {
  settings: WayfinderSettings = { ...DEFAULT_SETTINGS, repos: [] }
  snapshots: Record<string, Snapshot> = {}
  syncing = false
  errors: Record<string, string> = {}
  configError: string | null = null
  /**
   * What the UI has on screen, per shown repo; a hidden repo has no entry.
   * Null when nothing is displayed, which makes every sync a complete one.
   */
  visibleScope: Record<string, VisibleScope> | null = null
  readonly events = new Emitter<SyncEvents>()

  private pendingSync: boolean | null = null
  private settingsTimer: unknown = null
  private readonly http: Http
  private readonly storage: WayfinderStorage
  private readonly now: () => number
  private readonly loadDemoData: () => Promise<DemoData>
  private readonly notify: Notify
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  constructor(deps: WayfinderSyncDeps) {
    this.http = deps.http
    this.storage = deps.storage
    this.now = deps.now ?? Date.now
    this.loadDemoData =
      deps.loadDemoData ??
      (async () => (await import('../data/demo.json')).default as unknown as DemoData)
    this.notify = deps.notify ?? (() => {})
    this.setTimer = deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
    this.clearTimer =
      deps.clearTimeout ??
      ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  /** Load persisted settings and snapshots. Call once before the first sync. */
  async init(): Promise<void> {
    this.settings = this.storage.loadSettings()
    // Demo data is rebuilt each load (fresh dates, current sample file), never read back from storage.
    this.snapshots = this.demo ? {} : await this.storage.loadSnapshots(this.activeRepos())
    await this.ensureDemo()
    this.events.emit('settings')
    this.events.emit('updated')
  }

  /** Demo mode: nothing is configured (blank rows don't count), so sample data is shown. */
  get demo(): boolean {
    return this.settings.repos.every((c) => !c.repo.trim() && !c.token.trim())
  }

  /** The repos whose snapshots are shown: the configured ones, or the demo repo. */
  activeRepos(): string[] {
    return this.demo ? [...DEMO_REPOS] : this.settings.repos.map((c) => c.repo)
  }

  private async ensureDemo(): Promise<void> {
    if (!this.demo) {
      this.dropDemo()
      return
    }
    for (const repo of Object.keys(this.snapshots)) {
      if (!isDemoRepo(repo)) delete this.snapshots[repo]
    }
    if (DEMO_REPOS.every((repo) => this.snapshots[repo])) return
    try {
      Object.assign(
        this.snapshots,
        buildDemoSnapshots(await this.loadDemoData(), new Date(this.now())),
      )
    } catch {
      this.configError = 'Could not load the demo data. Add a GitHub repo and token in Settings.'
    }
  }

  private dropDemo(): void {
    for (const repo of DEMO_REPOS) delete this.snapshots[repo]
  }

  dispose(): void {
    if (this.settingsTimer !== null) {
      this.clearTimer(this.settingsTimer)
      this.settingsTimer = null
    }
  }

  // ── comments, connection, claim guard ───────────────────────────────────

  // Async so a missing repo config rejects instead of throwing into the caller.
  async fetchComments(repo: string, issueNumber: number): Promise<IssueComment[]> {
    if (isDemoRepo(repo)) return []
    return this.clientForRepo(repo).comments(issueNumber)
  }

  testConnection(config: RepoConfig): Promise<string> {
    return this.createClient(config).testConnection()
  }

  /** Live-check an open, unclaimed ticket right before acting on it. */
  async verifyTakeable(repo: string, issueNumber: number): Promise<TakeableVerification> {
    if (isDemoRepo(repo)) return { status: 'ok' }
    const snap = this.snapshots[repo]
    const cached = snap?.issues.find((i) => i.number === issueNumber)
    if (!snap || !cached || cached.state !== 'open' || cached.assignees.length > 0) {
      return { status: 'ok' }
    }
    let timer: unknown = null
    let fresh: RawIssue | null
    try {
      fresh = await Promise.race([
        this.clientForRepo(repo).issue(issueNumber),
        new Promise<null>((resolve) => {
          timer = this.setTimer(() => resolve(null), VERIFY_TIMEOUT_MS)
        }),
      ])
    } catch {
      return { status: 'unverifiable' }
    } finally {
      if (timer !== null) this.clearTimer(timer)
    }
    if (!fresh) return { status: 'unverifiable' }
    let warning: string | null = null
    if (fresh.state === 'closed') {
      warning = `#${issueNumber} was resolved since the last sync`
    } else if (fresh.assignees.length > 0) {
      warning = `#${issueNumber} was claimed by ${fresh.assignees.join(', ')} since the last sync`
    }
    if (warning) {
      snap.issues[snap.issues.indexOf(cached)] = fresh
      this.events.emit('updated')
      return { status: 'lost', warning }
    }
    return { status: 'ok' }
  }

  /** `verifyTakeable` mapped to what the UI should do next. */
  async guard(repo: string, issueNumber: number): Promise<GuardResult> {
    const result = await this.verifyTakeable(repo, issueNumber)
    if (result.status === 'ok') return { status: 'proceed' }
    if (result.status === 'lost') return { status: 'blocked', warning: result.warning }
    return {
      status: 'unverifiable',
      message: `Couldn't verify #${issueNumber} is still takeable.`,
    }
  }

  /** The newest frontier ticket, first configured repo that has one. Does not copy. */
  pickNextTakeable(): NextTakeable {
    const repos = this.activeRepos()
    if (!repos.some((repo) => this.snapshots[repo])) return { status: 'no-data' }
    for (const repo of repos) {
      const snapshot = this.snapshots[repo]
      if (!snapshot) continue
      const frontier = buildModel(snapshot).maps.flatMap((map) =>
        map.tickets.filter((ticket) => ticket.frontier),
      )
      if (frontier.length === 0) continue
      const ticket = frontier.reduce((newest, t) =>
        t.issue.number > newest.issue.number ? t : newest,
      )
      return { status: 'pick', repo, ticket }
    }
    return { status: 'none' }
  }

  /** The text to copy for an issue: by ticket type, else the /wayfinder template. */
  commandText(url: string, type: TicketType | null = null): string {
    return type
      ? commandFor(type, url, this.settings.copyTemplate)
      : this.settings.copyTemplate.replace('{url}', url)
  }

  // ── sync ────────────────────────────────────────────────────────────────

  /**
   * Sync from GitHub. `full` (manual refresh) re-reads everything and re-fetches
   * every dependency edge. Otherwise each repo gets a complete sync once its last
   * one is older than the full-sync interval, and in between a visible sync of
   * only what is on screen (see `fetchVisible`). Calls made while a sync runs are
   * coalesced into at most one follow-up (full if any of them asked for full).
   */
  async sync(full = false): Promise<void> {
    if (this.syncing) {
      this.pendingSync = (this.pendingSync ?? false) || full
      return
    }
    this.syncing = true
    this.events.emit('updated')
    try {
      let requestedFull: boolean | null = full
      while (requestedFull !== null) {
        this.pendingSync = null
        await this.runSync(requestedFull)
        requestedFull = this.pendingSync
      }
    } finally {
      this.syncing = false
      this.events.emit('updated')
    }
  }

  /** Whether `repo` needs a complete sync now (vs. a visible-only one). */
  isCompleteDue(prev: Snapshot | null, requestedFull: boolean, now = this.now()): boolean {
    return (
      requestedFull ||
      !prev?.lastCompleteSync ||
      now - prev.lastCompleteSync >= this.settings.fullSyncIntervalMinutes * 60_000 ||
      this.visibleScope === null
    )
  }

  private async runSync(requestedFull: boolean): Promise<void> {
    if (this.demo) {
      // Nothing to fetch: the sample data is local and not persisted.
      this.configError = null
      for (const repo of Object.keys(this.errors)) delete this.errors[repo]
      await this.ensureDemo()
      this.events.emit('updated')
      return
    }
    this.dropDemo()
    const configured = new Set(this.settings.repos.map((config) => config.repo))
    for (const repo of Object.keys(this.snapshots)) {
      if (!configured.has(repo)) delete this.snapshots[repo]
    }
    for (const repo of Object.keys(this.errors)) {
      if (!configured.has(repo)) delete this.errors[repo]
    }

    // First entry wins when the same repo is configured twice: one fetch, one token.
    const seen = new Set<string>()
    const configs = this.settings.repos.filter(
      (config) => isValidRepoConfig(config) && !seen.has(config.repo) && seen.add(config.repo),
    )
    if (configs.length === 0) {
      this.configError = 'Add a GitHub repo and token in Settings.'
      await this.persistSnapshots()
      this.events.emit('updated')
      return
    }
    this.configError = null

    const failures = (
      await Promise.all(
        configs.map(async (config) => {
          const prev =
            this.snapshots[config.repo]?.repo === config.repo ? this.snapshots[config.repo] : null
          const now = this.now()
          const completeDue = this.isCompleteDue(prev, requestedFull, now)
          let warning: string | null = null
          const onWarning = (message: string): void => {
            warning = message
          }
          try {
            const client = this.createClient(config)
            let snapshot: Snapshot | null = null
            if (!completeDue && prev) {
              const scope = this.visibleScope?.[config.repo]
              // A hidden repo has nothing on screen: leave it for its next complete sync.
              if (!scope) return null
              snapshot = await fetchVisible(client, prev, scope, onWarning)
            }
            if (!snapshot) {
              warning = null
              const full =
                requestedFull || !prev?.lastFullSync || now - prev.lastFullSync >= FULL_SYNC_MAX_AGE
              snapshot = await fetchSnapshot(client, prev, full, onWarning)
            }
            this.snapshots[config.repo] = snapshot
            if (warning) this.errors[config.repo] = warning
            else delete this.errors[config.repo]
            return null
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e)
            this.errors[config.repo] = message
            return `${config.repo}: ${message}`
          }
        }),
      )
    ).filter((failure): failure is string => failure !== null)
    await this.persistSnapshots()
    if (failures.length > 0) {
      this.notify(`Wayfinder sync failed: ${failures.join(' · ')}`, { type: 'error' })
    }
    this.events.emit('updated')
  }

  // ── settings ────────────────────────────────────────────────────────────

  /** Replace and persist settings and, once edits settle, try a full sync with the new values. */
  saveSettings(next: WayfinderSettings): void {
    this.settings = next
    this.storage.saveSettings(this.settings)
    this.events.emit('settings')
    void this.ensureDemo().then(() => {
      if (this.demo && DEMO_REPOS.every((repo) => this.snapshots[repo])) this.configError = null
      this.events.emit('updated')
    })
    if (this.settingsTimer !== null) this.clearTimer(this.settingsTimer)
    this.settingsTimer = this.setTimer(() => {
      this.settingsTimer = null
      if (this.settings.repos.some(isValidRepoConfig)) void this.sync(true)
    }, SETTINGS_SYNC_DEBOUNCE_MS)
  }

  // ── internals ───────────────────────────────────────────────────────────

  private createClient(config: RepoConfig): GitHubClient {
    return new GitHubClient(() => config, this.http)
  }

  private clientForRepo(repo: string): GitHubClient {
    const config = this.settings.repos.find((entry) => entry.repo === repo)
    if (!config) throw new Error(`Repository is no longer configured: ${repo}`)
    return this.createClient(config)
  }

  private async persistSnapshots(): Promise<void> {
    try {
      const real = Object.fromEntries(
        Object.entries(this.snapshots).filter(([repo]) => !isDemoRepo(repo)),
      )
      await this.storage.saveSnapshots(real)
    } catch {
      // Persistence is best effort (private mode, quota); the in-memory data is still good.
    }
  }
}
