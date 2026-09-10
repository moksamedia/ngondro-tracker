<template>
  <q-card flat class="ng-card ng-practice-card" @click="open">
    <q-card-section class="ng-practice-card__body">
      <div class="row items-start no-wrap q-gutter-md">
        <ProgressRing
          :value="aggregates.percent"
          :color="practice.color"
          :size="84"
          :label="percentLabel"
        />

        <div class="col">
          <div class="row items-center no-wrap q-gutter-xs">
            <span class="ng-swatch" :style="{ background: practice.color }" />
            <span class="ng-title ng-practice-card__name">{{ practice.name }}</span>
          </div>

          <div class="ng-figure ng-figure--lg q-mt-xs">
            {{ formatCount(aggregates.displayTotal) }}
          </div>
          <div class="ng-muted ng-practice-card__target">
            of {{ targetLabel }} {{ practice.unit }}
            <template v-if="malaSize">
              · {{ formatMalas(aggregates.displayTotal, malaSize, { long: true }) }}
            </template>
          </div>

          <div class="ng-practice-card__meta">
            <span class="ng-faint">{{ remainingLabel }}</span>
            <OnTrackChip :on-track="projection.onTrack" :pace="projection.pace" />
          </div>
        </div>
      </div>
    </q-card-section>

    <q-separator class="ng-practice-card__rule" />

    <q-card-section class="ng-practice-card__foot">
      <div class="ng-label q-mb-xs">Estimated completion</div>
      <EstimateRange
        :completion="projection.completion"
        :today="projection.today"
        :recent-window-days="projection.rates.recentWindowDays"
      />
    </q-card-section>
  </q-card>
</template>

<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import ProgressRing from './ProgressRing.vue'
import OnTrackChip from './OnTrackChip.vue'
import EstimateRange from './EstimateRange.vue'
import { formatCount, formatPercent } from '../domain/formatting.js'
import { formatMalas } from '../domain/counting.js'

const props = defineProps({
  projection: { type: Object, required: true },
})

const router = useRouter()

const practice = computed(() => props.projection.practice)
const aggregates = computed(() => props.projection.aggregates)
const malaSize = computed(() => practice.value.malaSize)

const percentLabel = computed(() =>
  aggregates.value.target ? formatPercent(aggregates.value.percent, { decimals: 0 }) : '—',
)

const targetLabel = computed(() =>
  aggregates.value.target === null ? 'no target' : formatCount(aggregates.value.target),
)

const remainingLabel = computed(() => {
  if (aggregates.value.target === null) return 'No target set'
  if (aggregates.value.remaining <= 0) return 'Target reached'
  return `${formatCount(aggregates.value.remaining)} remaining`
})

function open() {
  router.push({ name: 'practice-detail', params: { id: practice.value.id } })
}
</script>

<style lang="scss">
.ng-practice-card {
  cursor: pointer;
  transition: border-color 160ms ease;
  height: 100%;
  display: flex;
  flex-direction: column;

  &:hover {
    border-color: var(--ng-ink-faint);
  }
}

.ng-practice-card__body {
  padding: 18px 18px 14px;
  flex: 1;
}

.ng-practice-card__name {
  font-size: 1rem;
  line-height: 1.2;
}

.ng-practice-card__target {
  font-size: 0.85rem;
  margin-top: 2px;
}

.ng-practice-card__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
  flex-wrap: wrap;
  font-size: 0.82rem;
}

.ng-practice-card__rule {
  background: var(--ng-rule);
}

.ng-practice-card__foot {
  padding: 12px 18px 16px;
}
</style>
