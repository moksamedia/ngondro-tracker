/**
 * Test harness for mounting a page against a real (in-memory) database.
 *
 * The pages are where the domain layer, the repositories and the stores are
 * actually wired together, and a mistake in that wiring — a renamed computed,
 * a prop that is now an object rather than an array — compiles perfectly and
 * fails only when someone opens the page. These mounts are the cheapest place
 * to catch that.
 *
 * Charts are stubbed: ECharts needs a canvas, and what is under test here is
 * that a page assembles and renders, not that ECharts draws.
 */
import { h } from 'vue'
import { config, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { Quasar, Dialog, Notify, QLayout, QPageContainer } from 'quasar'
import { createRouter, createWebHistory } from 'vue-router'
import { createDatabase } from '../infrastructure/db/db.js'
import { createRepositories } from '../infrastructure/db/repositories.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'
import routes from '../router/routes.js'

let counter = 0

export const ChartStub = {
  name: 'ChartStub',
  props: ['option', 'series', 'projection', 'totals', 'today', 'color', 'height'],
  template: '<div class="chart-stub" />',
}

export async function createHarness({ now = new Date('2025-06-11T09:00:00Z') } = {}) {
  const db = createDatabase(`ngondro-page-${Date.now()}-${counter++}`)
  const repos = createRepositories(db)

  setActivePinia(createPinia())

  const settingsStore = useSettingsStore()
  const practiceStore = usePracticeStore()
  const syncStore = useSyncStore()

  settingsStore.setRepositories(repos)
  practiceStore.setRepositories(repos)
  syncStore.setRepositories(repos)

  await settingsStore.load()
  await settingsStore.set('timeZone', 'UTC')
  settingsStore.tick(now)
  await practiceStore.loadAll()

  const router = createRouter({ history: createWebHistory(), routes })
  await router.push('/')
  await router.isReady()

  return { db, repos, router, settingsStore, practiceStore, syncStore }
}

/**
 * QPage refuses to render outside a QLayout — it reads its offsets from an
 * injection the layout provides — so a page mounted bare renders nothing at
 * all rather than failing. Wrapping it is what makes these tests see anything.
 */
export function mountPage(component, harness, props = {}) {
  const wrapper = {
    name: 'LayoutHarness',
    render: () =>
      h(QLayout, { view: 'hHh LpR fFf' }, () => [h(QPageContainer, () => [h(component, props)])]),
  }

  return mount(wrapper, {
    global: {
      plugins: [[Quasar, { plugins: { Dialog, Notify } }], harness.router],
      stubs: {
        CumulativeChart: ChartStub,
        CalendarHeatmap: ChartStub,
        BurnUpChart: ChartStub,
        DailyBarsChart: ChartStub,
        VChart: ChartStub,
      },
    },
  })
}

export async function seedPractice(
  repos,
  { name = 'Prostrations & Refuge', days = 40, count = 108, ...overrides } = {},
) {
  const practice = await repos.practices.create({
    name,
    unit: 'prostrations',
    targetCount: 111111,
    malaSize: 108,
    status: 'active',
    startedOn: '2025-05-01',
    color: '#A3543D',
    ...overrides,
  })

  for (let index = 0; index < days; index += 1) {
    const date = new Date(Date.UTC(2025, 4, 1 + index)).toISOString().slice(0, 10)
    await repos.entries.create({ practiceId: practice.id, practiceDate: date, count })
  }

  return practice
}

/** Quasar renders transitions and portals; keep them out of the assertions. */
config.global.renderStubDefaultSlot = true
