import { ItemView, Platform, WorkspaceLeaf } from "obsidian";
import { type TicketCardOptions } from "./cards";
import { HoverCards, relativeTime } from "../canvas/hover";
import { makeCollapsible, renderList } from "./list";
import type WayfinderPlugin from "./main";
import {
  buildModel,
  issueKey,
  mergeModels,
  type Model,
  type RawIssue,
} from "../domain/model";
import { renderToolbar, type MapChoice, type ToolbarControls } from "./toolbar";
import { GraphCanvas } from "../canvas/graph";
import type { VisibleScope } from "../domain/github";
import { newlyCompleted } from "../canvas/graph-celebration";
import {
  DEFAULT_DEATH_RANGE,
  deathCutoff,
  parseDeathUnit,
  parseViewMode,
  projectView,
  type CompletedMapsMode,
  type DeathRange,
  type ViewMode,
} from "../domain/view-state";

export const VIEW_TYPE_WAYFINDER = "wayfinder-code-aquarium-view";

const MODE_KEY = "wayfinder-view-mode";
const GRAPH_ANIMATE_KEY = "wayfinder-graph-animate";
const HIDDEN_REPOS_KEY = "wayfinder-hidden-repos";
const SELECTED_MAP_KEY = "wayfinder-selected-map";
const SHOW_COMPLETED_MAPS_KEY = "wayfinder-show-completed-maps";
const NODE_LABELS_KEY = "wayfinder-node-labels";
const DEATH_ENABLED_KEY = "wayfinder-death-enabled";
const DEATH_AMOUNT_KEY = "wayfinder-death-amount";
const DEATH_UNIT_KEY = "wayfinder-death-unit";
/** Longest a just-closed map stays on a graph that hides completed maps, if its celebration never ends. */
const LINGER_MAX_MS = 20_000;

export class WayfinderView extends ItemView {
  /** Per-device (localStorage, not synced). */
  private get mode(): ViewMode {
    return parseViewMode(window.localStorage.getItem(MODE_KEY)) ?? "graph";
  }

  /** Per-device: graph wave motion and glow animations (off unless explicitly enabled). */
  private get graphAnimate(): boolean {
    if (this.mode === "aquarium") return true; // the aquarium is always in motion
    return window.localStorage.getItem(GRAPH_ANIMATE_KEY) === "true";
  }

  private set mode(m: ViewMode) {
    window.localStorage.setItem(MODE_KEY, m);
  }

  private get selectedMapKey(): string | null {
    return window.localStorage.getItem(SELECTED_MAP_KEY) || null;
  }

  /** Hidden, shown alongside open maps, or (aquarium only) the only maps shown. */
  private get completedMaps(): CompletedMapsMode {
    const stored = window.localStorage.getItem(SHOW_COMPLETED_MAPS_KEY);
    if (stored === "only") return "only";
    return stored === "false" ? "hide" : "show";
  }

  /** Per-device: codefish death / time filter (all modes), default off, hiding issues older than 1 year. */
  private get deathEnabled(): boolean {
    return window.localStorage.getItem(DEATH_ENABLED_KEY) === "true";
  }

  private get deathRange(): DeathRange {
    const amount = Math.floor(Number(window.localStorage.getItem(DEATH_AMOUNT_KEY)));
    return {
      amount: amount >= 1 ? amount : DEFAULT_DEATH_RANGE.amount,
      unit: parseDeathUnit(window.localStorage.getItem(DEATH_UNIT_KEY)) ?? DEFAULT_DEATH_RANGE.unit,
    };
  }

  /** Epoch ms before which closed nodes are dead, or undefined when the death / time filter is off. */
  private activeDeathCutoff(): number | undefined {
    return this.deathEnabled
      ? deathCutoff(this.deathRange, Date.now())
      : undefined;
  }

