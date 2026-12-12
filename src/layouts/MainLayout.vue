<template>
  <q-layout view="hHh lpR fFf">
    <q-header class="wf-header" bordered>
      <q-toolbar>
        <q-icon name="mdi-compass-outline" size="sm" class="q-mr-sm" />
        <q-toolbar-title class="text-subtitle1">Wayfinder Code Aquarium</q-toolbar-title>
        <SyncStatus class="q-mr-md" />

        <q-btn-dropdown flat dense no-caps :icon="modeIcon" :label="modeLabel" class="q-mr-sm">
          <q-list dense>
            <q-item
              v-for="option in modes"
              :key="option.mode"
              v-close-popup
              clickable
              :active="view.mode === option.mode"
              @click="view.setMode(option.mode)"
            >
              <q-item-section avatar><q-icon :name="option.icon" size="xs" /></q-item-section>
              <q-item-section>{{ option.label }}</q-item-section>
            </q-item>
          </q-list>
        </q-btn-dropdown>

        <q-btn-group flat class="q-mr-sm">
          <q-btn
            flat
            dense
            icon="mdi-refresh"
            :class="{ 'is-syncing': store.syncing }"
            aria-label="Sync on-screen maps now"
            @click="store.sync(false)"
          >
            <q-tooltip>Sync on-screen maps</q-tooltip>
          </q-btn>
          <q-btn-dropdown flat dense aria-label="More sync options">
            <q-list dense>
              <q-item v-close-popup clickable @click="store.sync(false)">
                <q-item-section avatar><q-icon name="mdi-refresh" size="xs" /></q-item-section>
                <q-item-section>Sync on-screen maps</q-item-section>
              </q-item>
              <q-item v-close-popup clickable @click="store.sync(true)">
                <q-item-section avatar><q-icon name="mdi-sync" size="xs" /></q-item-section>
                <q-item-section>Full sync (whole repo)</q-item-section>
              </q-item>
            </q-list>
          </q-btn-dropdown>
        </q-btn-group>

        <q-btn
          flat
          dense
          round
          icon="mdi-cog-outline"
          aria-label="Settings"
          @click="view.settingsOpen = true"
        >
          <q-tooltip>Settings</q-tooltip>
        </q-btn>
      </q-toolbar>
    </q-header>

    <q-page-container>
      <router-view />
    </q-page-container>

    <SettingsDialog v-model="view.settingsOpen" />
  </q-layout>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SettingsDialog from '../components/SettingsDialog.vue'
import SyncStatus from '../components/SyncStatus.vue'
import type { ViewMode } from '../domain/view-state'
import { useViewStore } from '../stores/view'
import { useWayfinderStore } from '../stores/wayfinder'

defineOptions({ name: 'MainLayout' })

const view = useViewStore()
const store = useWayfinderStore()

const modes: { mode: ViewMode; label: string; icon: string }[] = [
  { mode: 'graph', label: 'Dependency graph', icon: 'mdi-graph-outline' },
  { mode: 'hybrid', label: 'Hybrid', icon: 'mdi-view-split-vertical' },
  { mode: 'aquarium', label: 'Code Aquarium', icon: 'mdi-fish' },
]
const current = computed(() => modes.find((m) => m.mode === view.mode) ?? modes[0]!)
const modeIcon = computed(() => current.value.icon)
const modeLabel = computed(() => current.value.label)
</script>
