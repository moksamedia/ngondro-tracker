// @vitest-environment happy-dom
/**
 * Page smoke tests.
 *
 * Rationale: these pages are the seam where the pure domain layer, the
 * repositories and three stores meet, and every mistake in that seam — a
 * computed that moved, a prop whose shape changed, a helper that now returns
 * null where it used to return zero — compiles cleanly and only fails when a
 * person opens the page. Mounting each one against a real in-memory database
 * is the cheapest way to find that out.
 *
 * These are deliberately shallow: they assert that a page assembles and shows
 * the right headline numbers, not how it looks. The arithmetic behind those
 * numbers is tested properly in `domain/projections`.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { eachDay } from '../domain/dateUtils.js'
import { createHarness, mountPage, seedPractice } from './mountPage.js'
import OverviewPage from '../pages/OverviewPage.vue'
import PracticesPage from '../pages/PracticesPage.vue'
import PracticeDetailPage from '../pages/PracticeDetailPage.vue'
import SettingsPage from '../pages/SettingsPage.vue'
import { setFileSaver } from '../infrastructure/backup/fileSystem.js'

let harness

beforeEach(async () => {
  harness = await createHarness()
})

afterEach(async () => {
  await harness.db.delete()
  vi.restoreAllMocks()
})

describe('OverviewPage', () => {
  /** A first run offers the presets rather than an empty dashboard. */
  it('offers the lineage presets when nothing exists yet', async () => {
    const wrapper = mountPage(OverviewPage, harness)
    const text = wrapper.text()
    expect(text).toContain('Set up your practices')
    expect(text).toContain('Longchen Nyingtik')
    expect(text).toContain('Karma Kagyu')
    // The disclaimer is not optional: the application takes no position.
    expect(text).toContain('follow your own teacher')
  })

  /**
   * Two devices that each start from a preset end up with every practice
   * twice, so a second device is pointed at pairing before it can.
   */
  it('points a second device to pairing above the presets', async () => {
    const wrapper = mountPage(OverviewPage, harness)
    await flushPromises()
    const text = wrapper.text()
    expect(text).toContain('Pair this one in Settings')
    expect(text.indexOf('Pair this one in Settings')).toBeLessThan(text.indexOf('Use this'))
    expect(wrapper.find('.ng-firstrun a[href$="settings"]').exists()).toBe(true)
  })

  /** With practices present it shows the cards, totals and quick add. */
  it('shows a card per practice with its total against target', async () => {
    await seedPractice(harness.repos, { days: 40, count: 108 })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(OverviewPage, harness)
    const text = wrapper.text()

    expect(text).toContain('Prostrations & Refuge')
    expect(text).toContain('4,320') // 40 days x 108
    expect(text).toContain('111,111')
    expect(text).toContain('Log a session')
    expect(text).toContain('Today')
  })

  /**
   * The confidence guard has to survive the trip through the UI: a practice
   * with too little history shows the message, not a date.
   */
  it('suppresses an estimate when there is not enough history', async () => {
    await seedPractice(harness.repos, { days: 3, count: 108, startedOn: '2025-06-09' })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(OverviewPage, harness)
    expect(wrapper.text()).toContain('Not enough history yet')
  })

  /** ...and shows one once there is. */
  it('shows an estimated completion once there is enough history', async () => {
    await seedPractice(harness.repos, { days: 40, count: 900 })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(OverviewPage, harness)
    const text = wrapper.text()
    expect(text).not.toContain('Not enough history yet')
    expect(text).toContain('Estimated completion')
    // A range, never a bare date.
    expect(text).toMatch(/at your (recent pace|pace)/)
  })

  /**
   * The far-end guard, as the practitioner sees it. A practice set aside for
   * months projects a date decades out; printing it would discredit the honest
   * estimate beside it, so the page says so in words.
   */
  it('does not print a completion date decades away for a paused practice', async () => {
    const practice = await seedPractice(harness.repos, {
      days: 0,
      startedOn: '2025-01-01',
      targetCount: 111111,
    })
    // Practised daily through to the end of March, then set aside — until a
    // single token session today, which is all the recent window can see.
    for (const date of eachDay('2025-01-01', '2025-03-31')) {
      await harness.repos.entries.create({ practiceId: practice.id, practiceDate: date, count: 20 })
    }
    await harness.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-06-11',
      count: 75,
    })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(OverviewPage, harness)
    const text = wrapper.text()

    // The headline is words rather than a date in the 2090s...
    expect(text).toContain('Not at this pace')
    // ...and the slower end is described as open-ended rather than silently
    // dropped, so the range does not appear narrower than it is.
    expect(text).toContain('more than 30 years away')
    expect(text).toContain('the practice has largely paused')
  })
})

