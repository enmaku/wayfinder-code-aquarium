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
        <img :src="fishMark" alt="" class="wf-about-mark wf-about-mark-lg" />
        <div>
          <div class="text-h6">Wayfinder Aquarium</div>
          <div class="text-caption text-grey-5 wf-about-byline">
            by
            <a href="https://focusdisorder.com" target="_blank" rel="noopener noreferrer"
              >David Perry</a
            >
          </div>
        </div>
      </q-card-section>

      <div class="wf-about-scroll">
        <q-card-section class="q-pt-none wf-about-body">
          <p>
            <strong>
              A visualizer and work tool for
              <a
                href="https://github.com/mattpocock/skills"
                target="_blank"
                rel="noopener noreferrer"
                >mattpocock/skills</a
              >
              /wayfinder workflows.
            </strong>
          </p>

          <p>
            Reads the
            <code>wayfinder:map</code>
            issues in your GitHub repositories and draws them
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
              prototype (amber), task (red), spec (teal) and implementation (pink). Labels show the
              issue number.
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
              <strong>Completed nodes shrink</strong> and dim (in the Aquarium they keep a faint
              halo in their color). They stay on the graph so you can see what each map got done.
            </li>
            <li>
              <strong>The Aquarium has its own glow rules when only completed maps are
              shown.</strong> Set the completed-maps toggle to "Only" and completed nodes are drawn
              at full size, glowing like open ones, with no shrinking or dimming, for maximum
              visual enjoyment. The other views keep the normal rules.
            </li>
            <li>
              <strong>Dashed lines</strong> mean the blocker at that end is still open.
              <strong>Solid lines</strong> mean it is satisfied. <strong>Green lines</strong> lead
              to a frontier ticket: the dependency just cleared. Thin gray lines tie root tickets to
              their map hub.
            </li>
            <li>
              <strong>Pale silver nodes</strong> are past the time filter (the codefish "death" age
              in the aquarium). When a map node's completed time is older than the filter, it and
              its tickets are hidden.
            </li>
            <li>
              New tickets grow in when a sync finds them, changed tickets pulse, and a map that has
              just been completed plays a satisfying celebration animation before it settles.
            </li>
          </ul>

          <h3>Views</h3>
          <ul>
            <li>
              <strong>Work</strong>: the graph beside a list of each map's tickets grouped as
              Takeable, Claimed, Blocked, Specs and Resolved. Click a card for the details, click the
              external link button to view it on github or click the provided copy button to get the
              <code>/wayfinder</code> command for that ticket.
            </li>
            <li>
              <strong>Aquarium</strong>: the same data, but displayed as a living tank. Maps drift
              on a slow current and swim around. Click empty water to feed them.
            </li>
            <li>
              <strong>Recommended way to watch the aquarium:</strong> show only completed maps and turn
              on a death age filter so old completed work drops out. New codefish will appear as maps
              are completed, and they will swim around until they are filtered out by age. Feed your codefish
              occasionally and enjoy the results of a job well done.
            </li>
          </ul>

          <h3>Using it</h3>
          <p>
            Hover a node for a summary and click for details: the rendered description, blockers,
            comments and a button that copies the <code>/wayfinder</code> command for that ticket.
            Right-click for copy and open. Drag a node to nudge it, drag the background to
            pan, scroll to zoom, and press <strong>Fit</strong> to bring everything back into view.
            Press <kbd>?</kbd> to open this dialog.
          </p>

          <h3>Keyboard shortcuts</h3>
          <div class="wf-shortcuts">
            <table class="wf-shortcuts-table">
              <tbody>
                <tr v-for="shortcut in shortcuts" :key="shortcut.display">
                  <td>
                    <kbd>{{ shortcut.display }}</kbd>
                  </td>
                  <td>{{ shortcut.description }}</td>
                </tr>
              </tbody>
            </table>
            <div class="wf-shortcuts-note">
              Shortcuts are ignored while typing in a field or with a dialog open.
            </div>
          </div>

          <h3>Under the hood</h3>
          <ul>
            <li>
              A single-page <strong>TypeScript</strong> app (Vue 3, Quasar, d3-force). The graph is
              hand-written SVG and DOM, with no charting library.
            </li>
            <li>
              <strong>Runs entirely locally in your browser.</strong> There is no backend, no
              account and no telemetry. The site is static files on GitHub Pages, and an installed
              copy keeps working offline from its cached shell.
            </li>
            <li>
              <strong>The only data requests go to api.github.com</strong>, made directly from your
              browser with your token. Nothing is proxied or relayed.
            </li>
            <li>
              <strong>Nothing is stored anywhere but this browser:</strong> settings and your token
              (plain text, in localStorage), view preferences (localStorage), and the last sync of
              your issues (IndexedDB). Clearing site data removes all of it.
            </li>
          </ul>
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
import fishMark from '../assets/fish-mark.svg'
import { FIXED_SHORTCUTS, SHORTCUTS } from '../domain/shortcuts'
defineOptions({ name: 'AboutDialog' })

const open = defineModel<boolean>({ default: false })
const shortcuts = [...SHORTCUTS, ...FIXED_SHORTCUTS]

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
