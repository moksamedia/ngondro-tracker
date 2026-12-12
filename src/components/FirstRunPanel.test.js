// @vitest-environment happy-dom
/**
 * Setting up from the home screen, through to saved practices.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createHarness, mountPage } from '../test/mountPage.js'
import FirstRunPanel from './FirstRunPanel.vue'
import PathTrackCard from './PathTrackCard.vue'
import PresetCard from './PresetCard.vue'

let harness

beforeEach(async () => {
  harness = await createHarness()
})

afterEach(async () => {
  await harness.db.delete()
})

const use = (card) =>
  card
    .findAll('button')
    .find((button) => button.text() === 'Use this')
    .trigger('click')

const saved = async (length) => {
  await vi.waitFor(() => expect(harness.practiceStore.practices).toHaveLength(length))
  await flushPromises()
  return harness.practiceStore.practices
}

describe('FirstRunPanel', () => {
  it('offers the lineage presets and both Path of Liberation tracks', () => {
    const wrapper = mountPage(FirstRunPanel, harness)
    expect(wrapper.findAllComponents(PresetCard)).toHaveLength(6)
    expect(wrapper.text()).toContain('Path of Liberation: Nectar of the Path')
    expect(wrapper.text()).toContain('Path of Liberation: Ngöndro')
    // Hours read as hours, beside counts that read as counts.
    expect(wrapper.text()).toContain('100h')
    expect(wrapper.text()).toContain('27,777')
  })

  it('adds the first level of a track as it stands', async () => {
    const [nectar] = mountPage(FirstRunPanel, harness).findAllComponents(PathTrackCard)
    await use(nectar)
    const practices = await saved(2)
    expect(practices.map(({ name, kind, targetCount }) => [name, kind, targetCount])).toEqual([
      ['Level 1: Nectar of the Path', 'timed', 6000],
      ['Level 1: Retreat days', 'counted', 4],
    ])
    expect(practices.every((practice) => practice.status === 'active')).toBe(true)
  })

  it('lists and adds the level that is chosen, and only that one', async () => {
    const [, ngondro] = mountPage(FirstRunPanel, harness).findAllComponents(PathTrackCard)
    const select = ngondro.findComponent({ name: 'QSelect' })
    await select.vm.$emit('update:modelValue', ngondro.props('track').levels[1])
    expect(ngondro.text()).toContain('Level 2: Mind is Emptiness')
    expect(ngondro.text()).not.toContain('Bodhichitta')

    await use(ngondro)
    const practices = await saved(4)
    expect(practices.every((practice) => practice.name.startsWith('Level 2: '))).toBe(true)
  })

  it('still adds a lineage preset', async () => {
    const [longchenNyingtik] = mountPage(FirstRunPanel, harness).findAllComponents(PresetCard)
    await use(longchenNyingtik)
    expect((await saved(5))[0]).toMatchObject({ kind: 'counted', targetCount: 111111 })
  })
})
