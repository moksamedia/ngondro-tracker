<template>
  <svg
    class="ng-ring"
    :width="size"
    :height="size"
    :viewBox="`0 0 ${size} ${size}`"
    role="img"
    :aria-label="ariaLabel"
  >
    <circle
      :cx="half"
      :cy="half"
      :r="radius"
      fill="none"
      :stroke="trackColor"
      :stroke-width="thickness"
    />
    <circle
      :cx="half"
      :cy="half"
      :r="radius"
      fill="none"
      :stroke="color"
      :stroke-width="thickness"
      stroke-linecap="butt"
      :stroke-dasharray="circumference"
      :stroke-dashoffset="offset"
      :transform="`rotate(-90 ${half} ${half})`"
    />
    <text
      v-if="showLabel"
      :x="half"
      :y="half"
      class="ng-ring__label"
      text-anchor="middle"
      dominant-baseline="central"
      :style="{ fontSize: `${size * 0.22}px` }"
    >
      {{ label }}
    </text>
  </svg>
</template>

<script setup>
import { computed } from 'vue'
import { useQuasar } from 'quasar'
import { formatPercent } from '../domain/formatting.js'

const props = defineProps({
  /** 0..1 */
  value: { type: Number, default: 0 },
  color: { type: String, default: '#A3543D' },
  size: { type: Number, default: 88 },
  thickness: { type: Number, default: 5 },
  showLabel: { type: Boolean, default: true },
  label: { type: String, default: '' },
})

const $q = useQuasar()

const half = computed(() => props.size / 2)
const radius = computed(() => half.value - props.thickness / 2)
const circumference = computed(() => 2 * Math.PI * radius.value)
const clamped = computed(() => Math.min(1, Math.max(0, Number(props.value) || 0)))
const offset = computed(() => circumference.value * (1 - clamped.value))
const trackColor = computed(() => ($q.dark.isActive ? '#2a2523' : '#eee8e0'))
const ariaLabel = computed(() => `${formatPercent(clamped.value)} complete`)
</script>

<style lang="scss">
.ng-ring {
  display: block;

  circle {
    // Long enough to read as movement, short enough not to be an animation.
    transition: stroke-dashoffset 420ms ease-out;
  }
}

.ng-ring__label {
  font-family: var(--ng-serif);
  font-variant-numeric: tabular-nums;
  fill: var(--ng-ink-soft);
}
</style>
