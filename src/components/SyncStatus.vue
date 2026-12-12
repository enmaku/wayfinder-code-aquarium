<template>
  <span v-if="text" class="wf-sync-status" :class="{ 'is-stale': stale }">{{ text }}</span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { relativeTime } from '../canvas/hover'
import { buildModel, mergeModels } from '../domain/model'
import { useViewStore } from '../stores/view'
import { useWayfinderStore } from '../stores/wayfinder'

defineOptions({ name: 'SyncStatus' })

const store = useWayfinderStore()
const view = useViewStore()

/** Re-evaluated every 15 s so "synced 2 min ago" keeps ticking. */
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => (timer = setInterval(() => (now.value = Date.now()), 15_000)))
onBeforeUnmount(() => timer !== null && clearInterval(timer))

const summary = computed(() => {
  void store.revision
  const repos = view.shownRepos(store.configuredRepos)
  const model = mergeModels(
    repos.flatMap((repo) => (store.snapshots[repo] ? [buildModel(store.snapshots[repo])] : [])),
  )
  return { model, shown: repos.length }
})

const stale = computed(() => {
  const { fetchedAt } = summary.value.model
  if (fetchedAt === 0) return false
  return now.value - fetchedAt > Math.max(0.5, store.settings.pollIntervalMinutes) * 3 * 60_000
})

const text = computed(() => {
  const { model, shown } = summary.value
  if (model.fetchedAt === 0) return ''
  void now.value
  const when = `synced ${relativeTime(model.fetchedAt)}${stale.value ? ' (stale)' : ''}`
  const total = store.configuredRepos.length
  const prefix = total > 1 ? `${shown}/${total} repos · ` : ''
  return `${prefix}${model.totalIssues} issues · ${model.totalOpen} open · ${when}`
})
</script>
