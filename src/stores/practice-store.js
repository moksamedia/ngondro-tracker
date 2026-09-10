/**
 * Practices, entries and goals.
 *
 * The whole working set is held in memory. One practitioner accumulating for
 * years produces a few thousand entries at most, so loading everything once
 * makes every chart, total and projection a synchronous computed value and
 * removes an entire class of loading states from the UI.
 *
 * The store never touches Dexie. Repositories are injected at boot, which is
 * what lets these actions be tested against a plain object.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { projectPractice } from '../domain/projections.js'
import { resolveEntryCount } from '../domain/counting.js'
import { toISOInstant } from '../domain/dateUtils.js'
import { practiceDateFor } from '../domain/practiceDay.js'
import { seedFromPreset } from '../infrastructure/db/seed.js'
import { useSettingsStore } from './settings-store.js'

export const usePracticeStore = defineStore('practice', () => {
  let _repos = null

  const practices = ref([])
  const entries = ref([])
  const goals = ref([])
  const loading = ref(false)
  const loaded = ref(false)

  const settingsStore = useSettingsStore()

  function setRepositories(repos) {
    _repos = repos
  }

  async function loadAll() {
    if (!_repos) return
    loading.value = true
    try {
      const [loadedPractices, loadedEntries, loadedGoals] = await Promise.all([
        _repos.practices.all(),
        _repos.entries.listAll(),
        _repos.goals.allActive(),
      ])
      practices.value = loadedPractices
      entries.value = loadedEntries
      goals.value = loadedGoals
      loaded.value = true
    } finally {
      loading.value = false
    }
  }

  /* ----------------------------------------------------------- derived state */

  const activePractices = computed(() =>
    practices.value.filter(
      (practice) => practice.status === 'active' || practice.status === 'planned',
    ),
  )

  const visiblePractices = computed(() =>
    practices.value.filter((practice) => practice.status !== 'archived'),
  )

  const practiceById = computed(
    () => new Map(practices.value.map((practice) => [practice.id, practice])),
  )

  const entriesByPractice = computed(() => {
    const grouped = new Map()
    for (const practice of practices.value) grouped.set(practice.id, [])
    for (const entry of entries.value) {
      const bucket = grouped.get(entry.practiceId)
      if (bucket) bucket.push(entry)
    }
    return grouped
  })

  const activeGoalByPractice = computed(() => {
    const map = new Map()
    for (const goal of goals.value) {
      if (goal.active === 1) map.set(goal.practiceId, goal)
    }
    return map
  })

  /** The full projection bundle for every practice, recomputed on any change. */
  const projections = computed(() => {
    const today = settingsStore.today
    const settings = settingsStore.projectionSettings
    const map = new Map()
    for (const practice of practices.value) {
      map.set(
        practice.id,
        projectPractice({
          practice,
          entries: entriesByPractice.value.get(practice.id) || [],
          activeGoal: activeGoalByPractice.value.get(practice.id) || null,
          today,
          settings,
        }),
      )
    }
    return map
  })

  function projectionFor(practiceId) {
    return projections.value.get(practiceId) || null
  }

  /** Today's totals per practice, for the Today panel. */
  const todayTotals = computed(() => {
    const today = settingsStore.today
    const totals = new Map()
    for (const entry of entries.value) {
      if (entry.practiceDate !== today) continue
      totals.set(entry.practiceId, (totals.get(entry.practiceId) || 0) + entry.count)
    }
    return totals
  })

  /** Combined day totals across every practice, for the all-practice heatmap. */
  const combinedDailyTotals = computed(() => {
    const totals = new Map()
    for (const entry of entries.value) {
      totals.set(entry.practiceDate, (totals.get(entry.practiceDate) || 0) + entry.count)
    }
    return totals
  })

  const pendingChanges = computed(
    () =>
      practices.value.filter((row) => row.dirty).length +
      entries.value.filter((row) => row.dirty).length +
      goals.value.filter((row) => row.dirty).length,
  )

  /* --------------------------------------------------------------- practices */

  async function createPractice(input) {
    if (!_repos) return null
    const created = await _repos.practices.create(input)
    await loadAll()
    return created
  }

  async function updatePractice(id, changes) {
    if (!_repos) return null
    const updated = await _repos.practices.update(id, changes)
    await loadAll()
    return updated
  }

  async function deletePractice(id) {
    if (!_repos) return null
    const result = await _repos.practices.remove(id)
    await loadAll()
    return result
  }

  async function reorderPractices(orderedIds) {
    if (!_repos) return 0
    const moved = await _repos.practices.reorder(orderedIds)
    await loadAll()
    return moved
  }

  async function seedPreset(presetId, options) {
    if (!_repos) return []
    const created = await seedFromPreset(_repos, presetId, options)
    await loadAll()
    return created
  }

  /* ----------------------------------------------------------------- entries */

  /**
   * Log an accumulation.
   *
   * `practiceDate` is resolved once, here, and stored — never recomputed on
   * read. `occurredAt` keeps the precise instant, and `createdAt` records when
   * the row was written, so a back-dated entry logged from a paper tally keeps
   * an intact audit trail.
   *
   * Meter entries are written with a placeholder count; the repository derives
   * the real delta by recomputing the whole chain, which is the only way an
   * out-of-order insert can be correct.
   */
  async function logEntry(input) {
    if (!_repos) return null

    const practice = practiceById.value.get(input.practiceId)
    const malaSize = input.malaSize ?? practice?.malaSize ?? settingsStore.values.defaultMalaSize
    const occurredAt = input.occurredAt ?? toISOInstant(settingsStore.now)
    const practiceDate =
      input.practiceDate ||
      practiceDateFor(occurredAt, settingsStore.dayStartHour, settingsStore.timeZone)

    const count =
      input.count ??
      resolveEntryCount({
        inputMode: input.inputMode || 'count',
        inputValue: input.inputValue,
        meterReading: input.meterReading,
        malaSize,
        previousReading: null,
      })

    const created = await _repos.entries.create({
      practiceId: input.practiceId,
      practiceDate,
      occurredAt,
      count,
      durationMinutes: input.durationMinutes ?? null,
      inputMode: input.inputMode || 'count',
      inputValue: input.inputValue ?? count,
      meterReading: input.meterReading ?? null,
      kind: input.kind || (count < 0 ? 'correction' : 'accumulation'),
      note: input.note || '',
      sessionLabel: input.sessionLabel ?? null,
    })

    // A first entry starts a planned practice.
    if (practice && practice.status === 'planned') {
      await _repos.practices.update(practice.id, {
        status: 'active',
        startedOn: practice.startedOn || practiceDate,
      })
    }

    await loadAll()
    return created
  }

  async function updateEntry(id, changes) {
    if (!_repos) return null
    const updated = await _repos.entries.update(id, changes)
    await loadAll()
    return updated
  }

  async function deleteEntry(id) {
    if (!_repos) return null
    const removed = await _repos.entries.remove(id)
    await loadAll()
    return removed
  }

  /* ------------------------------------------------------------------- goals */

  async function setGoal(input) {
    if (!_repos) return null
    const created = await _repos.goals.create(input)
    await loadAll()
    return created
  }

  async function goalHistory(practiceId) {
    if (!_repos) return []
    return _repos.goals.listByPractice(practiceId)
  }

  return {
    practices,
    entries,
    goals,
    loading,
    loaded,
    activePractices,
    visiblePractices,
    practiceById,
    entriesByPractice,
    activeGoalByPractice,
    projections,
    projectionFor,
    todayTotals,
    combinedDailyTotals,
    pendingChanges,
    setRepositories,
    loadAll,
    createPractice,
    updatePractice,
    deletePractice,
    reorderPractices,
    seedPreset,
    logEntry,
    updateEntry,
    deleteEntry,
    setGoal,
    goalHistory,
  }
})
