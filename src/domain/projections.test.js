/**
 * Projection tests.
 *
 * Rationale: this is the arithmetic a practitioner plans around — how long
 * this will take, and what today has to look like for the target date to
 * hold. It is also the part most likely to be subtly wrong in a way nobody
 * notices, because a plausible-looking wrong date is indistinguishable from a
 * right one. The `openingBalance` and confidence-guard cases are the two that
 * separate an honest estimate from an encouraging one.
 */
import { describe, expect, it } from 'vitest'
import { addDays, eachDay } from './dateUtils.js'
import {
  completionEstimates,
  computeAggregates,
  computeRates,
  computeStatistics,
  computeStreaks,
  dailyTotals,
  estimateCompletion,
  ewma,
  onTrackStatus,
  projectPractice,
  requiredPace,
} from './projections.js'

const practice = (overrides = {}) => ({
  id: 'p1',
  name: 'Prostrations & Refuge',
  kind: 'counted',
  unit: 'prostrations',
  targetCount: 111111,
  malaSize: 108,
  openingBalance: 0,
  startedOn: '2025-01-01',
  ...overrides,
})

const entry = (practiceDate, count, overrides = {}) => ({
  id: `${practiceDate}-${count}-${overrides.id || ''}`,
  practiceId: 'p1',
  practiceDate,
  count,
  kind: 'accumulation',
  inputMode: 'count',
  createdAt: `${practiceDate}T08:00:00.000Z`,
  deletedAt: null,
  ...overrides,
})

/** One entry of `count` on every day of an inclusive span. */
const everyDay = (from, to, count) => eachDay(from, to).map((date) => entry(date, count))

/** One entry every `stride` days across a span. */
const everyNthDay = (from, to, stride, count) =>
  eachDay(from, to)
    .filter((_, index) => index % stride === 0)
    .map((date) => entry(date, count))

describe('computeAggregates', () => {
  /** The inclusive span rule: 2025-01-01 to 2025-02-14 is 45 days, not 44. */
  it('counts elapsed days inclusively', () => {
    const aggregates = computeAggregates({
      practice: practice(),
      entries: [],
      today: '2025-02-14',
    })
    expect(aggregates.elapsedDays).toBe(45)
  })

  /** Consistency is active days over elapsed days, and leads over streaks. */
  it('computes consistency as active days over elapsed days', () => {
    const aggregates = computeAggregates({
      practice: practice(),
      entries: everyNthDay('2025-01-01', '2025-01-30', 2, 108),
      today: '2025-01-30',
    })
    expect(aggregates.elapsedDays).toBe(30)
    expect(aggregates.activeDays).toBe(15)
    expect(aggregates.consistency).toBeCloseTo(0.5)
  })

  /** A day whose net is zero or negative is not an active day. */
  it('does not count a net-zero day as active', () => {
    const aggregates = computeAggregates({
      practice: practice(),
      entries: [
        entry('2025-01-01', 108),
        entry('2025-01-01', -108, { id: 'fix' }),
        entry('2025-01-02', 50),
      ],
      today: '2025-01-02',
    })
    expect(aggregates.activeDays).toBe(1)
  })

  /** Falls back to the first entry when the practice has no declared start. */
  it('falls back to the first entry date for the start', () => {
    const aggregates = computeAggregates({
      practice: practice({ startedOn: null }),
      entries: [entry('2025-01-10', 108)],
      today: '2025-01-20',
    })
    expect(aggregates.start).toBe('2025-01-10')
    expect(aggregates.elapsedDays).toBe(11)
  })

  /**
   * A practice cannot have started after its own first entry. Honouring a
   * later `startedOn` blindly would divide the logged total by a shorter span
   * than it was accumulated over and every rate would read high.
   */
  it('pulls the start back to cover entries that precede it', () => {
    const aggregates = computeAggregates({
      practice: practice({ startedOn: '2025-06-01' }),
      entries: [entry('2025-05-01', 108)],
      today: '2025-06-10',
    })
    expect(aggregates.start).toBe('2025-05-01')
    expect(aggregates.startAdjusted).toBe(true)
  })

  /** An active goal's target supersedes the practice's own. */
  it('prefers the active goal target over the practice target', () => {
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 111111 }),
      entries: [],
      activeGoal: { targetCount: 100000, targetDate: '2026-01-01' },
      today: '2025-01-01',
    })
    expect(aggregates.target).toBe(100000)
  })
})

