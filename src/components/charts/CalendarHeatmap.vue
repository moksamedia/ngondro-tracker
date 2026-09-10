<template>
  <div class="ng-chart">
    <v-chart
      class="ng-chart__canvas"
      :option="option"
      :style="{ height: `${height}px` }"
      autoresize
      :init-options="{ renderer: 'canvas' }"
    />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useQuasar } from 'quasar'
import { VChart, chartTheme, formatCount, tooltipStyle } from './echarts.js'
import { heatmapPieces, tintScale } from './colorScale.js'
import { addDays } from '../../domain/dateUtils.js'
import { formatLongDate } from '../../domain/formatting.js'
import { formatMalas } from '../../domain/counting.js'

const props = defineProps({
  /** Map of `YYYY-MM-DD` -> count. */
  totals: { type: Map, required: true },
  today: { type: String, required: true },
  color: { type: String, default: '#A3543D' },
  months: { type: Number, default: 12 },
  malaSize: { type: Number, default: 108 },
  unit: { type: String, default: 'repetitions' },
  height: { type: Number, default: 190 },
})

const $q = useQuasar()
const theme = computed(() => chartTheme($q.dark.isActive))

const range = computed(() => {
  const from = addDays(props.today, -Math.round(props.months * 30.437))
  return [from, props.today]
})

const data = computed(() =>
  [...props.totals.entries()]
    .filter(([date]) => date >= range.value[0] && date <= range.value[1])
    .map(([date, count]) => [date, count]),
)

const option = computed(() => {
  const palette = tintScale(props.color, theme.value.empty, 5)
  const values = data.value.map(([, count]) => count)

  return {
    tooltip: {
      ...tooltipStyle(theme.value),
      // A colour scale alone cannot be read precisely; the tooltip is where
      // the actual number lives.
      formatter: (params) => {
        const [date, count] = params.value
        const malas = props.malaSize
          ? ` · ${formatMalas(count, props.malaSize, { long: true })}`
          : ''
        return `<div style="font-weight:500">${formatLongDate(date)}</div>${formatCount(count)} ${props.unit}${malas}`
      },
    },
    visualMap: {
      type: 'piecewise',
      // The legend is not optional: meaning must never be encoded by colour
      // alone, and a heatmap is the chart most tempted to do exactly that.
      show: true,
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      itemWidth: 12,
      itemHeight: 12,
      itemGap: 6,
      textStyle: { color: theme.value.faint, fontSize: 11 },
      pieces: heatmapPieces(values, palette),
      outOfRange: { color: theme.value.empty },
    },
    calendar: {
      top: 22,
      left: 34,
      right: 12,
      bottom: 44,
      cellSize: ['auto', 13],
      range: range.value,
      splitLine: { show: false },
      itemStyle: {
        color: theme.value.empty,
        borderWidth: 2,
        borderColor: theme.value.surface,
      },
      yearLabel: { show: false },
      monthLabel: {
        color: theme.value.faint,
        fontSize: 11,
        align: 'left',
      },
      dayLabel: {
        color: theme.value.faint,
        fontSize: 10,
        firstDay: 1,
        nameMap: ['S', 'M', 'T', 'W', 'T', 'F', 'S'],
      },
    },
    series: [
      {
        type: 'heatmap',
        coordinateSystem: 'calendar',
        data: data.value,
        itemStyle: { borderWidth: 2, borderColor: theme.value.surface },
      },
    ],
  }
})
</script>

<style lang="scss">
.ng-chart__canvas {
  width: 100%;
}
</style>
