<template>
  <div class="wf-toolbar">
    <q-btn
      flat
      dense
      round
      icon="mdi-compass-outline"
      class="wf-tb-btn wf-about-btn"
      aria-label="About Wayfinder Code Aquarium"
      aria-haspopup="dialog"
      @click="aboutOpen = true"
    >
      <q-tooltip>About Wayfinder Code Aquarium</q-tooltip>
    </q-btn>
    <AboutDialog v-model="aboutOpen" />

    <q-btn
      v-if="repos.length >= 2"
      flat
      dense
      no-caps
      icon="mdi-source-branch"
      :label="shownCount < repos.length ? `${shownCount}/${repos.length}` : undefined"
      class="wf-tb-btn"
      aria-label="Filter repos"
      aria-haspopup="menu"
    >
      <q-tooltip>
        Choose which repositories are shown ({{ shownCount }}/{{ repos.length }} shown)
      </q-tooltip>
      <q-menu>
        <q-list dense>
          <q-item
            v-for="config in repos"
            :key="config.repo"
            clickable
            @click="view.toggleRepo(config.repo)"
          >
            <q-item-section avatar>
              <q-icon v-if="config.shown" name="mdi-check" size="xs" />
            </q-item-section>
            <q-item-section>{{ config.repo }}</q-item-section>
          </q-item>
          <q-separator />
          <q-item v-close-popup clickable @click="view.showAllRepos()">
            <q-item-section avatar />
            <q-item-section>Show all</q-item-section>
          </q-item>
        </q-list>
      </q-menu>
    </q-btn>

    <q-select
      :model-value="view.selectedMapKey ?? ''"
      :options="mapOptions"
      :disable="mapChoices.length === 0"
      emit-value
      map-options
      dense
      outlined
      options-dense
      class="wf-map-picker"
      aria-label="Choose a Wayfinder map"
      @update:model-value="(key: string) => view.setSelectedMap(key || null)"
    >
      <q-tooltip>Show a single map, or all maps</q-tooltip>
    </q-select>

    <div
      v-for="{ type, tally } in visibleTallies"
      :key="type"
      class="wf-stat"
      :class="`wf-t-${type}`"
      :aria-label="`${type}: ${tally.open} open of ${tally.total} total`"
    >
      <span class="wf-swatch" />
      <span class="wf-stat-num">{{ tally.open }}/{{ tally.total }}</span>
      <span class="wf-stat-lbl">{{ type === 'map' ? 'maps' : type }}</span>
      <q-tooltip>
        {{ type === 'map' ? 'maps' : type }} tickets: {{ tally.open }} open of {{ tally.total }}
      </q-tooltip>
    </div>

    <q-space />

    <q-btn
      flat
      dense
      no-caps
      label="Completed maps"
      class="wf-tb-btn wf-filter-toggle"
      :class="{
        'is-active': view.completedMaps === 'show',
        'is-outlined': view.completedMaps === 'only',
      }"
      :aria-label="completedLabel"
      :aria-pressed="view.completedMaps === 'only' ? 'mixed' : String(view.showCompletedMaps)"
      @click="view.setCompletedMaps(nextCompleted)"
    >
      <q-tooltip>
        <div class="wf-tip-title">Completed maps (click to cycle)</div>
        <ul class="wf-tip-states">
          <li
            v-for="state in completedStates"
            :key="state.mode"
            :class="{ 'is-current': view.completedMaps === state.mode }"
          >
            <strong>{{ state.name }}</strong> — {{ state.text }}
          </li>
        </ul>
      </q-tooltip>
    </q-btn>

    <q-btn-group flat class="wf-tb-group">
      <q-btn
        flat
        dense
        :icon="aquarium ? 'mdi-skull-outline' : 'mdi-calendar-range'"
        class="wf-tb-btn"
        :class="{ 'is-active': view.deathEnabled }"
        :aria-label="deathLabel"
        :aria-pressed="String(view.deathEnabled)"
        @click="view.setDeath(!view.deathEnabled, view.deathRange)"
      >
        <q-tooltip>{{ deathLabel }}</q-tooltip>
      </q-btn>
      <q-btn
        flat
        dense
        icon="mdi-chevron-down"
        class="wf-tb-btn wf-tb-chevron"
        :aria-label="aquarium ? 'Set codefish death age' : 'Set time filter range'"
        aria-haspopup="dialog"
        @click="timeOpen = true"
      >
        <q-tooltip>{{
          aquarium
            ? 'Choose how old an issue must be before the codefish dies'
            : 'Choose the time range for the time filter'
        }}</q-tooltip>
      </q-btn>
    </q-btn-group>
    <TimeFilterDialog
      v-model="timeOpen"
      :range="view.deathRange"
      :aquarium="aquarium"
      @apply="(range) => view.setDeath(view.deathEnabled, range)"
    />

    <q-btn
      v-if="aquarium"
      flat
      dense
      label="#"
      class="wf-tb-btn wf-labels-toggle"
      :class="{ 'is-active': view.nodeLabels }"
      :aria-label="view.nodeLabels ? 'Hide issue numbers' : 'Show issue numbers'"
      :aria-pressed="String(view.nodeLabels)"
      @click="view.toggleNodeLabels()"
    >
      <q-tooltip>{{
        view.nodeLabels ? 'Hide issue numbers on fish' : 'Show issue numbers on fish'
      }}</q-tooltip>
    </q-btn>
    <q-btn
      v-else
      flat
      dense
      icon="mdi-waves"
      class="wf-tb-btn wf-anim-toggle"
      :class="{ 'is-active': view.animateSetting }"
      :aria-label="view.animateSetting ? 'Turn graph animation off' : 'Turn graph animation on'"
      :aria-pressed="String(view.animateSetting)"
      @click="view.toggleAnimate()"
    >
      <q-tooltip>{{
        view.animateSetting ? 'Turn graph animation off' : 'Turn graph animation on'
      }}</q-tooltip>
    </q-btn>

    <q-btn
      flat
      dense
      icon="mdi-magnify-minus-outline"
      class="wf-tb-btn"
      aria-label="Zoom out"
      @click="view.canvas?.zoomBy(1 / 1.15)"
    >
      <q-tooltip>Zoom out (-)</q-tooltip>
    </q-btn>
    <q-btn
      flat
      dense
      no-caps
      label="Fit"
      class="wf-tb-btn"
      aria-label="Fit graph to view"
      @click="view.canvas?.fit()"
    >
      <q-tooltip>Fit everything into view (F)</q-tooltip>
    </q-btn>
    <q-btn
      flat
      dense
      icon="mdi-magnify-plus-outline"
      class="wf-tb-btn"
      aria-label="Zoom in"
      @click="view.canvas?.zoomBy(1.15)"
    >
      <q-tooltip>Zoom in (+)</q-tooltip>
    </q-btn>
    <q-btn
      flat
      dense
      icon="mdi-orbit"
      class="wf-tb-btn"
      aria-label="Spread maps out again (resets moved map hubs)"
      @click="view.canvas?.respread()"
    >
      <q-tooltip>Spread maps out again (resets moved map hubs)</q-tooltip>
    </q-btn>

    <q-btn
      flat
      dense
      no-caps
      :icon="current.icon"
      :label="current.label"
      class="wf-tb-btn wf-mode-picker"
      aria-label="Choose view mode"
      aria-haspopup="menu"
    >
      <q-tooltip>Switch view: dependency graph, hybrid or code aquarium (M cycles)</q-tooltip>
      <q-menu>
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
            <q-item-section v-if="view.mode === option.mode" side>
              <q-icon name="mdi-check" size="xs" />
            </q-item-section>
          </q-item>
        </q-list>
      </q-menu>
    </q-btn>

    <q-btn-group flat class="wf-tb-group">
      <q-btn
        flat
        dense
        icon="mdi-refresh"
        class="wf-tb-btn wf-refresh-now"
        :class="{ 'is-syncing': store.syncing, 'is-stale': syncStale }"
        aria-label="Sync on-screen maps now"
        @click="store.sync(false)"
      >
        <q-tooltip>
          Sync on-screen maps now (R)<template v-if="syncText"><br />{{ syncText }}</template>
        </q-tooltip>
      </q-btn>
      <q-btn
        flat
        dense
        icon="mdi-chevron-down"
        class="wf-tb-btn wf-tb-chevron"
        aria-label="More sync options"
        aria-haspopup="menu"
      >
        <q-tooltip>More sync options, including a full sync of all repos (Shift+R)</q-tooltip>
        <q-menu>
          <q-list dense>
            <q-item v-close-popup clickable @click="store.sync(false)">
              <q-item-section avatar><q-icon name="mdi-refresh" size="xs" /></q-item-section>
              <q-item-section>Sync on-screen maps</q-item-section>
            </q-item>
            <q-item v-close-popup clickable @click="store.sync(true)">
              <q-item-section avatar><q-icon name="mdi-sync" size="xs" /></q-item-section>
              <q-item-section>Full sync (all repos)</q-item-section>
            </q-item>
          </q-list>
        </q-menu>
      </q-btn>
    </q-btn-group>

    <q-btn
      flat
      dense
      round
      icon="mdi-cog-outline"
      class="wf-tb-btn"
      aria-label="Settings"
      @click="view.settingsOpen = true"
    >
      <q-tooltip>Settings</q-tooltip>
    </q-btn>

    <q-btn
      flat
      dense
      round
      icon="mdi-keyboard-outline"
      class="wf-tb-btn"
      aria-label="Keyboard shortcuts"
      @click="view.shortcutsOpen = true"
    >
      <q-tooltip>Keyboard shortcuts (?)</q-tooltip>
    </q-btn>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSyncSummary } from '../composables/useSyncSummary'