  private setDeath(enabled: boolean, range: DeathRange): void {
    window.localStorage.setItem(DEATH_ENABLED_KEY, String(enabled));
    window.localStorage.setItem(DEATH_AMOUNT_KEY, String(range.amount));
    window.localStorage.setItem(DEATH_UNIT_KEY, range.unit);
    this.render();
  }

  /** Per-device: #number labels on aquarium nodes, default off. */
  private get nodeLabels(): boolean {
    return window.localStorage.getItem(NODE_LABELS_KEY) === "true";
  }

  private toggleNodeLabels(): void {
    window.localStorage.setItem(NODE_LABELS_KEY, String(!this.nodeLabels));
    this.render();
  }

  private get showCompletedMaps(): boolean {
    return this.completedMaps !== "hide";
  }

  private hoverCards = new HoverCards();
  /** Folded headers in the hybrid side panel, kept across re-renders. */
  private collapsedHeaders = new Set<string>();
  /** Maps whose Resolved group has had its default (folded) applied, so a manual unfold sticks. */
  private resolvedDefaulted = new Set<string>();
  private collapseState = {
    has: (key: string): boolean => this.collapsedHeaders.has(key),
    toggle: (key: string): void => {
      if (!this.collapsedHeaders.delete(key)) this.collapsedHeaders.add(key);
    },
  };
  private graph = new GraphCanvas();

  constructor(leaf: WorkspaceLeaf, private plugin: WayfinderPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_WAYFINDER;
  }

  getDisplayText(): string {
    return "Wayfinder Code Aquarium";
  }

  getIcon(): string {
    return "compass";
  }

  private pollTimer: number | null = null;
  private lastRenderKey: string | null = null;
  /** updated_at per issue as of the previous render — drives change flashes. */
  private prevUpdated: Map<string, string> | null = null;
  /**
   * The graph canvas (or canvas + sidebar split in hybrid), kept in the DOM across data
   * re-renders so the canvas updates in place instead of being rebuilt.
   */
  private graphArea: HTMLElement | null = null;
  /** Takeable (frontier) tickets as of the previous render — drives claim pulses. */
  private prevFrontier: Set<string> | null = null;
  /** The render in progress brings in newly synced data (not a filter or mode change). */
  private renderingSync = false;
  /** Whether each map issue was closed at the previous render — spots maps that just closed. */
  private prevMapClosed: Map<string, boolean> | null = null;
  /**
   * Just-closed maps kept on the graph while completed maps are hidden, so their
   * celebration plays before they fade out; each holds a fallback timer that
   * drops it if the celebration never reports back.
   */
  private lingeringMaps = new Map<string, number>();
  /** The render in progress drops a faded-out map: ease the graph's re-fit. */
  private renderingFade = false;

  async onOpen(): Promise<void> {
    this.registerEvent(this.plugin.events.on("wayfinder:updated", () => this.onDataUpdated()));
    this.registerEvent(
      this.plugin.events.on("wayfinder:settings", () => {
        this.startPolling();
        this.render();
      }),
    );
    this.startPolling();
    // Coming back from sleep/background: sync immediately if data is stale.
    this.registerDomEvent(window, "focus", () => {
      const fetchedAt = this.configuredRepos
        .map((repo) => this.plugin.snapshots[repo]?.fetchedAt)
        .filter((value): value is number => value !== undefined);
      const age = Date.now() - (fetchedAt.length > 0 ? Math.min(...fetchedAt) : 0);
      if (age > Math.max(0.5, this.plugin.settings.pollIntervalMinutes) * 60_000) {
        void this.plugin.sync(false);
      }
    });
    this.render();
    void this.plugin.sync(false);
  }

  async onClose(): Promise<void> {
    if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
    this.plugin.visibleScope = null;
    for (const timer of this.lingeringMaps.values()) window.clearTimeout(timer);
    this.lingeringMaps.clear();
    this.hoverCards.clear();
    this.graph.destroy();
  }

