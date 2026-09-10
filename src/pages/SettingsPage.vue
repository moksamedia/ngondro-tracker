<template>
  <q-page>
    <div class="ng-page-wrap ng-settings">
      <h1 class="ng-title ng-practices__title q-mb-lg">Settings &amp; data</h1>

      <!-- ---------------------------------------------------- practice ---- -->
      <section class="ng-panel">
        <h2 class="ng-section-title">Practice</h2>

        <div class="row q-col-gutter-md">
          <div class="col-12 col-sm-6 col-md-3">
            <q-input
              :model-value="values.dayStartHour"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Day starts at"
              suffix=":00"
              @update:model-value="(v) => save('dayStartHour', clampHour(v))"
            />
            <p class="ng-settings__hint">
              A session logged before this hour counts toward the previous day.
            </p>
          </div>

          <div class="col-12 col-sm-6 col-md-3">
            <q-select
              :model-value="values.weekStart"
              :options="[
                { label: 'Monday', value: 'monday' },
                { label: 'Sunday', value: 'sunday' },
              ]"
              outlined
              dense
              emit-value
              map-options
              label="Week starts"
              @update:model-value="(v) => save('weekStart', v)"
            />
          </div>

          <div class="col-12 col-sm-6 col-md-3">
            <q-input
              :model-value="values.restDayAllowance"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Rest days allowed"
              @update:model-value="
                (v) => save('restDayAllowance', Math.max(0, Math.trunc(Number(v) || 0)))
              "
            />
            <p class="ng-settings__hint">Missed days a streak tolerates before it restarts.</p>
          </div>

          <div class="col-12 col-sm-6 col-md-3">
            <q-input :model-value="timeZone" outlined dense readonly label="Time zone" />
            <p class="ng-settings__hint">
              Taken from this device. Entries keep the day they were logged on.
            </p>
          </div>
        </div>

        <div class="row q-col-gutter-md q-mt-xs">
          <div class="col-12 col-sm-6 col-md-3">
            <q-input
              :model-value="values.defaultTargetCount"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Default target"
              @update:model-value="(v) => save('defaultTargetCount', Number(v) || null)"
            />
          </div>
          <div class="col-12 col-sm-6 col-md-3">
            <q-input
              :model-value="values.defaultMalaSize"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Default mala size"
              @update:model-value="(v) => save('defaultMalaSize', Number(v) || 108)"
            />
          </div>
          <div class="col-12 col-sm-6 col-md-3">
            <q-input
              :model-value="values.recentWindowDays"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Recent window (days)"
              @update:model-value="(v) => save('recentWindowDays', Math.max(1, Number(v) || 30))"
            />
          </div>
          <div class="col-12 col-sm-6 col-md-3">
            <q-input
              :model-value="values.ewmaHalfLifeDays"
              outlined
              dense
              type="number"
              inputmode="numeric"
              label="Pace half-life (days)"
              @update:model-value="(v) => save('ewmaHalfLifeDays', Math.max(1, Number(v) || 21))"
            />
          </div>
        </div>
      </section>

      <!-- ------------------------------------------------------ storage ---- -->
      <section class="ng-panel q-mt-lg">
        <h2 class="ng-section-title">Storage on this device</h2>

        <div class="row items-center q-gutter-sm">
          <q-icon :name="persistIcon" size="18px" />
          <span>{{ persistLabel }}</span>
          <q-btn
            v-if="persisted !== true"
            flat
            dense
            no-caps
            size="sm"
            color="primary"
            label="Request persistent storage"
            @click="requestPersist"
          />
        </div>

        <p class="ng-settings__hint ng-settings__hint--wide">
          Without persistent storage a browser may clear this database on its own — Safari does so
          after roughly a week of inactivity, which for a practice logged a few times a week is an
          entirely ordinary gap. Keep a backup regardless: sync copies data between devices, but it
          copies mistakes just as faithfully.
        </p>

        <p v-if="estimate" class="ng-faint ng-settings__hint">
          Using {{ formatBytes(estimate.usage) }} of about
          {{ formatBytes(estimate.quota) }} available.
        </p>
      </section>

      <!-- ------------------------------------------------------- backup ---- -->
      <section class="ng-panel q-mt-lg">
        <h2 class="ng-section-title">Backup</h2>

        <div class="ng-settings__backup-state" :class="`ng-backup-nudge--${urgency}`">
          {{ backupStateLabel }}
        </div>

        <div class="row q-gutter-sm q-mt-md">
          <q-btn
            unelevated
            color="primary"
            no-caps
            icon="download"
            label="Export JSON"
            @click="exportJson"
          />
          <q-btn outline no-caps icon="upload" label="Import JSON" @click="pickImportFile" />
          <q-btn outline no-caps icon="table_view" label="Export CSV" @click="exportCsv" />
        </div>

        <input
          ref="fileInput"
          type="file"
          accept="application/json,.json"
          hidden
          @change="onFilePicked"
        />

        <template v-if="supportsFolder">
          <q-separator class="q-my-md" />
          <div class="ng-label q-mb-xs">Automatic snapshots</div>
          <div class="row items-center q-gutter-sm">
            <q-btn outline no-caps icon="folder_open" :label="folderLabel" @click="chooseFolder" />
            <q-btn
              v-if="hasFolder"
              flat
              no-caps
              size="sm"
              label="Back up now"
              :loading="backingUp"
              @click="backupNow"
            />
            <q-btn
              v-if="hasFolder"
              flat
              dense
              no-caps
              size="sm"
              class="ng-faint"
              label="Forget folder"
              @click="save('backupDirHandle', null)"
            />
          </div>
          <p class="ng-settings__hint ng-settings__hint--wide">
            A snapshot is written once a day. Pointing this at a synced folder gives durable
            off-device backup with no server involved — and it is the one copy a mistake in this
            application cannot reach back and overwrite. Older snapshots are thinned out: every one
            from the last fortnight, then weekly, then monthly.
          </p>
        </template>
        <p v-else class="ng-settings__hint ng-settings__hint--wide">
          This browser cannot write to a folder directly, so backups are manual downloads. Chrome
          and Edge on the desktop support automatic snapshots.
        </p>
      </section>

      <!-- --------------------------------------------------------- sync ---- -->
      <section class="ng-panel q-mt-lg">
        <h2 class="ng-section-title">Sync</h2>

        <div class="row items-center q-gutter-sm q-mb-sm">
          <q-toggle
            :model-value="syncStore.state.enabled"
            dense
            label="Sync with the server"
            @update:model-value="(v) => syncStore.saveConnection({ enabled: v })"
          />
          <q-spinner v-if="syncStore.syncing" size="16px" class="ng-faint" />
        </div>

        <div class="row q-col-gutter-md">
          <div class="col-12 col-md-5">
            <q-input
              :model-value="syncStore.state.serverUrl"
              outlined
              dense
              label="Server address"
              placeholder="Leave empty when served from the same address"
              @update:model-value="(v) => syncStore.saveConnection({ serverUrl: v })"
            />
          </div>
          <div class="col-12 col-md-7">
            <q-input
              :model-value="syncStore.state.token"
              outlined
              dense
              :type="showToken ? 'text' : 'password'"
              label="Pairing token"
              @update:model-value="(v) => syncStore.saveConnection({ token: v })"
            >
              <template #append>
                <q-btn
                  flat
                  dense
                  round
                  size="sm"
                  :icon="showToken ? 'visibility_off' : 'visibility'"
                  @click="showToken = !showToken"
                />
                <q-btn flat dense round size="sm" icon="content_copy" @click="copyToken">
                  <q-tooltip>Copy</q-tooltip>
                </q-btn>
              </template>
            </q-input>
          </div>
        </div>

        <!-- The entire auth model: one token. Pairing a second device means
             scanning or pasting it once. -->
        <div v-if="syncStore.state.token" class="ng-settings__pairing">
          <div>
            <div class="ng-label q-mb-xs">Pair another device</div>
            <p class="ng-settings__hint ng-settings__hint--wide q-mb-sm">
              Open this application on the other device and scan the code, or paste the token into
              its own Settings. There are no accounts — this token is the only credential, so treat
              it like a password.
            </p>
            <q-btn
              flat
              dense
              no-caps
              size="sm"
              :label="showQr ? 'Hide code' : 'Show code'"
              @click="toggleQr"
            />
          </div>
          <img
            v-if="showQr && qrDataUrl"
            :src="qrDataUrl"
            alt="Pairing token QR code"
            class="ng-settings__qr"
          />
        </div>

        <q-separator class="q-my-md" />

        <div class="ng-settings__sync-state">
          <span>{{ syncStateLabel }}</span>
          <span v-if="syncStore.pending" class="ng-faint">
            · {{ syncStore.pending }} unsent {{ syncStore.pending === 1 ? 'change' : 'changes' }}
          </span>
          <q-btn
            flat
            dense
            no-caps
            size="sm"
            label="Sync now"
            :disable="!syncStore.configured"
            @click="syncStore.runCycle('manual')"
          />
        </div>

        <div class="ng-settings__reset">
          <q-btn
            flat
            dense
            no-caps
            size="sm"
            label="Re-send everything to the server"
            :disable="!syncStore.configured"
            @click="confirmResync"
          />
          <p class="ng-settings__hint ng-settings__hint--wide">
            After restoring this device from a backup, the restored rows still look already-sent, so
            the server would never receive them. This marks every row unsent so they push again as
            fresh writes. Safe at any time — it sends more than necessary, never less.
          </p>
        </div>

        <p v-if="syncStore.state.lastSyncError" class="ng-faint ng-settings__hint">
          Last attempt: {{ syncStore.state.lastSyncError.message }}
        </p>

        <!-- A superseded row lost the merge fairly, but the person who made
             the losing edit has no other way to find out it is gone. Stated
             plainly and kept until dismissed — not a toast that scrolls past. -->
        <div v-if="supersede" class="ng-settings__supersede">
          <div>
            {{ supersede.what }} replaced by newer versions from another device
            {{ supersede.when }}. The copies here were older, so the newer ones won — if an edit of
            yours is missing, make it again.
          </div>
          <q-btn
            flat
            dense
            no-caps
            size="sm"
            label="Dismiss"
            @click="syncStore.dismissSupersede()"
          />
        </div>
      </section>
    </div>
  </q-page>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useQuasar } from 'quasar'