describe('openingBalance', () => {
  const withOpening = {
    practice: practice({ openingBalance: 40000 }),
    entries: everyDay('2025-01-01', '2025-02-14', 108),
    today: '2025-02-14',
  }

  /**
   * Someone arriving with 40,000 prostrations already done must see them in
   * their progress. They are real counts against a real target.
   */
  it('counts toward progress and remaining', () => {
    const aggregates = computeAggregates(withOpening)
    expect(aggregates.loggedTotal).toBe(4860)
    expect(aggregates.total).toBe(44860)
    expect(aggregates.remaining).toBe(111111 - 44860)
  })

  /**
   * ...and must be absent from every rate. Folding it in would make the first
   * day look like an implausible burst and throw the estimate wildly
   * optimistic — 996/day here instead of the 108/day actually being done.
   */
  it('is excluded from every rate', () => {
    const aggregates = computeAggregates(withOpening)
    const rates = computeRates(aggregates, { today: '2025-02-14' })
    expect(rates.overall).toBeCloseTo(108)
    expect(rates.recent).toBeCloseTo(108)
    expect(rates.ewma).toBeCloseTo(108)
    expect(rates.active).toBeCloseTo(108)
  })

  /** The same practice without the opening balance has identical rates. */
  it('does not change rates at all', () => {
    const withRates = computeRates(computeAggregates(withOpening), { today: '2025-02-14' })
    const withoutRates = computeRates(
      computeAggregates({ ...withOpening, practice: practice({ openingBalance: 0 }) }),
      { today: '2025-02-14' },
    )
    expect(withRates).toEqual(withoutRates)
  })
})

describe('corrections', () => {
  /**
   * Counts get adjusted — miscounted malas, or a teacher's instruction that
   * something does not count. Displayed progress must clamp at zero rather
   * than showing a practitioner a negative accumulation.
   */
  it('never drives displayed progress below zero', () => {
    const aggregates = computeAggregates({
      practice: practice({ openingBalance: 0 }),
      entries: [entry('2025-01-01', 100), entry('2025-01-02', -500, { kind: 'correction' })],
      today: '2025-01-02',
    })
    expect(aggregates.total).toBe(-400)
    expect(aggregates.displayTotal).toBe(0)
    expect(aggregates.percent).toBe(0)
  })

  /** A correction reduces the total but leaves the target reachable. */
  it('reduces the total without inflating remaining beyond the target', () => {
    const aggregates = computeAggregates({
      practice: practice({ openingBalance: 0, targetCount: 1000 }),
      entries: [entry('2025-01-01', 100), entry('2025-01-02', -500, { kind: 'correction' })],
      today: '2025-01-02',
    })
    expect(aggregates.remaining).toBe(1400)
  })
})

describe('rates', () => {
  const aggregates = computeAggregates({
    practice: practice(),
    entries: everyNthDay('2025-01-01', '2025-02-14', 3, 300),
    today: '2025-02-14',
  })

  /** Overall is the honest long-run pace with every gap included. */
  it('computes the overall rate over elapsed days including gaps', () => {
    expect(aggregates.elapsedDays).toBe(45)
    expect(aggregates.activeDays).toBe(15)
    expect(aggregates.loggedTotal).toBe(4500)
    expect(computeRates(aggregates, { today: '2025-02-14' }).overall).toBeCloseTo(100)
  })

  /** Active is what gets done on the days the practitioner sits down. */
  it('computes the active rate over active days only', () => {
    expect(computeRates(aggregates, { today: '2025-02-14' }).active).toBeCloseTo(300)
  })

  /** Recent divides by the full window, which is what makes it comparable
   * over time rather than a moving denominator. */
  it('computes the recent rate over the configured window', () => {
    const rates = computeRates(aggregates, { today: '2025-02-14', recentWindowDays: 30 })
    expect(rates.recentWindowDays).toBe(30)
    expect(rates.recent).toBeCloseTo(3000 / 30)
  })

  /** A constant series must yield exactly its own value — this is what the
   * bias correction buys, and a naive zero-seeded EWMA fails it badly. */
  it('is unbiased on a constant series', () => {
    const constant = eachDay('2025-01-01', '2025-01-30').map((date) => ({ date, count: 108 }))
    expect(ewma(constant, 21)).toBeCloseTo(108)
  })

  /** The EWMA tracks a change of pace without lurching after one session. */
  it('weights recent days more heavily', () => {
    const slowThenFast = [
      ...eachDay('2025-01-01', '2025-01-30').map((date) => ({ date, count: 50 })),
      ...eachDay('2025-01-31', '2025-02-14').map((date) => ({ date, count: 200 })),
    ]
    const value = ewma(slowThenFast, 21)
    const flatMean = slowThenFast.reduce((sum, point) => sum + point.count, 0) / slowThenFast.length
    expect(value).toBeGreaterThan(flatMean)
    expect(value).toBeLessThan(200)
  })

  /** An empty history is zero, not NaN. */
  it('is zero for an empty series', () => {
    expect(ewma([], 21)).toBe(0)
  })
})

