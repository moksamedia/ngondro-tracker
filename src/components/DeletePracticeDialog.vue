<template>
  <q-dialog v-model="open">
    <q-card v-if="practice" flat class="ng-card ng-delete-practice">
      <q-card-section>
        <div class="ng-title ng-entry-dialog__title">Delete “{{ practice.name }}”?</div>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <p class="ng-delete-practice__warning">
          This deletes the practice and everything recorded for it, from this device and from every
          device that syncs with it.
        </p>
        <p class="ng-muted">
          {{ entryCount }} {{ entryCount === 1 ? 'entry' : 'entries' }}, its goals and its opening
          balance go with it. It cannot be undone here: the only way back is restoring a backup
          taken before now.
        </p>
        <q-checkbox
          v-model="understood"
          dense
          color="negative"
          :label="`I understand that this deletes ${practice.name} everywhere`"
        />
      </q-card-section>

      <q-card-actions align="right" class="q-pa-md">
        <q-btn v-close-popup flat no-caps autofocus label="Keep" />
        <q-btn
          unelevated
          no-caps
          color="negative"
          label="Delete from all devices"
          :disable="!understood"
          :loading="deleting"
          @click="remove"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'

/**
 * The one place a practice is deleted from, and the warning in front of it.
 *
 * The deletion is a tombstone on the practice and on each of its entries and
 * goals, and a tombstone beats any edit made elsewhere, so once it syncs no
 * other device can bring the practice back. The wording says so.
 */
const open = defineModel({ type: Boolean, default: false })

const props = defineProps({
  practice: { type: Object, default: null },
})

const emit = defineEmits(['deleted'])

const practiceStore = usePracticeStore()
const syncStore = useSyncStore()

const understood = ref(false)
const deleting = ref(false)

const entryCount = computed(
  () => practiceStore.entriesByPractice.get(props.practice?.id)?.length || 0,
)

// An acknowledgement belongs to the time it was asked for.
watch(open, (isOpen) => {
  if (isOpen) understood.value = false
})

async function remove() {
  if (!understood.value || !props.practice) return
  deleting.value = true
  try {
    await practiceStore.deletePractice(props.practice.id)
    syncStore.requestSync('write')
    // Never arrives where the practice going has already removed this dialog.
    emit('deleted', props.practice.id)
    open.value = false
  } finally {
    deleting.value = false
  }
}
</script>

<style lang="scss">
.ng-delete-practice {
  min-width: 420px;
  max-width: 94vw;
}

.ng-delete-practice__warning {
  color: var(--q-negative);
  font-weight: 600;
}

@media (max-width: 599px) {
  .ng-delete-practice {
    min-width: 0;
    width: 94vw;
  }
}
</style>
