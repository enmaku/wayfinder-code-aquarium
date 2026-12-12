<template>
  <div class="wf-graph-area">
    <div ref="hostEl" class="wf-graph-host" />
    <div v-if="emptyText" class="wf-empty wf-empty-overlay">{{ emptyText }}</div>
    <q-menu ref="menuRef" :target="false" context-menu>
      <q-list dense class="wf-node-menu">
        <template v-for="(item, index) in menuItems" :key="index">
          <q-separator v-if="item === 'separator'" />
          <q-item v-else v-close-popup clickable :disable="item.disabled" @click="item.action()">
            <q-item-section avatar>
              <q-icon :name="`mdi-${item.icon}`" size="xs" />
            </q-item-section>
            <q-item-section>{{ item.label }}</q-item-section>
          </q-item>
        </template>
      </q-list>
    </q-menu>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { QMenu } from 'quasar'
import { GraphCanvas, type NodeMenuItem } from '../canvas/graph'
import { newlyCompleted } from '../canvas/graph-celebration'
import { HoverCards } from '../canvas/hover'
import type { VisibleScope } from '../domain/github'
import {
  buildModel,
  issueKey,
  mergeModels,
  type MapTree,
  type Model,
  type RawIssue,
  type Ticket,
} from '../domain/model'
import { projectView } from '../domain/view-state'
import { useClaimGuard } from '../composables/useClaimGuard'
import { useViewStore } from '../stores/view'
import { useWayfinderStore } from '../stores/wayfinder'

defineOptions({ name: 'GraphCanvasHost' })

const emit = defineEmits<{ openTicket: [ticket: Ticket | null, map: MapTree] }>()

/** Longest a just-closed map stays on a graph that hides completed maps, if its celebration never ends. */
const LINGER_MAX_MS = 20_000

const store = useWayfinderStore()
const view = useViewStore()
const claim = useClaimGuard()

const hostEl = ref<HTMLElement | null>(null)
const menuRef = ref<QMenu | null>(null)
const menuItems = ref<NodeMenuItem[]>([])
const emptyText = ref('')

const graph = new GraphCanvas()
const hoverCards = new HoverCards()

let lastRenderKey: string | null = null
/** updated_at per issue as of the previous render: drives change flashes. */
let prevUpdated: Map<string, string> | null = null
/** Takeable (frontier) tickets as of the previous render: drives claim pulses. */
let prevFrontier: Set<string> | null = null
/** Whether each map issue was closed at the previous render: spots maps that just closed. */
let prevMapClosed: Map<string, boolean> | null = null
/** Just-closed maps kept on the graph while completed maps are hidden, until celebrated. */
const lingeringMaps = new Map<string, ReturnType<typeof setTimeout>>()
let renderingSync = false
let renderingFade = false
let mounted = false

function shownRepos(): string[] {
  return view.shownRepos(store.configuredRepos)
}

function shownModel(repos: string[]): Model {
  return mergeModels(
    repos.flatMap((repo) => {
      const snapshot = store.snapshots[repo]
      return snapshot ? [buildModel(snapshot)] : []
    }),
  )
}

function snapshotKey(): string {
  const repos = shownRepos()
  return JSON.stringify({
    repos,
    snapshots: repos.map((repo) => {
      const snapshot = store.snapshots[repo]
      if (!snapshot) return [repo, null]
      return [
        repo,
        {
          fetchedAt: snapshot.fetchedAt,
          issues: snapshot.issues.map(
            (issue) =>
              `${issue.number}:${issue.updated_at}:${issue.state}:${issue.assignees.join(',')}`,
          ),
          parents: snapshot.parents,
          deps: snapshot.deps,
        },
      ]
    }),
  })
}

/** What is on screen, per shown repo, for the next visible sync. */
function visibleScopeOf(model: Model, repos: string[]): Record<string, VisibleScope> {
  const scope: Record<string, VisibleScope> = {}
  for (const repo of repos) scope[repo] = { maps: [], tickets: [] }
  for (const map of model.maps) {
    scope[map.repo]?.maps.push(map.issue.number)
    for (const ticket of map.tickets) scope[ticket.repo]?.tickets.push(ticket.issue.number)
  }
  for (const ticket of model.orphans) scope[ticket.repo]?.tickets.push(ticket.issue.number)
  return scope
}

function changedSinceLastRender(repo: string, issue: RawIssue): boolean {
  if (!prevUpdated) return false // first render: nothing to compare
  return prevUpdated.get(issueKey(repo, issue.number)) !== issue.updated_at
}

function rememberUpdated(model: Model, repos: string[]): void {
  prevFrontier = new Set(
    [...model.maps.flatMap((map) => map.tickets), ...model.orphans]
      .filter((ticket) => ticket.frontier)
      .map((ticket) => issueKey(ticket.repo, ticket.issue.number)),
  )
  prevUpdated = new Map(
    repos.flatMap((repo) =>
      (store.snapshots[repo]?.issues ?? []).map((issue) => [
        issueKey(repo, issue.number),
        issue.updated_at,
      ]),
    ),
  )
}