describe('estimateCompletion', () => {
  /** The plain case: remaining over rate, rounded up, from today. */
  it('projects a date from a rate', () => {
    expect(estimateCompletion({ remaining: 1000, rate: 100, today: '2025-01-01' })).toBe(
      '2025-01-11',
    )
  })

  /** Partial days round up — you do not finish early by a fraction. */
  it('rounds up to a whole day', () => {
    expect(estimateCompletion({ remaining: 1001, rate: 100, today: '2025-01-01' })).toBe(
      '2025-01-12',
    )
  })

  /** Nothing remaining is complete, whatever the rate. */
  it('reports completion when nothing remains', () => {
    expect(estimateCompletion({ remaining: 0, rate: 0, today: '2025-01-01' })).toBe('complete')
  })

  /** A zero or negative rate has no finite projection, and must not produce
   * Infinity, a NaN date, or a date in the past. */
  it('returns null for a non-positive rate', () => {
    expect(estimateCompletion({ remaining: 1000, rate: 0, today: '2025-01-01' })).toBe(null)
    expect(estimateCompletion({ remaining: 1000, rate: -5, today: '2025-01-01' })).toBe(null)
  })
})

describe('completionEstimates', () => {
  const mature = () => {
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 10000 }),
      entries: everyDay('2025-01-01', '2025-02-14', 100),
      today: '2025-02-14',
    })
    return { aggregates, rates: computeRates(aggregates, { today: '2025-02-14' }) }
  }

  /**
   * The confidence guard. Without it, day two of practice projects completion
   * next week — which is worse than showing nothing, because a practitioner
   * might believe it.
   */
  it('suppresses all dates below 14 elapsed days', () => {
    const aggregates = computeAggregates({
      practice: practice(),
      entries: everyDay('2025-01-01', '2025-01-10', 500),
      today: '2025-01-10',
    })
    const result = completionEstimates(
      aggregates,
      computeRates(aggregates, { today: '2025-01-10' }),
      {
        today: '2025-01-10',
      },
    )
    expect(result.confident).toBe(false)
    expect(result.reason).toBe('not-enough-history')
    expect(result.headline).toBe(null)
    expect(result.bounds).toBe(null)
  })

  /** Elapsed time alone is not enough — five days of actual practice are
   * needed before a rate means anything. */
  it('suppresses all dates below 5 active days', () => {
    const aggregates = computeAggregates({
      practice: practice(),
      entries: [entry('2025-01-01', 500), entry('2025-01-15', 500), entry('2025-01-20', 500)],
      today: '2025-01-30',
    })
    expect(aggregates.elapsedDays).toBe(30)
    expect(aggregates.activeDays).toBe(3)
    const result = completionEstimates(
      aggregates,
      computeRates(aggregates, { today: '2025-01-30' }),
      {
        today: '2025-01-30',
      },
    )
    expect(result.confident).toBe(false)
    expect(result.reason).toBe('not-enough-history')
  })

  /** With enough history the headline comes from the EWMA. */
  it('produces a headline from the EWMA once there is enough history', () => {
    const { aggregates, rates } = mature()
    const result = completionEstimates(aggregates, rates, { today: '2025-02-14' })
    expect(result.confident).toBe(true)
    expect(result.headline.key).toBe('ewma')
    expect(result.headline.date).toBe(
      estimateCompletion({
        remaining: aggregates.remaining,
        rate: rates.ewma,
        today: '2025-02-14',
      }),
    )
  })

  /**
   * A range, never a single date — bounded by the recent and overall rates.
   * The two only differ once the pace has actually changed, which is the case
   * the range exists to describe.
   */
  it('brackets the headline with the recent and overall rates', () => {
    const entries = [
      ...everyDay('2025-01-01', '2025-01-31', 50),
      ...everyDay('2025-02-01', '2025-02-14', 300),
    ]
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 50000 }),
      entries,
      today: '2025-02-14',
    })
    const rates = computeRates(aggregates, { today: '2025-02-14' })
    const result = completionEstimates(aggregates, rates, { today: '2025-02-14' })

    expect(result.bounds).not.toBe(null)
    expect(result.bounds.earliest.date < result.bounds.latest.date).toBe(true)
    expect(result.bounds.earliest.key).toBe('recent')
    expect(result.bounds.latest.key).toBe('overall')
  })

  /**
   * A steady practice has the same recent and overall rate, so there is no
   * range to show. Dressing one date up as a range would overstate what is
   * known just as much as printing a bare date would.
   */
  it('reports a single estimate rather than a degenerate range', () => {
    const { aggregates, rates } = mature()
    const result = completionEstimates(aggregates, rates, { today: '2025-02-14' })
    expect(result.bounds).toBe(null)
    expect(result.soleEstimate).not.toBe(null)
    expect(result.boundsOpenEnded).toBe(false)
  })

  /** Each estimate is labelled in words rather than left as a bare date. */
  it('labels each estimate in plain words', () => {
    const { aggregates, rates } = mature()
    const result = completionEstimates(aggregates, rates, { today: '2025-02-14' })
    expect(result.estimates.recent.label).toBe('at your pace over the last 30 days')
    expect(result.estimates.overall.label).toBe('at your pace since you started')
  })

  /**
   * The far-end guard, mirroring the confidence guard at the near end.
   *
   * A practice set aside for a couple of months has a recent rate near zero,
   * and the arithmetic dutifully returns a date in the 2080s. Printing it
   * implies a precision that is absurd on its face and discredits the honest
   * bound beside it, so past the horizon the app says so in words instead.
   */
  it('marks an estimate past the horizon rather than printing the date', () => {
    // Practised daily for a year, then set aside for three months.
    const entries = everyDay('2025-01-01', '2025-12-31', 20)
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 111111, startedOn: '2025-01-01' }),
      entries: [...entries, entry('2026-03-31', 75)],
      today: '2026-03-31',
    })
    const rates = computeRates(aggregates, { today: '2026-03-31' })
    const result = completionEstimates(aggregates, rates, { today: '2026-03-31' })

    expect(result.confident).toBe(true)
    expect(result.estimates.recent.beyondHorizon).toBe(true)
    // The over-horizon end is dropped rather than printed, so there is no
    // range left — only the one surviving estimate...
    expect(result.bounds).toBe(null)
    expect(result.soleEstimate.key).toBe('overall')
    // ...and the UI is told the slower end is open-ended, not simply absent.
    expect(result.boundsOpenEnded).toBe(true)
  })

  /** An ordinary estimate is well inside the horizon and unaffected. */
  it('leaves an ordinary estimate alone', () => {
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 10000 }),
      entries: everyDay('2025-01-01', '2025-02-14', 100),
      today: '2025-02-14',
    })
    const result = completionEstimates(
      aggregates,
      computeRates(aggregates, { today: '2025-02-14' }),
      {
        today: '2025-02-14',
      },
    )
    expect(result.boundsOpenEnded).toBe(false)
    expect(result.estimates.ewma.beyondHorizon).toBe(false)
    expect(result.estimates.overall.beyondHorizon).toBe(false)
  })

  /** A finished practice reports completion, not an estimate. */
  it('reports a completed practice', () => {
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 1000 }),
      entries: [entry('2025-01-01', 1500)],
      today: '2025-02-14',
    })
    const result = completionEstimates(
      aggregates,
      computeRates(aggregates, { today: '2025-02-14' }),
      {
        today: '2025-02-14',
      },
    )
    expect(result.complete).toBe(true)
  })
})

