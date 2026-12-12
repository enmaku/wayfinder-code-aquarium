<template>
  <q-layout view="hHh lpR fFf">
    <q-header class="wf-header" bordered>
      <WayfinderToolbar />
    </q-header>

    <q-page-container>
      <router-view />
    </q-page-container>

    <SettingsDialog v-model="view.settingsOpen" />
    <AboutDialog v-model="view.aboutOpen" />
  </q-layout>
</template>

<script setup lang="ts">
import SettingsDialog from '../components/SettingsDialog.vue'
import AboutDialog from '../components/AboutDialog.vue'
import WayfinderToolbar from '../components/WayfinderToolbar.vue'
import { useShortcuts } from '../composables/useShortcuts'
import { useViewStore } from '../stores/view'

defineOptions({ name: 'MainLayout' })

const view = useViewStore()
useShortcuts()
</script>
