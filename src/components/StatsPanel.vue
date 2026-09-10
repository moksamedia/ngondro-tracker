<template>
  <div class="ng-stats">
    <!-- Consistency leads. Ngöndro runs for years, and a UI that makes one
         missed day feel like a broken chain is working against the practice —
         so the streak sits below, stated plainly and never warned about. -->
    <div class="ng-stats__lead">
      <div class="ng-label">Consistency</div>
      <div class="ng-figure ng-figure--xl">
        {{ formatPercent(aggregates.consistency, { decimals: 0 }) }}
      </div>
      <div class="ng-muted ng-stats__lead-note">
        {{ formatCount(aggregates.activeDays) }} days of practice across
        {{ formatCount(aggregates.elapsedDays) }} days since
        {{ formatMediumDate(aggregates.start) }}
      </div>
    </div>

    <dl class="ng-stats__grid">
      <div v-for="stat in stats" :key="stat.label" class="ng-stats__item">
        <dt class="ng-label">{{ stat.label }}</dt>
        <dd class="ng-figure ng-figure--md">{{ stat.value }}</dd>
        <div v-if="stat.note" class="ng-faint ng-stats__note">{{ stat.note }}</div>
      </div>
    </dl>

    <details class="ng-stats__rates">
      <summary class="ng-faint">How the four rates differ</summary>
      <p>
        <strong>Recent pace</strong> is a weighted average that leans on the last few weeks — it
        tracks a change of pace without lurching after one long session, and it is what the
        completion estimate uses. <strong>Last {{ rates.recentWindowDays }} days</strong> is a plain
        average over a fixed window. <strong>Since you started</strong> includes every gap, which
        makes it the most conservative of the four. <strong>Per active day</strong> ignores the gaps
        entirely and describes only the days you sat down.
      </p>
    </details>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { formatCount, formatMediumDate, formatPercent, formatRate } from '../domain/formatting.js'
import { formatMalas } from '../domain/counting.js'

const props = defineProps({
  projection: { type: Object, required: true },
})

const aggregates = computed(() => props.projection.aggregates)
const rates = computed(() => props.projection.rates)
const statistics = computed(() => props.projection.statistics)
const streaks = computed(() => props.projection.streaks)
const malaSize = computed(() => props.projection.practice.malaSize)

const perDay = (value) =>
  malaSize.value ? `${formatRate(value / malaSize.value)} malas a day` : null

const stats = computed(() => {
  const list = [
    {
      label: 'Recent pace',
      value: `${formatRate(rates.value.ewma, { decimals: 0 })}/day`,
      note: perDay(rates.value.ewma),
    },
    {
      label: `Last ${rates.value.recentWindowDays} days`,
      value: `${formatRate(rates.value.recent, { decimals: 0 })}/day`,
    },
    {
      label: 'Since you started',
      value: `${formatRate(rates.value.overall, { decimals: 0 })}/day`,
    },
    {
      label: 'Per active day',
      value: `${formatRate(rates.value.active, { decimals: 0 })}`,
      note: 'on days you practise',
    },
    {
      label: 'Best day',
      value: statistics.value.bestDay ? formatCount(statistics.value.bestDay.count) : '—',
      note: statistics.value.bestDay ? formatMediumDate(statistics.value.bestDay.date) : null,
    },
    {
      label: 'Average session',
      value: formatRate(statistics.value.averageSession, { decimals: 0 }),
      note: malaSize.value
        ? formatMalas(statistics.value.averageSession, malaSize.value, { long: true })
        : null,
    },
    {
      label: 'Current streak',
      value: `${formatCount(streaks.value.current)} ${streaks.value.current === 1 ? 'day' : 'days'}`,
      note: `longest ${formatCount(streaks.value.longest)}`,
    },
    {
      label: 'Entries',
      value: formatCount(statistics.value.entryCount),
      note: statistics.value.correctionCount
        ? `${statistics.value.correctionCount} correction${statistics.value.correctionCount === 1 ? '' : 's'}`
        : null,
    },
  ]

  // Time only appears where it was actually recorded — an empty "0 minutes"
  // reads as a failure to log rather than an absence of the question.
  if (statistics.value.sessionsWithDuration > 0) {
    list.push({
      label: 'Time logged',
      value: formatHours(statistics.value.totalMinutes),
      note: `${Math.round(statistics.value.averageMinutes)} min average, across ${statistics.value.sessionsWithDuration} sessions`,
    })
  }

  if (aggregates.value.openingBalance > 0) {
    list.push({
      label: 'Opening balance',
      value: formatCount(aggregates.value.openingBalance),
      note: 'counted toward progress, excluded from every rate',
    })
  }

  return list
})

function formatHours(minutes) {
  if (minutes < 90) return `${Math.round(minutes)} min`
  const hours = minutes / 60
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} hrs`
}
</script>

<style lang="scss">
.ng-stats__lead {
  margin-bottom: 18px;
}

.ng-stats__lead-note {
  font-size: 0.85rem;
  margin-top: 4px;
  max-width: 44ch;
  line-height: 1.5;
}

.ng-stats__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 16px 20px;
  margin: 0;
  padding-top: 16px;
  border-top: 1px solid var(--ng-rule);
}

.ng-stats__item dd {
  margin: 3px 0 0;
}
.ng-stats__note {
  font-size: 0.73rem;
  line-height: 1.35;
  margin-top: 2px;
}

.ng-stats__rates {
  margin-top: 18px;
  font-size: 0.8rem;

  summary {
    cursor: pointer;
    font-size: 0.78rem;
  }
  p {
    margin: 8px 0 0;
    line-height: 1.6;
    max-width: 68ch;
    color: var(--ng-ink-soft);
  }
}
</style>
