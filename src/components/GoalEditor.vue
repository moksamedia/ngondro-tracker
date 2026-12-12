<template>
  <div class="ng-goal">
    <div class="row items-center justify-between q-mb-sm">
      <h2 class="ng-section-title q-mb-none">Target date</h2>
      <q-btn
        v-if="history.length > 1"
        flat
        dense
        no-caps
        size="sm"
        class="ng-faint"
        :label="showHistory ? 'Hide history' : `History (${history.length})`"
        @click="showHistory = !showHistory"
      />
    </div>

    <div class="row q-col-gutter-lg">
      <div class="col-12 col-md-6">
        <!-- What-if: drag the date, watch the pace. Far more useful than a
             static number, because the question is never "what is the pace"
             but "what would it take to finish by then". -->
        <div class="ng-goal__slider">
          <div class="row items-baseline justify-between q-mb-xs">
            <span class="ng-figure ng-figure--md">{{ formatMediumDate(candidateDate) }}</span>
            <span class="ng-faint">{{ formatDistance(today, candidateDate) }}</span>
          </div>

          <q-slider
            v-model="daysAhead"
            :min="minDays"
            :max="maxDays"
            :step="1"
            color="primary"
            label
            :label-value="formatMediumDate(candidateDate)"
            class="q-mt-sm"
          />

          <div class="row justify-between ng-faint ng-goal__ticks">
            <span>{{ formatDuration(minDays) }}</span>
            <span>{{ formatDuration(maxDays) }}</span>
          </div>

          <!-- Hours and minutes are two fields, too wide to share a line with the date. -->
          <div class="row q-col-gutter-sm q-mt-md">
            <div :class="timed ? 'col-12' : 'col'">
              <q-input
                v-model="candidateDateInput"
                outlined
                dense
                type="date"
                label="Or pick a date"
              />
            </div>
            <div :class="timed ? 'col-12' : 'col-auto'">
              <DurationInput v-if="timed" v-model="candidateTarget" label="Target time" />
              <q-input
                v-else
                v-model.number="candidateTarget"
                outlined
                dense
                type="number"
                inputmode="numeric"
                label="Target count"
                style="width: 138px"
              />
            </div>
          </div>

          <q-input
            v-model="rationale"
            outlined
            dense
            label="Why this date (optional)"
            class="q-mt-sm"
          />

          <div class="row items-center q-gutter-sm q-mt-md">
            <q-btn
              unelevated
              color="primary"
              no-caps
              :label="activeGoal ? 'Revise target' : 'Set target'"
              :disable="!changed"
              :loading="saving"
              @click="save"
            />
            <span v-if="activeGoal && changed" class="ng-faint ng-goal__supersede">
              The current target is kept in the history, not overwritten.
            </span>
          </div>
        </div>
      </div>

      <div class="col-12 col-md-6">
        <div class="ng-label q-mb-sm">What this would mean</div>

        <div v-if="!pace" class="ng-faint">
          Set a target {{ timed ? 'time' : 'count' }} to see the pace.
        </div>

        <div v-else-if="pace.overdue" class="ng-goal__overdue">
          That date has passed. {{ remainingText }} remain{{ timed ? 's' : '' }}, so a new date is
          needed before there is a pace to state.
        </div>

        <div v-else-if="pace.complete" class="ng-muted">The target is already reached.</div>

        <table v-else class="ng-goal__table">
          <tbody>
            <tr
              v-for="row in paceRows"
              :key="row.label"
              :class="{ 'ng-goal__row--lead': row.lead }"
            >
              <td class="ng-goal__row-label">
                {{ row.label }}
                <div v-if="row.note" class="ng-faint ng-goal__row-note">{{ row.note }}</div>
              </td>
              <td class="text-right ng-figure ng-goal__row-value">{{ row.count }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <q-slide-transition>
      <div v-show="showHistory" class="ng-goal__history">
        <div class="ng-label q-mb-xs">Previous targets</div>
        <ul>
          <li v-for="goal in history" :key="goal.id">
            <span class="ng-tnum">{{ formatMediumDate(goal.targetDate) }}</span>
            <span v-if="goal.active === 1" class="ng-chip q-ml-sm">current</span>
            <span v-if="goal.rationale" class="ng-faint"> — {{ goal.rationale }}</span>
            <span class="ng-faint ng-goal__history-set">
              set {{ formatMediumDate(goal.createdAt.slice(0, 10)) }}
            </span>
          </li>
        </ul>
      </div>
    </q-slide-transition>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import DurationInput from './DurationInput.vue'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import { requiredPace } from '../domain/projections.js'
import { addDays, daysBetween } from '../domain/dateUtils.js'
import { formatDistance, formatDuration, formatMediumDate } from '../domain/formatting.js'
import { amountUnit, formatAmount, formatAmountRate, isTimed } from '../domain/amounts.js'

const props = defineProps({
  projection: { type: Object, required: true },
  activeGoal: { type: Object, default: null },
  history: { type: Array, default: () => [] },
})

const emit = defineEmits(['changed'])

const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const saving = ref(false)
const showHistory = ref(false)

const practice = computed(() => props.projection.practice)
const timed = computed(() => isTimed(practice.value))
const aggregates = computed(() => props.projection.aggregates)

/** "6,000 prostrations", or "62h 30m" where the figure carries its own unit. */
const remainingText = computed(() =>
  [formatAmount(aggregates.value.remaining, practice.value), amountUnit(practice.value)]
    .filter(Boolean)
    .join(' '),
)
const today = computed(() => props.projection.today)

const minDays = 14
const maxDays = 365 * 8

const defaultDays = computed(() => {
  if (props.activeGoal?.targetDate) {
    return Math.min(
      maxDays,
      Math.max(minDays, daysBetween(today.value, props.activeGoal.targetDate)),
    )
  }
  // Open on the EWMA estimate where there is one, so the slider starts
  // somewhere honest rather than at an arbitrary round number.
  const estimate = props.projection.completion?.headline?.date
  if (estimate && estimate !== 'complete') {
    return Math.min(maxDays, Math.max(minDays, daysBetween(today.value, estimate)))
  }
  return 365
})

const daysAhead = ref(defaultDays.value)
const candidateTarget = ref(aggregates.value.target ?? practice.value.targetCount ?? null)
const rationale = ref('')

watch(defaultDays, (value) => {
  daysAhead.value = value
})

watch(
  () => aggregates.value.target,
  (value) => {
    candidateTarget.value = value
  },
)

const candidateDate = computed(() => addDays(today.value, daysAhead.value))

const candidateDateInput = computed({
  get: () => candidateDate.value,
  set: (value) => {
    if (!value) return
    const days = daysBetween(today.value, value)
    daysAhead.value = Math.min(maxDays, Math.max(minDays, days))
  },
})

const remainingForCandidate = computed(() => {
  const target = Number(candidateTarget.value)
  // An empty field is no target, not a target of nought that is already reached.
  if (!(target > 0)) return null
  return Math.max(0, target - aggregates.value.total)
})

/** Recomputed live as the slider moves — the point of the control. */
const pace = computed(() =>
  requiredPace({
    remaining: remainingForCandidate.value,
    today: today.value,
    targetDate: candidateDate.value,
    consistency: aggregates.value.consistency,
  }),
)

const rate = (value) => formatAmountRate(value, practice.value)

const paceRows = computed(() => {
  if (!pace.value || pace.value.overdue || pace.value.complete) return []
  return [
    {
      label: 'Every day',
      count: rate(pace.value.perDay),
    },
    {
      label: 'On the days you practise',
      // The honest number, and the one most trackers omit.
      note: `at your consistency of ${Math.round(aggregates.value.consistency * 100)}%`,
      count: pace.value.perActiveDay === null ? '—' : rate(pace.value.perActiveDay),
      lead: true,
    },
    {
      label: 'Each week',
      count: rate(pace.value.perWeek),
    },
    {
      label: 'Each month',
      count: rate(pace.value.perMonth),
    },
  ]
})

const changed = computed(() => {
  if (!props.activeGoal) return Boolean(candidateTarget.value)
  return (
    props.activeGoal.targetDate !== candidateDate.value ||
    Number(props.activeGoal.targetCount ?? practice.value.targetCount) !==
      Number(candidateTarget.value) ||
    Boolean(rationale.value)
  )
})

async function save() {
  saving.value = true
  try {
    await practiceStore.setGoal({
      practiceId: practice.value.id,
      targetDate: candidateDate.value,
      targetCount: Number(candidateTarget.value) || null,
      rationale: rationale.value,
    })
    rationale.value = ''
    syncStore.requestSync('write')
    emit('changed')
  } finally {
    saving.value = false
  }
}
</script>

<style lang="scss">
.ng-goal__ticks {
  font-size: 0.72rem;
  margin-top: -4px;
}

.ng-goal__supersede {
  font-size: 0.75rem;
  max-width: 30ch;
  line-height: 1.4;
}

.ng-goal__table {
  width: 100%;
  border-collapse: collapse;

  td {
    padding: 8px 0;
    border-top: 1px solid var(--ng-grid);
    vertical-align: baseline;
  }
  td + td {
    padding-left: 14px;
  }
}

.ng-goal__row-label {
  font-size: 0.88rem;
}
.ng-goal__row-note {
  font-size: 0.72rem;
  line-height: 1.3;
  margin-top: 1px;
}
.ng-goal__row-value {
  font-size: 1.15rem;
  white-space: nowrap;
}
.ng-goal__row--lead {
  .ng-goal__row-label {
    font-weight: 500;
  }
  .ng-goal__row-value {
    font-size: 1.45rem;
  }
}

.ng-goal__overdue {
  font-size: 0.88rem;
  line-height: 1.55;
  color: var(--ng-ink-soft);
  padding-left: 12px;
  border-left: 2px solid rgba(156, 74, 60, 0.5);
  max-width: 46ch;
}

.ng-goal__history {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--ng-rule);

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    font-size: 0.85rem;
  }
  li {
    padding: 5px 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex-wrap: wrap;
  }
}

.ng-goal__history-set {
  font-size: 0.75rem;
  margin-left: auto;
}
</style>
