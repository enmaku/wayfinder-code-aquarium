import { Notify } from 'quasar'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { RepoConfig, WayfinderSettings } from '../domain/config'
import type { VisibleScope } from '../domain/github'
import type { Snapshot } from '../domain/model'
import { createFetchHttp } from '../services/http'
import { createBrowserStorage } from '../services/storage'
import { WayfinderSync, type Notify as NotifyFn } from '../services/wayfinder-sync'

const notify: NotifyFn = (message, options) => {
  Notify.create({
    message,
    type: options?.type === 'error' ? 'negative' : options?.type === 'warning' ? 'warning' : 'info',
    timeout: options?.timeout ?? 6000,
    position: 'bottom',
  })
}

/** Reactive wrapper over the UI-free WayfinderSync service. */
export const useWayfinderStore = defineStore('wayfinder', () => {
  const service = new WayfinderSync({
    http: createFetchHttp(),
    storage: createBrowserStorage(),
    notify,
  })

  const ready = ref(false)
  const settings = shallowRef<WayfinderSettings>(service.settings)
  const snapshots = shallowRef<Record<string, Snapshot>>({})
  const errors = shallowRef<Record<string, string>>({})
  const configError = ref<string | null>(null)
  const syncing = ref(false)
  /** No repo configured: the page shows bundled sample data. */
  const demo = ref(false)
  /** Bumped on every update: snapshots mutate in place, so consumers key off this. */
  const revision = ref(0)

  function pull(): void {
    snapshots.value = { ...service.snapshots }
    errors.value = { ...service.errors }
    configError.value = service.configError
    syncing.value = service.syncing
    demo.value = service.demo
    revision.value++
  }
  service.events.on('updated', pull)
  service.events.on('settings', () => {
    settings.value = { ...service.settings, repos: service.settings.repos.map((r) => ({ ...r })) }
    demo.value = service.demo
  })

  const configuredRepos = computed(() =>
    demo.value ? service.activeRepos() : settings.value.repos.map((config) => config.repo),
  )

  async function init(): Promise<void> {
    await service.init()
    ready.value = true
  }

  /** Replace settings; a debounced full sync follows once edits settle. */
  function saveSettings(next: WayfinderSettings): void {
    service.saveSettings(next)
  }

  return {
    ready,
    settings,
    snapshots,
    errors,
    configError,
    syncing,
    demo,
    revision,
    configuredRepos,
    init,
    saveSettings,
    sync: (full = false) => service.sync(full),
    testConnection: (config: RepoConfig) => service.testConnection(config),
    fetchComments: (repo: string, issueNumber: number) => service.fetchComments(repo, issueNumber),
    guard: (repo: string, issueNumber: number) => service.guard(repo, issueNumber),
    pickNextTakeable: () => service.pickNextTakeable(),
    commandText: (url: string, type: Parameters<WayfinderSync['commandText']>[1] = null) =>
      service.commandText(url, type),
    setVisibleScope: (scope: Record<string, VisibleScope> | null) => {
      service.visibleScope = scope
    },
    onSettingsChanged: (handler: () => void) => service.events.on('settings', handler),
    dispose: () => service.dispose(),
  }
})