describe('requiredPace', () => {
  /** Per day, week and month from what is left and how long is left. */
  it('derives per-day, per-week and per-month from the remaining count', () => {
    const pace = requiredPace({
      remaining: 3650,
      today: '2025-01-01',
      targetDate: '2025-01-11',
      consistency: 1,
    })
    expect(pace.daysLeft).toBe(10)
    expect(pace.perDay).toBeCloseTo(365)
    expect(pace.perWeek).toBeCloseTo(2555)
    expect(pace.perMonth).toBeCloseTo(365 * 30.437)
  })

  /**
   * The honest number, and the one most trackers omit. Someone who practises
   * four days a week needs roughly 700 on the days they sit down, not the
   * 400/day the naive arithmetic suggests.
   */
  it('divides the daily requirement by consistency to get the active-day figure', () => {
    const pace = requiredPace({
      remaining: 4000,
      today: '2025-01-01',
      targetDate: '2025-01-11',
      consistency: 4 / 7,
    })
    expect(pace.perDay).toBeCloseTo(400)
    expect(pace.perActiveDay).toBeCloseTo(700)
  })

  /** With no practice history there is no active-day figure to give. */
  it('returns null for the active-day figure at zero consistency', () => {
    const pace = requiredPace({
      remaining: 4000,
      today: '2025-01-01',
      targetDate: '2025-01-11',
      consistency: 0,
    })
    expect(pace.perActiveDay).toBe(null)
  })

  /** Each figure is rendered in malas alongside the raw count. */
  it('reports each figure in malas as well as counts', () => {
    const pace = requiredPace({
      remaining: 3240,
      today: '2025-01-01',
      targetDate: '2025-01-11',
      consistency: 1,
      malaSize: 108,
    })
    expect(pace.malas.perDay).toBeCloseTo(3)
  })

  /**
   * A target date in the past must produce the overdue state, not a negative
   * or infinite daily requirement.
   */
  it('reports overdue for a target date in the past', () => {
    const pace = requiredPace({
      remaining: 5000,
      today: '2025-06-01',
      targetDate: '2025-05-01',
      consistency: 1,
    })
    expect(pace.overdue).toBe(true)
    expect(pace.daysPast).toBe(31)
    expect(pace.perDay).toBe(null)
    expect(pace.perWeek).toBe(null)
  })

  /** Today as the target date is overdue too — there are no days left. */
  it('treats today as overdue when counts remain', () => {
    expect(
      requiredPace({ remaining: 500, today: '2025-06-01', targetDate: '2025-06-01' }).overdue,
    ).toBe(true)
  })

  /** A completed practice needs no pace at all. */
  it('needs no pace when nothing remains', () => {
    const pace = requiredPace({ remaining: 0, today: '2025-06-01', targetDate: '2025-05-01' })
    expect(pace.complete).toBe(true)
    expect(pace.overdue).toBe(false)
  })
})

