/**
 * Lineage presets.
 *
 * These are a convenience for setting up, and nothing more. Counts, ordering,
 * whether items are combined or separate, and which accumulations are included
 * all vary — by lineage, by teacher, and by the instruction a particular
 * practitioner was given. Every value here is editable after seeding, and
 * arbitrary practices can be created from scratch.
 *
 * The application takes no position on any of it.
 */

import { findPathLevel } from './pathOfLiberation.js'

export const PRESET_DISCLAIMER =
  'Presets are a starting point for setup only. Counts, ordering and content ' +
  'vary between lineages and teachers — follow your own teacher’s instructions.'

/**
 * A quiet, earthy palette. Muted enough to sit under text without shouting,
 * separable at a glance, and legible on both the light and dark grounds —
 * these carry practice identity across every chart in the app.
 */
export const PRACTICE_COLORS = Object.freeze([
  '#A3543D', // maroon
  '#C1873B', // saffron
  '#5B7C99', // slate blue
  '#6E8B6A', // sage
  '#7D6A94', // muted violet
  '#A08B5F', // warm ochre
  '#4F7C7A', // teal
  '#8C6E5D', // clay
])

/** Next unused colour, cycling once the palette is exhausted. */
export function nextColor(usedColors = []) {
  const used = new Set(usedColors)
  return (
    PRACTICE_COLORS.find((color) => !used.has(color)) ||
    PRACTICE_COLORS[used.size % PRACTICE_COLORS.length]
  )
}

/**
 * The place after the last practice. Not the number of practices: deleting one
 * leaves a gap, and counting would then land a new one among the others.
 */
export function nextSortOrder(practices) {
  return practices.reduce((next, { sortOrder }) => Math.max(next, (sortOrder ?? 0) + 1), 0)
}

const p = (name, unit, targetCount, description = '') => ({
  name,
  unit,
  targetCount,
  description,
  kind: 'counted',
})

export const PRESETS = Object.freeze([
  {
    id: 'longchen-nyingtik',
    name: 'Longchen Nyingtik',
    tradition: 'Nyingma',
    note: 'Five accumulations of 111,111, the common count including the customary supplement.',
    practices: [
      p('Refuge & Prostrations', 'prostrations', 111111),
      p('Bodhicitta', 'repetitions', 111111),
      p('Vajrasattva', 'mantras', 111111, 'Hundred-syllable mantra'),
      p('Mandala Offering', 'offerings', 111111),
      p('Guru Yoga', 'repetitions', 111111),
    ],
  },
  {
    id: 'karma-kagyu',
    name: 'Karma Kagyu Four Foundations',
    tradition: 'Kagyu',
    note: 'Four foundations of 111,111 each.',
    practices: [
      p('Refuge & Prostrations', 'prostrations', 111111),
      p('Vajrasattva', 'mantras', 111111, 'Hundred-syllable mantra'),
      p('Mandala Offering', 'offerings', 111111),
      p('Guru Yoga', 'repetitions', 111111),
    ],
  },
  {
    id: 'gelug',
    name: 'Gelug Preliminaries',
    tradition: 'Gelug',
    note: 'Six accumulations of 100,000 each, prostrations and refuge counted separately.',
    practices: [
      p('Prostrations', 'prostrations', 100000),
      p('Refuge', 'repetitions', 100000),
      p('Vajrasattva', 'mantras', 100000, 'Hundred-syllable mantra'),
      p('Mandala Offering', 'offerings', 100000),
      p('Water Bowl Offerings', 'bowls', 100000),
      p('Guru Yoga', 'repetitions', 100000, 'Migtsema'),
    ],
  },
  {
    id: 'generic-four',
    name: 'Generic Four Foundations',
    tradition: 'Non-specific',
    note: 'A plain four-foundation set of 100,000 each, for adapting to your own instruction.',
    practices: [
      p('Prostrations & Refuge', 'prostrations', 100000),
      p('Vajrasattva', 'mantras', 100000),
      p('Mandala Offering', 'offerings', 100000),
      p('Guru Yoga', 'repetitions', 100000),
    ],
  },
])

/** A lineage preset, or one level of the Path of Liberation. */
export function findPreset(presetId) {
  return PRESETS.find((preset) => preset.id === presetId) || findPathLevel(presetId)
}

/**
 * Expand a preset into draft practice records.
 *
 * Returns plain objects with no ids, timestamps or sync fields — the
 * repository stamps those. Overrides let the setup screen apply a different
 * global target without editing the preset definition.
 */
export function practicesFromPreset(
  presetId,
  { defaultTargetCount = null, startingSortOrder = 0, usedColors = [] } = {},
) {
  const preset = findPreset(presetId)
  if (!preset) return []
  const taken = [...usedColors]
  return preset.practices.map((practice, index) => {
    const color = nextColor(taken)
    taken.push(color)
    return {
      name: practice.name,
      description: practice.description || '',
      kind: practice.kind,
      unit: practice.unit,
      targetCount: defaultTargetCount ?? practice.targetCount,
      targetMinutes: null,
      openingBalance: 0,
      color,
      sortOrder: startingSortOrder + index,
      status: 'planned',
      startedOn: null,
      completedOn: null,
    }
  })
}

/** Units offered in the practice form. Free text is also accepted. */
export const COMMON_UNITS = Object.freeze([
  'repetitions',
  'prostrations',
  'mantras',
  'offerings',
  'bowls',
  'recitations',
])
