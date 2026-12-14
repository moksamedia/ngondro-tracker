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
        <tr v-for="row in rows" :key="row.id" class="ng-today__row">
          <td class="ng-today__name">
            <span class="ng-swatch" :style="{ background: row.color }" />
            <router-link :to="{ name: 'practice-detail', params: { id: row.id } }">
              {{ row.name }}
            </router-link>
          </td>
          <td class="ng-today__column text-right ng-tnum">
            {{ formatAmount(row.logged, row.practice) }}
          </td>
          <td class="ng-today__column text-right ng-tnum ng-muted">
            <template v-if="row.required === null">—</template>
            <template v-else>
              {{ formatAmountRate(row.required, row.practice) }}
            </template>
          </td>
          <!-- A phone has no room for the columns, so it shows this instead. -->
          <td class="ng-today__summary ng-muted ng-tnum">{{ summaryFor(row) }}</td>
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
import { formatAmount, formatAmountRate } from '../domain/amounts.js'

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
      practice: projection.practice,
      name: projection.practice.name,
      color: projection.practice.color,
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
    .map(
      (row) => `${formatAmountRate(row.perActiveDay, row.practice)} of ${row.name.toLowerCase()}`,
    )
    .join(', ')
})

/** The columns as one line. What is needed is left out when nothing is. */
function summaryFor(row) {
  const logged = `${formatAmount(row.logged, row.practice)} logged`
  if (row.required === null) return logged
  return `${logged} · ${formatAmountRate(row.required, row.practice)} needed`
}

function barTitle(row) {
  if (row.required === null) return `${formatAmount(row.logged, row.practice)} logged today`
  return `${formatAmount(row.logged, row.practice)} of about ${formatAmountRate(row.required, row.practice)} needed today`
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

  td.ng-today__summary {
    display: none;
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

// Below this the columns leave the name too little room. The practices list
// changes at the same width.
@media (max-width: 699px) {
  .ng-today__table {
    &,
    tbody {
      display: block;
    }
    thead,
    td.ng-today__column {
      display: none;
    }

    .ng-today__row {
      display: grid;
      grid-template-columns: 1fr 34%;
      align-items: center;
      column-gap: 12px;
      padding: 10px 0;
      border-top: 1px solid var(--ng-grid);
    }

    td {
      width: auto;
      padding: 0;
      border-top: none;
    }
    td.ng-today__name {
      grid-column: 1 / -1;
      font-size: 0.95rem;
    }
    td.ng-today__summary {
      display: block;
      margin-top: 2px;
      // In line with the name rather than with its swatch.
      padding-left: 19px;
      font-size: 0.84rem;
    }
  }
}
</style>
