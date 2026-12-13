<template>
  <q-dialog v-model="open">
    <q-card flat class="ng-card ng-practice-form">
      <q-card-section>
        <div class="ng-title ng-entry-dialog__title">
          {{ practice ? 'Edit practice' : 'Add practice' }}
        </div>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <q-input v-model="form.name" outlined dense label="Name" autofocus />

        <div class="ng-label q-mt-md q-mb-xs">Measured by</div>
        <q-btn-toggle
          :model-value="form.kind"
          :options="kindOptions"
          :disable="kindLocked"
          no-caps
          unelevated
          dense
          spread
          toggle-color="primary"
          class="ng-quickadd__modes"
          @update:model-value="changeKind"
        />
        <div v-if="kindLocked" class="ng-faint ng-practice-form__locked">
          Fixed when a practice is added. To measure it the other way, add a new practice.
        </div>

        <div v-if="!timed" class="row q-col-gutter-sm q-mt-sm">
          <div class="col-12">
            <q-select
              v-model="form.unit"
              :options="units"
              outlined
              dense
              use-input
              new-value-mode="add-unique"
              input-debounce="0"
              label="Unit"
              hint="What one repetition is called"
              @filter="filterUnits"
            />
          </div>
        </div>

        <div class="row q-col-gutter-sm q-mt-sm">
          <div class="col-12 col-sm-6">
            <DurationInput v-if="timed" v-model="form.targetCount" label="Target" />
            <q-input
              v-else
              v-model.number="form.targetCount"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Target count"
            />
          </div>
          <div class="col-12 col-sm-6">
            <DurationInput
              v-if="timed"
              v-model="form.openingBalance"
              label="Opening balance"
              hint="Time before tracking"
            />
            <q-input
              v-else
              v-model.number="form.openingBalance"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Opening balance"
              hint="Counts done before tracking"
            />
          </div>
        </div>

        <div class="row q-col-gutter-sm q-mt-sm">
          <div class="col-12 col-sm-6">
            <q-input v-model="form.startedOn" outlined dense type="date" label="Started on" />
          </div>
          <div class="col-12 col-sm-6">
            <q-select
              v-model="form.status"
              :options="statuses"
              outlined
              dense
              emit-value
              map-options
              label="Status"
            />
          </div>
        </div>

        <q-input
          v-model="form.description"
          outlined
          dense
          type="textarea"
          autogrow
          label="Description (optional)"
          class="q-mt-sm"
        />

        <div class="q-mt-md">
          <div class="ng-label q-mb-xs">Colour</div>
          <div class="ng-practice-form__colors">
            <button
              v-for="color in colors"
              :key="color"
              type="button"
              class="ng-practice-form__color"
              :class="{ 'ng-practice-form__color--on': form.color === color }"
              :style="{ background: color }"
              :aria-label="`Use colour ${color}`"
              @click="form.color = color"
            />
          </div>
        </div>

        <p v-if="form.openingBalance > 0" class="ng-quickadd__baseline ng-muted">
          The opening balance counts toward progress and toward what remains, but is left out of
          every rate — otherwise your first day would look like an implausible burst and the
          estimate would come out wildly optimistic.
        </p>
      </q-card-section>

      <q-card-actions class="q-px-md q-pb-md">
        <q-btn
          v-if="practice"
          flat
          no-caps
          color="negative"
          icon="delete_outline"
          label="Delete practice"
          @click="confirmingDelete = true"
        />
        <q-space />
        <q-btn flat no-caps label="Cancel" @click="open = false" />
        <q-btn
          unelevated
          color="primary"
          no-caps
          label="Save"
          :disable="!form.name"
          :loading="saving"
          @click="save"
        />
      </q-card-actions>

      <DeletePracticeDialog
        v-model="confirmingDelete"
        :practice="practice"
        @deleted="open = false"
      />
    </q-card>
  </q-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import DeletePracticeDialog from './DeletePracticeDialog.vue'
