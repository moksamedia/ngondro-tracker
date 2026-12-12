// @vitest-environment happy-dom
/**
 * The goal editor without a target to aim at.
 *
 * Rationale: an empty target is not a target of zero. Read as zero, it is
 * already reached, and the editor congratulates where it ought to ask.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createHarness, mountPage, seedPractice } from '../test/mountPage.js'
import GoalEditor from './GoalEditor.vue'
import PracticeDetailPage from '../pages/PracticeDetailPage.vue'

let harness

beforeEach(async () => {
  harness = await createHarness()
})

afterEach(async () => {
  await harness.db.delete()
})

async function mountEditor(overrides) {
  const practice = await seedPractice(harness.repos, { days: 5, ...overrides })
  await harness.practiceStore.loadAll()
  const projection = harness.practiceStore.projectionFor(practice.id)
  return mountPage(GoalEditor, harness, { projection })
}

describe('GoalEditor', () => {
  it('asks for a target when there is none', async () => {
    const counted = await mountEditor({ targetCount: null })
    expect(counted.text()).toContain('Set a target count to see the pace')
    expect(counted.text()).not.toContain('already reached')

    const timed = await mountEditor({ kind: 'timed', unit: 'minutes', targetCount: null })
    expect(timed.text()).toContain('Set a target time to see the pace')
    expect(timed.text()).not.toContain('already reached')
  })

  it('still says when a real target is reached', async () => {
    expect((await mountEditor({ targetCount: 100 })).text()).toContain('already reached')
  })

  /** The sidebar moves between practices without leaving the page. */
  it('takes up the target of the practice it is shown, not the one before', async () => {
    const prostrations = await seedPractice(harness.repos, { days: 0, targetCount: 27777 })
    const thoughts = await seedPractice(harness.repos, {
      name: 'The four thoughts',
      kind: 'timed',
      unit: 'minutes',
      days: 0,
      targetCount: 3000,
    })
    await harness.practiceStore.loadAll()

    const route = reactive({ id: prostrations.id })
    const wrapper = mountPage(PracticeDetailPage, harness, route)
    await flushPromises()
    const editor = () => wrapper.findComponent(GoalEditor)
    editor().vm.rationale = 'Before the retreat'

    route.id = thoughts.id
    await flushPromises()
    expect(editor().vm.candidateTarget).toBe(3000)
    expect(editor().vm.rationale).toBe('')

    await editor()
      .findAll('button')
      .find((button) => button.text() === 'Set target')
      .trigger('click')
    await vi.waitFor(() =>
      expect(harness.practiceStore.activeGoalByPractice.get(thoughts.id)?.targetCount).toBe(3000),
    )
  })

  it('follows the practice when its own target is edited', async () => {
    const practice = await seedPractice(harness.repos, { days: 0, targetCount: 100000 })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(PracticeDetailPage, harness, { id: practice.id })
    await flushPromises()

    await harness.practiceStore.updatePractice(practice.id, { targetCount: 111111 })
    await flushPromises()
    expect(wrapper.findComponent(GoalEditor).vm.candidateTarget).toBe(111111)
  })

  it('states the pace of a timed practice in time', async () => {
    const wrapper = await mountEditor({ kind: 'timed', unit: 'minutes', targetCount: 6000 })
    const figures = wrapper.findAll('.ng-goal__row-value').map((cell) => cell.text())
    expect(figures).toHaveLength(4)
    for (const figure of figures) expect(figure).toMatch(/^(\d+h)?( ?\d+m)?$/)
  })
})