  /**
   * Tick at the shorter of the two intervals; each sync decides per repo whether a
   * complete sync is due or a visible one will do.
   */
  private startPolling(): void {
    if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
    const { pollIntervalMinutes, fullSyncIntervalMinutes } = this.plugin.settings;
    this.pollTimer = window.setInterval(
      () => void this.plugin.sync(false),
      Math.max(0.5, Math.min(pollIntervalMinutes, fullSyncIntervalMinutes)) * 60_000,
    );
    this.registerInterval(this.pollTimer);
  }

  /**
   * Re-render only when the data actually changed; otherwise just refresh the
   * sync-status text. A full render every poll would reset scroll and hover.
   */
  private onDataUpdated(): void {
    const key = this.snapshotKey();
    if (key === this.lastRenderKey) {
      this.updateSyncStatus();
      return;
    }
    // Only this render carries a sync's changes: the graph plays them back.
    this.renderingSync = true;
    try {
      this.render();
    } finally {
      this.renderingSync = false;
    }
  }

  private get configuredRepos(): string[] {
    return this.plugin.settings.repos.map((config) => config.repo);
  }

  /**
   * Pure read: names not currently configured are ignored (not erased, so a
   * re-added repo keeps its filter state), and with fewer than two repos the
   * filter is moot — everything shows, since the filter button is hidden too.
   */
  private get hiddenRepos(): Set<string> {
    const configuredRepos = this.configuredRepos;
    if (configuredRepos.length < 2) return new Set();
    const configured = new Set(configuredRepos);
    let stored: unknown = [];
    try {
      stored = JSON.parse(window.localStorage.getItem(HIDDEN_REPOS_KEY) ?? "[]");
    } catch {
      // Invalid local state resets to showing every repository.
    }
    return new Set(
      Array.isArray(stored)
        ? stored.filter((repo): repo is string => typeof repo === "string" && configured.has(repo))
        : [],
    );
  }

  private get shownRepos(): string[] {
    const hidden = this.hiddenRepos;
    return this.configuredRepos.filter((repo) => !hidden.has(repo));
  }

  private shownModel(): Model {
    return mergeModels(
      this.shownRepos.flatMap((repo) => {
        const snapshot = this.plugin.snapshots[repo];
        return snapshot ? [buildModel(snapshot)] : [];
      }),
    );
  }

  private toggleRepo(repo: string): void {
    const hidden = this.hiddenRepos;
    if (hidden.has(repo)) hidden.delete(repo);
    else hidden.add(repo);
    window.localStorage.setItem(HIDDEN_REPOS_KEY, JSON.stringify([...hidden]));
    this.render();
  }

  private showAllRepos(): void {
    window.localStorage.setItem(HIDDEN_REPOS_KEY, "[]");
    this.render();
  }

  private snapshotKey(): string {
    const shownRepos = this.shownRepos;
    const snapshots = shownRepos.map((repo) => {
      const snapshot = this.plugin.snapshots[repo];
      if (!snapshot) return [repo, null];
      return [
        repo,
        {
          fetchedAt: snapshot.fetchedAt,
          issues: snapshot.issues.map(
            (issue) =>
              `${issue.number}:${issue.updated_at}:${issue.state}:${issue.assignees.join(",")}`,
          ),
          parents: snapshot.parents,
          deps: snapshot.deps,
        },
      ];
    });
    return JSON.stringify({
      shownRepos,
      snapshots,
      errors: this.configuredRepos.map((repo) => [repo, this.plugin.errors[repo] ?? ""]),
      configError: this.plugin.configError,
      syncing: this.configuredRepos.some((repo) => this.plugin.snapshots[repo])
        ? undefined
        : this.plugin.syncing,
    });
  }

  private syncStatusText(
    model = this.shownModel(),
    shownCount = this.shownRepos.length,
  ): string {
    if (model.fetchedAt === 0) return "";
    const age = Date.now() - model.fetchedAt;
    const staleAfter = Math.max(0.5, this.plugin.settings.pollIntervalMinutes) * 3 * 60_000;
    // Keep the timestamp while a sync runs (the refresh icon spins instead): swapping in a
    // shorter "syncing…" changed the toolbar's width and made its right half re-wrap.
    const when = `synced ${relativeTime(model.fetchedAt)}${age > staleAfter ? " (stale)" : ""}`;
    const repoCount = this.configuredRepos.length;
    const prefix = repoCount > 1 ? `${shownCount}/${repoCount} repos · ` : "";
    return `${prefix}${model.totalIssues} issues · ${model.totalOpen} open · ${when}`;
  }

