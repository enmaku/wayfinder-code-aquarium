<template>
  <div
    ref="cardEl"
    class="wf-ticket wf-ticket-row"
    :class="[
      `wf-t-${ticket.type}`,
      {
        'wf-closed': closed,
        'wf-blocked': blocked,
        'wf-frontier': ticket.frontier,
        'wf-changed': changed,
      },
    ]"
    :data-issue="ticket.issue.number"
  >
    <span v-if="ticket.frontier" class="wf-frontier-flag">FRONTIER</span>
    <div
      class="wf-card-main"
      tabindex="0"
      role="button"
      @click="emit('open', ticket, map)"
      @keydown.enter.prevent="emit('open', ticket, map)"
      @keydown.space.prevent="emit('open', ticket, map)"
    >
      <div class="wf-row1">
        <span class="wf-num">#{{ ticket.issue.number }}</span>
        <span class="wf-type">{{ ticket.type }}</span>
        <span class="wf-mode" :class="`wf-mode-${ticket.mode.toLowerCase()}`">
          {{ ticket.mode }}
        </span>
      </div>
      <div class="wf-ticket-title">{{ ticket.issue.title }}</div>
    </div>
    <div class="wf-card-foot">
      <div class="wf-meta" @click="emit('open', ticket, map)">{{ metaText }}</div>
      <div class="wf-actions">
        <button
          type="button"
          class="wf-iconbtn"
          :aria-label="`Copy ${commandName(ticket.type)} command`"
          @click.stop="claim.guardedCopy(ticket, ticket.issue)"
        >
          <q-icon name="mdi-content-copy" />
        </button>
        <a
          class="wf-iconbtn"
          :href="ticket.issue.html_url"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open on GitHub"
          @click.stop="onOpenLink"
        >
          <q-icon name="mdi-open-in-new" />
        </a>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { HoverCards } from '../canvas/hover'
import { useClaimGuard } from '../composables/useClaimGuard'
import { commandName, type MapTree, type Ticket } from '../domain/model'
import { ticketMetaText } from '../domain/ticket-meta'

defineOptions({ name: 'TicketCard' })

const props = defineProps<{
  ticket: Ticket
  map: MapTree
  changed?: boolean
  hoverCards?: HoverCards
}>()
const emit = defineEmits<{ open: [ticket: Ticket, map: MapTree] }>()

const claim = useClaimGuard()
const cardEl = ref<HTMLElement | null>(null)

const closed = computed(() => props.ticket.issue.state === 'closed')
const blocked = computed(() => !closed.value && props.ticket.openBlockers.length > 0)
const metaText = computed(() => ticketMetaText(props.ticket, props.map))

/** Frontier tickets get the live claim check; others use the anchor's default navigation. */
function onOpenLink(event: MouseEvent): void {
  if (!props.ticket.frontier) return
  event.preventDefault()
  void claim.guardedOpen(props.ticket, props.ticket.issue)
}

onMounted(() => {
  // Hover cards are desktop-only; read the props when the card opens so they stay current.
  if (!props.hoverCards || !cardEl.value) return
  if (!window.matchMedia?.('(hover: hover)').matches) return
  props.hoverCards.attachLive(cardEl.value, () => ({ ticket: props.ticket, map: props.map }))
})
</script>
