<template>
  <div class="ng-today">
    <div class="ng-label q-mb-sm">Today</div>

    <div v-if="!rows.length" class="ng-faint ng-today__empty">No active practices.</div>

    <table v-else class="ng-today__table">
      <thead>
        <tr>
          <th></th>
          <th class="text-right">Logged</th>
          <th class="text-right">Needed</th>
          <th class="ng-today__bar-head"></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td class="ng-today__name">
            <span class="ng-swatch" :style="{ background: row.color }" />
            <router-link :to="{ name: 'practice-detail', params: { id: row.id } }">
              {{ row.name }}
            </router-link>
          </td>
          <td class="text-right ng-tnum">
            {{ formatCount(row.logged) }}
            <div v-if="row.malaSize" class="ng-faint ng-today__sub">
              {{ formatMalas(row.logged, row.malaSize) }}
            </div>
          </td>
          <td class="text-right ng-tnum ng-muted">
            <template v-if="row.required === null">—</template>
            <template v-else>
              {{ formatRate(row.required, { decimals: 0 }) }}
              <div v-if="row.malaSize" class="ng-faint ng-today__sub">
                {{ formatRate(row.required / row.malaSize) }} ma
              </div>
            </template>
          </td>
          <td class="ng-today__bar-cell">
            <div class="ng-today__bar" :title="barTitle(row)">
              <div
                class="ng-today__bar-fill"
                :style="{ width: `${Math.min(100, row.ratio * 100)}%`, background: row.color }"
              />
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <p v-if="anyRequired" class="ng-faint ng-today__note">
      “Needed” is the daily figure that reaches each target date. On the days you practise you would
      need {{ activeDayNote }}.
    </p>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { formatCount, formatRate } from '../domain/formatting.js'
import { formatMalas } from '../domain/counting.js'

const props = defineProps({
  projections: { type: Array, required: true },
  todayTotals: { type: Map, required: true },
})

const rows = computed(() =>
  props.projections.map((projection) => {
    const logged = props.todayTotals.get(projection.practice.id) || 0
    const required = projection.pace && !projection.pace.overdue ? projection.pace.perDay : null
    return {
      id: projection.practice.id,
      name: projection.practice.name,
      color: projection.practice.color,
      malaSize: projection.practice.malaSize,
      logged,
      required,
      perActiveDay: projection.pace?.perActiveDay ?? null,
      ratio: required && required > 0 ? logged / required : logged > 0 ? 1 : 0,
    }
  }),
)

const anyRequired = computed(() => rows.value.some((row) => row.required !== null))

/**
 * The honest figure, kept in view: someone who practises four days a week
 * needs roughly 700 on the days they sit down, not the 400/day the naive
 * arithmetic suggests.
 */
const activeDayNote = computed(() => {
  const withPace = rows.value.filter((row) => row.perActiveDay)
  if (!withPace.length) return 'more'
  return withPace
    .map((row) => `${formatRate(row.perActiveDay, { decimals: 0 })} of ${row.name.toLowerCase()}`)
    .join(', ')
})

function barTitle(row) {
  if (row.required === null) return `${formatCount(row.logged)} logged today`
  return `${formatCount(row.logged)} of about ${formatRate(row.required, { decimals: 0 })} needed today`
}
</script>

<style lang="scss">
.ng-today__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;

  th {
    font-size: 0.68rem;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--ng-ink-faint);
    font-weight: 500;
    padding: 0 0 6px;
  }

  td {
    padding: 7px 0;
    border-top: 1px solid var(--ng-grid);
    vertical-align: middle;
  }

  td + td,
  th + th {
    padding-left: 12px;
  }
}

.ng-today__name {
  display: flex;
  align-items: center;
  gap: 8px;

  a {
    color: var(--ng-ink);
    text-decoration: none;
  }
  a:hover {
    text-decoration: underline;
  }
}

.ng-today__sub {
  font-size: 0.72rem;
  line-height: 1.3;
}

.ng-today__bar-head {
  width: 34%;
}
.ng-today__bar-cell {
  width: 34%;
}

.ng-today__bar {
  height: 5px;
  border-radius: 3px;
  background: var(--ng-grid);
  overflow: hidden;
}

.ng-today__bar-fill {
  height: 100%;
  border-radius: 3px;
  opacity: 0.85;
  transition: width 320ms ease-out;
}

.ng-today__note {
  font-size: 0.75rem;
  line-height: 1.5;
  margin: 12px 0 0;
  max-width: 52ch;
}

.ng-today__empty {
  font-size: 0.85rem;
}
</style>