  private updateSyncStatus(): void {
    const el = this.contentEl.querySelector(".wf-sync-status");
    if (el instanceof HTMLElement) el.setText(this.syncStatusText());
    this.contentEl
      .querySelector(".wf-refresh-now")
      ?.toggleClass("is-syncing", this.plugin.syncing);
  }

  /** Make a card keyboard-operable: tabbable, Enter/Space activates. */
  private makeInteractive(el: HTMLElement, activate: () => void): void {
    el.setAttr("tabindex", "0");
    el.setAttr("role", "button");
    el.addEventListener("click", (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(".wf-actions")) return;
      activate();
    });
    el.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.target !== el) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate();
      }
    });
  }

  private render(): void {
    const root = this.contentEl;
    const sideScrollTop = root.querySelector<HTMLElement>(".wf-graph-side")?.scrollTop ?? 0;
    this.lastRenderKey = this.snapshotKey();
    // Everything is rebuilt except a graph area of the same mode, which stays put.
    const keptArea = this.graphArea?.dataset.mode === this.mode ? this.graphArea : null;
    for (const child of Array.from(root.childNodes)) if (child !== keptArea) child.remove();
    this.graphArea = keptArea;
    root.addClass("wayfinder-view");
    root.addClass("wf-graph-mode");
    root.classList.toggle("wf-graph-still", !this.graphAnimate);
    this.hoverCards.clearIfDetached();

    const configuredRepos = this.configuredRepos;
    const configuredSnapshots = configuredRepos.filter((repo) => this.plugin.snapshots[repo]);
    if (configuredSnapshots.length === 0) {
      this.dropGraphArea();
      const empty = root.createDiv({ cls: "wf-empty" });
      if (this.plugin.syncing) {
        empty.setText("Syncing…");
        return;
      }
      const errors = this.errorLines();
      if (this.plugin.configError) {
        empty.createDiv({ text: this.plugin.configError, cls: "wf-error" });
      } else if (errors.length > 0) {
        for (const error of errors) empty.createDiv({ text: error, cls: "wf-error" });
      } else {
        empty.createDiv({ text: "No data yet. Configure Settings → Wayfinder, then sync." });
      }
      const btn = empty.createEl("button", { text: "Sync now", cls: "wf-sync-now" });
      btn.addEventListener("click", () => void this.plugin.sync(true));
      return;
    }

    if (configuredRepos.length > 0 && this.shownRepos.length === 0) {
      this.dropGraphArea();
      const model = mergeModels([]);
      this.plugin.visibleScope = {};
      renderToolbar(root, model, this.toolbarControls(model));
      root.createDiv({
        cls: "wf-empty",
        text: "All repos hidden — use the repo filter to show one.",
      });
      return;
    }

    const model = this.shownModel();
    this.trackClosedMaps(model);
    const requestedMapKey = this.selectedMapKey;
    const projection = projectView(model, {
      selectedMapKey: requestedMapKey,
      showCompletedMaps: this.showCompletedMaps,
      onlyCompletedMaps: this.completedMaps === "only",
      keepMaps: new Set(this.lingeringMaps.keys()),
      deathCutoff: this.activeDeathCutoff(),
    });
    if (requestedMapKey !== null && projection.selectedMapKey === null) {
      window.localStorage.removeItem(SELECTED_MAP_KEY);
    }
    const visibleModel = projection.model;
    this.plugin.visibleScope = this.visibleScopeOf(visibleModel);
    renderToolbar(root, model, this.toolbarControls(model, projection.selectedMapKey));
    if (this.plugin.configError) {
      root.createDiv({ text: this.plugin.configError, cls: "wf-error" });
    }
    for (const error of this.errorLines()) root.createDiv({ text: error, cls: "wf-error" });
    this.renderGraph(root, visibleModel, sideScrollTop);
    this.rememberUpdated(model);
  }

  /**
   * What is on screen, per shown repo, for the next visible sync. A shown repo
   * with nothing on screen still gets an entry, so new maps there are noticed.
   */
  private visibleScopeOf(model: Model): Record<string, VisibleScope> {
    const scope: Record<string, VisibleScope> = {};
    for (const repo of this.shownRepos) scope[repo] = { maps: [], tickets: [] };
    for (const map of model.maps) {
      scope[map.repo]?.maps.push(map.issue.number);
      for (const ticket of map.tickets) scope[ticket.repo]?.tickets.push(ticket.issue.number);
    }
    for (const ticket of model.orphans) scope[ticket.repo]?.tickets.push(ticket.issue.number);
    return scope;
  }

  private rememberUpdated(model: Model): void {
    this.prevFrontier = new Set(
      [...model.maps.flatMap((map) => map.tickets), ...model.orphans]
        .filter((ticket) => ticket.frontier)
        .map((ticket) => issueKey(ticket.repo, ticket.issue.number)),
    );
    this.prevUpdated = new Map(
      this.shownRepos.flatMap((repo) =>
        (this.plugin.snapshots[repo]?.issues ?? []).map((issue) => [
          issueKey(repo, issue.number),
          issue.updated_at,
        ]),
      ),
    );
  }

  // ── graph ────────────────────────────────────────────────────────────────

  private dropGraphArea(): void {
    this.graphArea?.remove();
    this.graphArea = null;
  }

  private renderGraph(root: HTMLElement, model: Model, sideScrollTop: number): void {
    if (model.maps.length === 0 && model.orphans.length === 0) {
      this.dropGraphArea();
      root.createDiv({
        cls: "wf-empty",
        text: this.completedMaps === "only"
          ? "No completed maps."
          : this.showCompletedMaps
          ? "No maps found."
          : "No active maps. Show completed maps to view completed work.",
      });
      return;
    }
    const hybrid = this.mode === "hybrid";
    let area = this.graphArea;
    if (area) {
      // The toolbar and notices were rebuilt after the kept area; move them back above it.
      while (area.nextSibling) root.insertBefore(area.nextSibling, area);
    } else {
      area = root.createDiv({ cls: hybrid ? "wf-graph-hybrid" : "wf-graph-host" });
      area.dataset.mode = this.mode;
      if (hybrid) {
        area.createDiv({ cls: "wf-graph-host" });
        area.createDiv({ cls: "wf-graph-side" });
      }
      this.graphArea = area;
    }
    const host = hybrid ? area.querySelector<HTMLElement>(":scope > .wf-graph-host")! : area;
    if (hybrid) {
      const side = area.querySelector<HTMLElement>(":scope > .wf-graph-side")!;
      // A kept sidebar holds its own scroll position; a new one restores the last one.
      const anchor = side.scrollTop > 0 ? scrollAnchor(side) : null;
      const freshSide = !side.hasChildNodes();
      side.empty();
      this.hoverCards.clearIfDetached();
      for (const map of model.maps) {
        const mapKey = issueKey(map.repo, map.issue.number);
        if (!this.resolvedDefaulted.has(mapKey)) {
          this.resolvedDefaulted.add(mapKey);
          this.collapsedHeaders.add(`group:${mapKey}:Resolved`);
        }
        const section = side.createDiv({ cls: "wf-pane-section" });
        const heading = section.createDiv({
          cls: "wf-pane-heading",
          text: `#${map.issue.number} ${map.issue.title}`,
        });
        heading.dataset.anchor = `map:${issueKey(map.repo, map.issue.number)}`;
        makeCollapsible(section, heading, `map:${issueKey(map.repo, map.issue.number)}`, this.collapseState);
        renderList(section, map, this.ticketCardOptions(), this.collapseState);
      }
      if (anchor) restoreScrollAnchor(side, anchor);
      else if (freshSide) side.scrollTop = sideScrollTop;
    }
    this.graph.mount(host, model.maps, model.orphans, {
      app: this.app,
      plugin: this.plugin,
      hoverCards: this.hoverCards,
      animate: this.graphAnimate,
      aquarium: this.mode === "aquarium",
      vividCompleted: this.completedMaps === "only",
      deathCutoff: this.activeDeathCutoff(),
      nodeLabels: this.nodeLabels,
      fromSync: this.renderingSync,
      changed: (node) => {
        const issue = node.ticket ? node.ticket.issue : node.map?.issue;
        return issue ? this.changedSinceLastRender(node.repo, issue) : false;
      },
      claimedSinceLastRender: (ticket) =>
        ticket.issue.state === "open" &&
        ticket.issue.assignees.length > 0 &&
        (this.prevFrontier?.has(issueKey(ticket.repo, ticket.issue.number)) ?? false),
      celebrated: (mapId) => this.onMapCelebrated(mapId),
      smoothFit: this.renderingFade,
    });
  }

  /**
   * Note which maps closed since the last render. With completed maps hidden, a
   * just-closed map would vanish before the graph could celebrate it, so it is
   * kept until the celebration has played and it has faded out.
   */
  private trackClosedMaps(model: Model): void {
    const closed = new Map(
      model.maps.map((map) => [issueKey(map.repo, map.issue.number), map.issue.state === "closed"]),
    );
    const celebrating =
      !this.showCompletedMaps &&
      this.graphAnimate &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (celebrating) {
      for (const key of newlyCompleted(this.prevMapClosed, closed)) {
        if (this.lingeringMaps.has(key)) continue;
        const fallback = window.setTimeout(() => this.dropLingeringMap(key), LINGER_MAX_MS);
        this.lingeringMaps.set(key, fallback);
      }
    }
    this.prevMapClosed = closed;
  }

  /** A celebration finished: fade a lingering map out, then drop it. */
  private onMapCelebrated(key: string): void {
    if (!this.lingeringMaps.has(key)) return;
    this.graph.fadeOutMap(key, () => this.dropLingeringMap(key));
  }

  private dropLingeringMap(key: string): void {
    const fallback = this.lingeringMaps.get(key);
    if (fallback === undefined) return;
    window.clearTimeout(fallback);
    this.lingeringMaps.delete(key);
    this.renderingFade = true;
    try {
      this.render();
    } finally {
      this.renderingFade = false;
    }
  }

  /** True when this issue is new or changed since the previous render. */
  private changedSinceLastRender(repo: string, issue: RawIssue): boolean {
    if (!this.prevUpdated) return false; // first render — nothing to compare
    return this.prevUpdated.get(issueKey(repo, issue.number)) !== issue.updated_at;
  }

  private toolbarControls(model: Model, selectedMapKey: string | null = null): ToolbarControls {
    const shown = new Set(this.shownRepos);
    return {
      syncStatusText: this.syncStatusText(model, shown.size),
      mode: this.mode,
      animate: this.graphAnimate,
      mapChoices: this.mapChoices(model),
      selectedMapKey,
      showCompletedMaps: this.showCompletedMaps,
      completedMaps: this.completedMaps,
      death: { enabled: this.deathEnabled, range: this.deathRange },
      nodeLabels: this.nodeLabels,
      toggleNodeLabels: () => this.toggleNodeLabels(),
      app: this.app,
      setDeath: (enabled: boolean, range: DeathRange) => this.setDeath(enabled, range),
      repos: this.configuredRepos.map((repo) => ({ repo, shown: shown.has(repo) })),
      toggleAnimate: () => this.toggleGraphAnimate(),
      fit: () => this.graph.fit(),
      respreadMaps: () => this.graph.respread(),
      adjustZoom: (factor: number) => this.graph.zoomBy(factor),
      setMode: (mode: ViewMode) => this.setViewMode(mode),
      setSelectedMap: (key: string | null) => this.setSelectedMap(key),
      setCompletedMaps: (mode: CompletedMapsMode) => this.setCompletedMaps(mode),
      toggleRepo: (repo: string) => this.toggleRepo(repo),
      showAllRepos: () => this.showAllRepos(),
      syncing: this.plugin.syncing,
      refresh: () => void this.plugin.sync(false),
      fullSync: () => void this.plugin.sync(true),
    };
  }

  private mapChoices(model: Model): MapChoice[] {
    const eligible = this.completedMaps === "only"
      ? model.maps.filter((map) => map.issue.state === "closed")
      : this.showCompletedMaps
      ? model.maps
      : model.maps.filter((map) => map.issue.state === "open");
    const multipleRepos = new Set(model.maps.map((map) => map.repo)).size > 1;
    return eligible.map((map) => ({
      key: issueKey(map.repo, map.issue.number),
      label: `${multipleRepos ? `${map.repo} · ` : ""}#${map.issue.number} ${map.issue.title}${
        map.issue.state === "closed" ? " (completed)" : ""
      }`,
    }));
  }

  private errorLines(): string[] {
    const prefixRepo = this.configuredRepos.length > 1;
    return this.configuredRepos.flatMap((repo) => {
      const error = this.plugin.errors[repo];
      return error ? [`${prefixRepo ? `${repo} — ` : ""}${error}`] : [];
    });
  }

  private setViewMode(mode: ViewMode): void {
    this.mode = mode;
    this.render();
  }

  private ticketCardOptions(): Omit<TicketCardOptions, "asRow"> {
    return {
      app: this.app,
      plugin: this.plugin,
      changed: (ticket) => this.changedSinceLastRender(ticket.repo, ticket.issue),
      makeInteractive: (element, activate) => this.makeInteractive(element, activate),
    };
  }

  private setSelectedMap(key: string | null): void {
    if (key) {
      window.localStorage.setItem(SELECTED_MAP_KEY, key);
    } else {
      window.localStorage.removeItem(SELECTED_MAP_KEY);
    }
    this.render();
  }

  private setCompletedMaps(mode: CompletedMapsMode): void {
    window.localStorage.setItem(
      SHOW_COMPLETED_MAPS_KEY,
      mode === "hide" ? "false" : mode === "only" ? "only" : "true",
    );
    this.render();
  }

  private toggleGraphAnimate(): void {
    window.localStorage.setItem(GRAPH_ANIMATE_KEY, String(!this.graphAnimate));
    this.render();
  }
}

