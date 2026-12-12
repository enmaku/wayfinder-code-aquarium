<template>
  <q-layout view="hHh lpR fFf">
    <q-header class="wf-header" bordered>
      <q-toolbar class="wf-title-row">
        <q-icon name="mdi-compass-outline" size="sm" class="q-mr-sm" />
        <q-toolbar-title class="text-subtitle1">Wayfinder Code Aquarium</q-toolbar-title>
      </q-toolbar>
      <WayfinderToolbar />
    </q-header>

    <q-page-container>
      <router-view />
    </q-page-container>

    <SettingsDialog v-model="view.settingsOpen" />
    <ShortcutsDialog v-model="view.shortcutsOpen" />
  </q-layout>
</template>

<script setup lang="ts">
import SettingsDialog from '../components/SettingsDialog.vue'
import ShortcutsDialog from '../components/ShortcutsDialog.vue'
import WayfinderToolbar from '../components/WayfinderToolbar.vue'
import { useShortcuts } from '../composables/useShortcuts'
import { useViewStore } from '../stores/view'

defineOptions({ name: 'MainLayout' })

const view = useViewStore()
useShortcuts()
</script>
