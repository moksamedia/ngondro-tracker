// @vitest-environment happy-dom
/**
 * A timed practice, through the real pages and a real in-memory database.
 *
 * Rationale: time shares its storage with counts, so a screen that forgets to
 * ask which it has still works — it just says "6,000" where it means "100h".
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ChartStub, createHarness, mountPage, seedPractice } from './mountPage.js'
import OverviewPage from '../pages/OverviewPage.vue'
import PracticeDetailPage from '../pages/PracticeDetailPage.vue'
import EntriesTable from '../components/EntriesTable.vue'
import TodayPanel from '../components/TodayPanel.vue'
import EntryDialog from '../components/EntryDialog.vue'
import PracticeForm from '../components/PracticeForm.vue'
import DurationInput from '../components/DurationInput.vue'
import QuickAdd from '../components/QuickAdd.vue'

let harness

beforeEach(async () => {
  harness = await createHarness()
})

afterEach(async () => {
  await harness.db.delete()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const seedTimed = (overrides = {}) =>
  seedPractice(harness.repos, {
    name: 'Level 1: Nectar of the Path',
    kind: 'timed',
    unit: 'minutes',
    targetCount: 6000,
    days: 0,
    ...overrides,
  })

const button = (wrapper, label) =>
  wrapper.findAllComponents({ name: 'QBtn' }).find((item) => item.text() === label)

describe('logging time', () => {
  it('records minutes and shows them against the hours target', async () => {
    const practice = await seedTimed()
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(OverviewPage, harness)
    const quickAdd = wrapper.findComponent(QuickAdd)

    // Nothing about repetitions is offered.
    expect(quickAdd.text()).not.toContain('Counter')
    expect(quickAdd.text()).not.toContain('Minutes (optional)')

    await quickAdd.findComponent(DurationInput).findAll('input')[1].setValue('45')
    await button(quickAdd, 'Record').trigger('click')
    await vi.waitFor(() => expect(harness.practiceStore.entries).toHaveLength(1))
    await flushPromises()

    const [entry] = await harness.repos.entries.listByPractice(practice.id)
    expect(entry).toMatchObject({ count: 45, inputMode: 'count', durationMinutes: null })
    expect(wrapper.text()).toContain('45m')
    expect(wrapper.text()).toContain('of 100h')
    expect(wrapper.text()).toContain('99h 15m remaining')
  })

  it('logs a length of time from a shortcut', async () => {
    await seedTimed()
    await harness.practiceStore.loadAll()
    const quickAdd = mountPage(OverviewPage, harness).findComponent(QuickAdd)

    await button(quickAdd, '+1h').trigger('click')
    await vi.waitFor(() => expect(harness.practiceStore.entries).toHaveLength(1))
    expect(harness.practiceStore.entries[0].count).toBe(60)
  })

  /** A half-typed 108 prostrations must not become 108 minutes. */
  it('carries nothing across when the practice changes kind', async () => {
    const counted = await seedPractice(harness.repos, { days: 0, sortOrder: 0 })
    const timed = await seedTimed({ sortOrder: 1 })
    await harness.practiceStore.loadAll()
    const quickAdd = mountPage(OverviewPage, harness).findComponent(QuickAdd)

    expect(quickAdd.vm.practiceId).toBe(counted.id)
    quickAdd.vm.inputMode = 'meter'
    quickAdd.vm.amount = 108
    quickAdd.vm.practiceId = timed.id
    await flushPromises()

    expect(quickAdd.vm.inputMode).toBe('count')
    expect(quickAdd.vm.amount).toBe(null)
  })

  it('counts an opening balance towards progress and not towards the pace', async () => {
    const practice = await seedTimed({ openingBalance: 2400, days: 5, count: 30 })
    await harness.practiceStore.loadAll()
    const { aggregates, rates } = harness.practiceStore.projectionFor(practice.id)

    expect(aggregates.total).toBe(2550)
    expect(rates.active).toBe(30)
    expect(mountPage(OverviewPage, harness).text()).toContain('42h 30m')
  })
})

