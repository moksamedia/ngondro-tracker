// @vitest-environment happy-dom
/**
 * Adding a Path of Liberation level to practices that already exist.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createHarness, mountPage, seedPractice } from '../test/mountPage.js'
import LevelDialog from './LevelDialog.vue'
import PracticesPage from '../pages/PracticesPage.vue'
import { PATH_TRACKS } from '../domain/pathOfLiberation.js'
import { PRACTICE_COLORS, PRESET_DISCLAIMER } from '../domain/presets.js'

let harness

beforeEach(async () => {
  harness = await createHarness()
  await seedPractice(harness.repos, { days: 1, name: 'Existing', color: PRACTICE_COLORS[0] })
  await harness.practiceStore.loadAll()
})

afterEach(async () => {
  document.body.innerHTML = ''
  await harness.db.delete()
})

const open = async () => {
  const wrapper = mountPage(LevelDialog, harness, { modelValue: true })
  await flushPromises()
  return wrapper
}

// The dialog renders in a portal, so look at the document rather than the wrapper.
const body = () => document.body
const byLabel = (text) =>
  [...body().querySelectorAll('button')].find((button) => button.textContent.trim() === text)
const selectOf = (wrapper, label) =>
  wrapper.findAllComponents({ name: 'QSelect' }).find((select) => select.props('label') === label)
const checkboxes = () => [...body().querySelectorAll('.q-checkbox')]
const click = async (element) => {
  element.click()
  await flushPromises()
}
const added = async (count) => {
  await vi.waitFor(() => expect(harness.practiceStore.practices).toHaveLength(count))
  return harness.practiceStore.practices
}

describe('LevelDialog', () => {
  it('offers every level of both tracks, and says to follow your teacher', async () => {
    const wrapper = await open()
    const offered = []
    for (const track of PATH_TRACKS) {
      await selectOf(wrapper, 'Track').vm.$emit('update:modelValue', track)
      await flushPromises()
      offered.push(
        ...selectOf(wrapper, 'Level')
          .props('options')
          .map((level) => level.label),
      )
    }
    expect(offered).toEqual([
      'Level 1',
      'Level 2',
      'Level 3',
      'Level 4',
      'Level 5',
      'Level 1',
      'Level 2',
      'Level 3',
      'Level 4',
      'Level 5, by hours',
      'Level 5, by hours and mantras',
    ])
    expect(body().textContent).toContain(PRESET_DISCLAIMER)
  })

  it('does not create an unticked requirement, and sorts the rest after existing practices', async () => {
    const wrapper = await open()
    expect(byLabel('Add').disabled).toBe(false)
    await click(checkboxes()[1]) // The retreat days.
    await click(byLabel('Add'))

    const practices = await added(2)
    expect(practices.map((practice) => practice.name)).toEqual([
      'Existing',
      'Level 1: Nectar of the Path',
    ])
    expect(practices[1]).toMatchObject({ status: 'active', kind: 'timed', openingBalance: 0 })
    expect(practices[1].sortOrder).toBeGreaterThan(practices[0].sortOrder)
    expect(practices[1].color).not.toBe(practices[0].color)
    wrapper.unmount()
  })

  it('turns an already-done 12h 30m into an opening balance of 750', async () => {
    const wrapper = await open()
    const [hours, minutes] = body().querySelectorAll('.ng-duration input')
    hours.value = '12'
    hours.dispatchEvent(new Event('input'))
    minutes.value = '30'
    minutes.dispatchEvent(new Event('input'))
    await flushPromises()
    await click(byLabel('Add'))

    const practice = (await added(3)).find((p) => p.name === 'Level 1: Nectar of the Path')
    expect(practice.openingBalance).toBe(750)
    wrapper.unmount()
  })

  it('takes a counted opening balance as a plain number', async () => {
    const wrapper = await open()
    await selectOf(wrapper, 'Track').vm.$emit('update:modelValue', PATH_TRACKS[1])
    await flushPromises()
    const prostrations = body().querySelector('input[type="number"][min="0"][inputmode="numeric"]')
    prostrations.value = '1000'
    prostrations.dispatchEvent(new Event('input'))
    await flushPromises()
    await click(byLabel('Add'))

    const practice = (await added(7)).find((p) => p.name === 'Level 1: Prostrations')
    expect(practice).toMatchObject({ kind: 'counted', openingBalance: 1000 })
    // Five colours in a row, none of them the one already used.
    const colors = harness.practiceStore.practices.map((p) => p.color)
    expect(new Set(colors).size).toBe(colors.length)
    wrapper.unmount()
  })

  it('clears earlier ticks and amounts when the level changes, and disables Add with none ticked', async () => {
    const wrapper = await open()
    await click(checkboxes()[0])
    await click(checkboxes()[1])
    expect(byLabel('Add').disabled).toBe(true)

    await selectOf(wrapper, 'Level').vm.$emit('update:modelValue', PATH_TRACKS[0].levels[1])
    await flushPromises()
    expect(byLabel('Add').disabled).toBe(false)
    expect(checkboxes().every((box) => box.getAttribute('aria-checked') === 'true')).toBe(true)
    wrapper.unmount()
  })

  it('sorts after the existing practices when one has been deleted', async () => {
    const first = harness.practiceStore.practices[0]
    await seedPractice(harness.repos, { days: 0, name: 'Second' })
    await seedPractice(harness.repos, { days: 0, name: 'Third' })
    await harness.repos.practices.remove(first.id)
    await harness.practiceStore.loadAll()

    await open()
    await click(byLabel('Add'))
    expect((await added(4)).map((practice) => practice.name)).toEqual([
      'Second',
      'Third',
      'Level 1: Nectar of the Path',
      'Level 1: Retreat days',
    ])
  })
})

describe('PracticesPage with a timed practice', () => {
  it('shows no bare minute figure for 6,000 minutes', async () => {
    await harness.repos.practices.create({
      name: 'Level 1: Nectar of the Path',
      kind: 'timed',
      unit: 'minutes',
      targetCount: 6000,
      openingBalance: 750,
      status: 'active',
      color: PRACTICE_COLORS[1],
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(PracticesPage, harness)
    await flushPromises()
    const text = wrapper.text()
    expect(text).toContain('100h')
    expect(text).toContain('12h 30m')
    expect(text).not.toMatch(/6,?000/)
    expect(text).not.toMatch(/\bminutes\b/)
    expect(wrapper.text()).toContain('Add a level')
  })
})