describe('PracticesPage', () => {
  /** The management table lists every practice with its settings. */
  it('lists practices with their target and unit', async () => {
    await seedPractice(harness.repos, { days: 5 })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(PracticesPage, harness)
    const text = wrapper.text()
    expect(text).toContain('Prostrations & Refuge')
    expect(text).toContain('111,111')
    expect(text).toContain('prostrations')
  })

  /** An empty list says so rather than rendering an empty table. */
  it('says so when there are no practices', () => {
    expect(mountPage(PracticesPage, harness).text()).toContain('No practices yet')
  })
})

describe('PracticeDetailPage', () => {
  /** The detail page assembles header, stats, goal editor and entries. */
  it('renders the full practice record', async () => {
    const practice = await seedPractice(harness.repos, { days: 40, count: 108 })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    const text = wrapper.text()

    expect(text).toContain('Prostrations & Refuge')
    expect(text).toContain('4,320')
    expect(text).toContain('Consistency')
    expect(text).toContain('Target date')
    expect(text).toContain('Entries')
    expect(text).toContain('Accumulation against target')
  })

  /**
   * `openingBalance` counts toward the displayed total and is named as
   * excluded from the rates — the distinction has to reach the user, not just
   * the arithmetic.
   */
  it('shows an opening balance in the total and labels it as excluded from rates', async () => {
    const practice = await seedPractice(harness.repos, {
      days: 40,
      count: 108,
      openingBalance: 40000,
    })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    const text = wrapper.text()
    expect(text).toContain('44,320') // 40,000 + 4,320
    expect(text).toContain('Opening balance')
    expect(text).toContain('excluded from every rate')
  })

  /** A deleted or unknown practice does not throw. */
  it('handles a practice that no longer exists', () => {
    const wrapper = mountPage(PracticeDetailPage, harness, { id: 'does-not-exist' })
    expect(wrapper.text()).toContain('no longer exists')
  })

  /** Corrections show but never drive the displayed total below zero. */
  it('clamps displayed progress at zero after a large correction', async () => {
    const practice = await seedPractice(harness.repos, { days: 2, count: 100 })
    await harness.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-05-03',
      count: -5000,
      kind: 'correction',
    })
    await harness.practiceStore.loadAll()

    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    expect(wrapper.text()).not.toContain('−4,800')
    expect(wrapper.find('.ng-figure--xl').text()).toBe('0')
  })
})

