// @vitest-environment happy-dom
/**
 * The hours-and-minutes field.
 *
 * Rationale: everything downstream trusts this to hand over whole minutes, and
 * to leave a half-typed value alone while it is being typed.
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import DurationInput from './DurationInput.vue'

function mountInput(modelValue = null) {
  const wrapper = mount(DurationInput, {
    props: {
      modelValue,
      'onUpdate:modelValue': (value) => wrapper.setProps({ modelValue: value }),
    },
    global: { plugins: [Quasar] },
  })
  const [hours, minutes] = wrapper.findAll('input')
  const shown = () => [hours.element.value, minutes.element.value]
  return { wrapper, hours, minutes, shown }
}

describe('DurationInput', () => {
  it('hands over whole minutes', async () => {
    const { wrapper, hours, minutes } = mountInput()
    await hours.setValue('1')
    await minutes.setValue('30')
    expect(wrapper.props('modelValue')).toBe(90)
  })

  it('shows stored minutes as hours and minutes', () => {
    expect(mountInput(3750).shown()).toEqual(['62', '30'])
    expect(mountInput(45).shown()).toEqual(['0', '45'])
    expect(mountInput(null).shown()).toEqual(['', ''])
  })

  /** Typing "90" passes through "9"; neither may be rewritten on the way. */
  it('accepts ninety minutes as typed and tidies it on leaving', async () => {
    const { wrapper, minutes, shown } = mountInput()
    await minutes.setValue('9')
    await minutes.setValue('90')
    expect(shown()).toEqual(['', '90'])
    expect(wrapper.props('modelValue')).toBe(90)

    await minutes.trigger('focusout')
    expect(shown()).toEqual(['1', '30'])
    expect(wrapper.props('modelValue')).toBe(90)
  })

  it('accepts a fraction of an hour', async () => {
    const { wrapper, hours } = mountInput()
    await hours.setValue('7.5')
    expect(wrapper.props('modelValue')).toBe(450)
  })

  /** Empty is not zero: one means nothing typed, the other a typed nought. */
  it('is null when both fields are cleared', async () => {
    const { wrapper, hours, minutes } = mountInput(90)
    await hours.setValue('')
    expect(wrapper.props('modelValue')).toBe(30)
    await minutes.setValue('')
    expect(wrapper.props('modelValue')).toBe(null)
  })

  it('never goes negative; a correction is marked separately', async () => {
    const { wrapper, minutes } = mountInput()
    await minutes.setValue('-30')
    expect(wrapper.props('modelValue')).toBe(0)
  })

  it('clears when its owner resets it', async () => {
    const { wrapper, shown } = mountInput(90)
    await wrapper.setProps({ modelValue: null })
    expect(shown()).toEqual(['', ''])
  })
})
