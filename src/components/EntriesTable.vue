<template>
  <div class="ng-table">
    <div class="row items-center justify-between q-mb-sm">
      <h2 class="ng-section-title q-mb-none">Entries</h2>
      <div class="row q-gutter-xs">
        <q-btn flat dense no-caps size="sm" icon="download" label="CSV" @click="exportCsv" />
        <q-btn flat dense no-caps size="sm" icon="add" label="Add entry" @click="openAdd" />
      </div>
    </div>

    <q-table
      :rows="rows"
      :columns="columns"
      row-key="id"
      flat
      dense
      :pagination="pagination"
      :rows-per-page-options="[15, 30, 60, 0]"
      class="ng-entries"
    >
      <template #body-cell-practiceDate="cell">
        <q-td :props="cell">
          <span :class="{ 'ng-correction': cell.row.kind === 'correction' }">
            {{ formatMediumDate(cell.row.practiceDate) }}
          </span>
          <q-icon
            v-if="cell.row.createdAt.slice(0, 10) !== cell.row.practiceDate"
            name="history"
            size="13px"
            class="q-ml-xs ng-faint"
          >
            <q-tooltip>Logged {{ formatMediumDate(cell.row.createdAt.slice(0, 10)) }}</q-tooltip>
          </q-icon>
        </q-td>
      </template>

      <template #body-cell-count="cell">
        <q-td
          :props="cell"
          class="text-right"
          :class="{ 'ng-entries__editable': !isMeter(cell.row) }"
        >
          <span :class="{ 'ng-correction': cell.row.count < 0 }">
            {{ formatAmount(cell.row.count, practice, { signed: cell.row.count < 0 }) }}
          </span>

          <!-- A meter row's count is derived from the reading chain, so it is
               not editable here; edit the reading in the dialog instead. -->
          <q-popup-edit
            v-if="!isMeter(cell.row)"
            v-slot="scope"
            :model-value="cell.row.count"
            buttons
            label-set="Save"
            label-cancel="Cancel"
            :validate="isAmount"
            :title="`${formatMediumDate(cell.row.practiceDate)}${amountUnit(practice) ? ` — ${amountUnit(practice)}` : ''}`"
            @save="(value) => saveCount(cell.row, value)"
          >
            <!-- DurationInput types a length of time and cannot type a minus
                 sign, so a correction is edited as its size and keeps its sign. -->
            <DurationInput
              v-if="timed"
              autofocus
              :model-value="scope.value === null ? null : Math.abs(scope.value)"
              @update:model-value="
                (minutes) => (scope.value = minutes && (cell.row.count < 0 ? -minutes : minutes))
              "
              @keyup.enter="scope.set"
            />
            <q-input
              v-else
              v-model.number="scope.value"
              type="number"
              inputmode="numeric"
              dense
              autofocus
              @keyup.enter="scope.set"
            />
            <div v-if="!isAmount(scope.value)" class="ng-faint ng-entries__mode">
              Enter an amount, or delete the entry instead.
            </div>
          </q-popup-edit>
        </q-td>
      </template>

      <template #body-cell-mode="cell">
        <q-td :props="cell">
          <span class="ng-faint ng-entries__mode">{{ modeLabel(cell.row) }}</span>
        </q-td>
      </template>

      <template #body-cell-note="cell">
        <q-td :props="cell" class="ng-entries__editable">
          <span :class="{ 'ng-faint': !cell.row.note }">{{ cell.row.note || 'Add a note' }}</span>
          <q-popup-edit
            v-slot="scope"
            :model-value="cell.row.note"
            buttons
            label-set="Save"
            label-cancel="Cancel"
            title="Note"
            @save="(value) => saveNote(cell.row, value)"
          >
            <q-input v-model="scope.value" dense autofocus autogrow type="textarea" />
          </q-popup-edit>
        </q-td>
      </template>

      <template #body-cell-actions="cell">
        <q-td :props="cell" class="text-right">
          <q-btn flat dense round size="sm" icon="edit" @click="openEdit(cell.row)">
            <q-tooltip>Edit</q-tooltip>
          </q-btn>
          <q-btn flat dense round size="sm" icon="delete_outline" @click="confirmDelete(cell.row)">
            <q-tooltip>Delete</q-tooltip>
          </q-btn>
        </q-td>
      </template>

      <template #no-data>
        <div class="full-width text-center q-pa-md ng-faint">Nothing logged yet.</div>
      </template>
    </q-table>

    <p v-if="anomalies.length" class="ng-entries__anomaly">
      <q-icon name="error_outline" size="15px" class="q-mr-xs" />
      {{ anomalies.length }}
      {{ anomalies.length === 1 ? 'counter reading is' : 'counter readings are' }}
      lower than the one before, so
      {{ anomalies.length === 1 ? 'its delta is' : 'their deltas are' }}
      negative. That usually means the counter was reset or a digit was mistyped — edit the reading,
      or leave it if the reduction was intended.
    </p>

    <EntryDialog
      v-model="dialogOpen"
      :practice="practice"
      :entry="editing"
      @saved="$emit('changed')"
    />
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import DurationInput from './DurationInput.vue'
import EntryDialog from './EntryDialog.vue'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import { formatCount, formatMediumDate } from '../domain/formatting.js'
import { amountUnit, formatAmount, isTimed } from '../domain/amounts.js'
import { meterAnomalies } from '../domain/counting.js'
import { entriesToCsv } from '../infrastructure/backup/exportImport.js'
import { saveFile } from '../infrastructure/backup/fileSystem.js'