describe('editing time', () => {
  it('opens a session as hours and minutes and saves whole minutes', async () => {
    const practice = await seedTimed()
    const entry = await harness.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-06-10',
      count: 90,
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(EntryDialog, harness, { modelValue: true, practice, entry })
    await flushPromises()

    const inputs = wrapper.findComponent(DurationInput).findAll('input')
    expect(inputs.map((input) => input.element.value)).toEqual(['1', '30'])

    await inputs[0].setValue('2')
    await button(wrapper, 'Save').trigger('click')
    await vi.waitFor(async () =>
      expect((await harness.repos.entries.get(entry.id)).count).toBe(150),
    )
    expect((await harness.repos.entries.get(entry.id)).durationMinutes).toBe(null)
  })
})

describe('setting up a timed practice', () => {
  const openForm = async (practice = null) => {
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(PracticeForm, harness, { modelValue: true, practice })
    await flushPromises()
    return { wrapper, form: wrapper.findComponent(PracticeForm) }
  }

  it('saves a target in hours as minutes', async () => {
    const { wrapper, form } = await openForm()
    form.vm.form.name = 'Four thoughts'
    await button(wrapper, 'Time').trigger('click')

    // The default of 111,111 repetitions is not offered as 1,851 hours.
    expect(form.vm.form.targetCount).toBe(null)

    const [target, opening] = wrapper.findAllComponents(DurationInput)
    await target.findAll('input')[0].setValue('50')
    await opening.findAll('input')[0].setValue('12.5')
    await button(wrapper, 'Save').trigger('click')
    await vi.waitFor(() => expect(harness.practiceStore.practices).toHaveLength(1))

    expect(harness.practiceStore.practices[0]).toMatchObject({
      kind: 'timed',
      unit: 'minutes',
      targetCount: 3000,
      openingBalance: 750,
    })
  })

  it('offers the measure for a new practice and fixes it after that', async () => {
    const isDisabled = (wrapper) => button(wrapper, 'Time').props('disable')
    expect(isDisabled((await openForm()).wrapper)).toBe(false)

    const unused = await seedPractice(harness.repos, { days: 0 })
    expect(isDisabled((await openForm(unused)).wrapper)).toBe(true)
    expect(document.body.textContent).toContain('add a new practice')
  })

  /** Looking at the other measure must not cost what was typed in this one. */
  it('gives each measure back as it was left', async () => {
    const { wrapper, form } = await openForm()
    Object.assign(form.vm.form, { unit: 'mantras', targetCount: 27777, openingBalance: 500 })

    await button(wrapper, 'Time').trigger('click')
    expect(form.vm.form).toMatchObject({ unit: 'minutes', targetCount: null, openingBalance: 0 })
    form.vm.form.targetCount = 3000

    await button(wrapper, 'Count').trigger('click')
    expect(form.vm.form).toMatchObject({
      unit: 'mantras',
      targetCount: 27777,
      openingBalance: 500,
    })

    await button(wrapper, 'Time').trigger('click')
    expect(form.vm.form.targetCount).toBe(3000)
  })
})