describe('onTrackStatus', () => {
  const statusFor = (loggedPerDay, today) => {
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 36500, startedOn: '2025-01-01' }),
      entries: everyDay('2025-01-01', today, loggedPerDay),
      today,
    })
    return onTrackStatus({
      practice: practice({ startedOn: '2025-01-01' }),
      activeGoal: { targetDate: '2025-12-31', createdAt: '2025-01-01T00:00:00.000Z' },
      aggregates,
      today,
    })
  }

  /** Exactly the required pace is on track. */
  it('reports on track at the required pace', () => {
    expect(statusFor(100, '2025-03-01').status).toBe('on track')
  })

  /** Comfortably ahead of the linear plan. */
  it('reports ahead when the total exceeds the expectation', () => {
    const status = statusFor(200, '2025-03-01')
    expect(status.status).toBe('ahead')
    expect(status.deltaDays).toBeGreaterThan(1)
  })

  /** And behind when it falls short. */
  it('reports behind when the total falls short', () => {
    const status = statusFor(40, '2025-03-01')
    expect(status.status).toBe('behind')
    expect(status.deltaDays).toBeLessThan(-1)
  })

  /**
   * The gap is expressed in days. "Four days behind pace" is legible;
   * "1,847 counts behind" makes the user do arithmetic to find out whether
   * that is a bad afternoon or a lost month.
   */
  it('expresses the gap in days of required pace', () => {
    const status = statusFor(40, '2025-03-01')
    expect(status.deltaDays).toBeCloseTo(
      status.deltaCount /
        requiredPace({
          remaining: 36500 - 40 * 60,
          today: '2025-03-01',
          targetDate: '2025-12-31',
        }).perDay,
    )
  })

  /**
   * Past the target date there is no required pace left, so `perDay` is null.
   * Falling through to the delta test would divide by it, land on zero, and
   * tell a practitioner who is months past their own deadline and 34,000
   * counts short that they are on track — the one case where an honest signal
   * matters most.
   */
  it('reports behind, not on track, when the target date has passed', () => {
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 36500, startedOn: '2025-01-01' }),
      entries: everyDay('2025-01-01', '2025-06-01', 10),
      today: '2025-06-01',
    })
    const status = onTrackStatus({
      practice: practice({ startedOn: '2025-01-01' }),
      activeGoal: { targetDate: '2025-04-01', createdAt: '2025-01-01T00:00:00.000Z' },
      aggregates,
      today: '2025-06-01',
    })

    expect(status.overdue).toBe(true)
    expect(status.status).toBe('behind')
    expect(status.deltaCount).toBeLessThan(0)
    // Null rather than zero: a zero gap is a claim of being exactly on pace.
    expect(status.deltaDays).toBe(null)
  })

  /** An overdue practice that is nonetheless finished is not "behind". */
  it('does not report a finished practice as behind once the date passes', () => {
    const aggregates = computeAggregates({
      practice: practice({ targetCount: 1000, startedOn: '2025-01-01' }),
      entries: [entry('2025-01-02', 1500)],
      today: '2025-06-01',
    })
    const status = onTrackStatus({
      practice: practice({ startedOn: '2025-01-01' }),
      activeGoal: { targetDate: '2025-04-01', createdAt: '2025-01-01T00:00:00.000Z' },
      aggregates,
      today: '2025-06-01',
    })
    expect(status.status).toBe('ahead')
  })

  /** With no goal date there is no plan to be on or off. */
  it('returns null without a target date', () => {
    const aggregates = computeAggregates({ practice: practice(), entries: [], today: '2025-03-01' })
    expect(
      onTrackStatus({ practice: practice(), activeGoal: null, aggregates, today: '2025-03-01' }),
    ).toBe(null)
  })
})

