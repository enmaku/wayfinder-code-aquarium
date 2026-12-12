<template>
  <q-dialog v-model="open">
    <q-card class="wf-modal wf-dialog-card wf-shortcuts">
      <q-card-section class="wf-modal-head">
        <div class="wf-modal-title">Keyboard shortcuts</div>
      </q-card-section>
      <q-card-section class="wf-modal-body">
        <table class="wf-shortcuts-table">
          <tbody>
            <tr v-for="row in rows" :key="row.display">
              <td>
                <kbd>{{ row.display }}</kbd>
              </td>
              <td>{{ row.description }}</td>
            </tr>
          </tbody>
        </table>
        <div class="wf-shortcuts-note">
          Shortcuts are ignored while typing in a field or with a dialog open.
        </div>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn v-close-popup flat no-caps label="Close" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { FIXED_SHORTCUTS, SHORTCUTS } from '../domain/shortcuts'

defineOptions({ name: 'ShortcutsDialog' })

const open = defineModel<boolean>({ required: true })
const rows = [...SHORTCUTS, ...FIXED_SHORTCUTS]
</script>