import { buildModel, issueKey, mergeModels } from '../domain/model'
import type { CompletedMapsMode, ViewMode } from '../domain/view-state'
import { useViewStore } from '../stores/view'
import { useWayfinderStore } from '../stores/wayfinder'
import AboutDialog from './AboutDialog.vue'
import TimeFilterDialog from './TimeFilterDialog.vue'

defineOptions({ name: 'WayfinderToolbar' })

const store = useWayfinderStore()
const view = useViewStore()
const { text: syncText, stale: syncStale } = useSyncSummary()

const timeOpen = ref(false)
const aboutOpen = ref(false)
const aquarium = computed(() => view.mode === 'aquarium')

const modes: { mode: ViewMode; label: string; icon: string }[] = [
  { mode: 'graph', label: 'Dependency graph', icon: 'mdi-graph-outline' },
  { mode: 'hybrid', label: 'Hybrid', icon: 'mdi-view-split-vertical' },
  { mode: 'aquarium', label: 'Code Aquarium', icon: 'mdi-fish' },
]
const current = computed(() => modes.find((m) => m.mode === view.mode) ?? modes[0]!)

const shownNames = computed(() => view.shownRepos(store.configuredRepos))
const repos = computed(() =>
  store.configuredRepos.map((repo) => ({ repo, shown: shownNames.value.includes(repo) })),
)
const shownCount = computed(() => shownNames.value.length)

