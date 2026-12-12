import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef } from 'vue'
import {
  DEFAULT_DEATH_RANGE,
  deathCutoff,
  parseDeathUnit,
  parseViewMode,
  type CompletedMapsMode,
  type DeathRange,
  type ViewMode,
} from '../domain/view-state'
import type { MapTree } from '../domain/model'

const MODE_KEY = 'wayfinder-view-mode'
const GRAPH_ANIMATE_KEY = 'wayfinder-graph-animate'
const HIDDEN_REPOS_KEY = 'wayfinder-hidden-repos'
const SELECTED_MAP_KEY = 'wayfinder-selected-map'
const SELECTED_MAPS_KEY = 'wayfinder-selected-maps'
const SHOW_COMPLETED_MAPS_KEY = 'wayfinder-show-completed-maps'
const NODE_LABELS_KEY = 'wayfinder-node-labels'
const DEATH_ENABLED_KEY = 'wayfinder-death-enabled'
const DEATH_AMOUNT_KEY = 'wayfinder-death-amount'
const DEATH_UNIT_KEY = 'wayfinder-death-unit'

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // Storage unavailable: the in-memory state still works for this session.
  }
}

function readHiddenRepos(): string[] {
  try {
    const stored: unknown = JSON.parse(read(HIDDEN_REPOS_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((r): r is string => typeof r === 'string') : []
  } catch {
    return []
  }
}

/** The saved map selection, falling back to the single map older versions saved. */
function readSelectedMaps(): string[] {
  try {
    const stored: unknown = JSON.parse(read(SELECTED_MAPS_KEY) ?? 'null')
    if (Array.isArray(stored)) return stored.filter((k): k is string => typeof k === 'string')
  } catch {
    // fall through to the legacy single selection
  }
  const legacy = read(SELECTED_MAP_KEY)
  return legacy ? [legacy] : []
}

/** What the toolbar can ask of the mounted graph canvas. */
export interface CanvasControls {
  fit: () => void
  zoomBy: (factor: number) => void
  respread: () => void
}

/** View state, kept per device in the nine `wayfinder-*` localStorage keys. */
export const useViewStore = defineStore('view', () => {
  /** Not persisted: whether the settings dialog is open. */
  const settingsOpen = ref(false)
  /** Not persisted: the mounted graph canvas, registered by GraphCanvasHost for the toolbar. */
  const canvas = shallowRef<CanvasControls | null>(null)
  /** Not persisted: whether the About dialog (which holds the keyboard shortcuts) is open. */
  const aboutOpen = ref(false)
  /** Not persisted: the maps the graph currently shows, shared with the hybrid side panel. */
  const visibleMaps = shallowRef<MapTree[]>([])
  /** Not persisted: folded list headers (`map:<key>`, `group:<key>:<label>`). */
  const collapsed = reactive(new Set<string>())
  /** Maps whose Resolved group has had its first-seen default applied. */
  const resolvedDefaulted = new Set<string>()
  const mode = ref<ViewMode>(parseViewMode(read(MODE_KEY)) ?? 'hybrid')
  const animateSetting = ref(read(GRAPH_ANIMATE_KEY) !== 'false')
  const hiddenRepoNames = ref<string[]>(readHiddenRepos())
  const selectedMapKeys = ref<string[]>(readSelectedMaps())
  const completedMaps = ref<CompletedMapsMode>(
    ((stored) => (stored === 'only' ? 'only' : stored === 'false' ? 'hide' : 'show'))(
      read(SHOW_COMPLETED_MAPS_KEY),
    ),
  )
  const nodeLabels = ref(read(NODE_LABELS_KEY) === 'true')
  const deathEnabled = ref(read(DEATH_ENABLED_KEY) === 'true')
  const deathRange = ref<DeathRange>({
    amount: ((n) => (n >= 1 ? n : DEFAULT_DEATH_RANGE.amount))(
      Math.floor(Number(read(DEATH_AMOUNT_KEY))),
    ),
    unit: parseDeathUnit(read(DEATH_UNIT_KEY)) ?? DEFAULT_DEATH_RANGE.unit,
  })

  const showCompletedMaps = computed(() => completedMaps.value !== 'hide')
  /** The aquarium is always in motion; other modes follow the setting. */
  const graphAnimate = computed(() => mode.value === 'aquarium' || animateSetting.value)

  function toggleCollapsed(key: string): void {
    if (!collapsed.delete(key)) collapsed.add(key)
  }
  /** Resolved starts folded the first time a map is seen; later toggles are the user's. */
  function defaultMapCollapse(mapKey: string): void {
    if (resolvedDefaulted.has(mapKey)) return
    resolvedDefaulted.add(mapKey)
    collapsed.add(`group:${mapKey}:Resolved`)
  }
  const MODE_ORDER: ViewMode[] = ['graph', 'hybrid', 'aquarium']
  function cycleMode(): void {
    setMode(MODE_ORDER[(MODE_ORDER.indexOf(mode.value) + 1) % MODE_ORDER.length]!)
  }
  function setMode(next: ViewMode): void {
    mode.value = next
    write(MODE_KEY, next)
  }
  function toggleAnimate(): void {
    animateSetting.value = !animateSetting.value
    write(GRAPH_ANIMATE_KEY, String(animateSetting.value))
  }
  function setSelectedMaps(keys: readonly string[]): void {
    selectedMapKeys.value = [...keys]
    write(SELECTED_MAPS_KEY, keys.length > 0 ? JSON.stringify(keys) : null)
  }
  function setCompletedMaps(next: CompletedMapsMode): void {
    completedMaps.value = next
    write(SHOW_COMPLETED_MAPS_KEY, next === 'hide' ? 'false' : next === 'only' ? 'only' : 'true')
  }
  /**
   * Demo mode starts on open maps only (24 maps are a lot to take in). Applies only while the
   * user has never chosen a completed-maps mode; it is not written, so it doesn't stick.
   */
  function applyDemoDefaults(demo: boolean): void {
    if (read(SHOW_COMPLETED_MAPS_KEY) !== null) return
    completedMaps.value = demo ? 'hide' : 'show'
  }
  function toggleNodeLabels(): void {
    nodeLabels.value = !nodeLabels.value
    write(NODE_LABELS_KEY, String(nodeLabels.value))
  }
  function setDeath(enabled: boolean, range: DeathRange): void {
    deathEnabled.value = enabled
    deathRange.value = { ...range }
    write(DEATH_ENABLED_KEY, String(enabled))
    write(DEATH_AMOUNT_KEY, String(range.amount))
    write(DEATH_UNIT_KEY, range.unit)
  }
  function toggleRepo(repo: string): void {
    const hidden = new Set(hiddenRepoNames.value)
    if (!hidden.delete(repo)) hidden.add(repo)
    hiddenRepoNames.value = [...hidden]
    write(HIDDEN_REPOS_KEY, JSON.stringify(hiddenRepoNames.value))
  }
  function showAllRepos(): void {
    hiddenRepoNames.value = []
    write(HIDDEN_REPOS_KEY, '[]')
  }

  /**
   * Names not currently configured are ignored, and with fewer than two repos the
   * filter is moot: everything shows.
   */
  function shownRepos(configured: string[]): string[] {
    if (configured.length < 2) return [...configured]
    const hidden = new Set(hiddenRepoNames.value)
    return configured.filter((repo) => !hidden.has(repo))
  }

  /** Epoch ms before which closed nodes are dead, or undefined when the filter is off. */
  function activeDeathCutoff(): number | undefined {
    return deathEnabled.value ? deathCutoff(deathRange.value, Date.now()) : undefined
  }

  return {
    settingsOpen,
    aboutOpen,
    visibleMaps,
    collapsed,
    toggleCollapsed,
    defaultMapCollapse,
    cycleMode,
    canvas,
    mode,
    selectedMapKeys,
    completedMaps,
    showCompletedMaps,
    graphAnimate,
    animateSetting,
    nodeLabels,
    deathEnabled,
    deathRange,
    hiddenRepoNames,
    setMode,
    toggleAnimate,
    setSelectedMaps,
    setCompletedMaps,
    applyDemoDefaults,
    toggleNodeLabels,
    setDeath,
    toggleRepo,
    showAllRepos,
    activeDeathCutoff,
    shownRepos,
  }
})
