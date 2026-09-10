/**
 * Progress, rates, estimated completion, required pace, on-track status.
 *
 * Every function here is pure: plain objects in, plain objects out. `today` is
 * always an argument and never read from the clock, so a test can pin it. No
 * Dexie, no Vue, no `Date.now()`.
 *
 * The governing rule of this module is that `openingBalance` counts toward
 * progress and never toward velocity. Counts accumulated before tracking
 * began are real, but they did not happen at the rate this app can observe,
 * and folding them into a rate makes a new user's first day look like an
 * implausible burst and throws every estimate wildly optimistic.
 */

import { addDays, daysBetween, eachDay, minDate, maxDate } from './dateUtils.js'
import { malasFromCount, DEFAULT_MALA_SIZE } from './counting.js'

const DAYS_PER_MONTH = 30.437

export const DEFAULT_RECENT_WINDOW_DAYS = 30
export const DEFAULT_EWMA_HALF_LIFE_DAYS = 21
export const MIN_ELAPSED_DAYS_FOR_ESTIMATE = 14
export const MIN_ACTIVE_DAYS_FOR_ESTIMATE = 5

/**
 * Past this, a projected date stops being information.
 *
 * The confidence guard at the near end stops day two projecting completion
 * next week. This is the same problem at the far end: a practice set aside for
 * a couple of months has a recent rate near zero, and the arithmetic dutifully
 * returns a date in the 2080s. It is not wrong, but printing it implies a
 * precision that is absurd on its face, and it discredits the honest bound
 * sitting beside it. Past the horizon the app says so in words instead.
 */
export const ESTIMATE_HORIZON_YEARS = 30

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value))
}

/** Net count per practice day. Deleted rows never reach a chart from here. */
export function dailyTotals(entries) {
  const byDate = new Map()
  for (const entry of entries) {
    if (entry.deletedAt) continue
    const count = Number(entry.count) || 0
    byDate.set(entry.practiceDate, (byDate.get(entry.practiceDate) || 0) + count)
  }
  return byDate
}

/** A dense day-by-day series across a span, zero-filled. */
export function denseSeries(byDate, from, to) {
  if (!from || !to || daysBetween(from, to) < 0) return []
  return eachDay(from, to).map((date) => ({ date, count: byDate.get(date) || 0 }))
}

/**
 * Totals, span and consistency for one practice.
 *
 *   loggedTotal = sum(entries.count)          // excludes openingBalance
 *   total       = openingBalance + loggedTotal
 *   remaining   = max(0, target - total)
 *   elapsedDays = daysBetween(start, today) + 1
 *   consistency = activeDays / elapsedDays
 */
export function computeAggregates({ practice, entries = [], activeGoal = null, today }) {
  const byDate = dailyTotals(entries)
  const dates = [...byDate.keys()].sort()
  const firstEntryDate = dates[0] || null
  const lastEntryDate = dates[dates.length - 1] || null

  const declaredStart = practice?.startedOn || firstEntryDate || today
  // Guard, not a deviation: if `startedOn` was set later than entries that
  // already exist, honouring it blindly would divide the logged total by a
  // span shorter than the one it was accumulated over, and every rate would
  // read high. The practice cannot have started after its own first entry.
  const start = minDate(declaredStart, firstEntryDate) || today
  const startAdjusted = start !== declaredStart

  const loggedTotal = [...byDate.values()].reduce((sum, count) => sum + count, 0)
  const openingBalance = Math.trunc(Number(practice?.openingBalance) || 0)
  const total = openingBalance + loggedTotal
  const target = firstNumber(activeGoal?.targetCount, practice?.targetCount)
  const remaining = target === null ? null : Math.max(0, target - total)

  const elapsedDays = Math.max(1, daysBetween(start, today) + 1)
  const activeDays = [...byDate.values()].filter((count) => count > 0).length
  const consistency = elapsedDays > 0 ? activeDays / elapsedDays : 0

  // Progress never renders negative, however many corrections were logged.
  const displayTotal = Math.max(0, total)
  const percent = target && target > 0 ? clamp(displayTotal / target, 0, 1) : 0

  return {
    byDate,
    series: denseSeries(byDate, start, maxDate(today, lastEntryDate) || today),
    firstEntryDate,
    lastEntryDate,
    start,
    startAdjusted,
    openingBalance,
    loggedTotal,
    total,
    displayTotal,
    target,
    remaining,
    percent,
    complete: target !== null && total >= target,
    elapsedDays,
    activeDays,
    consistency,
  }
}

