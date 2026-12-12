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
import { formatCount, formatMediumDate, formatPercent } from '../domain/formatting.js'
import { formatAmount, formatAmountRate, isTimed } from '../domain/amounts.js'

const props = defineProps({
  projection: { type: Object, required: true },
})

const practice = computed(() => props.projection.practice)
const timed = computed(() => isTimed(practice.value))
const aggregates = computed(() => props.projection.aggregates)
const rates = computed(() => props.projection.rates)
const statistics = computed(() => props.projection.statistics)
const streaks = computed(() => props.projection.streaks)
const stats = computed(() => {
  const list = [
    {
      label: 'Recent pace',
      value: `${rate(rates.value.ewma)}/day`,
    },
    {
      label: `Last ${rates.value.recentWindowDays} days`,
      value: `${rate(rates.value.recent)}/day`,
    },
    {
      label: 'Since you started',
      value: `${rate(rates.value.overall)}/day`,
    },
    {
      label: 'Per active day',
      value: rate(rates.value.active),
      note: 'on days you practise',
    },
    {
      label: 'Best day',
      value: statistics.value.bestDay
        ? formatAmount(statistics.value.bestDay.count, practice.value)
        : '—',
      note: statistics.value.bestDay ? formatMediumDate(statistics.value.bestDay.date) : null,
    },
    {
      label: 'Average session',
      value: rate(statistics.value.averageSession),
      note: timed.value
        ? 'across sessions with positive time'
        : 'across sessions with a positive count',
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
  // A timed practice's entries are the time, so there is nothing separate to add.
  if (!timed.value && statistics.value.sessionsWithDuration > 0) {
    list.push({
      label: 'Time logged',
      value: formatHours(statistics.value.totalMinutes),
      note: `${Math.round(statistics.value.averageMinutes)} min average, across ${statistics.value.sessionsWithDuration} sessions`,
    })
  }

  if (aggregates.value.openingBalance > 0) {
    list.push({
      label: 'Opening balance',
      value: formatAmount(aggregates.value.openingBalance, practice.value),
      note: 'counted toward progress, excluded from every rate',
    })
  }

  return list
})

const rate = (value) => formatAmountRate(value, practice.value)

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
