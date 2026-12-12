<template>
  <q-page>
    <div v-if="!practice" class="ng-page-wrap">
      <div class="ng-card q-pa-lg">
        <p class="ng-muted">That practice no longer exists.</p>
        <q-btn flat no-caps color="primary" label="Back to overview" :to="{ name: 'overview' }" />
      </div>
    </div>

    <div v-else class="ng-page-wrap">
      <header class="ng-detail__header">
        <div class="row items-start q-gutter-lg ng-detail__summary">
          <ProgressRing
            :value="aggregates.percent"
            :color="practice.color"
            :size="112"
            :thickness="6"
            :label="percentLabel"
          />

          <div class="col">
            <div class="row items-center no-wrap q-gutter-sm">
              <span class="ng-swatch" :style="{ background: practice.color }" />
              <h1 class="ng-title ng-detail__name">{{ practice.name }}</h1>
              <q-btn flat dense round size="sm" icon="edit" @click="editing = true">
                <q-tooltip>Edit practice</q-tooltip>
              </q-btn>
            </div>

            <p v-if="practice.description" class="ng-muted ng-detail__desc">
              {{ practice.description }}
            </p>

            <div class="ng-figure ng-figure--xl q-mt-sm">
              {{ formatAmount(aggregates.displayTotal, practice) }}
            </div>
            <div class="ng-muted ng-detail__target">
              of {{ targetLabel }} {{ amountUnit(practice) }}
            </div>

            <div class="ng-detail__meta">
              <span v-if="aggregates.remaining !== null" class="ng-faint">
                {{ formatAmount(aggregates.remaining, practice) }} remaining
              </span>
              <span class="ng-faint">Started {{ formatMediumDate(aggregates.start) }}</span>
              <OnTrackChip :on-track="projection.onTrack" :pace="projection.pace" />
            </div>
          </div>

          <div class="col-auto ng-detail__estimate">
            <div class="ng-label q-mb-xs">Estimated completion</div>
            <EstimateRange
              :completion="projection.completion"
              :today="today"
              :recent-window-days="projection.rates.recentWindowDays"
            />
          </div>
        </div>
      </header>

      <div class="row q-col-gutter-lg q-mt-xs">
        <div class="col-12 col-lg-8">
          <section class="ng-panel">
            <h2 class="ng-section-title">Accumulation against target</h2>
            <BurnUpChart :projection="projection" :today="today" :height="300" />
          </section>

          <section class="ng-panel q-mt-lg">
            <h2 class="ng-section-title">Sessions</h2>
            <DailyBarsChart
              :series="aggregates.series"
              :kind="practice.kind"
              :color="practice.color"
              :week-start="settingsStore.weekStartIndex"
              :height="250"
            />
          </section>

          <section v-if="entries.length" class="ng-panel q-mt-lg">
            <h2 class="ng-section-title">Last twelve months</h2>
            <CalendarHeatmap
              :totals="aggregates.byDate"
              :kind="practice.kind"
              :today="today"
              :color="practice.color"
              :unit="practice.unit"
              :height="200"
            />
          </section>
        </div>

        <div class="col-12 col-lg-4">
          <div class="ng-card q-pa-md">
            <QuickAdd :practice-id="practice.id" />
          </div>

          <div class="ng-panel q-mt-md">
            <StatsPanel :projection="projection" />
          </div>
        </div>
      </div>

      <section class="ng-panel q-mt-lg">
        <!-- Keyed: what is half-decided for one practice is not for the next. -->
        <GoalEditor
          :key="practice.id"
          :projection="projection"
          :active-goal="activeGoal"
          :history="goalHistory"
          @changed="loadGoals"
        />
      </section>

      <section class="ng-panel q-mt-lg">
        <EntriesTable :practice="practice" :entries="entries" />
      </section>

      <div class="ng-detail__danger">
        <q-btn
          flat
          dense
          no-caps
          size="sm"
          color="negative"
          icon="delete_outline"
          label="Delete this practice"
          @click="confirmDelete"
        />
      </div>

      <PracticeForm v-model="editing" :practice="practice" />
    </div>
  </q-page>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import { useRouter } from 'vue-router'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import ProgressRing from '../components/ProgressRing.vue'
