<template>
  <div class="wf-graph-side">
    <section
      v-for="map in maps"
      :key="keyOf(map)"
      class="wf-pane-section"
      :class="{ 'is-collapsed': view.collapsed.has(`map:${keyOf(map)}`) }"
    >
      <div
        class="wf-pane-heading wf-collapsible"
        tabindex="0"
        role="button"
        :aria-expanded="!view.collapsed.has(`map:${keyOf(map)}`)"
        @click="view.toggleCollapsed(`map:${keyOf(map)}`)"
        @keydown.enter.prevent="view.toggleCollapsed(`map:${keyOf(map)}`)"
        @keydown.space.prevent="view.toggleCollapsed(`map:${keyOf(map)}`)"
      >
        #{{ map.issue.number }} {{ map.issue.title }}
      </div>
      <div class="wf-list">
        <template v-for="group in groupsOf(map)" :key="group.label">
          <div
            v-if="group.tickets.length > 0"
            class="wf-group"
            :class="{ 'is-collapsed': view.collapsed.has(groupKey(map, group.label)) }"
          >
            <div
              class="wf-group-h wf-collapsible"
              tabindex="0"
              role="button"
              :aria-expanded="!view.collapsed.has(groupKey(map, group.label))"
              @click="view.toggleCollapsed(groupKey(map, group.label))"
              @keydown.enter.prevent="view.toggleCollapsed(groupKey(map, group.label))"
              @keydown.space.prevent="view.toggleCollapsed(groupKey(map, group.label))"
            >
              <span>{{ group.label }}</span>
              <span class="wf-group-count">{{ group.tickets.length }}</span>
            </div>
            <TicketCard
              v-for="ticket in group.tickets"
              :key="issueKey(ticket.repo, ticket.issue.number)"
              :ticket="ticket"
              :map="map"
              :changed="changedKeys.has(issueKey(ticket.repo, ticket.issue.number))"
              :hover-cards="hoverCards"
              @open="(t, m) => emit('openTicket', t, m)"
            />
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import { HoverCards } from '../canvas/hover'
import { issueKey, type MapTree, type Ticket } from '../domain/model'
import { groupTicketsByActionability } from '../domain/view-state'
import { useViewStore } from '../stores/view'
import TicketCard from './TicketCard.vue'

defineOptions({ name: 'TicketList' })

const props = defineProps<{ maps: MapTree[]; changedKeys: Set<string> }>()
const emit = defineEmits<{ openTicket: [ticket: Ticket, map: MapTree] }>()

const view = useViewStore()
const hoverCards = new HoverCards()

const keyOf = (map: MapTree): string => issueKey(map.repo, map.issue.number)
const groupKey = (map: MapTree, label: string): string => `group:${keyOf(map)}:${label}`
const groupsOf = (map: MapTree) => groupTicketsByActionability(map.tickets)

watch(
  () => props.maps,
  (maps) => {
    for (const map of maps) view.defaultMapCollapse(keyOf(map))
    hoverCards.clearIfDetached()
  },
  { immediate: true },
)

onBeforeUnmount(() => hoverCards.clear())
</script>
