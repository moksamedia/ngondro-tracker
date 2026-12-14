<template>
  <div class="ng-card">
    <table class="ng-practice-list" :class="{ 'ng-practice-list--repositioning': repositioning }">
      <thead>
        <tr>
          <th v-if="repositioning" class="ng-practice-list__handle-head"></th>
          <th>Practice</th>
          <th class="text-right">Progress</th>
          <th class="text-right">Target</th>
          <th class="text-right">Opening</th>
          <th>Unit</th>
          <th>Status</th>
          <th></th>
        </tr>
      </thead>
      <tbody ref="body">
        <tr v-for="(practice, index) in rows" :key="practice.id" class="ng-practice-list__row">
          <td v-if="repositioning" class="ng-practice-list__handle-cell">
            <!-- Not a button: Firefox will not start a drag from inside one. -->
            <span
              class="ng-practice-list__handle"
              role="button"
              tabindex="0"
              :data-handle="practice.id"
              :aria-label="`Move ${practice.name}, position ${index + 1} of ${rows.length}. Use the up and down arrow keys.`"
              @keydown.up.prevent="moveByKey(index, -1)"
              @keydown.down.prevent="moveByKey(index, 1)"
            >
              <q-icon name="drag_indicator" size="22px" />
            </span>
          </td>
          <td class="ng-practice-list__name-cell">
            <router-link
              :to="{ name: 'practice-detail', params: { id: practice.id } }"
              class="ng-practice-list__name"
            >
              <span class="ng-swatch" :style="{ background: practice.color }" />
              {{ practice.name }}
            </router-link>
          </td>
          <td class="ng-practice-list__column text-right ng-tnum">{{ progressFor(practice) }}</td>
          <td class="ng-practice-list__column text-right ng-tnum">
            {{ practice.targetCount ? formatAmount(practice.targetCount, practice) : '—' }}
          </td>
          <td class="ng-practice-list__column text-right ng-tnum ng-faint">
            {{ practice.openingBalance ? formatAmount(practice.openingBalance, practice) : '—' }}
          </td>
          <td class="ng-practice-list__column ng-faint">{{ unitFor(practice) }}</td>
          <td class="ng-practice-list__column">
            <span class="ng-chip">{{ practice.status }}</span>
          </td>
          <!-- A phone has no room for the columns, so it shows this instead. -->
          <td class="ng-practice-list__summary ng-muted ng-tnum">
            <span>{{ summaryFor(practice) }}</span>
            <span v-if="practice.status !== 'active'" class="ng-chip">{{ practice.status }}</span>
          </td>
          <td class="ng-practice-list__edit text-right">
            <q-btn
              flat
              dense
              round
              size="sm"
              icon="edit"
              :aria-label="`Edit ${practice.name}`"
              @click="emit('edit', practice)"
            >
              <q-tooltip>Edit</q-tooltip>
            </q-btn>
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <div v-if="practices.length > 1" class="row items-center q-gutter-sm q-mt-sm">
    <q-btn
      :outline="!repositioning"
      :unelevated="repositioning"
      no-caps
      color="primary"
      :icon="repositioning ? 'check' : 'swap_vert'"
      :label="repositioning ? 'Done' : 'Reposition'"
      @click="repositioning = !repositioning"
    />
    <span v-if="repositioning" class="ng-faint ng-practice-list__hint">
      Drag a practice by its handle.
    </span>
  </div>
</template>

<script setup>
/**
 * Every practice with its settings, in the order used everywhere else.
 *
 * A table where there is room for one, two lines a practice on a phone. The
 * order is changed only while repositioning, so that scrolling the list with a
 * thumb cannot move anything.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Sortable from 'sortablejs'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import { amountUnit, formatAmount, isTimed } from '../domain/amounts.js'
import { formatPercent } from '../domain/formatting.js'

const props = defineProps({
  practices: { type: Array, required: true },
})

const emit = defineEmits(['edit'])

const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const body = ref(null)
const repositioning = ref(false)

/** The order just chosen, shown until the store has saved and reloaded it. */
const chosenOrder = ref(null)

const rows = computed(() => {
  if (!chosenOrder.value) return props.practices
  const position = new Map(chosenOrder.value.map((id, index) => [id, index]))
  const last = position.size
  return [...props.practices].sort(
    (a, b) => (position.get(a.id) ?? last) - (position.get(b.id) ?? last),
  )
})

async function move(from, to) {
  if (from === to || to < 0 || to >= rows.value.length) return
  const order = rows.value.map((practice) => practice.id)
  order.splice(to, 0, ...order.splice(from, 1))
  chosenOrder.value = order
  try {
    await practiceStore.reorderPractices(order)
    syncStore.requestSync('write')
  } finally {
    // A later move may have been made while this one was saving.
    if (chosenOrder.value === order) chosenOrder.value = null
  }
}

