<template>
  <q-dialog v-model="open">
    <q-card v-if="target" class="wf-modal wf-dialog-card" :class="typeClass">
      <q-btn
        v-close-popup
        icon="mdi-close"
        flat
        round
        dense
        class="wf-dialog-close"
        aria-label="Close"
      />
      <q-card-section class="wf-modal-head">
        <div class="wf-row1">
          <span class="wf-num">#{{ target.issue.number }}</span>
          <template v-if="ticket">
            <span class="wf-type">{{ ticket.type }}</span>
            <span class="wf-mode" :class="`wf-mode-${ticket.mode.toLowerCase()}`">
              {{ ticket.mode }}
            </span>
          </template>
          <span v-else class="wf-type">map</span>
          <span class="wf-modal-state">{{ stateText }}</span>
        </div>
        <div class="wf-modal-title">{{ target.issue.title }}</div>

        <div class="wf-modal-actions">
          <q-btn
            outline
            no-caps
            class="wf-copy-btn"
            icon="mdi-content-copy"
            :label="`Copy ${commandName(ticket?.type ?? null)} command`"
            @click="claim.guardedCopy(ticket, target.issue)"
          />
          <q-btn
            outline
            no-caps
            icon-right="mdi-open-in-new"
            label="Open on GitHub"
            @click="claim.guardedOpen(ticket, target.issue)"
          />
        </div>

        <div v-if="!ticket && map" class="wf-progress wf-modal-progress">
          <span>{{ map.resolved }} / {{ map.total }} tickets resolved</span>
          <q-linear-progress
            :value="progress"
            color="primary"
            track-color="grey-9"
            class="q-mt-xs"
          />
        </div>

        <div v-if="ticket && ticket.blockers.length > 0" class="wf-hc-kv">
          <span>Blocked by: </span>
          <a
            v-for="blocker in ticket.blockers"
            :key="`${blocker.repo ?? ''}#${blocker.number}`"
            class="wf-blocker-link"
            :href="`https://github.com/${blocker.repo ?? ticket.repo}/issues/${blocker.number}`"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ blockerLabel(blocker)
            }}{{ ticket.openBlockers.includes(blocker) ? ' (open)' : ' ✓' }}
          </a>
        </div>
        <div class="wf-hc-kv">
          Assignee: {{ target.issue.assignees.join(', ') || '—' }} · Updated
          {{ new Date(target.issue.updated_at).toLocaleString() }}
        </div>
      </q-card-section>

      <q-card-section class="wf-modal-body">
        <div class="wf-modal-desc">
          <MarkdownBody :source="descriptionOf(target.issue.body) || '*No description.*'" />
        </div>

        <div class="wf-modal-comments">
          <div class="wf-comments-h">Comments</div>
          <div v-if="commentsState === 'loading'" class="wf-hc-kv">Loading comments…</div>
          <div v-else-if="commentsState === 'error'" class="wf-hc-kv">
            Could not load comments: {{ commentsError }}
          </div>
          <div v-else-if="comments.length === 0" class="wf-hc-kv">No comments.</div>
          <div v-for="(c, i) in comments" :key="i" class="wf-comment">
            <div class="wf-comment-meta">
              {{ c.author }} · {{ new Date(c.createdAt).toLocaleString() }}
            </div>
            <MarkdownBody :source="c.body" />
          </div>
        </div>
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useClaimGuard } from '../composables/useClaimGuard'
import {
  blockerLabel,
  commandName,
  descriptionOf,
  type MapTree,
  type Ticket,
} from '../domain/model'
import type { IssueComment } from '../domain/github'
import { useWayfinderStore } from '../stores/wayfinder'
import MarkdownBody from './MarkdownBody.vue'

defineOptions({ name: 'TicketDialog' })

const props = defineProps<{ modelValue: boolean; ticket: Ticket | null; map: MapTree | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const store = useWayfinderStore()
const claim = useClaimGuard()

const open = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})

/** The ticket, or else the map itself. */
const target = computed(() => {
  if (props.ticket) return { issue: props.ticket.issue, repo: props.ticket.repo }
  if (props.map) return { issue: props.map.issue, repo: props.map.repo }
  return null
})

const progress = computed(() =>
  props.map && props.map.total ? props.map.resolved / props.map.total : 0,
)

/** Sets --tc (the type colour) for the card's border and the type tag's tint; maps are purple. */
const typeClass = computed(() => (props.ticket ? `wf-t-${props.ticket.type}` : 'wf-t-map'))

const stateText = computed(() => {
  const issue = target.value?.issue
  if (!issue) return ''
  if (issue.state === 'closed') return '✓ resolved'
  if (props.ticket?.frontier) return '● frontier — takeable now'
  if (props.ticket && props.ticket.openBlockers.length > 0) return '🔒 blocked'
  if (issue.assignees.length > 0) return '● claimed'
  return '● open'
})

const comments = ref<IssueComment[]>([])
const commentsState = ref<'loading' | 'done' | 'error'>('loading')
const commentsError = ref('')
let loadId = 0

watch(
  () => [props.modelValue, target.value?.repo, target.value?.issue.number] as const,
  ([isOpen, repo, number]) => {
    if (!isOpen || !repo || number === undefined) return
    const id = ++loadId
    comments.value = []
    commentsState.value = 'loading'
    store.fetchComments(repo, number).then(
      (result) => {
        if (id !== loadId) return
        comments.value = result
        commentsState.value = 'done'
      },
      (e: unknown) => {
        if (id !== loadId) return
        commentsError.value = e instanceof Error ? e.message : String(e)
        commentsState.value = 'error'
      },
    )
  },
  { immediate: true },
)
</script>