const props = defineProps({
  practice: { type: Object, required: true },
  entries: { type: Array, required: true },
})

defineEmits(['changed'])

const $q = useQuasar()
const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const dialogOpen = ref(false)
const editing = ref(null)
const pagination = ref({ sortBy: 'practiceDate', descending: true, rowsPerPage: 15 })

/** Newest first: the recent end of a years-long record is the useful end. */
const rows = computed(() => [...props.entries].reverse())

const timed = computed(() => isTimed(props.practice))

const anomalies = computed(() => meterAnomalies(props.entries))

const columns = computed(() => {
  const list = [
    { name: 'practiceDate', label: 'Day', field: 'practiceDate', align: 'left', sortable: true },
    {
      name: 'count',
      label: timed.value ? 'Time' : props.practice.unit || 'Count',
      field: 'count',
      align: 'right',
      sortable: true,
    },
    { name: 'mode', label: 'Entered as', field: 'inputMode', align: 'left' },
    {
      name: 'durationMinutes',
      label: 'Minutes',
      field: 'durationMinutes',
      align: 'right',
      format: (value) => (value ? String(value) : '—'),
      sortable: true,
    },
    {
      name: 'sessionLabel',
      label: 'Session',
      field: 'sessionLabel',
      align: 'left',
      format: (v) => v || '',
    },
    { name: 'note', label: 'Note', field: 'note', align: 'left' },
    { name: 'actions', label: '', field: 'id', align: 'right' },
  ]
  // A timed practice's entry is its time; a second column would say it twice.
  return timed.value ? list.filter((column) => column.name !== 'durationMinutes') : list
})

function isMeter(entry) {
  return entry.inputMode === 'meter'
}

/** Nought is not an edit: emptying the field must not erase what was logged. */
function isAmount(value) {
  return Math.round(Number(value) || 0) !== 0
}

/**
 * Inline edits go through the same store action as the dialog, so a corrected
 * count is stamped, marked dirty and replicated exactly like any other write.
 */
async function saveCount(entry, value) {
  const count = Math.round(Number(value))
  if (!isAmount(count) || count === entry.count) return
  await practiceStore.updateEntry(entry.id, {
    count,
    inputValue: count,
    kind: count < 0 ? 'correction' : entry.kind,
  })
  syncStore.requestSync('write')
}

async function saveNote(entry, value) {
  if (value === entry.note) return
  await practiceStore.updateEntry(entry.id, { note: value || '' })
  syncStore.requestSync('write')
}

function modeLabel(entry) {
  if (entry.inputMode === 'meter') return `counter ${formatCount(entry.meterReading)}`
  return entry.kind === 'correction' ? 'correction' : timed.value ? 'time' : 'count'
}

function openAdd() {
  editing.value = null
  dialogOpen.value = true
}

function openEdit(entry) {
  editing.value = entry
  dialogOpen.value = true
}

/**
 * Deleting is a tombstone, not a removal — but the practitioner does not need
 * to know that, only that it can be undone.
 */
function confirmDelete(entry) {
  $q.dialog({
    title: 'Delete this entry?',
    message: [
      formatMediumDate(entry.practiceDate),
      [formatAmount(entry.count, props.practice), amountUnit(props.practice)]
        .filter(Boolean)
        .join(' '),
    ].join(' · '),
    ok: { label: 'Delete', color: 'negative', unelevated: true, noCaps: true },
    cancel: { label: 'Keep', flat: true, noCaps: true },
  }).onOk(async () => {
    await practiceStore.deleteEntry(entry.id)
    syncStore.requestSync('write')
  })
}

async function exportCsv() {
  const csv = entriesToCsv(props.entries, [props.practice])
  const slug = props.practice.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  try {
    await saveFile(`ngondro-${slug}.csv`, csv, 'text/csv')
  } catch (error) {
    $q.notify({ message: String(error?.message || error), color: 'negative', textColor: 'white' })
  }
}
</script>

<style lang="scss">
.ng-entries {
  background: transparent;

  .q-table__bottom {
    border-top: 1px solid var(--ng-rule);
  }
  thead tr th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--ng-paper-raised);
  }
}

.ng-entries__editable {
  cursor: text;

  &:hover {
    background: rgba(110, 91, 72, 0.06);
  }
}

.ng-entries__mode {
  font-size: 0.76rem;
}

.ng-entries__anomaly {
  margin: 10px 0 0;
  padding: 9px 12px;
  border-left: 2px solid rgba(193, 135, 59, 0.6);
  background: rgba(193, 135, 59, 0.07);
  font-size: 0.79rem;
  line-height: 1.55;
  max-width: 72ch;
  color: var(--ng-ink-soft);
}
</style>
