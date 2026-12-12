// @vitest-environment happy-dom
/**
 * The overview's combined panels.
 *
 * Rationale: this is the only place practices of both kinds are drawn
 * together, so it is the only place they could end up on one axis.
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import OverviewCharts from './OverviewCharts.vue'
import { ChartStub } from '../test/mountPage.js'

const prostrations = { id: 'p', name: 'Prostrations', kind: 'counted' }
const mantras = { id: 'm', name: 'Vajrasattva', kind: 'counted' }
const nectar = { id: 'n', name: 'Nectar of the Path', kind: 'timed' }

const totals = {
  counts: new Map([['2025-06-01', 300]]),
  minutes: new Map([['2025-06-01', 45]]),
}

function mountCharts(practices, active = practices) {
  const wrapper = mount(OverviewCharts, {
    props: {
      practices,
      projections: active.map((practice) => ({ practice })),
      totals,
      today: '2025-06-11',
    },
    global: {
      plugins: [Quasar],
      stubs: { CumulativeChart: ChartStub, CalendarHeatmap: ChartStub },
    },
  })
  const charts = () => wrapper.findAllComponents(ChartStub)
  const line = () => charts().find((chart) => chart.props('series'))
  const heatmap = () => charts().find((chart) => chart.props('totals'))
  const drawn = () =>
    line()
      .props('series')
      .map(({ practice }) => practice.id)
  const choose = (label) =>
    wrapper
      .findAll('button')
      .find((button) => button.text() === label)
      .trigger('click')
  return { wrapper, line, drawn, heatmap, choose }
}

describe('OverviewCharts', () => {
  it('shows no switch when every practice is measured the same way', () => {
    const counted = mountCharts([prostrations, mantras])
    expect(counted.wrapper.findAll('button')).toHaveLength(0)
    expect(counted.drawn()).toEqual(['p', 'm'])

    const timed = mountCharts([nectar])
    expect(timed.wrapper.findAll('button')).toHaveLength(0)
    expect(timed.drawn()).toEqual(['n'])
    expect(timed.heatmap().props('kind')).toBe('timed')
  })

  it('draws one kind at a time when there are both', async () => {
    const { drawn, heatmap, choose } = mountCharts([prostrations, mantras, nectar])
    expect(drawn()).toEqual(['p', 'm'])
    expect(heatmap().props('totals')).toEqual(totals.counts)

    await choose('Time')
    expect(drawn()).toEqual(['n'])
    expect(heatmap().props('totals')).toEqual(totals.minutes)
    expect(heatmap().props('kind')).toBe('timed')
  })

  /** A finished practice leaves the chart but keeps its days on the heatmap. */
  it('says so when no active practice is of the chosen kind', async () => {
    const { wrapper, line, heatmap, choose } = mountCharts([prostrations, nectar], [nectar])
    expect(line().props('kind')).toBe('timed')

    await choose('Counts')
    expect(line()).toBeUndefined()
    expect(wrapper.text()).toContain('No active practice is measured in counts')
    expect(heatmap().props('totals')).toEqual(totals.counts)
  })

  /** Four retreat days are counted, but the level they belong to is hours. */
  it('opens on time for a level measured in hours', () => {
    const retreat = { id: 'r', name: 'Retreat days', kind: 'counted', targetCount: 4 }
    expect(mountCharts([nectar, retreat]).drawn()).toEqual(['n'])
    expect(mountCharts([prostrations, nectar, retreat]).drawn()).toEqual(['p', 'r'])
  })
})
