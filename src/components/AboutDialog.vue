<template>
  <q-dialog v-model="open">
    <q-card class="wf-dialog-card wf-about">
      <q-btn
        v-close-popup
        icon="mdi-close"
        flat
        round
        dense
        class="wf-dialog-close"
        aria-label="Close"
      />
      <q-card-section class="row items-center no-wrap q-gutter-md">
        <q-icon name="mdi-compass-outline" size="2.5rem" />
        <div>
          <div class="text-h6">Wayfinder Code Aquarium</div>
          <div class="text-caption text-grey-5">Installable web app · no server, no backend</div>
        </div>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <p>
          Reads the <code>wayfinder:map</code> issues in your GitHub repositories and draws them as
          a living, gravity-driven graph or aquarium. Each map is a hub, its tickets are
          colour-coded circles, and dashed links mean a blocker is still open.
        </p>
        <p class="text-grey-5">
          Your GitHub token stays in this browser's local storage and is only ever sent to
          api.github.com.
        </p>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <table class="wf-about-table">
          <tbody>
            <tr v-for="row in rows" :key="row.label">
              <th>{{ row.label }}</th>
              <td>
                <a v-if="row.href" :href="row.href" target="_blank" rel="noopener noreferrer">
                  {{ row.value }}
                </a>
                <template v-else>{{ row.value }}</template>
              </td>
            </tr>
          </tbody>
        </table>
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
defineOptions({ name: 'AboutDialog' })

const open = defineModel<boolean>({ default: false })

const rows: { label: string; value: string; href?: string }[] = [
  { label: 'License', value: 'MIT' },
  {
    label: 'Source',
    value: 'enmaku/wayfinder-code-aquarium',
    href: 'https://github.com/enmaku/wayfinder-code-aquarium',
  },
  {
    label: 'Based on',
    value: 'Wayfinder Maps by Matthew Ford (MIT)',
    href: 'https://github.com/ocuclaw/obsidian-wayfinder',
  },
  {
    label: 'Workflow',
    value: "Matt Pocock's skills (maps, tickets, frontier, AFK/HITL)",
    href: 'https://github.com/mattpocock/skills',
  },
]
</script>