const model = computed(() => {
  void store.revision
  return mergeModels(
    shownNames.value.flatMap((repo) =>
      store.snapshots[repo] ? [buildModel(store.snapshots[repo])] : [],
    ),
  )
})

const visibleTallies = computed(() =>
  model.value.tallies.filter(
    // Spec/impl only appear once a repo has specs under its maps.
    ({ type, tally }) => !((type === 'spec' || type === 'impl') && tally.total === 0),
  ),
)

const mapChoices = computed(() => {
  const maps = model.value.maps
  const eligible =
    view.completedMaps === 'only'
      ? maps.filter((map) => map.issue.state === 'closed')
      : view.showCompletedMaps
        ? maps
        : maps.filter((map) => map.issue.state === 'open')
  const multipleRepos = new Set(maps.map((map) => map.repo)).size > 1
  return eligible.map((map) => ({
    value: issueKey(map.repo, map.issue.number),
    label: `${multipleRepos ? `${map.repo} · ` : ''}#${map.issue.number} ${map.issue.title}${
      map.issue.state === 'closed' ? ' (completed)' : ''
    }`,
  }))
})
const mapOptions = computed(() => [{ value: '', label: 'All maps' }, ...mapChoices.value])

/** Hide → show → only → hide. */
const nextCompleted = computed<CompletedMapsMode>(() =>
  view.completedMaps === 'hide' ? 'show' : view.completedMaps === 'show' ? 'only' : 'hide',
)
const completedStates: { mode: CompletedMapsMode; name: string; text: string }[] = [
  { mode: 'hide', name: 'Hidden', text: 'only open maps are shown' },
  { mode: 'show', name: 'Shown', text: 'completed maps appear alongside open ones' },
  { mode: 'only', name: 'Only', text: 'only completed maps are shown' },
]
const completedLabel = computed(() =>
  nextCompleted.value === 'show'
    ? 'Show completed maps'
    : nextCompleted.value === 'only'
      ? 'Show only completed maps'
      : 'Hide completed maps',
)

const deathLabel = computed(() => {
  const { amount, unit } = view.deathRange
  if (aquarium.value) {
    return view.deathEnabled
      ? 'Codefish death on: hide old issues (click to turn off)'
      : `Codefish death off: hide issues older than ${amount} ${unit}`
  }
  return view.deathEnabled
    ? 'Time filter on: old closed issues are faded (click to turn off)'
    : `Time filter off: fade issues closed more than ${amount} ${unit} ago`
})
</script>