describe('computeStreaks', () => {
  const byDate = (dates) => dailyTotals(dates.map((date) => entry(date, 108)))

  /** Consecutive days accumulate; the longest run is retained. */
  it('counts consecutive practice days', () => {
    const streaks = computeStreaks({
      byDate: byDate(eachDay('2025-01-01', '2025-01-10')),
      start: '2025-01-01',
      today: '2025-01-10',
    })
    expect(streaks.current).toBe(10)
    expect(streaks.longest).toBe(10)
  })

  /** A gap breaks the run, and the longest is remembered. */
  it('breaks the current streak on a missed day', () => {
    const streaks = computeStreaks({
      byDate: byDate([
        ...eachDay('2025-01-01', '2025-01-05'),
        ...eachDay('2025-01-08', '2025-01-09'),
      ]),
      start: '2025-01-01',
      today: '2025-01-09',
    })
    expect(streaks.longest).toBe(5)
    expect(streaks.current).toBe(2)
  })

  /**
   * Ngöndro runs for years. A rest-day allowance means one missed day does
   * not reset a chain, which is the difference between a tool that supports
   * the practice and one that nags about it.
   */
  it('tolerates a missed day within the rest-day allowance', () => {
    const dates = [...eachDay('2025-01-01', '2025-01-05'), ...eachDay('2025-01-07', '2025-01-10')]
    const strict = computeStreaks({
      byDate: byDate(dates),
      start: '2025-01-01',
      today: '2025-01-10',
    })
    const lenient = computeStreaks({
      byDate: byDate(dates),
      start: '2025-01-01',
      today: '2025-01-10',
      restDayAllowance: 1,
    })
    expect(strict.longest).toBe(5)
    expect(lenient.longest).toBe(9)
  })

  /**
   * The two graces add rather than compete. A practitioner with a one-day
   * allowance who rested yesterday and has not yet sat down today still has
   * their streak — which is the entire point of the setting, and the exact
   * day it exists to cover.
   */
  it('grants the rest-day allowance on top of today, not instead of it', () => {
    const byDateFor = byDate(eachDay('2025-01-01', '2025-01-05'))
    // Jan 6 rested, Jan 7 is today and not yet practised.
    expect(
      computeStreaks({
        byDate: byDateFor,
        start: '2025-01-01',
        today: '2025-01-07',
        restDayAllowance: 1,
      }).current,
    ).toBe(5)

    // Without an allowance the same gap does break it.
    expect(
      computeStreaks({
        byDate: byDateFor,
        start: '2025-01-01',
        today: '2025-01-07',
        restDayAllowance: 0,
      }).current,
    ).toBe(0)
  })

  /** Today is never counted as a broken day — it has not finished yet. */
  it('does not break the streak just because today is empty', () => {
    const streaks = computeStreaks({
      byDate: byDate(eachDay('2025-01-01', '2025-01-09')),
      start: '2025-01-01',
      today: '2025-01-10',
    })
    expect(streaks.current).toBe(9)
  })

  /** Two empty days with no allowance does break it. */
  it('breaks after two empty days with no allowance', () => {
    const streaks = computeStreaks({
      byDate: byDate(eachDay('2025-01-01', '2025-01-08')),
      start: '2025-01-01',
      today: '2025-01-10',
    })
    expect(streaks.current).toBe(0)
    expect(streaks.longest).toBe(8)
  })
})