function firstNumber(...candidates) {
  for (const candidate of candidates) {
    const value = Number(candidate)
    if (
      candidate !== null &&
      candidate !== undefined &&
      candidate !== '' &&
      Number.isFinite(value)
    ) {
      return value
    }
  }
  return null
}

/**
 * Exponentially weighted moving average of a daily series.
 *
 * Bias-corrected: a plain EWMA seeded at zero reads far too low for the first
 * few half-lives, which is precisely the window where a new practitioner is
 * looking at the number. Dividing by the accumulated weight removes that.
 */
export function ewma(series, halfLifeDays = DEFAULT_EWMA_HALF_LIFE_DAYS) {
  if (!series.length) return 0
  const halfLife = Number(halfLifeDays) > 0 ? Number(halfLifeDays) : DEFAULT_EWMA_HALF_LIFE_DAYS
  const alpha = 1 - Math.pow(2, -1 / halfLife)
  let weighted = 0
  let weight = 0
  for (const point of series) {
    weighted = alpha * point.count + (1 - alpha) * weighted
    weight = alpha + (1 - alpha) * weight
  }
  return weight > 0 ? weighted / weight : 0
}

/** Sum of the trailing window ending on `today`, inclusive. */
export function windowSum(byDate, today, windowDays) {
  const from = addDays(today, -(windowDays - 1))
  let sum = 0
  for (const date of eachDay(from, today)) sum += byDate.get(date) || 0
  return sum
}

/**
 * Four rates, all counts per calendar day, all computed over `loggedTotal`
 * only. Each answers a different question and the difference between them is
 * the honest measure of how noisy the estimate is.
 */
export function computeRates(
  aggregates,
  {
    recentWindowDays = DEFAULT_RECENT_WINDOW_DAYS,
    ewmaHalfLifeDays = DEFAULT_EWMA_HALF_LIFE_DAYS,
    today,
  } = {},
) {
  const { byDate, series, loggedTotal, elapsedDays, activeDays } = aggregates
  const window = Math.max(1, Math.trunc(Number(recentWindowDays) || DEFAULT_RECENT_WINDOW_DAYS))
  return {
    // Honest long-run pace, gaps included.
    overall: elapsedDays > 0 ? loggedTotal / elapsedDays : 0,
    // Current momentum. Divided by the full window even when the practice is
    // younger than it — a fixed window is what makes it comparable over time,
    // and the confidence guard suppresses estimates that young anyway.
    recent: windowSum(byDate, today, window) / window,
    // The headline: recent enough to track a change of pace, smooth enough
    // not to lurch after one big session.
    ewma: ewma(
      series.filter((point) => point.date <= today),
      ewmaHalfLifeDays,
    ),
    // What you do on the days you actually sit down.
    active: activeDays > 0 ? loggedTotal / activeDays : 0,
    recentWindowDays: window,
    ewmaHalfLifeDays,
  }
}

/**
 *   eta(rate) = remaining <= 0 ? 'complete'
 *             : rate <= 0      ? null
 *             : today + ceil(remaining / rate) days
 */
export function estimateCompletion({ remaining, rate, today }) {
  if (remaining === null) return null
  if (remaining <= 0) return 'complete'
  if (!Number.isFinite(rate) || rate <= 0) return null
  return addDays(today, Math.ceil(remaining / rate))
}

const RATE_LABELS = Object.freeze({
  ewma: 'at your recent pace',
  recent: 'at your pace over the last {window} days',
  overall: 'at your pace since you started',
  active: 'on the days you practise',
})

