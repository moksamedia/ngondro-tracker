// @vitest-environment happy-dom
/**
 * What was logged today, as the one line a phone shows.
 *
 * Rationale: it stands in for two columns, so it has to carry both figures,
 * and say nothing about a daily need where there is none to speak of.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createHarness, mountPage } from '../test/mountPage.js'
import TodayPanel from './TodayPanel.vue'

let harness

beforeEach(async () => {
  harness = await createHarness()
})

afterEach(async () => {
  await harness.db.delete()
})

const COUNTED = { id: 'a', name: 'Prostrations', kind: 'counted', unit: 'prostrations' }
const TIMED = { id: 'b', name: 'The four thoughts', kind: 'timed', unit: 'minutes' }

function summaryOf({ practice, logged, pace = null }) {
  const wrapper = mountPage(TodayPanel, harness, {
    projections: [{ practice, pace }],
    todayTotals: new Map(logged === undefined ? [] : [[practice.id, logged]]),
  })
  return wrapper.find('.ng-today__summary').text()
}

it.each([
  {
    says: 'both figures when there is a daily need',
    row: { practice: COUNTED, logged: 108, pace: { perDay: 400, perActiveDay: 700 } },
    expected: '108 logged · 400 needed',
  },
  {
    says: 'time for a timed practice',
    row: { practice: TIMED, logged: 20, pace: { perDay: 45, perActiveDay: 60 } },
    expected: '20m logged · 45m needed',
  },
  {
    says: 'only what was logged when there is no target date',
    row: { practice: COUNTED, logged: 108 },
    expected: '108 logged',
  },
  {
    says: 'only what was logged once the target date has passed',
    row: { practice: COUNTED, logged: 108, pace: { overdue: true, perDay: 400 } },
    expected: '108 logged',
  },
  { says: 'nothing logged yet', row: { practice: TIMED }, expected: '0m logged' },
])('says $says', ({ row, expected }) => {
  expect(summaryOf(row)).toBe(expected)
})