describe('computeStatistics', () => {
  /** The detail page reports best day, session averages and logged time. */
  it('summarises the entry history', () => {
    const entries = [
      entry('2025-01-01', 108, { durationMinutes: 30 }),
      entry('2025-01-02', 540, { durationMinutes: 90 }),
      entry('2025-01-03', 216),
    ]
    const aggregates = computeAggregates({ practice: practice(), entries, today: '2025-01-03' })
    const statistics = computeStatistics({ entries, aggregates })
    expect(statistics.bestDay).toEqual({ date: '2025-01-02', count: 540 })
    expect(statistics.totalMinutes).toBe(120)
    expect(statistics.averageMinutes).toBe(60)
    expect(statistics.sessionsWithDuration).toBe(2)
    expect(statistics.averagePerActiveDay).toBeCloseTo(288)
  })
})

describe('projectPractice', () => {
  /** The composed bundle the overview card and detail page both consume. */
  it('assembles aggregates, rates, estimates, pace, status and streaks', () => {
    const result = projectPractice({
      practice: practice({ openingBalance: 40000, targetCount: 111111 }),
      entries: everyDay('2025-01-01', '2025-02-14', 108),
      activeGoal: {
        targetDate: '2026-06-01',
        targetCount: 111111,
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      today: '2025-02-14',
      settings: { recentWindowDays: 30, ewmaHalfLifeDays: 21, restDayAllowance: 0 },
    })
    expect(result.aggregates.total).toBe(44860)
    expect(result.rates.overall).toBeCloseTo(108)
    expect(result.completion.confident).toBe(true)
    expect(result.pace.perDay).toBeGreaterThan(0)
    expect(result.onTrack.status).toBeTypeOf('string')
    expect(result.streaks.current).toBe(45)
  })

  /** A practice with no history at all must not throw or produce NaN. */
  it('survives a practice with no entries', () => {
    const result = projectPractice({
      practice: practice({ startedOn: null }),
      entries: [],
      today: '2025-02-14',
    })
    expect(result.aggregates.loggedTotal).toBe(0)
    expect(result.aggregates.elapsedDays).toBe(1)
    expect(result.rates.overall).toBe(0)
    expect(result.completion.confident).toBe(false)
    expect(result.streaks.current).toBe(0)
  })

  /** The dense series spans start to today so charts have no holes. */
  it('produces a gap-free daily series', () => {
    const result = projectPractice({
      practice: practice(),
      entries: [entry('2025-01-01', 108), entry('2025-01-05', 108)],
      today: '2025-01-10',
    })
    expect(result.aggregates.series).toHaveLength(10)
    expect(result.aggregates.series[0]).toEqual({ date: '2025-01-01', count: 108 })
    expect(result.aggregates.series[1]).toEqual({ date: '2025-01-02', count: 0 })
    expect(result.aggregates.series.at(-1).date).toBe(addDays('2025-01-01', 9))
  })
})
