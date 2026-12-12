<template>
  <div class="ng-quickadd">
    <div class="row items-center justify-between q-mb-sm">
      <div class="ng-label">Log a session</div>
      <q-btn
        flat
        dense
        size="sm"
        no-caps
        :label="expanded ? 'Fewer options' : 'More options'"
        class="ng-faint"
        @click="expanded = !expanded"
      />
    </div>

    <q-select
      v-model="practiceId"
      :options="practiceOptions"
      option-value="value"
      option-label="label"
      emit-value
      map-options
      outlined
      dense
      label="Practice"
      class="q-mb-sm"
    >
      <template #option="scope">
        <q-item v-bind="scope.itemProps">
          <q-item-section avatar class="ng-drawer-icon">
            <span class="ng-swatch" :style="{ background: scope.opt.color }" />
          </q-item-section>
          <q-item-section>{{ scope.opt.label }}</q-item-section>
        </q-item>
      </template>
    </q-select>

    <!-- A clicker counts repetitions, so it has nothing to say about time. -->
    <q-btn-toggle
      v-if="!timed"
      v-model="inputMode"
      :options="modeOptions"
      no-caps
      unelevated
      dense
      spread
      toggle-color="primary"
      class="ng-quickadd__modes q-mb-sm"
    />

    <div class="row q-col-gutter-sm items-start">
      <div class="col">
        <DurationInput
          v-if="timed"
          ref="amountInput"
          v-model="amount"
          class="ng-quickadd__amount"
          @keyup.enter="submit"
        />
        <q-input
          v-else
          ref="amountInput"
          v-model.number="amount"
          outlined
          dense
          type="number"
          inputmode="decimal"
          :label="amountLabel"
          :hint="amountHint"
          class="ng-quickadd__amount"
          @keyup.enter="submit"
        />
      </div>
      <div class="col-auto">
        <q-btn
          unelevated
          color="primary"
          class="ng-quickadd__submit"
          :disable="!canSubmit"
          :loading="saving"
          label="Record"
          no-caps
          @click="submit"
        />
      </div>
    </div>

    <div v-if="inputMode !== 'meter'" class="ng-quickadd__shortcuts">
      <q-btn
        v-for="option in shortcuts"
        :key="option.label"
        outline
        no-caps
        dense
        class="ng-quickadd__chip"
        :label="option.label"
        :disable="saving"
        @click="quickAdd(option)"
      />
    </div>

    <p v-if="inputMode === 'meter' && meterIsBaseline" class="ng-quickadd__baseline ng-muted">
      This is the first counter reading for {{ selectedPractice?.name }}, so it sets the baseline
      and records nothing on its own. Later readings count the difference. Counts done before you
      started tracking belong in the practice's opening balance.
    </p>

    <q-slide-transition>
      <div v-show="expanded" class="ng-quickadd__more">
        <div class="row q-col-gutter-sm">
          <div class="col-12 col-sm-6">
            <q-input v-model="practiceDate" outlined dense type="date" label="Practice day" />
          </div>
          <div v-if="!timed" class="col-12 col-sm-6">
            <q-input
              v-model.number="durationMinutes"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Minutes (optional)"
            />
          </div>
        </div>

        <q-input v-model="sessionLabel" outlined dense label="Session (optional)" class="q-mt-sm" />
        <q-input
          v-model="note"
          outlined
          dense
          type="textarea"
          autogrow
          label="Note"
          class="q-mt-sm"
        />

        <q-toggle
          v-model="isCorrection"
          dense
          label="Record as a correction (subtracts)"
          class="q-mt-sm ng-quickadd__correction"
        />
      </div>
    </q-slide-transition>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import DurationInput from './DurationInput.vue'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import { formatAmount, isTimed, quickAddOptions } from '../domain/amounts.js'

const props = defineProps({
  /** Fixes the component to one practice, on the detail page. */
  practiceId: { type: String, default: null },
})

const emit = defineEmits(['logged'])

const $q = useQuasar()
const practiceStore = usePracticeStore()
const settingsStore = useSettingsStore()
const syncStore = useSyncStore()

const amountInput = ref(null)
const expanded = ref(false)
const saving = ref(false)

const practiceId = ref(props.practiceId || null)
const inputMode = ref('count')
const amount = ref(null)
const practiceDate = ref(settingsStore.today)
const durationMinutes = ref(null)
const sessionLabel = ref('')
const note = ref('')
const isCorrection = ref(false)

const modeOptions = [
  { label: 'Count', value: 'count' },
  { label: 'Counter', value: 'meter' },
]

const practiceOptions = computed(() =>
  practiceStore.activePractices.map((practice) => ({
    value: practice.id,
    label: practice.name,
    color: practice.color,
  })),
)

const selectedPractice = computed(() => practiceStore.practiceById.get(practiceId.value) || null)
const timed = computed(() => isTimed(selectedPractice.value))
const shortcuts = computed(() => quickAddOptions(selectedPractice.value))

