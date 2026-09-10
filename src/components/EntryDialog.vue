<template>
  <q-dialog v-model="open" @hide="reset">
    <q-card flat class="ng-card ng-entry-dialog">
      <q-card-section>
        <div class="ng-title ng-entry-dialog__title">
          {{ entry ? 'Edit entry' : 'Add entry' }}
        </div>
        <div class="ng-faint ng-entry-dialog__sub">{{ practice.name }}</div>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <q-btn-toggle
          v-model="form.inputMode"
          :options="modeOptions"
          no-caps
          unelevated
          dense
          spread
          toggle-color="primary"
          class="ng-quickadd__modes q-mb-md"
          :disable="Boolean(entry)"
        />

        <div class="row q-col-gutter-sm">
          <div class="col-12 col-sm-6">
            <q-input
              v-model.number="form.inputValue"
              outlined
              dense
              type="number"
              inputmode="decimal"
              :label="amountLabel"
              :hint="amountHint"
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-input v-model="form.practiceDate" outlined dense type="date" label="Practice day" />
          </div>
        </div>

        <div class="row q-col-gutter-sm q-mt-xs">
          <div class="col-12 col-sm-6">
            <q-input
              v-model.number="form.durationMinutes"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Minutes (optional)"
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-input v-model="form.sessionLabel" outlined dense label="Session (optional)" />
          </div>
        </div>

        <q-input
          v-model="form.note"
          outlined
          dense
          type="textarea"
          autogrow
          label="Note"
          class="q-mt-sm"
        />

        <q-toggle
          v-model="form.isCorrection"
          dense
          label="Record as a correction (subtracts)"
          class="q-mt-sm ng-quickadd__correction"
          :disable="form.inputMode === 'meter'"
        />

        <p v-if="form.inputMode === 'meter'" class="ng-quickadd__baseline ng-muted">
          Counter readings are stored as read; the count is the difference from the previous
          reading. Changing this one re-derives every reading after it.
        </p>
      </q-card-section>

      <q-card-actions align="right" class="q-px-md q-pb-md">
        <q-btn flat no-caps label="Cancel" @click="open = false" />
        <q-btn
          unelevated
          color="primary"
          no-caps
          label="Save"
          :disable="!valid"
          :loading="saving"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import { countFromMalas, formatMalas } from '../domain/counting.js'
import { formatCount } from '../domain/formatting.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  practice: { type: Object, required: true },
  entry: { type: Object, default: null },
})

const emit = defineEmits(['update:modelValue', 'saved'])

const practiceStore = usePracticeStore()
const settingsStore = useSettingsStore()
const syncStore = useSyncStore()

const saving = ref(false)

const open = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})

const modeOptions = [
  { label: 'Count', value: 'count' },
  { label: 'Malas', value: 'malas' },
  { label: 'Counter', value: 'meter' },
]

const blank = () => ({
  inputMode: 'count',
  inputValue: null,
  practiceDate: settingsStore.today,
  durationMinutes: null,
  sessionLabel: '',
  note: '',
  isCorrection: false,
})

const form = ref(blank())

watch(
  () => [props.modelValue, props.entry],
  () => {
    if (!props.modelValue) return
    form.value = props.entry
      ? {
          inputMode: props.entry.inputMode,
          inputValue:
            props.entry.inputMode === 'meter'
              ? props.entry.meterReading
              : props.entry.inputMode === 'malas'
                ? props.entry.inputValue
                : Math.abs(props.entry.count),
          practiceDate: props.entry.practiceDate,
          durationMinutes: props.entry.durationMinutes,
          sessionLabel: props.entry.sessionLabel || '',
          note: props.entry.note || '',
          isCorrection: props.entry.kind === 'correction' || props.entry.count < 0,
        }
      : blank()
  },
  { immediate: true },
)

const malaSize = computed(() => props.practice.malaSize || settingsStore.values.defaultMalaSize)

const amountLabel = computed(() => {
  if (form.value.inputMode === 'malas') return 'Malas'
  if (form.value.inputMode === 'meter') return 'Counter reading'
  return props.practice.unit || 'Count'
})

const amountHint = computed(() => {
  const value = Number(form.value.inputValue)
  if (!Number.isFinite(value) || value === 0) return ' '
  if (form.value.inputMode === 'malas') return formatCount(countFromMalas(value, malaSize.value))
  if (form.value.inputMode === 'meter') return ' '
  return formatMalas(value, malaSize.value, { long: true })
})

const valid = computed(() => {
  const value = Number(form.value.inputValue)
  return (
    Number.isFinite(value) &&
    form.value.practiceDate &&
    (form.value.inputMode === 'meter' || value !== 0)
  )
})

function resolvedCount() {
  const value = Number(form.value.inputValue)
  const magnitude =
    form.value.inputMode === 'malas' ? countFromMalas(value, malaSize.value) : Math.round(value)
  return form.value.isCorrection ? -Math.abs(magnitude) : magnitude
}

async function save() {
  if (!valid.value) return
  saving.value = true
  try {
    const isMeter = form.value.inputMode === 'meter'
    const payload = {
      practiceDate: form.value.practiceDate,
      inputMode: form.value.inputMode,
      inputValue: Number(form.value.inputValue),
      meterReading: isMeter ? Number(form.value.inputValue) : null,
      durationMinutes: form.value.durationMinutes || null,
      sessionLabel: form.value.sessionLabel || null,
      note: form.value.note,
      kind: form.value.isCorrection ? 'correction' : 'accumulation',
    }
    // A meter entry's count is derived by the chain reconciliation, never set here.
    if (!isMeter) payload.count = resolvedCount()

    if (props.entry) {
      await practiceStore.updateEntry(props.entry.id, payload)
    } else {
      await practiceStore.logEntry({ practiceId: props.practice.id, ...payload })
    }

    syncStore.requestSync('write')
    emit('saved')
    open.value = false
  } finally {
    saving.value = false
  }
}

function reset() {
  form.value = blank()
}
</script>

<style lang="scss">
.ng-entry-dialog {
  min-width: 420px;
  max-width: 92vw;
}

.ng-entry-dialog__title {
  font-size: 1.1rem;
}
.ng-entry-dialog__sub {
  font-size: 0.82rem;
  margin-top: 2px;
}

@media (max-width: 599px) {
  .ng-entry-dialog {
    min-width: 0;
    width: 92vw;
  }
}
</style>