import QRCode from 'qrcode'
import { db } from '../infrastructure/db/db.js'
import { createRepositories } from '../infrastructure/db/repositories.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import {
  isPersisted,
  requestPersistentStorage,
  storageEstimate,
} from '../infrastructure/backup/persist.js'
import {
  applyImport,
  dailyTotalsToCsv,
  exportSnapshot,
  parseSnapshot,
  planImport,
  snapshotToJson,
  suggestedFilename,
} from '../infrastructure/backup/exportImport.js'
import {
  backupAge,
  backupUrgency,
  downloadFile,
  pickBackupDirectory,
  readFileAsText,
  isUsableDirectoryHandle,
  supportsDirectoryBackup,
} from '../infrastructure/backup/fileSystem.js'
import { runBackup } from '../infrastructure/backup/autoBackup.js'
import { formatDuration, formatInstantDistance } from '../domain/formatting.js'

const $q = useQuasar()
const settingsStore = useSettingsStore()
const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const repos = createRepositories(db)

const fileInput = ref(null)
const showToken = ref(false)
const showQr = ref(false)
const qrDataUrl = ref('')
const persisted = ref(null)
const estimate = ref(null)
const backingUp = ref(false)

const values = computed(() => settingsStore.values)
const timeZone = computed(() => settingsStore.timeZone)
const supportsFolder = computed(() => supportsDirectoryBackup())