/** Note which maps closed since the last render and keep them until their celebration plays. */
function trackClosedMaps(model: Model): void {
  const closed = new Map(
    model.maps.map((map) => [issueKey(map.repo, map.issue.number), map.issue.state === 'closed']),
  )
  const celebrating =
    !view.showCompletedMaps &&
    view.graphAnimate &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (celebrating) {
    for (const key of newlyCompleted(prevMapClosed, closed)) {
      if (lingeringMaps.has(key)) continue
      lingeringMaps.set(
        key,
        setTimeout(() => dropLingeringMap(key), LINGER_MAX_MS),
      )
    }
  }
  prevMapClosed = closed
}

function onMapCelebrated(key: string): void {
  if (!lingeringMaps.has(key)) return
  graph.fadeOutMap(key, () => dropLingeringMap(key))
}

function dropLingeringMap(key: string): void {
  const fallback = lingeringMaps.get(key)
  if (fallback === undefined) return
  clearTimeout(fallback)
  lingeringMaps.delete(key)
  renderingFade = true
  try {
    render()
  } finally {
    renderingFade = false
  }
}

function showMenu(event: MouseEvent, items: NodeMenuItem[]): void {
  menuItems.value = items
  menuRef.value?.show(event)
}

function render(): void {
  const host = hostEl.value
  if (!host || !mounted) return
  lastRenderKey = snapshotKey()
  hoverCards.clearIfDetached()

  const repos = shownRepos()
  if (store.configuredRepos.length > 0 && repos.length === 0) {
    store.setVisibleScope({})
    emptyText.value = 'All repos hidden — use the repo filter to show one.'
    return
  }

  const model = shownModel(repos)
  trackClosedMaps(model)
  const requestedMapKeys = view.selectedMapKeys
  const projection = projectView(model, {
    selectedMapKeys: requestedMapKeys,
    showCompletedMaps: view.showCompletedMaps,
    onlyCompletedMaps: view.completedMaps === 'only',
    keepMaps: new Set(lingeringMaps.keys()),
    deathCutoff: view.activeDeathCutoff(),
  })
  // Drop selected maps that no longer exist or are filtered out.
  if (projection.selectedMapKeys.length !== requestedMapKeys.length)
    view.setSelectedMaps(projection.selectedMapKeys)
  const visible = projection.model
  view.visibleMaps = visible.maps
  store.setVisibleScope(visibleScopeOf(visible, repos))

  if (visible.maps.length === 0 && visible.orphans.length === 0) {
    emptyText.value =
      view.completedMaps === 'only'
        ? 'No completed maps.'
        : view.showCompletedMaps
          ? 'No maps found.'
          : 'No active maps. Show completed maps to view completed work.'
    rememberUpdated(model, repos)
    return
  }
  emptyText.value = ''
  host.classList.toggle('wf-graph-still', !view.graphAnimate)
  graph.mount(host, visible.maps, visible.orphans, {
    hoverCards,
    animate: view.graphAnimate,
    aquarium: view.mode === 'aquarium',
    vividCompleted: view.mode === 'aquarium' && view.completedMaps === 'only',
    deathCutoff: view.activeDeathCutoff(),
    nodeLabels: view.nodeLabels,
    fromSync: renderingSync,
    changed: (node) => {
      const issue = node.ticket ? node.ticket.issue : node.map?.issue
      return issue ? changedSinceLastRender(node.repo, issue) : false
    },
    claimedSinceLastRender: (ticket) =>
      ticket.issue.state === 'open' &&
      ticket.issue.assignees.length > 0 &&
      (prevFrontier?.has(issueKey(ticket.repo, ticket.issue.number)) ?? false),
    celebrated: (mapId) => onMapCelebrated(mapId),
    smoothFit: renderingFade,
    onOpenTicket: (ticket, map) => emit('openTicket', ticket, map),
    onNodeMenu: showMenu,
    onCopy: (ticket, issue) => void claim.guardedCopy(ticket, issue),
    onOpenUrl: (ticket, issue) => void claim.guardedOpen(ticket, issue),
  })
  rememberUpdated(model, repos)
}

/** Re-render only when the data actually changed; otherwise there is nothing new to draw. */
function onDataUpdated(): void {
  if (snapshotKey() === lastRenderKey) return
  // Only this render carries a sync's changes: the graph plays them back.
  renderingSync = true
  try {
    render()
  } finally {
    renderingSync = false
  }
}

onMounted(() => {
  mounted = true
  view.canvas = {
    fit: () => graph.fit(),
    zoomBy: (f) => graph.zoomBy(f),
    respread: () => graph.respread(),
  }
  render()
})

watch(() => store.revision, onDataUpdated)
watch(
  () => [
    view.mode,
    view.selectedMapKeys,
    view.completedMaps,
    view.animateSetting,
    view.nodeLabels,
    view.deathEnabled,
    view.deathRange,
    view.hiddenRepoNames,
    store.configuredRepos,
  ],
  () => render(),
  { deep: true },
)

onBeforeUnmount(() => {
  mounted = false
  view.canvas = null
  for (const timer of lingeringMaps.values()) clearTimeout(timer)
  lingeringMaps.clear()
  hoverCards.clear()
  graph.destroy()
  store.setVisibleScope(null)
})

defineExpose({
  fit: () => graph.fit(),
  zoomBy: (factor: number) => graph.zoomBy(factor),
  respread: () => graph.respread(),
})
</script>