import DurationInput from './DurationInput.vue'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import { COUNTED, isTimed, TIMED, TIMED_UNIT } from '../domain/amounts.js'
import { COMMON_UNITS, nextColor, PRACTICE_COLORS } from '../domain/presets.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  practice: { type: Object, default: null },
})

const emit = defineEmits(['update:modelValue', 'saved'])

const practiceStore = usePracticeStore()
const settingsStore = useSettingsStore()
const syncStore = useSyncStore()

const saving = ref(false)
const confirmingDelete = ref(false)
const colors = PRACTICE_COLORS
const units = ref([...COMMON_UNITS])

const kindOptions = [
  { label: 'Count', value: COUNTED },
  { label: 'Time', value: TIMED },
]

const statuses = [
  { label: 'Planned', value: 'planned' },
  { label: 'Active', value: 'active' },
  { label: 'Paused', value: 'paused' },
  { label: 'Completed', value: 'completed' },
  { label: 'Archived', value: 'archived' },
]

const open = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})

/** Where each measure starts before anything is typed. */
const amountsFor = (kind) =>
  kind === TIMED
    ? { unit: TIMED_UNIT, targetCount: null, openingBalance: 0 }
    : {
        unit: 'repetitions',
        // A number of repetitions, so it is only ever offered for a count.
        targetCount: settingsStore.values.defaultTargetCount,
        openingBalance: 0,
      }

const blank = () => ({
  name: '',
  description: '',
  kind: COUNTED,
  ...amountsFor(COUNTED),
  startedOn: null,
  status: 'active',
  color: nextColor(practiceStore.practices.map((practice) => practice.color)),
})

const form = ref(blank())

const timed = computed(() => isTimed(form.value))

/** Fixed once the practice exists; `practices.update` says why. */
const kindLocked = computed(() => Boolean(props.practice))

/** What was typed under the measure not showing, to give back on return. */
let setAside = {}

function changeKind(kind) {
  if (kind === form.value.kind) return
  const { unit, targetCount, openingBalance } = form.value
  setAside[form.value.kind] = { unit, targetCount, openingBalance }
  Object.assign(form.value, { kind, ...(setAside[kind] || amountsFor(kind)) })
}

watch(
  () => [props.modelValue, props.practice],
  () => {
    if (!props.modelValue) return
    setAside = {}
    form.value = props.practice ? { ...props.practice } : blank()
  },
  { immediate: true },
)

function filterUnits(value, update) {
  update(() => {
    const needle = value.toLowerCase()
    units.value = COMMON_UNITS.filter((unit) => unit.includes(needle))
  })
}

async function save() {
  saving.value = true
  try {
    const payload = {
      name: form.value.name,
      description: form.value.description || '',
      kind: form.value.kind || COUNTED,
      unit: form.value.unit || 'repetitions',
      targetCount: form.value.targetCount || null,
      openingBalance: Math.trunc(Number(form.value.openingBalance) || 0),
      startedOn: form.value.startedOn || null,
      status: form.value.status,
      color: form.value.color,
    }

    if (props.practice) {
      await practiceStore.updatePractice(props.practice.id, payload)
    } else {
      await practiceStore.createPractice(payload)
    }

    syncStore.requestSync('write')
    emit('saved')
    open.value = false
  } finally {
    saving.value = false
  }
}
</script>

<style lang="scss">
.ng-practice-form {
  min-width: 480px;
  max-width: 94vw;
}

.ng-practice-form__colors {
  display: flex;
  gap: 7px;
  flex-wrap: wrap;
}

.ng-practice-form__color {
  width: 26px;
  height: 26px;
  border-radius: 4px;
  border: 2px solid transparent;
  cursor: pointer;
  padding: 0;
  outline-offset: 2px;
}

.ng-practice-form__color--on {
  border-color: var(--ng-ink);
  box-shadow: inset 0 0 0 2px var(--ng-paper-raised);
}

.ng-practice-form__locked {
  font-size: 0.75rem;
  line-height: 1.4;
  margin-top: 4px;
}

@media (max-width: 599px) {
  .ng-practice-form {
    min-width: 0;
    width: 94vw;
  }
}
</style>
