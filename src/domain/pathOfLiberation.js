/**
 * The homework for Tergar's Path of Liberation, level by level.
 *
 * Taken from https://www.tergarasia.org/path/Path-of-Liberation on 2026-12-12.
 * Tergar Hong Kong's page gives Level 5 of the ngöndro track differently — 75
 * hours, then 400 more or 1,000,000 mantras. As with every preset, these are a
 * starting point: each becomes an ordinary practice and can be edited.
 *
 * Each level has the shape of a preset, so it is found and added as one.
 */

import { COUNTED, TIMED, TIMED_UNIT } from './amounts.js'

const RETREAT_HOURS_PER_DAY = 6

/** Hours as the homework states them; minutes as they are stored. */
const hours = (name, amount) => ({
  name,
  kind: TIMED,
  unit: TIMED_UNIT,
  targetCount: amount * 60,
  description: '',
})

const count = (name, unit, targetCount) => ({
  name,
  kind: COUNTED,
  unit,
  targetCount,
  description: '',
})

const retreat = (days) => ({
  name: 'Retreat days',
  kind: COUNTED,
  unit: 'days',
  targetCount: days,
  description:
    `Days with at least ${RETREAT_HOURS_PER_DAY} hours of practice. Log the practice itself ` +
    'as well: it counts towards the rest of the level.',
})

/** The level goes in the name: prostrations, for one, come round four times. */
function level(track, key, label, practices) {
  const number = key.charAt(0)
  return Object.freeze({
    id: `pol-${track}-${key}`,
    label,
    practices: practices.map((practice) =>
      Object.freeze({ ...practice, name: `Level ${number}: ${practice.name}` }),
    ),
  })
}

export const PATH_TRACKS = Object.freeze([
  Object.freeze({
    id: 'nectar',
    name: 'Path of Liberation: Nectar of the Path',
    tradition: 'Tergar',
    note: '100 hours at each level, with days of retreat included in them.',
    levels: [
      level('nectar', '1', 'Level 1', [hours('Nectar of the Path', 100), retreat(4)]),
      level('nectar', '2', 'Level 2', [hours('Nectar of the Path', 100), retreat(4)]),
      level('nectar', '3', 'Level 3', [hours('Nectar of the Path', 100), retreat(7)]),
      level('nectar', '4', 'Level 4', [hours('Nectar of the Path', 100), retreat(7)]),
      level('nectar', '5', 'Level 5', [hours('White Tara', 100), retreat(7)]),
    ],
  }),
  Object.freeze({
    id: 'ngondro',
    name: 'Path of Liberation: Ngöndro',
    tradition: 'Tergar',
    note: 'Accumulations and hours of practice at each level, with days of retreat included in them.',
    levels: [
      level('ngondro', '1', 'Level 1', [
        count('Prostrations', 'prostrations', 27777),
        hours('The four thoughts', 50),
        hours('Bodhichitta', 50),
        hours('Stillness, Movement and Awareness', 25),
        hours('All Phenomena Appear in the Mind', 25),
        retreat(4),
      ]),
      level('ngondro', '2', 'Level 2', [
        count('Hundred-syllable mantra', 'mantras', 111111),
        count('Prostrations', 'prostrations', 27777),
        hours('Mind is Emptiness', 50),
        retreat(4),
      ]),
      level('ngondro', '3', 'Level 3', [
        count('Mandala offering', 'offerings', 111111),
        count('Prostrations', 'prostrations', 27777),
        hours('Emptiness is Spontaneous Presence', 50),
        retreat(7),
      ]),
      level('ngondro', '4', 'Level 4', [
        count('Seven-line guru yoga supplication', 'repetitions', 111111),
        count('Prostrations', 'prostrations', 27780),
        hours('Spontaneous Presence is Self-liberated', 50),
        retreat(7),
      ]),
      level('ngondro', '5-hours', 'Level 5, by hours', [hours('White Tara', 500), retreat(7)]),
      level('ngondro', '5-mantras', 'Level 5, by hours and mantras', [
        hours('White Tara', 75),
        count('White Tara mantra', 'mantras', 1000000),
        retreat(7),
      ]),
    ],
  }),
])

export function findPathLevel(presetId) {
  for (const track of PATH_TRACKS) {
    const found = track.levels.find((entry) => entry.id === presetId)
    if (found) return found
  }
  return null
}
