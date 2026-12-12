<template>
  <div class="ng-duration" @focusout="normalise">
    <div v-if="label" class="ng-label q-mb-xs">{{ label }}</div>
    <div class="row q-col-gutter-sm">
      <div class="col-6">
        <q-input
          ref="hoursInput"
          :model-value="hours"
          outlined
          dense
          type="number"
          min="0"
          inputmode="decimal"
          label="Hours"
          :autofocus="autofocus"
          :hint="hint"
          :aria-label="label ? `${label}, hours` : 'Hours'"
          @update:model-value="(value) => edit('hours', value)"
        />
      </div>
      <div class="col-6">
        <q-input
          :model-value="minutes"
          outlined
          dense
          type="number"
          min="0"
          inputmode="numeric"
          label="Minutes"
          :aria-label="label ? `${label}, minutes` : 'Minutes'"
          @update:model-value="(value) => edit('minutes', value)"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue'

/**
 * A length of time, typed as hours and minutes, held as whole minutes.
 *
 * Ninety in the minutes field is a perfectly good way to say an hour and a
 * half, so nothing is refused or rewritten mid-keystroke. The two fields are
 * tidied to "1 and 30" once focus leaves them.
 */
const props = defineProps({
  /** Whole minutes, or null when nothing has been typed. */
  modelValue: { type: Number, default: null },
  label: { type: String, default: '' },
  hint: { type: String, default: undefined },
  autofocus: { type: Boolean, default: false },
})

const emit = defineEmits(['update:modelValue'])

const hoursInput = ref(null)
const hours = ref(null)
const minutes = ref(null)

/** The fields as whole minutes; null only when both are empty. */
function typed() {
  if (isBlank(hours.value) && isBlank(minutes.value)) return null
  const total = (Number(hours.value) || 0) * 60 + (Number(minutes.value) || 0)
  return Math.max(0, Math.round(total))
}

function isBlank(value) {
  return value === null || value === undefined || value === ''
}

function show(total) {
  hours.value = total === null ? null : Math.floor(total / 60)
  minutes.value = total === null ? null : total % 60
}

function edit(field, value) {
  if (field === 'hours') hours.value = value
  else minutes.value = value
  emit('update:modelValue', typed())
}

function normalise(event) {
  // Moving from hours to minutes is still the same thought.
  if (event.currentTarget.contains(event.relatedTarget)) return
  show(typed())
}

// Only an outside change rewrites the fields; the echo of a keystroke must not.
watch(
  () => props.modelValue,
  (value) => {
    if (value !== typed()) show(value)
  },
  { immediate: true },
)

defineExpose({ focus: () => hoursInput.value?.focus() })
</script>

<style lang="scss">
// Two narrow fields side by side: the steppers would cover what is typed.
.ng-duration input {
  appearance: textfield;

  &::-webkit-inner-spin-button,
  &::-webkit-outer-spin-button {
    appearance: none;
    margin: 0;
  }
}
</style>
