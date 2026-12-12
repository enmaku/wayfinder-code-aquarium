<template>
  <q-dialog v-model="open">
    <q-card class="wf-dialog-card">
      <q-btn
        v-close-popup
        icon="mdi-close"
        flat
        round
        dense
        class="wf-dialog-close"
        aria-label="Close"
      />
      <q-card-section class="text-h6">{{ title }}</q-card-section>
      <q-card-section class="q-pt-none text-grey-5">
        {{
          aquarium
            ? 'Issues closed longer ago than this range leave the aquarium.'
            : 'Issues closed longer ago than this are faded, and maps with nothing newer are hidden.'
        }}
      </q-card-section>
      <q-card-section class="q-pt-none row items-center no-wrap q-gutter-sm">
        <q-btn flat dense round icon="mdi-minus" aria-label="Decrease" @click="set(amount - 1)" />
        <q-input
          :model-value="amount"
          type="number"
          min="1"
          dense
          outlined
          class="wf-death-amount"
          input-class="text-center"
          @update:model-value="(v) => set(Number(v))"
        />
        <q-btn flat dense round icon="mdi-plus" aria-label="Increase" @click="set(amount + 1)" />
        <q-select
          v-model="unit"
          :options="units"
          dense
          outlined
          options-dense
          aria-label="Unit"
          class="wf-death-unit"
        />
      </q-card-section>
      <q-card-actions align="right">
        <q-btn color="primary" no-caps label="Apply" @click="apply" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DeathRange, DeathUnit } from '../domain/view-state'

defineOptions({ name: 'TimeFilterDialog' })

const props = defineProps<{ modelValue: boolean; range: DeathRange; aquarium: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; apply: [range: DeathRange] }>()

const units: DeathUnit[] = ['days', 'weeks', 'months', 'years']
const amount = ref(props.range.amount)
const unit = ref<DeathUnit>(props.range.unit)

const open = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})
const title = computed(() => (props.aquarium ? 'Codefish death' : 'Time filter'))

// Start from the current range each time the dialog opens.
watch(
  () => props.modelValue,
  (isOpen) => {
    if (!isOpen) return
    amount.value = props.range.amount
    unit.value = props.range.unit
  },
)

function set(n: number): void {
  amount.value = Math.max(1, Math.floor(Number.isFinite(n) ? n : 1))
}

function apply(): void {
  emit('apply', { amount: amount.value, unit: unit.value })
  open.value = false
}
</script>
