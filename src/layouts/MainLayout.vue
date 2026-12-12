<template>
  <q-layout view="hHh lpR fFf">
    <q-header class="wf-header" bordered>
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
