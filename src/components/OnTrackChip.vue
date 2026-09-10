<template>
  <span v-if="text" class="ng-chip" :class="chipClass">{{ text }}</span>
</template>

<script setup>
import { computed } from 'vue'
import { formatPaceGap } from '../domain/formatting.js'

const props = defineProps({
  onTrack: { type: Object, default: null },
  pace: { type: Object, default: null },
})

/**
 * Stated, not celebrated. "Ahead" gets the same weight as "behind" — this is
 * a status, not a score, and there is nothing here to congratulate.
 */
const text = computed(() => {
  if (props.pace?.overdue) return 'Target date passed'
  if (!props.onTrack) return ''
  return formatPaceGap(props.onTrack.deltaDays)
})

const chipClass = computed(() => {
  if (props.pace?.overdue) return 'ng-chip--overdue'
  if (!props.onTrack) return ''
  if (props.onTrack.status === 'ahead') return 'ng-chip--ahead'
  if (props.onTrack.status === 'behind') return 'ng-chip--behind'
  return ''
})
</script>
