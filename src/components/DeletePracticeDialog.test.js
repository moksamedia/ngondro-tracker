// @vitest-environment happy-dom
/**
 * Deleting a practice: the warning, the gate in front of it, and what goes.
 *
 * Rationale: the deletion replicates and cannot be taken back by another
 * device, so what is under test is that nothing goes without the warning being
 * acknowledged, and that the edit dialog is a way in on both pages.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createHarness, mountPage, seedPractice } from '../test/mountPage.js'
import DeletePracticeDialog from './DeletePracticeDialog.vue'
import PracticeForm from './PracticeForm.vue'
import PracticeDetailPage from '../pages/PracticeDetailPage.vue'

let harness
let practice

beforeEach(async () => {
  harness = await createHarness()
  practice = await seedPractice(harness.repos, { days: 3, name: 'Prostrations' })
  await harness.repos.goals.create({ practiceId: practice.id, targetDate: '2026-01-01' })
  await harness.practiceStore.loadAll()
})

afterEach(async () => {
  document.body.innerHTML = ''
  await harness.db.delete()
})

// Dialogs render in a portal, so look at the document rather than the wrapper.
const body = () => document.body
// An icon's name is part of its button's text, so match on what follows it.
const button = (label) =>
  [...body().querySelectorAll('button')].find((item) => item.textContent.trim().endsWith(label))
const click = async (element) => {
  element.click()
  await flushPromises()
}
const acknowledge = () => click(body().querySelector('.ng-delete-practice .q-checkbox'))
const gone = () => vi.waitFor(() => expect(harness.practiceStore.practices).toEqual([]))

const open = async (props = {}) => {
  const wrapper = mountPage(DeletePracticeDialog, harness, {
    modelValue: true,
    practice,
    ...props,
  })
  await flushPromises()
  return wrapper
}

describe('DeletePracticeDialog', () => {
  it('names the practice, what goes with it, and every device', async () => {
    await open()
    const text = body().textContent
    expect(text).toContain('Delete “Prostrations”?')
    expect(text).toContain('3 entries')
    expect(text).toContain('every device that syncs with it')
    expect(text).toContain('cannot be undone')
  })

  it('deletes nothing until the warning is acknowledged', async () => {
    await open()
    expect(button('Delete from all devices').disabled).toBe(true)

    await click(button('Delete from all devices'))
    expect(harness.practiceStore.practices).toHaveLength(1)

    await acknowledge()
    expect(button('Delete from all devices').disabled).toBe(false)
  })

  /** Each row is tombstoned itself, which is what lets the deletion replicate. */
  it('tombstones the practice, its entries and its goals, and asks for a sync', async () => {
    const requestSync = vi.spyOn(harness.syncStore, 'requestSync')
    const onDeleted = vi.fn()
    await open({ onDeleted })

    await acknowledge()
    await click(button('Delete from all devices'))
    await gone()

    const { db } = harness
    expect((await db.practices.get(practice.id)).deletedAt).toBeTypeOf('string')
    const entries = await db.entries.where('practiceId').equals(practice.id).toArray()
    expect(entries).toHaveLength(3)
    for (const entry of entries) expect(entry.deletedAt).toBeTypeOf('string')
    const goals = await db.goals.where('practiceId').equals(practice.id).toArray()
    expect(goals).toHaveLength(1)
    expect(goals[0].deletedAt).toBeTypeOf('string')

    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledWith(practice.id))
    expect(requestSync).toHaveBeenCalledWith('write')
  })

  it('keeps everything when the answer is Keep', async () => {
    await open()
    await acknowledge()
    await click(button('Keep'))

    expect(harness.practiceStore.practices).toHaveLength(1)
    expect((await harness.db.practices.get(practice.id)).deletedAt).toBe(null)
  })
})

describe('deleting from the edit dialog', () => {
  it('is not offered for a practice that does not exist yet', async () => {
    mountPage(PracticeForm, harness, { modelValue: true, practice: null })
    await flushPromises()
    expect(button('Save')).toBeTruthy()
    expect(button('Delete practice')).toBeUndefined()
  })

  it('asks first, then deletes and closes the form', async () => {
    const onClose = vi.fn()
    mountPage(PracticeForm, harness, {
      modelValue: true,
      practice: harness.practiceStore.practices[0],
      'onUpdate:modelValue': onClose,
    })
    await flushPromises()

    await click(button('Delete practice'))
    expect(body().textContent).toContain('every device that syncs with it')
    expect(harness.practiceStore.practices).toHaveLength(1)

    await acknowledge()
    await click(button('Delete from all devices'))
    await gone()
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledWith(false))
  })

  /**
   * On its own page the practice going takes the edit dialog with it, so the
   * page is what has to notice and leave.
   */
  it('returns to the overview from the practice’s own page', async () => {
    await harness.router.push({ name: 'practice-detail', params: { id: practice.id } })
    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    await flushPromises()

    await wrapper.find('.ng-detail__header button').trigger('click')
    await flushPromises()
    await click(button('Delete practice'))
    await acknowledge()
    await click(button('Delete from all devices'))
    await gone()

    await vi.waitFor(() => expect(harness.router.currentRoute.value.name).toBe('overview'))
  })
})
