<template>
  <div>
    <div class="row items-center justify-between q-mb-sm">
      <q-btn-toggle
        v-model="grain"
        :options="grainOptions"
        no-caps
        unelevated
        dense
        size="sm"
        toggle-color="primary"
        class="ng-grain-toggle"
      />
      <span class="ng-faint ng-bars__hint">Line shows the {{ averageWindow }}-day average</span>
    </div>
    <v-chart
      class="ng-chart__canvas"
      :option="option"
      :style="{ height: `${height}px` }"
      autoresize
    />
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useQuasar } from 'quasar'
import { VChart, chartTheme, tooltipStyle } from './echarts.js'
import { chartScale } from './chartScale.js'
import { startOfMonth, startOfWeek } from '../../domain/dateUtils.js'
import { formatMediumDate, formatMonth } from '../../domain/formatting.js'

const props = defineProps({
  series: { type: Array, required: true },
  kind: { type: String, default: 'counted' },
  color: { type: String, default: '#A3543D' },
  weekStart: { type: Number, default: 1 },
  height: { type: Number, default: 260 },
  averageWindow: { type: Number, default: 7 },
})

const $q = useQuasar()
const theme = computed(() => chartTheme($q.dark.isActive))
const scale = computed(() => chartScale(props.kind))

const grain = ref('day')
const grainOptions = [
  { label: 'Daily', value: 'day' },
  { label: 'Weekly', value: 'week' },
  { label: 'Monthly', value: 'month' },
]

/** Roll the dense daily series up to the selected grain, in axis values. */
const bucketed = computed(() => {
  const { plot } = scale.value
  if (grain.value === 'day') return props.series.map((point) => [point.date, plot(point.count)])

  const key =
    grain.value === 'week'
      ? (date) => startOfWeek(date, props.weekStart)
      : (date) => startOfMonth(date)

  const totals = new Map()
  for (const point of props.series) {
    const bucket = key(point.date)
    totals.set(bucket, (totals.get(bucket) || 0) + point.count)
  }
  return [...totals.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, total]) => [date, plot(total)])
})

/**
 * A trailing simple average, which is the right overlay for bars: it answers
 * "what has a typical day looked like lately" without the bars' noise. The
 * EWMA on the statistics panel answers a different question and is not
 * duplicated here.
 */
const rollingAverage = computed(() => {
  const window = grain.value === 'day' ? props.averageWindow : 3
  const points = bucketed.value
  return points.map((point, index) => {
    const from = Math.max(0, index - window + 1)
    const slice = points.slice(from, index + 1)
    const sum = slice.reduce((total, item) => total + item[1], 0)
    return [point[0], sum / slice.length]
  })
})

const option = computed(() => ({
  grid: { top: 14, left: 8, right: 12, bottom: 28, containLabel: true },
  tooltip: {
    trigger: 'axis',
    ...tooltipStyle(theme.value),
    axisPointer: { type: 'shadow', shadowStyle: { color: theme.value.grid, opacity: 0.5 } },
    formatter: (params) => {
      if (!params.length) return ''
      const date = params[0].value[0]
      const heading = grain.value === 'month' ? formatMonth(date) : formatMediumDate(date)
      const prefix = grain.value === 'week' ? 'Week of ' : ''
      return (
        `<div style="font-weight:500;margin-bottom:4px">${prefix}${heading}</div>` +
        params
          .map(
            (item) =>
              `<div style="display:flex;gap:10px;justify-content:space-between">
                 <span>${item.marker} ${item.seriesName}</span>
                 <span style="font-variant-numeric:tabular-nums">${scale.value.label(item.value[1])}</span>
               </div>`,
          )
          .join('')
      )
    },
  },
  xAxis: {
    type: 'time',
    axisLine: { lineStyle: { color: theme.value.axis } },
    axisTick: { show: false },
    axisLabel: { color: theme.value.faint, fontSize: 11, hideOverlap: true },
    splitLine: { show: false },
  },
  yAxis: {
    type: 'value',
    min: 0,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: theme.value.faint, fontSize: 11, formatter: scale.value.axis },
    splitLine: { lineStyle: { color: theme.value.grid } },
  },
  series: [
    {
      name: grain.value === 'day' ? 'Daily' : grain.value === 'week' ? 'Weekly' : 'Monthly',
      type: 'bar',
      barMaxWidth: 22,
      itemStyle: { color: props.color, opacity: 0.82, borderRadius: [2, 2, 0, 0] },
      data: bucketed.value,
    },
    {
      name: 'Average',
      type: 'line',
      showSymbol: false,
      smooth: true,
      lineStyle: { width: 1.5, color: theme.value.soft },
      itemStyle: { color: theme.value.soft },
      data: rollingAverage.value,
      z: 4,
    },
  ],
}))
</script>

<style lang="scss">
.ng-grain-toggle {
  border: 1px solid var(--ng-rule);
  border-radius: 4px;
}

.ng-bars__hint {
  font-size: 0.75rem;
}
</style>