onMounted(async () => {
  persisted.value = await isPersisted()
  estimate.value = await storageEstimate()
})

function save(key, value) {
  return settingsStore.set(key, value)
}

function clampHour(value) {
  return Math.min(23, Math.max(0, Math.trunc(Number(value) || 0)))
}

/* ------------------------------------------------------------- storage */

const persistIcon = computed(() =>
  persisted.value === true
    ? 'verified_user'
    : persisted.value === false
      ? 'shield'
      : 'help_outline',
)

const persistLabel = computed(() => {
  if (persisted.value === true)
    return 'Storage is persistent — the browser has agreed not to clear it.'
  if (persisted.value === false)
    return 'Storage is not persistent. The browser may clear this database.'
  return 'This browser does not report whether storage is persistent.'
})

async function requestPersist() {
  const granted = await requestPersistentStorage()
  persisted.value = granted
  await save('persistGranted', granted)
  $q.notify({
    message: granted ? 'Persistent storage granted.' : 'The browser declined persistent storage.',
    color: 'grey-9',
    textColor: 'white',
  })
}

function formatBytes(bytes) {
  if (!bytes) return '0 MB'
  const mb = bytes / (1024 * 1024)
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(1)} MB`
}

/* -------------------------------------------------------------- backup */

const age = computed(() => backupAge(values.value.lastBackupAt, settingsStore.today))
const urgency = computed(() => backupUrgency(age.value))

const backupStateLabel = computed(() => {
  if (age.value === null) return 'This device has never been backed up.'
  if (age.value === 0) return 'Backed up today.'
  return `Last backed up ${formatDuration(age.value)} ago.`
})

const hasFolder = computed(() => isUsableDirectoryHandle(values.value.backupDirHandle))

const folderLabel = computed(() =>
  hasFolder.value ? `Folder: ${values.value.backupDirHandle.name}` : 'Choose a backup folder',
)

async function exportJson() {
  const snapshot = await exportSnapshot(db)
  downloadFile(suggestedFilename(snapshot), snapshotToJson(snapshot))
  await save('lastBackupAt', snapshot.exportedAt)
}

async function exportCsv() {
  const entries = await repos.entries.listAll()
  const practices = await repos.practices.all()
  downloadFile(`ngondro-daily-totals.csv`, dailyTotalsToCsv(entries, practices), 'text/csv')
}

async function chooseFolder() {
  try {
    const handle = await pickBackupDirectory()
    await save('backupDirHandle', handle)
    await backupNow()
  } catch (error) {
    if (error?.name !== 'AbortError') notifyError(error)
  }
}

async function backupNow() {
  backingUp.value = true
  try {
    const result = await runBackup({
      db,
      settingsRepo: repos.settings,
      handle: values.value.backupDirHandle,
      today: settingsStore.today,
    })
    await settingsStore.load()
    $q.notify({
      message: `Snapshot written${result.pruned ? `, ${result.pruned} older thinned out` : ''}.`,
      color: 'grey-9',
      textColor: 'white',
    })
  } catch (error) {
    notifyError(error)
  } finally {
    backingUp.value = false
  }
}

function pickImportFile() {
  fileInput.value?.click()
}

/**
 * Import never applies silently. The plan is shown first, and rows this
 * device is ahead of are named rather than quietly dropped or quietly
 * overwritten.
 */
async function onFilePicked(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return

  try {
    const snapshot = parseSnapshot(await readFileAsText(file))
    const plan = await planImport(db, snapshot)

    if (!plan.added.length && !plan.updated.length && !plan.conflicts.length) {
      $q.notify({
        message: 'That backup is already applied — nothing to change.',
        color: 'grey-9',
        textColor: 'white',
      })
      return
    }

    const lines = [
      `${plan.added.length} new, ${plan.updated.length} updated, ${plan.unchanged.length} unchanged.`,
    ]
    if (plan.conflicts.length) {
      lines.push(
        `${plan.conflicts.length} ${plan.conflicts.length === 1 ? 'row is' : 'rows are'} ` +
          'newer on this device than in the backup. Keep what is here, or take the backup’s version?',
      )
    }
    if (plan.resurrects) {
      // Restoring after an accidental delete is exactly what a backup is for,
      // but it will propagate to every paired device, so it is said out loud.
      lines.push(
        `${plan.resurrects} of ${plan.resurrects === 1 ? 'those was' : 'those were'} deleted ` +
          'since the backup was taken; taking the backup’s version brings ' +
          `${plan.resurrects === 1 ? 'it' : 'them'} back on every device.`,
      )
    }

    $q.dialog({
      title: 'Import this backup?',
      message: lines.join(' '),
      options: plan.conflicts.length
        ? {
            type: 'radio',
            model: 'merge',
            items: [
              { label: 'Keep what is newer here', value: 'merge' },
              {
                label: plan.resurrects
                  ? `Take the backup’s version throughout, restoring ${plan.resurrects} deleted ${plan.resurrects === 1 ? 'item' : 'items'}`
                  : 'Take the backup’s version throughout',
                value: 'replace',
              },
            ],
          }
        : undefined,
      ok: { label: 'Import', color: 'primary', unelevated: true, noCaps: true },
      cancel: { label: 'Cancel', flat: true, noCaps: true },
    }).onOk(async (strategy) => {
      const result = await applyImport(db, snapshot, { strategy: strategy || 'merge' })
      await settingsStore.load()
      await practiceStore.loadAll()
      await syncStore.refreshPending()
      $q.notify({
        message: `Imported: ${result.applied.added} new, ${result.applied.updated + result.applied.overwritten} updated.`,
        color: 'grey-9',
        textColor: 'white',
      })
    })
  } catch (error) {
    notifyError(error)
  }
}

/* ---------------------------------------------------------------- sync */

const syncStateLabel = computed(() => {
  if (!syncStore.configured) return 'Not paired with a server.'
  if (!syncStore.state.enabled) return 'Sync is switched off.'
  if (!syncStore.state.lastSyncAt) return 'Not synced yet.'
  return `Last synced ${formatInstantDistance(syncStore.state.lastSyncAt, settingsStore.today)}.`
})

const TABLE_NOUNS = {
  practices: ['practice', 'practices'],
  entries: ['entry', 'entries'],
  goals: ['target', 'targets'],
}

/**
 * "2 entries and 1 practice were" — a bare count is not something the
 * practitioner can act on, but knowing it was their entries tells them where
 * to look.
 */
const supersede = computed(() => {
  const record = syncStore.state.lastSupersede
  if (!record || !record.count) return null

  const parts = Object.entries(record.byTable || {})
    .filter(([, count]) => count > 0)
    .map(([table, count]) => {
      const [singular, plural] = TABLE_NOUNS[table] || [table, table]
      return `${count} ${count === 1 ? singular : plural}`
    })

  const list =
    parts.length === 0
      ? `${record.count} ${record.count === 1 ? 'change' : 'changes'}`
      : parts.length === 1
        ? parts[0]
        : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

  return {
    what: `${list} ${record.count === 1 ? 'was' : 'were'}`,
    when: formatInstantDistance(record.at, settingsStore.today),
  }
})

async function toggleQr() {
  showQr.value = !showQr.value
  if (showQr.value && !qrDataUrl.value) {
    qrDataUrl.value = await QRCode.toDataURL(
      JSON.stringify({
        app: 'ngondro-tracker',
        serverUrl: syncStore.state.serverUrl,
        token: syncStore.state.token,
      }),
      { margin: 1, width: 220, errorCorrectionLevel: 'M' },
    )
  }
}

/**
 * §8's restore step. Clearing `serverSeq` and `lastSyncedSeq` is what stops
 * restored rows being treated as already synced and skipped — without it a
 * restore is silently invisible to every other device.
 */
function confirmResync() {
  $q.dialog({
    title: 'Re-send everything?',
    message:
      'Every practice, entry and target on this device will be marked unsent and pushed ' +
      'again on the next sync. Nothing is deleted and nothing is overwritten — where the ' +
      'server already holds a newer version of a row, that version still wins.',
    ok: { label: 'Re-send', color: 'primary', unelevated: true, noCaps: true },
    cancel: { label: 'Cancel', flat: true, noCaps: true },
  }).onOk(async () => {
    await syncStore.resetMarkers()
    syncStore.requestSync('manual')
    $q.notify({
      message: `${syncStore.pending} rows queued to re-send.`,
      color: 'grey-9',
      textColor: 'white',
    })
  })
}

async function copyToken() {
  try {
    await navigator.clipboard.writeText(syncStore.state.token || '')
    $q.notify({ message: 'Token copied.', color: 'grey-9', textColor: 'white', timeout: 1800 })
  } catch (error) {
    notifyError(error)
  }
}

function notifyError(error) {
  $q.notify({
    message: String(error?.message || error),
    color: 'negative',
    textColor: 'white',
    timeout: 6000,
  })
}
</script>

<style lang="scss">
.ng-settings {
  max-width: 1080px;
}

.ng-settings__hint {
  font-size: 0.76rem;
  line-height: 1.5;
  color: var(--ng-ink-faint);
  margin: 6px 0 0;
}

.ng-settings__hint--wide {
  max-width: 72ch;
}

.ng-settings__backup-state {
  font-size: 0.92rem;
}

.ng-settings__pairing {
  display: flex;
  gap: 24px;
  align-items: flex-start;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--ng-grid);
}

.ng-settings__qr {
  width: 148px;
  height: 148px;
  border: 1px solid var(--ng-rule);
  border-radius: 4px;
  background: #fff;
  padding: 6px;
}

.ng-settings__supersede {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-top: 12px;
  padding: 10px 12px;
  border-left: 2px solid rgba(193, 135, 59, 0.6);
  background: rgba(193, 135, 59, 0.07);
  font-size: 0.82rem;
  line-height: 1.55;
  color: var(--ng-ink-soft);
  max-width: 76ch;

  .q-btn {
    flex: none;
  }
}

.ng-settings__reset {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--ng-grid);
}

.ng-settings__sync-state {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.88rem;
  flex-wrap: wrap;
}
</style>
