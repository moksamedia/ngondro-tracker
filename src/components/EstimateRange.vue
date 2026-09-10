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
      <div class="ng-figure ng-figure--md">{{ headline.text }}</div>
      <div class="ng-muted ng-estimate__detail">
        {{ headline.distance }} — {{ headline.label }}
      </div>
      <div v-if="bounds" class="ng-faint ng-estimate__detail ng-estimate__bounds">
        Between {{ bounds.earliest.text }} and {{ bounds.latest.text }},
        depending on whether the last {{ recentWindowDays }} days or the whole
        history is the better guide.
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
  recentWindowDays: { type: Number, default: 30 }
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
  if (!earliest || !latest || earliest.date === latest.date) return null
  return { earliest, latest }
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
</style>
