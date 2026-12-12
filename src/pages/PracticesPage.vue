<template>
  <q-page>
    <div class="ng-page-wrap">
      <div class="row items-center justify-between q-mb-md">
        <h1 class="ng-title ng-practices__title">Practices</h1>
        <div class="row q-gutter-sm">
          <q-btn
            v-if="!practiceStore.practices.length"
            flat
            no-caps
            color="primary"
            label="Seed from a preset"
            :to="{ name: 'overview' }"
          />
          <q-btn flat no-caps color="primary" label="Add a level" @click="levelOpen = true" />
          <q-btn unelevated color="primary" no-caps icon="add" label="Add practice" @click="add" />
        </div>
      </div>

      <div v-if="!practiceStore.practices.length" class="ng-card q-pa-lg ng-muted">
        No practices yet.
      </div>

      <div v-else class="ng-card">
        <table class="ng-practices__table">
          <thead>
            <tr>
              <th class="ng-practices__drag-head"></th>
              <th>Practice</th>
              <th class="text-right">Progress</th>
              <th class="text-right">Target</th>
              <th class="text-right">Opening</th>
              <th>Unit</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(practice, index) in practices" :key="practice.id">
              <td class="ng-practices__drag">
                <q-btn
                  flat
                  dense
                  round
                  size="sm"
                  icon="keyboard_arrow_up"
                  :disable="index === 0"
                  :aria-label="`Move ${practice.name} up`"
                  @click="move(index, -1)"
                />
                <q-btn
                  flat
                  dense
                  round
                  size="sm"
                  icon="keyboard_arrow_down"
                  :disable="index === practices.length - 1"
                  :aria-label="`Move ${practice.name} down`"
                  @click="move(index, 1)"
                />
              </td>
              <td>
                <router-link
                  :to="{ name: 'practice-detail', params: { id: practice.id } }"
                  class="ng-practices__name"
                >
                  <span class="ng-swatch" :style="{ background: practice.color }" />
                  {{ practice.name }}
                </router-link>
              </td>
              <td class="text-right ng-tnum">{{ progressFor(practice) }}</td>
              <td class="text-right ng-tnum">
                {{ practice.targetCount ? formatAmount(practice.targetCount, practice) : '—' }}
              </td>
              <td class="text-right ng-tnum ng-faint">
                {{
                  practice.openingBalance ? formatAmount(practice.openingBalance, practice) : '—'
                }}
              </td>
              <td class="ng-faint">{{ unitFor(practice) }}</td>
              <td>
                <span class="ng-chip">{{ practice.status }}</span>
              </td>
              <td class="text-right">
                <q-btn flat dense round size="sm" icon="edit" @click="edit(practice)">
                  <q-tooltip>Edit</q-tooltip>
                </q-btn>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="ng-practices__note ng-faint">
        Order here is the order practices appear everywhere else. Archived practices keep their
        history and stay out of the overview.
      </p>

      <PracticeForm v-model="formOpen" :practice="selected" />
      <LevelDialog v-model="levelOpen" />
    </div>
  </q-page>
</template>

<script setup>
import { computed, ref } from 'vue'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import LevelDialog from '../components/LevelDialog.vue'
import PracticeForm from '../components/PracticeForm.vue'
import { amountUnit, formatAmount, isTimed } from '../domain/amounts.js'
import { formatPercent } from '../domain/formatting.js'

const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const formOpen = ref(false)
const levelOpen = ref(false)
const selected = ref(null)

const practices = computed(() => practiceStore.practices)

function progressFor(practice) {
  const projection = practiceStore.projectionFor(practice.id)
  if (!projection) return '—'
  const { displayTotal, target, percent } = projection.aggregates
  if (target === null) return formatAmount(displayTotal, practice)
  return `${formatAmount(displayTotal, practice)} · ${formatPercent(percent, { decimals: 0 })}`
}

/** Time carries its unit in the figure, so the column names the kind instead. */
function unitFor(practice) {
  return isTimed(practice) ? 'time' : amountUnit(practice)
}

function add() {
  selected.value = null
  formOpen.value = true
}

function edit(practice) {
  selected.value = practice
  formOpen.value = true
}

async function move(index, direction) {
  const ordered = practices.value.map((practice) => practice.id)
  const target = index + direction
  if (target < 0 || target >= ordered.length) return
  ;[ordered[index], ordered[target]] = [ordered[target], ordered[index]]
  await practiceStore.reorderPractices(ordered)
  syncStore.requestSync('write')
}
</script>

<style lang="scss">
.ng-practices__title {
  font-size: 1.35rem;
  margin: 0;
}

.ng-practices__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;

  th {
    font-size: 0.68rem;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--ng-ink-faint);
    font-weight: 500;
    text-align: left;
    padding: 12px 10px;
    border-bottom: 1px solid var(--ng-rule);
  }
  th.text-right {
    text-align: right;
  }

  td.ng-tnum {
    white-space: nowrap;
  }

  td {
    padding: 9px 10px;
    border-bottom: 1px solid var(--ng-grid);
    vertical-align: middle;
  }

  tbody tr:last-child td {
    border-bottom: none;
  }
  tbody tr:hover {
    background: rgba(110, 91, 72, 0.04);
  }
}

.ng-practices__drag-head {
  width: 74px;
}
.ng-practices__drag {
  white-space: nowrap;
}

.ng-practices__name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ng-ink);
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }
}

.ng-practices__note {
  font-size: 0.78rem;
  margin-top: 14px;
  max-width: 60ch;
  line-height: 1.55;
}
</style>
