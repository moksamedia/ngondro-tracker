<template>
  <div class="ng-estimate">
    <template v-if="completion.complete">
      <div class="ng-figure ng-figure--md">Complete</div>
    </template>

    <template v-else-if="!completion.confident">
      <div class="ng-muted">{{ completion.message }}</div>
      <div class="ng-faint ng-estimate__detail">{{ completion.detail }}</div>
    </template>

    <template v-else>
      <div
        class="ng-figure ng-figure--md"
        :class="{ 'ng-estimate__stalled': headline.beyondHorizon }"
      >
        {{ headline.text }}
      </div>
      <div class="ng-muted ng-estimate__detail">{{ headline.distance }} — {{ headline.label }}</div>
      <div v-if="bounds" class="ng-faint ng-estimate__detail ng-estimate__bounds">
        Between {{ bounds.earliest.text }} and {{ bounds.latest.text }}, depending on whether the
        last {{ recentWindowDays }} days or the whole history is the better guide.
      </div>
      <div v-else-if="openEnded" class="ng-faint ng-estimate__detail ng-estimate__bounds">
        {{ openEnded }}
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { formatEstimate } from '../domain/formatting.js'

const props = defineProps({
  completion: { type: Object, required: true },
  today: { type: String, required: true },
  recentWindowDays: { type: Number, default: 30 },
})

const headline = computed(() => formatEstimate(props.completion.headline, props.today) || {})

/**
 * A range, never a single date. Printing one date implies a precision that
 * does not exist, and the gap between "if the last month continues" and "if
 * the whole history repeats" is the honest measure of how little is known.
 */
const bounds = computed(() => {
  const range = props.completion.bounds
  if (!range?.earliest || !range?.latest) return null
  const earliest = formatEstimate(range.earliest, props.today)
  const latest = formatEstimate(range.latest, props.today)
  if (!earliest || !latest) return null
  return { earliest, latest }
})

/**
 * When one end of the range is past the horizon there is no second date to
 * print, and silently narrowing the range to the optimistic end would be the
 * more misleading option. Say the slower end is open-ended instead.
 */
const openEnded = computed(() => {
  if (!props.completion.boundsOpenEnded) return ''
  const single = formatEstimate(props.completion.soleEstimate, props.today)
  const years = props.completion.horizonYears || 30
  return single && !single.beyondHorizon
    ? `At your pace since you started, ${single.text}. At the last ${props.recentWindowDays} days' pace it is more than ${years} years away — the practice has largely paused.`
    : `At the pace of recent weeks this is more than ${years} years away. The estimate will settle once the practice resumes.`
})
</script>

<style lang="scss">
.ng-estimate__detail {
  font-size: 0.85rem;
  margin-top: 3px;
  line-height: 1.45;
}

.ng-estimate__bounds {
  max-width: 46ch;
  margin-top: 6px;
}

.ng-estimate__stalled {
  color: var(--ng-ink-soft);
}
</style>
