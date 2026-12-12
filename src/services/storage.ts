import { get, set } from 'idb-keyval'
import { sanitizeSettings, type WayfinderSettings } from '../domain/config'
import type { Snapshot } from '../domain/model'

export const SETTINGS_KEY = 'wayfinder-settings'
export const SNAPSHOTS_KEY = 'wayfinder-snapshots'

/** Where settings and snapshots live; an interface so tests can use memory. */
export interface WayfinderStorage {
  loadSettings(): WayfinderSettings
  saveSettings(settings: WayfinderSettings): void
  /** Only snapshots of `configuredRepos` that are valid (schema 2, repo matches) come back. */
  loadSnapshots(configuredRepos: string[]): Promise<Record<string, Snapshot>>
  saveSnapshots(snapshots: Record<string, Snapshot>): Promise<void>
}

/** Keep snapshots that belong to a configured repo, are schema 2 and match their key. */
export function filterSnapshots(
  raw: unknown,
  configuredRepos: Iterable<string>,
): Record<string, Snapshot> {
  if (!raw || typeof raw !== 'object') return {}
  const configured = new Set(configuredRepos)
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([repo, snapshot]) => {
      if (!configured.has(repo) || !snapshot || typeof snapshot !== 'object') return false
      const s = snapshot as Snapshot
      return s.schemaVersion === 2 && s.repo === repo && Array.isArray(s.issues)
    }),
  ) as Record<string, Snapshot>
}

export function parseSettings(text: string | null): WayfinderSettings {
  let value: unknown = null
  if (text) {
    try {
      value = JSON.parse(text)
    } catch {
      // Corrupt settings reset to defaults.
    }
  }
  return sanitizeSettings(value)
}

/** Settings in localStorage, snapshots in IndexedDB (localStorage is too small for issue bodies). */
export function createBrowserStorage(
  local: Pick<Storage, 'getItem' | 'setItem'> = window.localStorage,
): WayfinderStorage {
  return {
    loadSettings: () => parseSettings(local.getItem(SETTINGS_KEY)),
    saveSettings: (settings) => local.setItem(SETTINGS_KEY, JSON.stringify(settings)),
    async loadSnapshots(configuredRepos) {
      try {
        return filterSnapshots(await get(SNAPSHOTS_KEY), configuredRepos)
      } catch {
        return {}
      }
    },
    async saveSnapshots(snapshots) {
      // Plain JSON copy: IndexedDB structured clone rejects reactive proxies.
      await set(SNAPSHOTS_KEY, JSON.parse(JSON.stringify(snapshots)))
    },
  }
}

export function createMemoryStorage(initial?: {
  settings?: unknown
  snapshots?: unknown
}): WayfinderStorage & { snapshots: unknown; settings: unknown } {
  const state = { settings: initial?.settings ?? null, snapshots: initial?.snapshots ?? {} }
  return Object.assign(state, {
    loadSettings: () => sanitizeSettings(state.settings),
    saveSettings: (settings: WayfinderSettings) => {
      state.settings = JSON.parse(JSON.stringify(settings))
    },
    loadSnapshots: async (configuredRepos: string[]) =>
      filterSnapshots(state.snapshots, configuredRepos),
    saveSnapshots: async (snapshots: Record<string, Snapshot>) => {
      state.snapshots = JSON.parse(JSON.stringify(snapshots))
    },
  })
}
