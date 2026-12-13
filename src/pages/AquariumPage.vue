<template>
  <q-page class="wayfinder-view wf-graph-mode wf-page" :style-fn="pageStyle">
    <div v-if="store.ready && store.demo && !demoBannerHidden" class="wf-demo-banner" role="status">
      <q-icon name="mdi-flask-outline" size="sm" />
      <span>
        <strong>Demo mode.</strong> This is sample data, not your real maps. Add a repository to see
        your own.
      </span>
      <q-btn flat dense no-caps size="sm" label="Open settings" @click="view.settingsOpen = true" />
      <q-btn
        flat
        dense
        round
        size="sm"
        icon="mdi-close"
        color="negative"
        aria-label="Hide demo message"
        @click="hideDemoBanner"
      />
    </div>

    <div v-if="!store.ready" class="wf-empty">Loading…</div>

    <div v-else-if="!hasData" class="wf-empty">
      <template v-if="store.syncing">Syncing…</template>
      <template v-else>
        <div v-if="store.configError" class="wf-error">{{ store.configError }}</div>
        <template v-else-if="errorLines.length > 0">
          <div v-for="line in errorLines" :key="line" class="wf-error">{{ line }}</div>
        </template>
        <div v-else>No data yet. Add a repository in Settings, then sync.</div>
        <div class="row q-gutter-sm">
          <q-btn color="primary" no-caps label="Sync now" @click="store.sync(true)" />
          <q-btn flat no-caps label="Open settings" @click="view.settingsOpen = true" />
        </div>
      </template>
    </div>

    <template v-else>
      <div v-if="store.configError" class="wf-error">{{ store.configError }}</div>
      <div v-for="line in errorLines" :key="line" class="wf-error">{{ line }}</div>
      <div class="wf-graph-body">
        <GraphCanvasHost @open-ticket="onOpenTicket" />
        <TicketList
          v-if="view.mode === 'hybrid'"
          :maps="view.visibleMaps"
          :changed-keys="changedKeys"
          @open-ticket="onOpenTicket"
        />
      </div>
    </template>

    <TicketDialog v-model="dialogOpen" :ticket="dialogTicket" :map="dialogMap" />
  </q-page>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import GraphCanvasHost from '../components/GraphCanvasHost.vue'
import TicketList from '../components/TicketList.vue'
import TicketDialog from '../components/TicketDialog.vue'
import { useSyncScheduler } from '../composables/useSyncScheduler'
import { issueKey, type MapTree, type Ticket } from '../domain/model'
import { useViewStore } from '../stores/view'
import { useWayfinderStore } from '../stores/wayfinder'

/**
 * Fix the page to the space under the header. QPage only sets a min-height, so a tall side
 * panel (hybrid mode) would otherwise stretch the page, and the graph host with it, past the
 * window: Fit then centers the graphs far below the visible area.
 */
function pageStyle(offset: number, height: number): Record<string, string> {
  return { height: `${height - offset}px` }
}

defineOptions({ name: 'AquariumPage' })

const DEMO_BANNER_KEY = 'wayfinder.demoBannerHidden'
const demoBannerHidden = ref(readDemoBannerHidden())

function readDemoBannerHidden(): boolean {
  try {
    return localStorage.getItem(DEMO_BANNER_KEY) === '1'
  } catch {
    return false
  }
}

function hideDemoBanner(): void {
  demoBannerHidden.value = true
  try {
    localStorage.setItem(DEMO_BANNER_KEY, '1')
  } catch {
    // Storage unavailable: the banner stays hidden for this session only.
  }
}

const store = useWayfinderStore()
const view = useViewStore()
useSyncScheduler()

watch(() => store.demo, (demo) => view.applyDemoDefaults(demo), { immediate: true })

const hasData = computed(() => store.configuredRepos.some((repo) => store.snapshots[repo]))

const errorLines = computed(() => {
  const prefixRepo = store.configuredRepos.length > 1
  return store.configuredRepos.flatMap((repo) => {
    const error = store.errors[repo]
    return error ? [`${prefixRepo ? `${repo} — ` : ''}${error}`] : []
  })
})

/** Tickets whose updated_at moved since the previous data update: flash on the cards. */
const changedKeys = ref(new Set<string>())
let prevUpdated: Map<string, string> | null = null
watch(
  () => view.visibleMaps,
  (maps) => {
    const next = new Map<string, string>()
    const changed = new Set<string>()
    for (const map of maps) {
      for (const t of map.tickets) {
        const key = issueKey(t.repo, t.issue.number)
        next.set(key, t.issue.updated_at)
        if (prevUpdated && prevUpdated.get(key) !== t.issue.updated_at) changed.add(key)
      }
    }
    prevUpdated = next
    changedKeys.value = changed
  },
  { immediate: true },
)

const dialogOpen = ref(false)
const dialogTicket = ref<Ticket | null>(null)
const dialogMap = ref<MapTree | null>(null)

function onOpenTicket(ticket: Ticket | null, map: MapTree): void {
  dialogTicket.value = ticket
  dialogMap.value = map
  dialogOpen.value = true
}
</script>
