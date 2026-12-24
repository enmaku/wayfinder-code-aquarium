<template>
  <q-dialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', v)">
    <q-card class="wf-dialog-card wf-legend-card">
      <q-btn
        v-close-popup
        icon="mdi-close"
        flat
        round
        dense
        class="wf-dialog-close"
        aria-label="Close"
      />
      <q-card-section class="text-h6">Legend</q-card-section>
      <q-card-section class="q-pt-none">
        <ul class="wf-legend-list">
          <li v-for="entry in entries" :key="entry.type" :class="`wf-t-${entry.type}`">
            <span class="wf-legend-dot" aria-hidden="true" />
            <div>
              <div class="wf-legend-name">{{ entry.name }}</div>
              <div class="wf-legend-desc">{{ entry.desc }}</div>
            </div>
          </li>
        </ul>
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import type { TicketType } from '../domain/model'

defineOptions({ name: 'LegendDialog' })

defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const entries: { type: 'map' | TicketType; name: string; desc: string }[] = [
  {
    type: 'map',
    name: 'Map',
    desc: 'A wayfinder:map parent issue, drawn as a hub. Its ring fills as its tickets are resolved.',
  },
  {
    type: 'grilling',
    name: 'Grilling',
    desc: 'A decision or plan to stress-test by being questioned. Needs a human.',
  },
  {
    type: 'research',
    name: 'Research',
    desc: 'A question to investigate against sources. An agent can do it alone.',
  },
  {
    type: 'prototype',
    name: 'Prototype',
    desc: 'A throwaway build that answers a design question. Needs a human.',
  },
  { type: 'task', name: 'Task', desc: 'A concrete piece of work to get done.' },
  {
    type: 'spec',
    name: 'Spec',
    desc: 'A specification written from a map: an unlabeled sub-issue of the map.',
  },
  {
    type: 'impl',
    name: 'Implementation',
    desc: 'A ticket that implements part of a spec: a sub-issue of the spec.',
  },
]
</script>