import OnTrackChip from '../components/OnTrackChip.vue'
import EstimateRange from '../components/EstimateRange.vue'
import StatsPanel from '../components/StatsPanel.vue'
import GoalEditor from '../components/GoalEditor.vue'
import EntriesTable from '../components/EntriesTable.vue'
import QuickAdd from '../components/QuickAdd.vue'
import PracticeForm from '../components/PracticeForm.vue'
import BurnUpChart from '../components/charts/BurnUpChart.vue'
import DailyBarsChart from '../components/charts/DailyBarsChart.vue'
import CalendarHeatmap from '../components/charts/CalendarHeatmap.vue'
import { formatMediumDate, formatPercent } from '../domain/formatting.js'
import { amountUnit, formatAmount } from '../domain/amounts.js'

const props = defineProps({
  id: { type: String, required: true },
})

const $q = useQuasar()
const router = useRouter()
const practiceStore = usePracticeStore()
const settingsStore = useSettingsStore()
const syncStore = useSyncStore()

const editing = ref(false)
const goalHistory = ref([])

const practice = computed(() => practiceStore.practiceById.get(props.id) || null)
const projection = computed(() => practiceStore.projectionFor(props.id))
const aggregates = computed(() => projection.value?.aggregates)
const entries = computed(() => practiceStore.entriesByPractice.get(props.id) || [])
const activeGoal = computed(() => practiceStore.activeGoalByPractice.get(props.id) || null)
const today = computed(() => settingsStore.today)

const percentLabel = computed(() =>
  aggregates.value?.target ? formatPercent(aggregates.value.percent, { decimals: 0 }) : '—',
)

const targetLabel = computed(() =>
  aggregates.value?.target === null
    ? 'no target'
    : formatAmount(aggregates.value?.target, practice.value),
)

async function loadGoals() {
  goalHistory.value = await practiceStore.goalHistory(props.id)
}

onMounted(loadGoals)
watch(() => props.id, loadGoals)

function confirmDelete() {
  $q.dialog({
    title: 'Delete this practice?',
    message:
      `${entries.value.length} ${entries.value.length === 1 ? 'entry' : 'entries'} will be removed with it. ` +
      'Nothing is erased outright — the record is kept as deleted, so a backup taken ' +
      'before now can still restore it.',
    ok: { label: 'Delete', color: 'negative', unelevated: true, noCaps: true },
    cancel: { label: 'Keep', flat: true, noCaps: true },
  }).onOk(async () => {
    await practiceStore.deletePractice(props.id)
    syncStore.requestSync('write')
    router.push({ name: 'overview' })
  })
}
</script>

<style lang="scss">
.ng-detail__header {
  padding-bottom: 20px;
  border-bottom: 1px solid var(--ng-rule);
}

.ng-detail__header .ng-detail__summary {
  flex-wrap: nowrap;
}

.ng-detail__name {
  font-size: 1.35rem;
  line-height: 1.3;
  // The row's own gutter, which a heading's margin would otherwise replace.
  margin: 8px 0 0 8px;
  font-weight: 500;
}

.ng-detail__desc {
  font-size: 0.87rem;
  margin: 6px 0 0;
  max-width: 60ch;
  line-height: 1.55;
}

.ng-detail__target {
  font-size: 0.9rem;
  margin-top: 3px;
}

.ng-detail__meta {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 12px;
  flex-wrap: wrap;
  font-size: 0.83rem;
}

.ng-detail__estimate {
  min-width: 250px;
  padding-left: 24px;
  border-left: 1px solid var(--ng-rule);
}

.ng-detail__danger {
  margin-top: 28px;
  padding-top: 14px;
  border-top: 1px solid var(--ng-rule);
}

// Beside the name, the estimate's sentence would take the width and leave the
// name a word to a line. Below it, both have room.
@media (max-width: 1023px) {
  .ng-detail__header .ng-detail__summary {
    flex-wrap: wrap;
  }

  .ng-detail__estimate {
    border-left: none;
    padding-left: 0;
    min-width: 0;
    // The whole row, less the gutter's own margin.
    flex: 1 1 calc(100% - 24px);
  }
}
</style>
