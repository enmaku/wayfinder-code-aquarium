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

      <div class="wf-about-scroll">
        <q-card-section class="q-pt-none wf-about-body">
          <p>
            Reads the <code>wayfinder:map</code> issues in your GitHub repositories and draws them
            as a living, force-directed graph. A <strong>map</strong> is a parent issue; its
            sub-issues are <strong>tickets</strong>, and GitHub's native "blocked by" relationships
            between them become the lines. A physics simulation lays the graph out: linked nodes
            attract, nodes repel each other, and a little gravity helps position the maps.
          </p>

          <h3>Reading the diagram</h3>
          <ul>
            <li>
              <strong>Map hubs</strong> are the large purple discs. The ring around a hub fills as
              its tickets are resolved. A completed map is dimmed.
            </li>
            <li>
              <strong>Ticket color</strong> is its type: grilling (green), research (blue),
              prototype (amber), task (red), spec (teal) and implementation (pink). Labels show the issue
              number.
            </li>
            <li>
              <strong>Glowing nodes</strong> are open. A <strong>frontier</strong> node, one that is
              open with every blocker resolved so it can be taken right now, glows the brightest,
              with a bold label and a colored outline. An open node that is not frontier glows more
              softly.
            </li>
            <li>
              <strong>Blocked nodes</strong> carry a dashed ring: at least one blocker is still
              open, or its blockers could not be verified (the app fails closed and never treats an
              unknown as "no blockers").
            </li>
            <li>
              <strong>Completed nodes shrink</strong> and dim, keeping only a faint halo in their
              color. They stay on the graph so you can see what each map got done.
            </li>
            <li>
              <strong>Dashed lines</strong> mean the blocker at that end is still open.
              <strong>Solid lines</strong> mean it is satisfied. <strong>Green lines</strong> lead
              to a frontier ticket: the dependency just cleared. Thin gray lines tie root tickets to
              their map hub.
            </li>
            <li>
              <strong>Pale silver nodes</strong> are past the time filter (the codefish "death" age
              in the aquarium). When a map node's completed time is older than the filter, it and its tickets are hidden.
            </li>
            <li>
              New tickets grow in when a sync finds them, changed ones pulse, and a map that has
              just been completed celebrates before it settles.
            </li>
          </ul>

          <h3>Views</h3>
          <ul>
            <li><strong>Dependency graph</strong>: the graph alone, filling the window.</li>
            <li>
              <strong>Hybrid</strong>: the graph beside a list of each map's tickets grouped as
              Takeable, Claimed, Blocked, Specs and Resolved. Click a card for the details.
            </li>
            <li>
              <strong>Code Aquarium</strong>: the same data as a living tank. Maps drift on a slow
              current and swim now and then; click empty water to feed them.
            </li>
          </ul>

          <h3>Using it</h3>
          <p>
            Hover a node for a summary and click for details: the rendered description, blockers,
            comments and a button that copies the <code>/wayfinder</code> command for that ticket.
            Right-click for copy, open and unpin. Drag a ticket to pin it, drag the background to
            pan, scroll to zoom, and press <strong>Fit</strong> to bring everything back into view.
            Press <kbd>?</kbd> for keyboard shortcuts.
          </p>
          <p class="text-grey-5">
            Everything runs in your browser. Your GitHub token stays in this browser's local storage
            and is only ever sent to api.github.com; the last sync is cached so the app opens
            offline.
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
      </div>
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
