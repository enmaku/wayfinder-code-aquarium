<template>
  <q-dialog v-model="open" @before-hide="commitPending">
    <q-card class="wf-settings-card">
      <q-card-section class="row items-center q-pb-none">
        <div class="text-h6">Settings</div>
        <q-space />
        <q-btn v-close-popup icon="mdi-close" flat round dense aria-label="Close settings" />
      </q-card-section>

      <q-card-section class="q-gutter-md">
        <q-input
          v-model="pollText"
          dense
          outlined
          type="number"
          label="Visible sync interval (minutes)"
          :min="POLL_INTERVAL_RANGE.min"
          :max="POLL_INTERVAL_RANGE.max"
          step="0.5"
          hint="How often the maps and tickets on screen re-sync. Cheap: it only reads what changed since the last full sync."
          @update:model-value="changed"
          @blur="normalizeIntervals"
        />
        <q-input
          v-model="fullText"
          dense
          outlined
          type="number"
          label="Full sync interval (minutes)"
          :min="FULL_SYNC_INTERVAL_RANGE.min"
          :max="FULL_SYNC_INTERVAL_RANGE.max"
          hint="How often all repos are re-read, including hidden maps and repos. The refresh button syncs the on-screen maps; use its menu for a full sync."
          @update:model-value="changed"
          @blur="normalizeIntervals"
        />
        <q-input
          v-model="draft.copyTemplate"
          dense
          outlined
          label="Copy template"
          hint="What copying a ticket puts on the clipboard. {url} is replaced with the issue URL."
          @update:model-value="changed"
        />
      </q-card-section>

      <q-card-section>
        <div class="text-subtitle2 q-mb-xs">Repositories</div>
        <div class="text-caption text-grey-5 q-mb-sm">
          Github's API severely limits unauthenticated requests, even to public repositories,
          and denies access to private repositories outright.
          You must therefore provide a fine-grained personal access token with read-only
          Issues permission for each tracked repository. <br /><br />
          Create them at github.com → Settings → Developer settings → Fine-grained tokens.
          Such tokens have limited access and should not present a meaningful security risk,
          are only stored in this browser's local storage, and only ever sent to GitHub.
        </div>
        <div v-if="draft.repos.length === 0" class="text-grey-6 q-mb-sm">
          No repositories configured yet.
        </div>
        <div v-for="(config, index) in draft.repos" :key="index" class="wf-repo-row q-mb-md">
          <q-input
            v-model="config.repo"
            dense
            outlined
            label="Repository (owner/name)"
            placeholder="owner/name"
            autocomplete="off"
            @update:model-value="rowChanged(index)"
          />
          <q-input
            v-model="config.token"
            dense
            outlined
            label="GitHub token"
            placeholder="github_pat_…"
            autocomplete="off"
            :type="revealed.has(index) ? 'text' : 'password'"
            @update:model-value="rowChanged(index)"
          >
            <template #append>
              <q-icon
                :name="revealed.has(index) ? 'mdi-eye-off' : 'mdi-eye'"
                class="cursor-pointer"
                :aria-label="revealed.has(index) ? 'Hide token' : 'Show token'"
                @click="toggleReveal(index)"
              />
            </template>
          </q-input>
          <div class="row q-gutter-sm">
            <q-btn
              dense
              no-caps
              unelevated
              :color="
                results[index]?.ok === true
                  ? 'positive'
                  : results[index]?.ok === false
                    ? 'negative'
                    : 'primary'
              "
              :icon="
                results[index]?.ok === true
                  ? 'mdi-check'
                  : results[index]?.ok === false
                    ? 'mdi-close'
                    : undefined
              "
              label="Test connection"
              :loading="testing === index"
              @click="testRepo(index)"
            >
              <q-tooltip v-if="results[index]">{{ results[index]?.message }}</q-tooltip>
            </q-btn>
            <q-btn
              dense
              unelevated
              color="negative"
              icon="mdi-delete"
              aria-label="Remove repository"
              @click="removeRepo(index)"
            >
              <q-tooltip>Remove this repository</q-tooltip>
            </q-btn>
          </div>
        </div>
        <q-btn dense no-caps outline icon="mdi-plus" label="Add repository" @click="addRepo" />
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import {
  DEFAULT_SETTINGS,
  FULL_SYNC_INTERVAL_RANGE,
  POLL_INTERVAL_RANGE,
  clampedNumber,
  type WayfinderSettings,
} from '../domain/config'
import { useWayfinderStore } from '../stores/wayfinder'

defineOptions({ name: 'SettingsDialog' })

const open = defineModel<boolean>({ default: false })
const store = useWayfinderStore()

const draft = reactive<WayfinderSettings>(clone(store.settings))
const pollText = ref(String(draft.pollIntervalMinutes))
const fullText = ref(String(draft.fullSyncIntervalMinutes))
const revealed = ref(new Set<number>())
const testing = ref<number | null>(null)
/** Last Test connection outcome per repo row; cleared when the row is edited. */
const results = ref<Record<number, { ok: boolean; message: string }>>({})

function clone(settings: WayfinderSettings): WayfinderSettings {
  return { ...settings, repos: settings.repos.map((config) => ({ ...config })) }
}

watch(open, (isOpen) => {
  if (!isOpen) return
  Object.assign(draft, clone(store.settings))
  pollText.value = String(draft.pollIntervalMinutes)
  fullText.value = String(draft.fullSyncIntervalMinutes)
  revealed.value = new Set()
  results.value = {}
})

/** Persist the draft; intervals are clamped, and a half-typed number keeps its last good value. */
function changed(): void {
  const poll = clampedNumber(pollText.value, Number.NaN, POLL_INTERVAL_RANGE)
  const full = clampedNumber(fullText.value, Number.NaN, FULL_SYNC_INTERVAL_RANGE)
  if (Number.isFinite(poll)) draft.pollIntervalMinutes = poll
  if (Number.isFinite(full)) draft.fullSyncIntervalMinutes = full
  store.saveSettings({
    ...clone(draft),
    repos: draft.repos.map((config) => ({
      repo: config.repo.trim(),
      token: config.token.trim(),
    })),
    copyTemplate: draft.copyTemplate || DEFAULT_SETTINGS.copyTemplate,
  })
}

function normalizeIntervals(): void {
  pollText.value = String(draft.pollIntervalMinutes)
  fullText.value = String(draft.fullSyncIntervalMinutes)
}

function commitPending(): void {
  normalizeIntervals()
}

function addRepo(): void {
  draft.repos.push({ repo: '', token: '' })
  changed()
}

function rowChanged(index: number): void {
  delete results.value[index]
  changed()
}

function removeRepo(index: number): void {
  draft.repos.splice(index, 1)
  revealed.value = new Set()
  results.value = {}
  changed()
}

function toggleReveal(index: number): void {
  const next = new Set(revealed.value)
  if (!next.delete(index)) next.add(index)
  revealed.value = next
}

async function testRepo(index: number): Promise<void> {
  const config = draft.repos[index]
  if (!config) return
  testing.value = index
  delete results.value[index]
  try {
    const fullName = await store.testConnection({
      repo: config.repo.trim(),
      token: config.token.trim(),
    })
    results.value[index] = { ok: true, message: `Connected: ${fullName} — issues readable` }
  } catch (e) {
    results.value[index] = { ok: false, message: e instanceof Error ? e.message : String(e) }
  } finally {
    testing.value = null
  }
}
</script>
