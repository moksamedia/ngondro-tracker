// @vitest-environment happy-dom
/**
 * The goal editor without a target to aim at.
 *
 * Rationale: an empty target is not a target of zero. Read as zero, it is
 * already reached, and the editor congratulates where it ought to ask.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHarness, mountPage, seedPractice } from '../test/mountPage.js'
import GoalEditor from './GoalEditor.vue'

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
})
