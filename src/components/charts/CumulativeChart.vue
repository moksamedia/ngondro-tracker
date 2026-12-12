<template>
  <v-chart
    class="ng-chart__canvas"
    :option="option"
    :style="{ height: `${height}px` }"
    autoresize
  />
</template>

<script setup>
import { computed } from 'vue'
import { useQuasar } from 'quasar'
import { VChart, chartTheme, tooltipStyle } from './echarts.js'
import { chartScale } from './chartScale.js'
import { formatMediumDate } from '../../domain/formatting.js'

const props = defineProps({
  /**
   * [{ practice, aggregates }] — one line each, in the practice's colour. They
   * share an axis, so they must all be of one `kind`.
   */
  series: { type: Array, required: true },
  kind: { type: String, default: 'counted' },
  today: { type: String, required: true },
  height: { type: Number, default: 320 },
  showRequiredPace: { type: Boolean, default: true },
})

const $q = useQuasar()
const theme = computed(() => chartTheme($q.dark.isActive))
const scale = computed(() => chartScale(props.kind))

/**
 * Cumulative totals start from the opening balance, because that is what the
 * practitioner's progress bar shows. The *rates* exclude it; the picture of
 * where they are does not.
 */
function cumulative(projection) {
  let running = projection.aggregates.openingBalance
  return projection.aggregates.series
    .filter((point) => point.date <= props.today)
    .map((point) => {
      running += point.count
      return [point.date, scale.value.plot(Math.max(0, running))]
    })
}

/**
 * The dashed reference line: a straight run from where the plan began to the
 * target on the target date. Where the solid line sits against it is the whole
 * answer to "am I keeping up".
 */
function requiredPaceLine(projection) {
  const goal = projection.onTrack
  if (!goal || !projection.aggregates.target) return null
  return [
    [goal.planStart, 0],
    [goal.targetDate, scale.value.plot(projection.aggregates.target)],
  ]
}

const option = computed(() => {
  const series = []

  for (const projection of props.series) {
    const { practice } = projection
    series.push({
      name: practice.name,
      type: 'line',
      showSymbol: false,
      smooth: false,
      lineStyle: { width: 1.75, color: practice.color },
      itemStyle: { color: practice.color },
      areaStyle: { color: practice.color, opacity: $q.dark.isActive ? 0.1 : 0.07 },
      data: cumulative(projection),
      z: 3,
    })

    if (props.showRequiredPace) {
      const pace = requiredPaceLine(projection)
      if (pace) {
        series.push({
          name: `${practice.name} — required pace`,
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 1, type: 'dashed', color: practice.color, opacity: 0.55 },
          itemStyle: { color: practice.color },
          data: pace,
          z: 2,
          tooltip: { show: false },
        })
      }
    }
  }

  return {
    grid: { top: 16, left: 8, right: 16, bottom: 52, containLabel: true },
    tooltip: {
      trigger: 'axis',
      ...tooltipStyle(theme.value),
      axisPointer: { type: 'line', lineStyle: { color: theme.value.axis } },
      formatter: (params) => {
        if (!params.length) return ''
        const head = `<div style="font-weight:500;margin-bottom:4px">${formatMediumDate(params[0].value[0])}</div>`
        return (
          head +
          params
            .filter((item) => !item.seriesName.includes('required pace'))
            .map(
              (item) =>
                `<div style="display:flex;gap:8px;justify-content:space-between">
                   <span>${item.marker} ${item.seriesName}</span>
                   <span style="font-variant-numeric:tabular-nums">${scale.value.label(item.value[1])}</span>
                 </div>`,
            )
            .join('')
        )
      },
    },
    legend: {
      // One line, paged when the names outgrow it, so it stays off the dates.
      type: 'scroll',
      bottom: 0,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: theme.value.soft, fontSize: 11 },
      // The dashed reference lines are explained in prose beside the chart
      // rather than doubling the legend.
      data: props.series.map((projection) => projection.practice.name),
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
    series,
  }
})
</script>