/**
 * A range, never a single date.
 *
 * Printing one date implies a precision that does not exist. The headline
 * comes from the EWMA; the bounds come from the recent and overall rates,
 * which bracket "if the last month continues" against "if the whole history
 * repeats". Each is labelled in words rather than left as a bare date.
 */
export function completionEstimates(aggregates, rates, { today } = {}) {
  const { remaining, elapsedDays, activeDays } = aggregates

  if (remaining !== null && remaining <= 0) {
    return {
      complete: true,
      confident: true,
      reason: null,
      headline: null,
      bounds: null,
      estimates: {},
    }
  }

  // Without this, day two of practice projects completion next week, which is
  // worse than showing nothing at all.
  if (elapsedDays < MIN_ELAPSED_DAYS_FOR_ESTIMATE || activeDays < MIN_ACTIVE_DAYS_FOR_ESTIMATE) {
    return {
      complete: false,
      confident: false,
      reason: 'not-enough-history',
      message: 'Not enough history yet',
      detail: `Estimates appear after ${MIN_ELAPSED_DAYS_FOR_ESTIMATE} days and ${MIN_ACTIVE_DAYS_FOR_ESTIMATE} days of practice.`,
      headline: null,
      bounds: null,
      estimates: {},
    }
  }

  const horizonDays = ESTIMATE_HORIZON_YEARS * 365.25

  const estimates = {}
  for (const key of ['ewma', 'recent', 'overall', 'active']) {
    const date = estimateCompletion({ remaining, rate: rates[key], today })
    const days = typeof date === 'string' && date !== 'complete' ? daysBetween(today, date) : null
    estimates[key] = {
      key,
      rate: rates[key],
      date,
      days,
      beyondHorizon: days !== null && days > horizonDays,
      label: RATE_LABELS[key].replace('{window}', String(rates.recentWindowDays)),
    }
  }

  const bounded = [estimates.recent, estimates.overall].filter(
    (estimate) =>
      typeof estimate.date === 'string' && estimate.date !== 'complete' && !estimate.beyondHorizon,
  )
  // A range needs two distinct ends. One surviving estimate — because the
  // other was dropped past the horizon, or because both landed on the same day
  // — is a single date, and dressing it up as a range would overstate what is
  // known just as much as printing one bare date would.
  const dates = [...new Set(bounded.map((estimate) => estimate.date))]
  const bounds =
    dates.length >= 2
      ? {
          earliest: bounded.find((estimate) => estimate.date === dates.reduce(minDate)),
          latest: bounded.find((estimate) => estimate.date === dates.reduce(maxDate)),
        }
      : null

  /** The single surviving estimate, when there is no range to show. */
  const soleEstimate =
    dates.length === 1 ? bounded.find((estimate) => estimate.date === dates[0]) : null

  return {
    complete: false,
    confident: true,
    reason: null,
    headline: estimates.ewma,
    bounds,
    soleEstimate,
    // True when a bound was dropped for being past the horizon, so the UI can
    // say the slower end is open-ended rather than silently narrowing the range.
    boundsOpenEnded: [estimates.recent, estimates.overall].some(
      (estimate) => estimate.beyondHorizon,
    ),
    horizonYears: ESTIMATE_HORIZON_YEARS,
    estimates,
  }
}

/**
 * What the target date demands from here.
 *
 * `perActiveDay` is the number most trackers omit and the one that matters:
 * someone who practises four days a week needs roughly 700 on the days they
 * sit down, not the 400/day the naive arithmetic suggests.
 */
