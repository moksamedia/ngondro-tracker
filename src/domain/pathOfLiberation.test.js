/**
 * The Path of Liberation homework.
 *
 * Rationale: these figures are copied from a published table and people will
 * practise for years against them. The table is written out again here, in
 * hours, so a slip in either copy or in the conversion shows as a difference.
 */
import { describe, expect, it } from 'vitest'
import { formatMinutes } from './amounts.js'
import { findPathLevel, PATH_TRACKS } from './pathOfLiberation.js'
import { findPreset, practicesFromPreset, PRESETS } from './presets.js'

const HOMEWORK = {
  'pol-nectar-1': { 'Nectar of the Path': '100h', 'Retreat days': 4 },
  'pol-nectar-2': { 'Nectar of the Path': '100h', 'Retreat days': 4 },
  'pol-nectar-3': { 'Nectar of the Path': '100h', 'Retreat days': 7 },
  'pol-nectar-4': { 'Nectar of the Path': '100h', 'Retreat days': 7 },
  'pol-nectar-5': { 'White Tara': '100h', 'Retreat days': 7 },
  'pol-ngondro-1': {
    Prostrations: 27777,
    'The four thoughts': '50h',
    Bodhichitta: '50h',
    'Stillness, Movement and Awareness': '25h',
    'All Phenomena Appear in the Mind': '25h',
    'Retreat days': 4,
  },
  'pol-ngondro-2': {
    'Hundred-syllable mantra': 111111,
    Prostrations: 27777,
    'Mind is Emptiness': '50h',
    'Retreat days': 4,
  },
  'pol-ngondro-3': {
    'Mandala offering': 111111,
    Prostrations: 27777,
    'Emptiness is Spontaneous Presence': '50h',
    'Retreat days': 7,
  },
  'pol-ngondro-4': {
    'Seven-line guru yoga supplication': 111111,
    Prostrations: 27780,
    'Spontaneous Presence is Self-liberated': '50h',
    'Retreat days': 7,
  },
  'pol-ngondro-5-hours': { 'White Tara': '500h', 'Retreat days': 7 },
  'pol-ngondro-5-mantras': {
    'White Tara': '75h',
    'White Tara mantra': 1000000,
    'Retreat days': 7,
  },
}

const levels = PATH_TRACKS.flatMap((track) => track.levels)

describe('the homework table', () => {
  it('holds every level of both tracks', () => {
    expect(levels.map((level) => level.id)).toEqual(Object.keys(HOMEWORK))
  })

  it.each(Object.entries(HOMEWORK))('%s matches the published figures', (id, expected) => {
    const number = id.match(/\d/)[0]
    const actual = Object.fromEntries(
      findPathLevel(id).practices.map((practice) => [
        practice.name.replace(`Level ${number}: `, ''),
        practice.kind === 'timed' ? formatMinutes(practice.targetCount) : practice.targetCount,
      ]),
    )
    expect(actual).toEqual(expected)
  })

  /** 27,777 three times and then 27,780: the odd last figure is deliberate. */
  it('brings the ngöndro prostrations to 111,111', () => {
    const total = levels
      .flatMap((level) => level.practices)
      .filter((practice) => practice.unit === 'prostrations')
      .reduce((sum, practice) => sum + practice.targetCount, 0)
    expect(total).toBe(111111)
  })
})

describe('adding a level', () => {
  it('is found and drafted like any other preset', () => {
    const drafts = practicesFromPreset('pol-nectar-1')
    expect(drafts).toHaveLength(2)
    expect(drafts[0]).toMatchObject({
      name: 'Level 1: Nectar of the Path',
      kind: 'timed',
      unit: 'minutes',
      targetCount: 6000,
    })
    expect(drafts[1]).toMatchObject({ kind: 'counted', unit: 'days', targetCount: 4 })
    expect(drafts[0].color).not.toBe(drafts[1].color)
  })

  it('shares no id with a lineage preset', () => {
    const ids = [...PRESETS, ...levels].map((preset) => preset.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(findPreset('gelug').name).toBe('Gelug Preliminaries')
    expect(findPreset('nothing')).toBe(null)
  })
})
