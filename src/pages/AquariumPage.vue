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
      <GraphCanvasHost @open-ticket="onOpenTicket" />
    </template>
  </q-page>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import GraphCanvasHost from '../components/GraphCanvasHost.vue'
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

/** Placeholder until the ticket dialog lands: open the issue on GitHub. */
function onOpenTicket(ticket: Ticket | null, map: MapTree): void {
  const issue = ticket ? ticket.issue : map.issue
  window.open(issue.html_url, '_blank', 'noopener,noreferrer')
}
</script>
