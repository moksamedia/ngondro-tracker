<template>
  <q-page>
    <div class="ng-page-wrap">
      <FirstRunPanel v-if="showFirstRun" />

      <div v-else class="row q-col-gutter-lg">
        <!-- Main column -->
        <div class="col-12 col-md-8 col-lg-9">
          <div v-if="!projections.length" class="ng-card q-pa-lg">
            <p class="ng-muted q-mb-sm">No active practices.</p>
            <q-btn
              flat
              no-caps
              color="primary"
              label="Manage practices"
              :to="{ name: 'practices' }"
            />
          </div>

          <div v-else class="row q-col-gutter-md">
            <div
              v-for="projection in projections"
              :key="projection.practice.id"
              class="col-12 col-sm-6 col-lg-4"
            >
              <PracticeCard :projection="projection" />
            </div>
          </div>

          <section v-if="projections.length" class="ng-panel q-mt-lg">
            <div class="row items-baseline justify-between q-mb-sm">
              <h2 class="ng-section-title q-mb-none">Accumulation</h2>
              <span class="ng-faint ng-panel__hint">
                Dashed lines show the pace each target date requires
              </span>
            </div>
            <CumulativeChart :series="projections" :today="today" :height="330" />
          </section>

          <section v-if="hasHistory" class="ng-panel q-mt-lg">
            <h2 class="ng-section-title">All practice, last twelve months</h2>
            <CalendarHeatmap
              :totals="practiceStore.combinedDailyTotals"
              :today="today"
              color="#6E5B48"
              unit="counts"
              :mala-size="0"
              :height="200"
            />
          </section>
        </div>

        <!-- Working column: always visible on a desktop viewport, so logging a
             session takes no navigation at all. -->
        <div class="col-12 col-md-4 col-lg-3">
          <div class="ng-sticky">
            <div class="ng-card q-pa-md">
              <QuickAdd />
            </div>

            <div class="ng-card q-pa-md q-mt-md">
              <TodayPanel :projections="projections" :today-totals="practiceStore.todayTotals" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- On a desktop viewport quick add is always visible in the working
         column, so this never appears. Below that it collapses below the fold,
         and logging a session must still be one tap. -->
    <q-page-sticky
      v-if="$q.screen.lt.md && !showFirstRun"
      position="bottom-right"
      :offset="[18, 18]"
    >
      <q-btn
        fab
        icon="add"
        color="primary"
        aria-label="Log a session"
        @click="quickAddOpen = true"
      />
    </q-page-sticky>

    <q-dialog v-model="quickAddOpen" position="bottom">
      <q-card flat class="ng-card ng-quickadd-sheet">
        <q-card-section>
          <QuickAdd @logged="quickAddOpen = false" />
        </q-card-section>
      </q-card>
    </q-dialog>
  </q-page>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSettingsStore } from '../stores/settings-store.js'
import PracticeCard from '../components/PracticeCard.vue'
import QuickAdd from '../components/QuickAdd.vue'
import TodayPanel from '../components/TodayPanel.vue'
import FirstRunPanel from '../components/FirstRunPanel.vue'
import CumulativeChart from '../components/charts/CumulativeChart.vue'
import CalendarHeatmap from '../components/charts/CalendarHeatmap.vue'

const $q = useQuasar()
const practiceStore = usePracticeStore()
const settingsStore = useSettingsStore()

const quickAddOpen = ref(false)

const today = computed(() => settingsStore.today)

const projections = computed(() =>
  practiceStore.activePractices
    .map((practice) => practiceStore.projectionFor(practice.id))
    .filter(Boolean),
)

const showFirstRun = computed(() => practiceStore.loaded && practiceStore.practices.length === 0)

const hasHistory = computed(() => practiceStore.entries.length > 0)
</script>

<style lang="scss">
.ng-panel {
  background: var(--ng-paper-raised);
  border: 1px solid var(--ng-rule);
  border-radius: 6px;
  padding: 16px 18px 12px;
}

.ng-panel__hint {
  font-size: 0.75rem;
}

.ng-sticky {
  position: sticky;
  top: 68px;
}

@media (max-width: 1023px) {
  .ng-sticky {
    position: static;
  }
}

.ng-quickadd-sheet {
  width: 520px;
  max-width: 96vw;
}
</style>