export function requiredPace({
  remaining,
  today,
  targetDate,
  consistency = 0,
  malaSize = DEFAULT_MALA_SIZE,
}) {
  if (!targetDate || remaining === null) return null
  const daysLeft = daysBetween(today, targetDate)

  if (remaining <= 0) {
    return {
      complete: true,
      overdue: false,
      daysLeft,
      perDay: 0,
      perWeek: 0,
      perMonth: 0,
      perActiveDay: 0,
      malas: zeroMalas(),
    }
  }
  if (daysLeft <= 0) {
    return {
      complete: false,
      overdue: true,
      daysLeft,
      daysPast: -daysLeft,
      remaining,
      perDay: null,
      perWeek: null,
      perMonth: null,
      perActiveDay: null,
      malas: null,
    }
  }

  const perDay = remaining / daysLeft
  const perWeek = perDay * 7
  const perMonth = perDay * DAYS_PER_MONTH
  const perActiveDay = consistency > 0 ? perDay / consistency : null

  return {
    complete: false,
    overdue: false,
    daysLeft,
    remaining,
    perDay,
    perWeek,
    perMonth,
    perActiveDay,
    malas: {
      perDay: malasFromCount(perDay, malaSize),
      perWeek: malasFromCount(perWeek, malaSize),
      perMonth: malasFromCount(perMonth, malaSize),
      perActiveDay: perActiveDay === null ? null : malasFromCount(perActiveDay, malaSize),
    },
  }
}

function zeroMalas() {
  return { perDay: 0, perWeek: 0, perMonth: 0, perActiveDay: 0 }
}

/**
 * Ahead, behind, or on track — expressed in days.
 *
 * "Four days behind pace" is legible. "1,847 counts behind" makes the user do
 * arithmetic to find out whether that is a bad afternoon or a lost month.
 */
export function onTrackStatus({ practice, activeGoal, aggregates, today, targetDate }) {
  const goalDate = targetDate ?? activeGoal?.targetDate ?? null
  const { total, target } = aggregates
  if (!goalDate || target === null) return null

  const planStart =
    (activeGoal?.createdAt ? activeGoal.createdAt.slice(0, 10) : null) ||
    practice?.startedOn ||
    aggregates.start
  const totalSpan = daysBetween(planStart, goalDate)
  const elapsedSpan = daysBetween(planStart, today)
  const ratio = totalSpan > 0 ? clamp(elapsedSpan / totalSpan, 0, 1) : 1
  const expected = target * ratio
  const deltaCount = total - expected

  const pace = requiredPace({
    remaining: aggregates.remaining,
    today,
    targetDate: goalDate,
    consistency: aggregates.consistency,
  })
  const overdue = Boolean(pace?.overdue)
  const perDay = pace && pace.perDay ? pace.perDay : 0

  // Null, not zero, when there is no required pace to measure against. A zero
  // gap means "exactly on pace", and reporting that for an unmeasurable one
  // would be a claim rather than an absence of one.
  const deltaDays = perDay > 0 ? deltaCount / perDay : null

  return {
    planStart,
    targetDate: goalDate,
    totalSpan,
    elapsedSpan,
    expected,
    deltaCount,
    deltaDays,
    overdue,
    // Past the target date there is no pace left to be on, so the only honest
    // readings are finished or behind. Falling through to the delta test would
    // divide by a null pace, land on zero, and tell a practitioner who is
    // months past their own deadline that they are on track.
    status:
      aggregates.remaining <= 0
        ? 'ahead'
        : overdue
          ? 'behind'
          : deltaDays === null
            ? 'on track'
            : deltaDays >= 1
              ? 'ahead'
              : deltaDays <= -1
                ? 'behind'
                : 'on track',
  }
}

/**
 * Streaks, kept deliberately secondary to `consistency`.
 *
 * Ngöndro runs for years. A UI that makes one missed day feel like a broken
 * chain is working against the practice, so a configurable rest-day allowance
 * lets a gap pass without resetting the count, and today never breaks a
 * streak — the day is not over yet.
 */