describe('SettingsPage', () => {
  /**
   * The backup nudge goes quiet for a week once a backup is recorded, so one
   * that never reached anywhere must not be recorded.
   */
  describe('exporting a backup', () => {
    afterEach(() => setFileSaver(null))

    async function exportWith(saver) {
      const fileSaver = vi.fn(saver)
      setFileSaver(fileSaver)
      const wrapper = mountPage(SettingsPage, harness)
      const button = wrapper.findAll('button').find((item) => item.text().includes('Export JSON'))
      await button.trigger('click')
      await vi.waitFor(() => expect(fileSaver).toHaveBeenCalled())
      await new Promise((resolve) => setTimeout(resolve, 20))
      return fileSaver
    }

    it('records the backup once the file is saved', async () => {
      const fileSaver = await exportWith(async () => true)
      const [filename, contents] = fileSaver.mock.calls[0]
      expect(filename).toMatch(/^ngondro-backup-.*\.json$/)
      await vi.waitFor(() =>
        expect(harness.settingsStore.values.lastBackupAt).toBe(JSON.parse(contents).exportedAt),
      )
    })

    it('records nothing when the practitioner backs out', async () => {
      await exportWith(async () => false)
      expect(harness.settingsStore.values.lastBackupAt).toBeFalsy()
    })

    it('records nothing when the file could not be saved', async () => {
      await exportWith(async () => {
        throw new Error('no space left')
      })
      expect(harness.settingsStore.values.lastBackupAt).toBeFalsy()
    })
  })

  /**
   * The notice names what was superseded and when, so the practitioner knows
   * where to look rather than being handed a bare count.
   */
  it('names superseded changes and offers to dismiss them', async () => {
    await harness.repos.syncState.setMany({
      token: 'a-token',
      enabled: true,
      lastSyncAt: '2025-06-11T09:00:00.000Z',
      lastSupersede: {
        at: '2025-06-11T09:00:00.000Z',
        count: 3,
        byTable: { entries: 2, practices: 1 },
      },
    })
    await harness.syncStore.initialise()

    const wrapper = mountPage(SettingsPage, harness)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const text = wrapper.text()

    expect(text).toContain('2 entries and 1 practice were')
    expect(text).toContain('replaced by newer versions from another device')
    expect(text).toContain('if an edit of yours is missing, make it again')
    expect(text).toContain('Dismiss')
  })

  /** Singular reads as singular. */
  it('renders a single superseded change in the singular', async () => {
    await harness.repos.syncState.setMany({
      token: 'a-token',
      lastSupersede: { at: '2025-06-11T09:00:00.000Z', count: 1, byTable: { entries: 1 } },
    })
    await harness.syncStore.initialise()

    const wrapper = mountPage(SettingsPage, harness)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(wrapper.text()).toContain('1 entry was')
  })

  /** Nothing superseded, nothing said. */
  it('shows no notice when nothing was superseded', async () => {
    const wrapper = mountPage(SettingsPage, harness)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(wrapper.text()).not.toContain('replaced by newer versions')
  })

  /**
   * A server restored to an earlier time is refilled from the devices, and the
   * capability existing in the store is no use if nothing can call it. It is no
   * longer part of importing a backup, and the hint has to say so.
   */
  it('offers the re-send control once a device is paired', async () => {
    await harness.repos.syncState.setMany({ token: 'a-token', enabled: true })
    await harness.syncStore.initialise()

    const wrapper = mountPage(SettingsPage, harness)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(wrapper.text()).toContain('Re-send everything to the server')
    expect(wrapper.text()).toContain('Not needed after importing a backup here')
  })

  /** Nothing is marked unless the device could sync first, so it says so. */
  it('says when nothing could be queued to re-send', async () => {
    await harness.repos.syncState.setMany({ token: 'a-token', enabled: true })
    await harness.syncStore.initialise()
    vi.spyOn(harness.syncStore, 'resetMarkers').mockResolvedValue(false)
    const requestSync = vi.spyOn(harness.syncStore, 'requestSync')
    const wrapper = mountPage(SettingsPage, harness)
    await new Promise((resolve) => setTimeout(resolve, 0))

    const buttonNamed = (root, label) =>
      [...root.querySelectorAll('button')].find((button) => button.textContent.trim() === label)
    buttonNamed(wrapper.element, 'Re-send everything to the server').click()
    await vi.waitFor(() => buttonNamed(document.body, 'Re-send').click())

    await vi.waitFor(() => expect(document.body.textContent).toContain('Nothing was queued'))
    expect(requestSync).not.toHaveBeenCalled()
  })

  /** Settings renders every section, including the storage warning. */
  it('renders practice, storage, backup and sync sections', async () => {
    const wrapper = mountPage(SettingsPage, harness)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const text = wrapper.text()

    expect(text).toContain('Day starts at')
    expect(text).toContain('Storage on this device')
    expect(text).toContain('Backup')
    expect(text).toContain('Sync')
    expect(text).toContain('never been backed up')
    expect(text).toContain('Not paired with a server')
  })
})
