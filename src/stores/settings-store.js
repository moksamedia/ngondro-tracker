/**
 * Settings, and the clock.
 *
 * `now` lives here as a ref rather than being read at each call site, so the
 * whole application shares one notion of the current practice day and rolls
 * over together when the day-start hour passes. The boot file ticks it.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { currentPracticeDate, systemTimeZone } from '../domain/practiceDay.js'
import { DEFAULT_SETTINGS } from '../infrastructure/db/repositories.js'

export const useSettingsStore = defineStore('settings', () => {
  let _repos = null

  const values = ref({ ...DEFAULT_SETTINGS })
  const loaded = ref(false)
  const now = ref(new Date())

  function setRepositories (repos) {
    _repos = repos
  }

  async function load () {
    if (!_repos) return
    values.value = await _repos.settings.all()
    loaded.value = true
  }

  async function set (key, value) {
    if (!_repos) return
    await _repos.settings.set(key, value)
    values.value = { ...values.value, [key]: value }
  }

  async function setMany (changes) {
    if (!_repos) return
    values.value = await _repos.settings.setMany(changes)
  }

  function tick (date = new Date()) {
    now.value = date
  }

  const timeZone = computed(() => values.value.timeZone || systemTimeZone())
  const dayStartHour = computed(() => values.value.dayStartHour ?? 4)

  /** The practice day the application currently considers "today". */
  const today = computed(() => currentPracticeDate(now.value, dayStartHour.value, timeZone.value))

  const weekStartIndex = computed(() => (values.value.weekStart === 'sunday' ? 0 : 1))

  const projectionSettings = computed(() => ({
    recentWindowDays: values.value.recentWindowDays,
    ewmaHalfLifeDays: values.value.ewmaHalfLifeDays,
    restDayAllowance: values.value.restDayAllowance
  }))

  return {
    values,
    loaded,
    now,
    timeZone,
    dayStartHour,
    today,
    weekStartIndex,
    projectionSettings,
    setRepositories,
    load,
    set,
    setMany,
    tick
  }
})
