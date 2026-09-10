<template>
  <router-link
    :to="{ name: 'settings' }"
    class="ng-backup-nudge"
    :class="`ng-backup-nudge--${urgency}`"
  >
    <q-icon :name="icon" size="15px" />
    <span>{{ text }}</span>
  </router-link>
</template>

<script setup>
import { computed } from 'vue'
import { useSettingsStore } from '../stores/settings-store.js'
import { backupAge, backupUrgency } from '../infrastructure/backup/fileSystem.js'
import { formatDuration } from '../domain/formatting.js'

const settingsStore = useSettingsStore()

const age = computed(() => backupAge(settingsStore.values.lastBackupAt, settingsStore.today))
const urgency = computed(() => backupUrgency(age.value))

/**
 * The one nudge in this application that earns its place, and the only thing
 * that escalates. Everything else about a missed day or a slow month is
 * silent — but a database no browser has promised to keep is a real risk, and
 * a practitioner cannot act on it if nobody says so.
 */
const text = computed(() => {
  if (age.value === null) return 'Never backed up'
  if (age.value === 0) return 'Backed up today'
  return `Backed up ${formatDuration(age.value)} ago`
})

const icon = computed(() => (urgency.value === 'fine' ? 'check_circle_outline' : 'backup'))
</script>

<style lang="scss">
.ng-backup-nudge {
  display: flex;
  align-items: center;
  gap: 7px;
  text-decoration: none;
  color: var(--ng-ink-faint);
  font-size: 0.76rem;

  &:hover {
    color: var(--ng-ink-soft);
  }
}

.ng-backup-nudge--due {
  color: #9c6c2e;
}
.ng-backup-nudge--overdue,
.ng-backup-nudge--never {
  color: #9c4a3c;
  font-weight: 500;
}

body.body--dark {
  .ng-backup-nudge--due {
    color: #d6a35c;
  }
  .ng-backup-nudge--overdue,
  .ng-backup-nudge--never {
    color: #c47a68;
  }
}
</style>