describe('a timed practice on every screen', () => {
  // 6,000 minutes is 100h; the bare figure would mean 6,000 hours to a reader.
  const seedBusy = () =>
    seedTimed({ days: 40, count: 90, openingBalance: 600, sortOrder: 0, startedOn: '2025-05-01' })

  it('reads in hours and minutes on the detail page', async () => {
    const practice = await seedBusy()
    await harness.repos.goals.create({
      practiceId: practice.id,
      targetDate: '2025-12-31',
      targetCount: 6000,
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    await flushPromises()
    const text = wrapper.text()

    expect(text).toContain('of 100h')
    expect(text).toContain('Target time')
    expect(text).not.toContain('Target count')
    expect(text).not.toContain('6,000')
    // Opening balance of 600 minutes, a 90 minute average session.
    expect(text).toContain('10h')
    expect(text).toContain('1h 30m')
    expect(text).not.toContain('minutes')
    expect(text).not.toMatch(/\bcount\b/)
    const heads = wrapper.findAll('th').map((th) => th.text())
    expect(heads.some((head) => head.startsWith('Minutes'))).toBe(false)
    expect(heads.some((head) => head.endsWith('Time'))).toBe(true)
  })

  it('gives every statistic that is an amount in time', async () => {
    const practice = await seedBusy()
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    await flushPromises()

    const stats = Object.fromEntries(
      wrapper
        .findAll('.ng-stats__item')
        .map((item) => [item.find('dt').text(), item.find('dd').text()]),
    )
    for (const label of [
      'Recent pace',
      'Last 30 days',
      'Since you started',
      'Per active day',
      'Best day',
      'Average session',
      'Opening balance',
    ]) {
      expect(stats[label], label).toMatch(/\d[hm](\/day)?$/)
    }
  })

  it('tells every chart on the detail page that it is drawing time', async () => {
    const practice = await seedBusy()
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    await flushPromises()

    const charts = wrapper.findAllComponents(ChartStub)
    const bars = charts.find((chart) => chart.props('series'))
    const heatmap = charts.find((chart) => chart.props('totals'))
    expect(bars.props('kind')).toBe('timed')
    expect(heatmap.props('kind')).toBe('timed')
  })

  it('keeps minutes out of the counts across every practice', async () => {
    await seedPractice(harness.repos, { days: 1, count: 300 })
    await seedTimed({ days: 1, count: 45 })
    await harness.practiceStore.loadAll()

    const { counts, minutes } = harness.practiceStore.combinedDailyTotals
    expect([...counts]).toEqual([['2025-05-01', 300]])
    expect([...minutes]).toEqual([['2025-05-01', 45]])
  })

  it('reads in hours and minutes on the overview', async () => {
    await seedBusy()
    await harness.practiceStore.loadAll()
    const text = mountPage(OverviewPage, harness).text()

    expect(text).toContain('100h')
    expect(text).not.toContain('6,000')
    expect(text).not.toMatch(/\d,\d{3}\s*minutes/)
  })

  it('says what the daily pace is in time', async () => {
    const practice = await seedBusy()
    await harness.repos.goals.create({
      practiceId: practice.id,
      targetDate: '2025-12-31',
      targetCount: 6000,
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(TodayPanel, harness, {
      projections: [...harness.practiceStore.projections.values()],
      todayTotals: new Map([[practice.id, 90]]),
    })
    const text = wrapper.text()

    expect(text).toContain('1h 30m')
    expect(text).toMatch(/On the days you practise you would need \d+h|\d+m of level 1/)
    expect(text).not.toMatch(/\b\d{1,3},\d{3}\b/)
  })

  it('keeps a correction negative when it is edited inline', async () => {
    const practice = await seedTimed()
    const entry = await harness.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-06-10',
      count: -90,
      kind: 'correction',
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(EntriesTable, harness, { practice, entries: [entry] })
    await flushPromises()

    expect(wrapper.text()).toContain('−1h 30m')
    expect(wrapper.text()).toContain('correction')

    const table = wrapper.findComponent(EntriesTable)
    await table.vm.saveCount(entry, -150)
    const saved = await harness.repos.entries.get(entry.id)
    expect(saved).toMatchObject({ count: -150, kind: 'correction' })
  })

  it('edits a correction as its size, then signs it again', async () => {
    const practice = await seedTimed()
    const entry = await harness.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-06-10',
      count: -90,
      kind: 'correction',
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(EntriesTable, harness, { practice, entries: [entry] })
    await flushPromises()

    const cell = wrapper.findAll('td').find((td) => td.text().includes('−1h 30m'))
    await cell.trigger('click')
    await flushPromises()
    const duration = wrapper.findComponent(DurationInput)
    expect(duration.exists()).toBe(true)
    expect(duration.findAll('input').map((input) => input.element.value)).toEqual(['1', '30'])

    await duration.findAll('input')[0].setValue('2')
    const save = wrapper.findAllComponents({ name: 'QBtn' }).find((item) => item.text() === 'Save')
    await save.trigger('click')
    await vi.waitFor(async () =>
      expect((await harness.repos.entries.get(entry.id)).count).toBe(-150),
    )
  })

  it('confirms a deletion in hours and minutes', async () => {
    const practice = await seedTimed()
    const entry = await harness.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-06-10',
      count: 90,
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(EntriesTable, harness, { practice, entries: [entry] })
    await flushPromises()
    wrapper.findComponent(EntriesTable).vm.confirmDelete(entry)
    await flushPromises()
    const message = document.body.textContent
    expect(message).toContain('1h 30m')
    expect(message).not.toContain('minutes')
  })
})