/** Whether this reading would be the first in the practice's meter chain. */
const meterIsBaseline = computed(() => {
  if (inputMode.value !== 'meter' || !practiceId.value) return false
  const entries = practiceStore.entriesByPractice.get(practiceId.value) || []
  return !entries.some((entry) => entry.inputMode === 'meter')
})

const amountLabel = computed(() => {
  if (inputMode.value === 'meter') return 'Counter now reads'
  return selectedPractice.value?.unit ? capitalise(selectedPractice.value.unit) : 'Count'
})

/** Only says something when there is something to say. */
const amountHint = computed(() => {
  if (inputMode.value !== 'meter') return ' '
  return meterIsBaseline.value ? 'Sets the baseline' : ' '
})

const canSubmit = computed(() => {
  if (!practiceId.value || saving.value) return false
  const value = Number(amount.value)
  return Number.isFinite(value) && (inputMode.value === 'meter' ? value >= 0 : value !== 0)
})

watch(
  () => props.practiceId,
  (value) => {
    if (value) practiceId.value = value
  },
)

// Forty-five of one is not forty-five of the other, so nothing half-typed
// carries across from a counted practice to a timed one or back.
watch(timed, () => {
  inputMode.value = 'count'
  amount.value = null
  durationMinutes.value = null
})

watch(
  () => settingsStore.today,
  (value, previous) => {
    // Follow the day boundary, unless the practitioner has back-dated on purpose.
    if (practiceDate.value === previous) practiceDate.value = value
  },
)

// Default to the first practice rather than making the practitioner choose.
watch(
  practiceOptions,
  (options) => {
    if (!practiceId.value && options.length) practiceId.value = options[0].value
  },
  { immediate: true },
)

function capitalise(text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

async function quickAdd(option) {
  await record({ inputMode: option.inputMode, inputValue: option.inputValue, count: option.count })
}

async function submit() {
  if (!canSubmit.value) return
  const value = Number(amount.value)
  await record({
    inputMode: inputMode.value,
    inputValue: value,
    meterReading: inputMode.value === 'meter' ? value : null,
  })
}

async function record(payload) {
  if (!practiceId.value) return
  saving.value = true
  try {
    const signed = (count) => (isCorrection.value ? -Math.abs(count) : count)

    const entry = await practiceStore.logEntry({
      practiceId: practiceId.value,
      practiceDate: practiceDate.value,
      inputMode: payload.inputMode,
      inputValue: payload.inputValue,
      meterReading: payload.meterReading ?? null,
      count:
        payload.inputMode === 'meter'
          ? undefined
          : signed(payload.count ?? resolvePlainCount(payload)),
      durationMinutes: durationMinutes.value || null,
      sessionLabel: sessionLabel.value || null,
      note: note.value,
      kind: isCorrection.value ? 'correction' : 'accumulation',
    })

    notifyRecorded(entry)
    reset()
    syncStore.requestSync('write')
    emit('logged', entry)
  } finally {
    saving.value = false
  }
}

function resolvePlainCount(payload) {
  return Math.round(Number(payload.inputValue) || 0)
}

/**
 * A plain acknowledgement with an undo. No exclamation, no encouragement —
 * the record is the point, not the act of recording it.
 */
function notifyRecorded(entry) {
  if (!entry) return
  const suffix =
    entry.inputMode === 'meter' && entry.count === 0
      ? 'Baseline set'
      : formatAmount(entry.count, selectedPractice.value)
  $q.notify({
    message: `${suffix} · ${selectedPractice.value?.name || ''}`,
    color: 'grey-9',
    textColor: 'white',
    timeout: 3500,
    position: 'bottom',
    actions: [
      {
        label: 'Undo',
        color: 'white',
        handler: async () => {
          await practiceStore.deleteEntry(entry.id)
          syncStore.requestSync('write')
        },
      },
    ],
  })
}

async function reset() {
  amount.value = null
  note.value = ''
  durationMinutes.value = null
  isCorrection.value = false
  await nextTick()
  amountInput.value?.focus()
}
</script>

<style lang="scss">
.ng-quickadd {
  .ng-quickadd__modes {
    border: 1px solid var(--ng-rule);
    border-radius: 4px;
  }

  .ng-quickadd__amount input {
    font-family: var(--ng-serif);
    font-size: 1.4rem;
    font-variant-numeric: tabular-nums;
  }

  .ng-quickadd__submit {
    height: 40px;
    min-width: 92px;
  }
}

.ng-quickadd__shortcuts {
  display: flex;
  gap: 6px;
  margin-top: 10px;
  flex-wrap: wrap;
}

.ng-quickadd__chip {
  flex: 1 1 auto;
  min-height: 38px;
  border-color: var(--ng-rule);
  color: var(--ng-ink-soft);
  font-size: 0.82rem;
}

.ng-quickadd__baseline {
  font-size: 0.79rem;
  line-height: 1.5;
  margin: 10px 0 0;
  padding-left: 10px;
  border-left: 2px solid var(--ng-rule);
}

.ng-quickadd__more {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ng-rule);
}

.ng-quickadd__correction .q-toggle__label {
  font-size: 0.85rem;
  color: var(--ng-ink-soft);
}
</style>
