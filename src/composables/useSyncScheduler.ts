import { onBeforeUnmount, onMounted } from 'vue'
import { useWayfinderStore } from '../stores/wayfinder'

/**
 * Sync on mount, then poll at the shorter of the two intervals (each sync decides per repo
 * whether a complete or a visible sync is due). Re-syncs when the window regains focus and the
 * oldest snapshot is older than the poll interval, and restarts the timer when settings change.
 */
export function useSyncScheduler(): void {
  const store = useWayfinderStore()
  let timer: ReturnType<typeof setInterval> | null = null
  let unsubscribe: (() => void) | null = null

  function startPolling(): void {
    if (timer !== null) clearInterval(timer)
    const { pollIntervalMinutes, fullSyncIntervalMinutes } = store.settings
    timer = setInterval(
      () => void store.sync(false),
      Math.max(0.5, Math.min(pollIntervalMinutes, fullSyncIntervalMinutes)) * 60_000,
    )
  }

  function resyncIfStale(): void {
    if (document.visibilityState === 'hidden') return
    const fetchedAt = store.configuredRepos
      .map((repo) => store.snapshots[repo]?.fetchedAt)
      .filter((value): value is number => value !== undefined)
    const age = Date.now() - (fetchedAt.length > 0 ? Math.min(...fetchedAt) : 0)
    if (age > Math.max(0.5, store.settings.pollIntervalMinutes) * 60_000) void store.sync(false)
  }

  onMounted(async () => {
    window.addEventListener('focus', resyncIfStale)
    document.addEventListener('visibilitychange', resyncIfStale)
    if (!store.ready) await store.init()
    unsubscribe = store.onSettingsChanged(startPolling)
    startPolling()
    void store.sync(false)
  })

  onBeforeUnmount(() => {
    if (timer !== null) clearInterval(timer)
    timer = null
    unsubscribe?.()
    window.removeEventListener('focus', resyncIfStale)
    document.removeEventListener('visibilitychange', resyncIfStale)
    store.setVisibleScope(null)
  })
}