export function computeStreaks({ byDate, start, today, restDayAllowance = 0 }) {
  const allowance = Math.max(0, Math.trunc(Number(restDayAllowance) || 0))
  const days = eachDay(start, today)
  const active = (date) => (byDate.get(date) || 0) > 0

  let run = 0
  let gap = 0
  let longest = 0

  for (const date of days) {
    if (active(date)) {
      run += 1
      gap = 0
      if (run > longest) longest = run
    } else {
      gap += 1
      if (gap > allowance) {
        run = 0
        gap = 0
      }
    }
  }

  // The current streak is walked backwards rather than read off the forward
  // pass, because the forward pass has already reset the run by the time it
  // reaches an empty today. A trailing gap only breaks the streak once it
  // exceeds the allowance, and today is always forgiven — it is not over yet.
  const trailingGap = countTrailingInactive(byDate, days)
  let current = 0
  // Two separate graces, and they add rather than compete: today never breaks
  // a streak because it is not over yet, and on top of that the configured
  // rest-day allowance is exactly the point of the setting. Taking the larger
  // of the two instead would withhold the allowance on the one day it is
  // supposed to cover.
  if (trailingGap <= allowance + 1) {
    let gapBack = 0
    for (let index = days.length - 1 - trailingGap; index >= 0; index -= 1) {
      if (active(days[index])) {
        current += 1
        gapBack = 0
      } else {
        gapBack += 1
        if (gapBack > allowance) break
      }
    }
  }

  return { current, longest, restDayAllowance: allowance, trailingGap }
}

function countTrailingInactive(byDate, days) {
  let count = 0
  for (let index = days.length - 1; index >= 0; index -= 1) {
    if ((byDate.get(days[index]) || 0) > 0) break
    count += 1
  }
  return count
}

/** Descriptive statistics for the practice-detail panel. */
export function computeStatistics({ entries = [], aggregates }) {
  const live = entries.filter((entry) => !entry.deletedAt)
  const sessions = live.filter((entry) => Number(entry.count) > 0)
  const durations = live
    .map((entry) => Number(entry.durationMinutes) || 0)
    .filter((minutes) => minutes > 0)
  const totalMinutes = durations.reduce((sum, minutes) => sum + minutes, 0)

  let bestDay = null
  for (const [date, count] of aggregates.byDate) {
    if (!bestDay || count > bestDay.count) bestDay = { date, count }
  }

  return {
    bestDay: bestDay && bestDay.count > 0 ? bestDay : null,
    entryCount: live.length,
    correctionCount: live.filter((entry) => entry.kind === 'correction').length,
    averageSession: sessions.length ? aggregates.loggedTotal / sessions.length : 0,
    averagePerActiveDay: aggregates.activeDays ? aggregates.loggedTotal / aggregates.activeDays : 0,
    totalMinutes,
    sessionsWithDuration: durations.length,
    averageMinutes: durations.length ? totalMinutes / durations.length : 0,
  }
}

/**
 * Everything the practice detail page and the overview card need, from one
 * call. Composed of the functions above so each stays independently testable.
 */
export function projectPractice({
  practice,
  entries = [],
  activeGoal = null,
  today,
  settings = {},
}) {
  const aggregates = computeAggregates({ practice, entries, activeGoal, today })
  const rates = computeRates(aggregates, {
    recentWindowDays: settings.recentWindowDays ?? DEFAULT_RECENT_WINDOW_DAYS,
    ewmaHalfLifeDays: settings.ewmaHalfLifeDays ?? DEFAULT_EWMA_HALF_LIFE_DAYS,
    today,
  })
  const completion = completionEstimates(aggregates, rates, { today })
  const targetDate = activeGoal?.targetDate || null
  const pace = requiredPace({
    remaining: aggregates.remaining,
    today,
    targetDate,
    consistency: aggregates.consistency,
    malaSize: practice?.malaSize || DEFAULT_MALA_SIZE,
  })
  const onTrack = onTrackStatus({ practice, activeGoal, aggregates, today })
  const streaks = computeStreaks({
    byDate: aggregates.byDate,
    start: aggregates.start,
    today,
    restDayAllowance: settings.restDayAllowance ?? 0,
  })
  const statistics = computeStatistics({ entries, aggregates })

  return { practice, aggregates, rates, completion, pace, onTrack, streaks, statistics, today }
}
