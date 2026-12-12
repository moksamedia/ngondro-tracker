<template>
  <q-dialog v-model="open">
    <q-card flat class="ng-card ng-level-dialog">
      <q-card-section>
        <div class="ng-title ng-entry-dialog__title">Add a Path of Liberation level</div>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <q-select
          v-model="track"
          :options="PATH_TRACKS"
          option-value="id"
          option-label="name"
          outlined
          dense
          label="Track"
          class="q-mb-sm"
        />
        <q-select
          v-model="level"
          :options="track.levels"
          option-value="id"
          option-label="label"
          outlined
          dense
          label="Level"
        />
        <div class="ng-faint ng-level-dialog__note">{{ track.note }}</div>

        <div class="ng-label q-mt-md q-mb-xs">Requirements</div>
        <ul class="ng-level-dialog__rows">
          <li v-for="(practice, index) in level.practices" :key="`${level.id}-${index}`">
            <q-checkbox
              v-model="rows[index].ticked"
              dense
              :label="practice.name"
              :aria-label="`Add ${practice.name}`"
            />
            <div class="ng-faint ng-level-dialog__target">
              Target {{ formatAmount(practice.targetCount, practice) }}
              {{ amountUnit(practice) }}
            </div>
            <div v-if="rows[index].ticked" class="ng-level-dialog__done">
              <DurationInput
                v-if="isTimed(practice)"
                v-model="rows[index].done"
                label="Already done"
              />
              <q-input
                v-else
                v-model.number="rows[index].done"
                outlined
                dense
                type="number"
                min="0"
                inputmode="numeric"
                label="Already done"
                :hint="practice.unit"
              />
            </div>
          </li>
        </ul>

        <p class="ng-faint ng-level-dialog__disclaimer">{{ PRESET_DISCLAIMER }}</p>
      </q-card-section>

      <q-card-actions align="right" class="q-pa-md">
        <q-btn v-close-popup flat no-caps label="Cancel" />
        <q-btn
          unelevated
          no-caps
          color="primary"
          label="Add"
          :disable="!anyTicked"
          :loading="saving"
          @click="add"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import DurationInput from './DurationInput.vue'
import { amountUnit, formatAmount, isTimed } from '../domain/amounts.js'
import { PATH_TRACKS } from '../domain/pathOfLiberation.js'
import { nextSortOrder, PRESET_DISCLAIMER, practicesFromPreset } from '../domain/presets.js'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'

/**
 * Adds one level of the Path of Liberation to practices that already exist.
 *
 * Each requirement can be left out, and each can start with what is already
 * done, which becomes its opening balance. What is saved is ordinary practices.
 */
const open = defineModel({ type: Boolean, default: false })

const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const track = ref(PATH_TRACKS[0])
const level = ref(PATH_TRACKS[0].levels[0])
const rows = ref([])
const saving = ref(false)

const freshRows = () => level.value.practices.map(() => ({ ticked: true, done: null }))

watch(track, (value) => {
  level.value = value.levels[0]
})
// Earlier ticks and amounts belong to the level they were made for.
watch(level, () => (rows.value = freshRows()), { immediate: true })
watch(open, (isOpen) => {
  if (isOpen) rows.value = freshRows()
})

const anyTicked = computed(() => rows.value.some((row) => row.ticked))

async function add() {
  saving.value = true
  try {
    const existing = practiceStore.practices
    const firstPlace = nextSortOrder(existing)
    const drafts = practicesFromPreset(level.value.id, {
      usedColors: existing.map((practice) => practice.color),
    })
    // Places are given out after the unticked are dropped, so they leave no gap.
    const chosen = drafts.filter((_, index) => rows.value[index]?.ticked)
    const ticked = rows.value.filter((row) => row.ticked)
    for (const [index, draft] of chosen.entries()) {
      await practiceStore.createPractice({
        ...draft,
        sortOrder: firstPlace + index,
        openingBalance: Math.max(0, Math.trunc(Number(ticked[index].done) || 0)),
        status: 'active',
      })
    }
    syncStore.requestSync('write')
    open.value = false
  } finally {
    saving.value = false
  }
}
</script>

<style lang="scss">
.ng-level-dialog {
  min-width: 480px;
  max-width: 94vw;
}

.ng-level-dialog__note,
.ng-level-dialog__disclaimer {
  font-size: 0.75rem;
  line-height: 1.5;
  margin-top: 6px;
}

.ng-level-dialog__rows {
  list-style: none;
  margin: 0;
  padding: 0;

  li {
    padding: 8px 0;
    border-bottom: 1px solid var(--ng-grid);
  }
}

.ng-level-dialog__target {
  font-size: 0.78rem;
  margin: 2px 0 0 28px;
}

.ng-level-dialog__done {
  margin: 8px 0 0 28px;
}

@media (max-width: 599px) {
  .ng-level-dialog {
    min-width: 0;
    width: 94vw;
  }
}
</style>