/** Moving the row in the page drops the focus, and the next key needs it. */
async function moveByKey(index, direction) {
  const { id } = rows.value[index]
  const saved = move(index, index + direction)
  await nextTick()
  body.value?.querySelector(`[data-handle="${id}"]`)?.focus()
  await saved
}

let sortable = null

function startDragging() {
  let nextRow = null
  sortable = Sortable.create(body.value, {
    handle: '.ng-practice-list__handle',
    draggable: '.ng-practice-list__row',
    ghostClass: 'ng-practice-list__row--placeholder',
    animation: 150,
    onChoose: ({ item }) => {
      nextRow = item.nextSibling
    },
    onEnd: ({ item, from, oldDraggableIndex, newDraggableIndex }) => {
      // Vue keeps track of where each row is, so the row goes back to where it
      // was and the new order is left for Vue to draw.
      from.insertBefore(item, nextRow)
      move(oldDraggableIndex, newDraggableIndex)
    },
  })
}

function stopDragging() {
  sortable?.destroy()
  sortable = null
}

watch(repositioning, (on) => (on ? startDragging() : stopDragging()), { flush: 'post' })
onBeforeUnmount(stopDragging)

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

/** The columns as one line, leaving out whatever there is nothing to say about. */
function summaryFor(practice) {
  const projection = practiceStore.projectionFor(practice.id)
  if (!projection) return '—'
  const { displayTotal, target, percent } = projection.aggregates
  const amount = [formatAmount(displayTotal, practice)]
  if (target !== null) amount.push('of', formatAmount(target, practice))
  if (amountUnit(practice)) amount.push(amountUnit(practice))

  const parts = [amount.join(' ')]
  if (target !== null) parts.push(formatPercent(percent, { decimals: 0 }))
  if (practice.openingBalance) {
    parts.push(`opening ${formatAmount(practice.openingBalance, practice)}`)
  }
  return parts.join(' · ')
}
</script>

<style lang="scss">
.ng-practice-list {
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

  td {
    padding: 9px 10px;
    vertical-align: middle;
  }
  td.ng-practice-list__column.ng-tnum {
    white-space: nowrap;
  }
  td.ng-practice-list__summary {
    display: none;
  }

  tbody tr:not(:last-child) {
    border-bottom: 1px solid var(--ng-grid);
  }
  tbody tr:hover {
    background: rgba(110, 91, 72, 0.04);
  }
}

.ng-practice-list__name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ng-ink);
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }
}

.ng-practice-list__handle-head {
  width: 44px;
}

.ng-practice-list__handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 4px;
  color: var(--ng-ink-faint);
  cursor: grab;
  // Otherwise the page scrolls under the thumb instead of the row moving.
  touch-action: none;
}

.ng-practice-list__hint {
  font-size: 0.8rem;
}

// Where the row being dragged will land.
.ng-practice-list__row--placeholder {
  opacity: 0.35;
}

// The copy that follows a finger. Lifted out of the table, so it needs its own
// background and layout.
.ng-practice-list .sortable-fallback {
  display: table;
  background: var(--ng-paper-raised);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}

// Below this the columns do not fit.
@media (max-width: 699px) {
  .ng-practice-list {
    &,
    tbody {
      display: block;
    }
    thead,
    td.ng-practice-list__column {
      display: none;
    }

    .ng-practice-list__row {
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: center;
      padding: 10px 8px 12px 14px;
    }

    td {
      padding: 0;
    }
    td.ng-practice-list__name-cell {
      font-size: 0.98rem;
    }
    td.ng-practice-list__summary {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
      grid-row: 2;
      grid-column: 1;
      margin-top: 3px;
      // In line with the name rather than with its swatch.
      padding-left: 19px;
      font-size: 0.84rem;
    }
    td.ng-practice-list__edit {
      grid-row: 1 / span 2;
      grid-column: 2;
    }
    .ng-practice-list__edit .q-btn {
      min-width: 40px;
      min-height: 40px;
    }
  }

  .ng-practice-list--repositioning {
    .ng-practice-list__row {
      grid-template-columns: 44px 1fr auto;
      padding-left: 4px;
    }
    td.ng-practice-list__handle-cell {
      grid-row: 1 / span 2;
      grid-column: 1;
    }
    td.ng-practice-list__summary {
      grid-column: 2;
    }
    td.ng-practice-list__edit {
      grid-column: 3;
    }
  }
}
</style>
