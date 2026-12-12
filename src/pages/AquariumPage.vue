<template>
  <q-page class="wayfinder-view wf-graph-mode wf-page">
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
        <!-- PART B: hybrid mode side panel (collapsible per-map TicketList sections) goes here. -->
      </div>
    </template>

    <TicketDialog v-model="dialogOpen" :ticket="dialogTicket" :map="dialogMap" />
  </q-page>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import GraphCanvasHost from '../components/GraphCanvasHost.vue'
import TicketDialog from '../components/TicketDialog.vue'
import { useSyncScheduler } from '../composables/useSyncScheduler'
import type { MapTree, Ticket } from '../domain/model'
import { useViewStore } from '../stores/view'
import { useWayfinderStore } from '../stores/wayfinder'

defineOptions({ name: 'AquariumPage' })

const store = useWayfinderStore()
const view = useViewStore()
useSyncScheduler()

const hasData = computed(() => store.configuredRepos.some((repo) => store.snapshots[repo]))

const errorLines = computed(() => {
  const prefixRepo = store.configuredRepos.length > 1
  return store.configuredRepos.flatMap((repo) => {
    const error = store.errors[repo]
    return error ? [`${prefixRepo ? `${repo} — ` : ''}${error}`] : []
  })
})

const dialogOpen = ref(false)
const dialogTicket = ref<Ticket | null>(null)
const dialogMap = ref<MapTree | null>(null)

function onOpenTicket(ticket: Ticket | null, map: MapTree): void {
  dialogTicket.value = ticket
  dialogMap.value = map
  dialogOpen.value = true
}
</script>
