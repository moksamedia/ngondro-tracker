<template>
  <div>
    <div v-if="mixed" class="row justify-end q-mt-lg">
      <q-btn-toggle
        v-model="kind"
        :options="kindOptions"
        no-caps
        unelevated
        dense
        size="sm"
        padding="4px 12px"
        toggle-color="primary"
        class="ng-overview-charts__kind"
        aria-label="Show counts or time"
      />
    </div>

    <section v-if="projections.length" class="ng-panel" :class="mixed ? 'q-mt-sm' : 'q-mt-lg'">
      <div class="row items-baseline justify-between q-mb-sm">
        <h2 class="ng-section-title q-mb-none">Accumulation</h2>
        <span class="ng-faint ng-panel__hint">
          Dashed lines show the pace each target date requires
        </span>
      </div>
      <CumulativeChart
        v-if="shownProjections.length"
        :series="shownProjections"
        :kind="kind"
        :today="today"
        :height="330"
      />
      <p v-else class="ng-faint q-mb-none">
        No active practice is measured in {{ kind === TIMED ? 'time' : 'counts' }}.
      </p>
    </section>

    <section v-if="hasHistory" class="ng-panel q-mt-lg">
      <h2 class="ng-section-title">All practice, last twelve months</h2>
      <CalendarHeatmap
        :totals="kind === TIMED ? totals.minutes : totals.counts"
        :kind="kind"
        :today="today"
        color="#6E5B48"
        unit="counts"
        :height="200"
      />
    </section>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import CumulativeChart from './charts/CumulativeChart.vue'
import CalendarHeatmap from './charts/CalendarHeatmap.vue'
import { COUNTED, isTally, isTimed, TIMED } from '../domain/amounts.js'

/**
 * The two panels that draw every practice together.
 *
 * Minutes and repetitions share neither an axis nor a sum, so when there are
 * both, one switch chooses which the pair of them show.
 */
const props = defineProps({
  /** Every practice, finished ones too: their history is still on the heatmap. */
  practices: { type: Array, required: true },
  /** Projections of the active practices only. */
  projections: { type: Array, required: true },
  /** `{ counts, minutes }`, each a Map of day to total. */
  totals: { type: Object, required: true },
  today: { type: String, required: true },
})

const kindOptions = [
  { label: 'Counts', value: COUNTED },
  { label: 'Time', value: TIMED },
]

const hasTimed = computed(() => props.practices.some(isTimed))
const mixed = computed(
  () => hasTimed.value && props.practices.some((practice) => !isTimed(practice)),
)

const chosen = ref(null)

const kind = computed({
  get: () => {
    if (!mixed.value) return hasTimed.value ? TIMED : COUNTED
    if (chosen.value) return chosen.value
    // Until something is chosen, whichever most of the active practices are. A
    // tally of retreat days says nothing about how its level is measured.
    const active = props.projections.filter(({ practice }) => !isTally(practice))
    const timed = active.filter(({ practice }) => isTimed(practice)).length
    return timed > active.length / 2 ? TIMED : COUNTED
  },
  set: (value) => {
    chosen.value = value
  },
})

const shownProjections = computed(() =>
  props.projections.filter(({ practice }) => isTimed(practice) === (kind.value === TIMED)),
)

const hasHistory = computed(() => props.totals.counts.size + props.totals.minutes.size > 0)
</script>

<style lang="scss">
.ng-overview-charts__kind {
  border: 1px solid var(--ng-rule);
  border-radius: 4px;
}
</style>
