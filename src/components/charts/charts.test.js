// @vitest-environment happy-dom
/**
 * What the charts are asked to draw.
 *
 * Rationale: the axis is labelled in hours, so a line handed over in minutes
 * would look entirely normal and be sixty times too high. ECharts itself is
 * replaced; these read the option it would have been given.
 */
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import BurnUpChart from './BurnUpChart.vue'
import CalendarHeatmap from './CalendarHeatmap.vue'
import CumulativeChart from './CumulativeChart.vue'
import DailyBarsChart from './DailyBarsChart.vue'

vi.mock('./echarts.js', () => ({
  VChart: { name: 'VChart', props: ['option'], template: '<i />' },
  chartTheme: () => ({ empty: '#ffffff', surface: '#ffffff' }),
  tooltipStyle: () => ({}),
}))

const today = '2025-06-03'
const series = [
  { date: '2025-06-01', count: 90 },
  { date: '2025-06-02', count: 30 },
  { date: '2025-06-03', count: 60 },
]

const projection = (kind) => ({
  practice: { id: kind, name: 'Practice', kind, unit: 'repetitions', color: '#A3543D' },
  aggregates: { series, openingBalance: 600, target: 6000, displayTotal: 780 },
  onTrack: { planStart: '2025-06-01', targetDate: '2026-06-01' },
})

function draw(component, props) {
  const wrapper = mount(component, { props, global: { plugins: [Quasar] } })
  const option = () => wrapper.findComponent({ name: 'VChart' }).props('option')
  return { wrapper, option }
}

const values = (line) => line.data.map(([, value]) => value)
const tooltip = (option, value) =>
  option.tooltip.formatter([{ value: [today, value], marker: '', seriesName: 'Practice' }])

describe('a timed practice', () => {
  it('accumulates in hours against a target in hours', () => {
    for (const { option } of [
      draw(BurnUpChart, { projection: projection('timed'), today }),
      draw(CumulativeChart, { series: [projection('timed')], kind: 'timed', today }),
    ]) {
      const [total, pace] = option().series
      expect(values(total)).toEqual([11.5, 12, 13])
      expect(values(pace)).toEqual([0, 100])
      expect(option().yAxis.axisLabel.formatter(20)).toBe('20h')
      expect(tooltip(option(), 11.5)).toContain('11h 30m')
    }
  })

  it('draws the target line where the axis puts it', () => {
    const { option } = draw(BurnUpChart, { projection: projection('timed'), today })
    const { markLine } = option().series[0]
    expect(markLine.data).toEqual([{ yAxis: 100 }])
    expect(markLine.label.formatter).toBe('Target 100h')
    expect(option().yAxis.max).toBe(100)
  })

  it('draws each session, week and month in hours', async () => {
    const { wrapper, option } = draw(DailyBarsChart, { series, kind: 'timed' })
    expect(values(option().series[0])).toEqual([1.5, 0.5, 1])
    expect(values(option().series[1])).toEqual([1.5, 1, 1])
    expect(tooltip(option(), 1.5)).toContain('1h 30m')

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Monthly')
      .trigger('click')
    expect(values(option().series[0])).toEqual([3])
  })

  it('reads in hours and minutes on the heatmap', () => {
    const totals = new Map(series.map(({ date, count }) => [date, count]))
    const { option } = draw(CalendarHeatmap, { totals, today, kind: 'timed', unit: 'counts' })
    const text = option().tooltip.formatter({ value: ['2025-06-01', 90] })
    expect(text).toContain('1h 30m')
    expect(text).not.toContain('counts')
    expect(option().visualMap.pieces.every(({ label }) => /\d[hm]/.test(label))).toBe(true)
  })
})

describe('a counted practice', () => {
  it('is drawn as it is stored', () => {
    const burnUp = draw(BurnUpChart, { projection: projection('counted'), today }).option()
    expect(values(burnUp.series[0])).toEqual([690, 720, 780])
    expect(burnUp.series[0].markLine.data).toEqual([{ yAxis: 6000 }])
    expect(burnUp.yAxis.axisLabel.formatter(6000)).toBe('6k')

    const bars = draw(DailyBarsChart, { series }).option()
    expect(values(bars.series[0])).toEqual([90, 30, 60])
    expect(tooltip(bars, 1234)).toContain('1,234')
  })
})

describe('the overview chart', () => {
  it('keeps its legend to one line, however long the names', () => {
    const { option } = draw(CumulativeChart, { series: [projection('counted')], today })
    expect(option().legend.type).toBe('scroll')
  })
})
