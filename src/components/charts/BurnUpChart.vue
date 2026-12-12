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
  projection: { type: Object, required: true },
  today: { type: String, required: true },
  height: { type: Number, default: 300 },
})

const $q = useQuasar()
const theme = computed(() => chartTheme($q.dark.isActive))
const scale = computed(() => chartScale(props.projection.practice.kind))

const actual = computed(() => {
  let running = props.projection.aggregates.openingBalance
  return props.projection.aggregates.series
    .filter((point) => point.date <= props.today)
    .map((point) => {
      running += point.count
      return [point.date, scale.value.plot(Math.max(0, running))]
    })
})

const required = computed(() => {
  const { onTrack, aggregates } = props.projection
  if (!onTrack || !aggregates.target) return []
  return [
    [onTrack.planStart, 0],
    [onTrack.targetDate, scale.value.plot(aggregates.target)],
  ]
})

const option = computed(() => {
  const { practice, aggregates } = props.projection
  const { plot, axis, label } = scale.value
  const target = aggregates.target ? plot(aggregates.target) : null

  return {
    grid: { top: 16, left: 8, right: 20, bottom: 40, containLabel: true },
    tooltip: {
      trigger: 'axis',
      ...tooltipStyle(theme.value),
      axisPointer: { type: 'line', lineStyle: { color: theme.value.axis } },
      formatter: (params) => {
        if (!params.length) return ''
        return (
          `<div style="font-weight:500;margin-bottom:4px">${formatMediumDate(params[0].value[0])}</div>` +
          params
            .map(
              (item) =>
                `<div style="display:flex;gap:10px;justify-content:space-between">
                   <span>${item.marker} ${item.seriesName}</span>
                   <span style="font-variant-numeric:tabular-nums">${label(item.value[1])}</span>
                 </div>`,
            )
            .join('')
        )
      },
    },
    legend: {
      bottom: 0,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      textStyle: { color: theme.value.soft, fontSize: 11 },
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
      max: target ? Math.max(target, plot(aggregates.displayTotal)) : null,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: theme.value.faint, fontSize: 11, formatter: axis },
      splitLine: { lineStyle: { color: theme.value.grid } },
    },
    series: [
      {
        name: 'Accumulated',
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 2, color: practice.color },
        itemStyle: { color: practice.color },
        areaStyle: { color: practice.color, opacity: $q.dark.isActive ? 0.12 : 0.08 },
        data: actual.value,
        z: 3,
        markLine: target
          ? {
              silent: true,
              symbol: 'none',
              lineStyle: { color: theme.value.axis, type: 'solid', width: 1 },
              label: {
                formatter: `Target ${label(target)}`,
                color: theme.value.faint,
                fontSize: 11,
                position: 'insideEndTop',
              },
              data: [{ yAxis: target }],
            }
          : undefined,
      },
      ...(required.value.length
        ? [
            {
              name: 'Required pace',
              type: 'line',
              showSymbol: false,
              lineStyle: { width: 1, type: 'dashed', color: theme.value.soft },
              itemStyle: { color: theme.value.soft },
              data: required.value,
              z: 2,
            },
          ]
        : []),
    ],
  }
})
</script>
