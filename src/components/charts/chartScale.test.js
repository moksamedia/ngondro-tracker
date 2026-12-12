import { describe, expect, it } from 'vitest'
import { chartScale } from './chartScale.js'
import { heatmapPieces } from './colorScale.js'
import { formatMinutes } from '../../domain/amounts.js'

describe('chartScale', () => {
  it('plots time in hours and reads it back as hours and minutes', () => {
    const scale = chartScale('timed')
    expect(scale.plot(6000)).toBe(100)
    expect(scale.axis(20)).toBe('20h')
    expect(scale.axis(0.5)).toBe('30m')
    expect(scale.label(scale.plot(3750))).toBe('62h 30m')
    // Every whole minute survives the trip through fractional hours.
    for (let minutes = 0; minutes < 600; minutes += 1) {
      expect(scale.label(scale.plot(minutes))).toBe(formatMinutes(minutes))
    }
  })

  it('leaves counts alone', () => {
    const scale = chartScale('counted')
    expect(scale.plot(6000)).toBe(6000)
    expect(scale.axis(6000)).toBe('6k')
    expect(scale.label(111111)).toBe('111,111')
    expect(chartScale(undefined)).toBe(scale)
  })
})

describe('heatmapPieces', () => {
  const colors = ['a', 'b', 'c']

  it('labels its legend with the formatter it is given', () => {
    const labels = heatmapPieces([30, 60, 90, 120], colors, formatMinutes).map((p) => p.label)
    expect(labels).toEqual(['1m–59m', '1h–1h 29m', '1h 30m+'])
  })

  it('labels counts as before by default', () => {
    const labels = heatmapPieces([108, 1080, 2000, 3000], colors).map((p) => p.label)
    expect(labels).toEqual(['1–1,079', '1,080–1,999', '2,000+'])
  })
})