interface ScrollAnchor {
  /** Candidate anchors in the order they appeared, each with its offset from the top. */
  candidates: { key: string; offset: number }[];
}

/**
 * The first few `[data-anchor]` elements visible at the top of `scroller`, so a re-render
 * can keep them where they were instead of restoring a raw pixel offset (which shifts
 * when cards above regroup). Several candidates, because the first may itself move.
 */
function scrollAnchor(scroller: HTMLElement): ScrollAnchor {
  const top = scroller.getBoundingClientRect().top;
  const candidates: { key: string; offset: number }[] = [];
  for (const el of Array.from(scroller.querySelectorAll<HTMLElement>("[data-anchor]"))) {
    const rect = el.getBoundingClientRect();
    if (rect.bottom <= top) continue;
    candidates.push({ key: el.dataset.anchor ?? "", offset: rect.top - top });
    if (candidates.length >= 8) break;
  }
  return { candidates };
}

function restoreScrollAnchor(scroller: HTMLElement, anchor: ScrollAnchor): void {
  const top = scroller.getBoundingClientRect().top;
  for (const { key, offset } of anchor.candidates) {
    const el = scroller.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(key)}"]`);
    if (!el) continue;
    scroller.scrollTop += el.getBoundingClientRect().top - top - offset;
    return;
  }
}
