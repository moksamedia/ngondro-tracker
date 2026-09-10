/**
 * Application wiring.
 *
 * The dependency direction is set here and nowhere else: repositories are
 * built over the Dexie singleton and handed to the stores, which is what
 * keeps the stores free of any database import and testable with a plain
 * object.
 */
import { defineBoot } from '#q-app/wrappers'
import { db } from '../infrastructure/db/db.js'
import { createRepositories } from '../infrastructure/db/repositories.js'
import { requestPersistentStorage } from '../infrastructure/backup/persist.js'
import { runAutoBackupIfDue } from '../infrastructure/backup/autoBackup.js'
import { useSettingsStore } from '../stores/settings-store.js'
import { usePracticeStore } from '../stores/practice-store.js'
import { useSyncStore } from '../stores/sync-store.js'

const CLOCK_TICK_MS = 60_000

export default defineBoot(async ({ app }) => {
  const repos = createRepositories(db)

  const settingsStore = useSettingsStore()
  const practiceStore = usePracticeStore()
  const syncStore = useSyncStore()

  settingsStore.setRepositories(repos)
  practiceStore.setRepositories(repos)
  syncStore.setRepositories(repos)

  await settingsStore.load()
  await practiceStore.loadAll()

  // Browsers discard IndexedDB on their own; Safari evicts after roughly a
  // week of inactivity under Intelligent Tracking Prevention. Ask on first
  // run and record the answer for Settings to surface.
  requestPersistentStorage().then((granted) => {
    if (settingsStore.values.persistGranted !== granted)
      settingsStore.set('persistGranted', granted)
  })

  // One shared notion of "today", so the whole app rolls over together when
  // the day-start hour passes.
  const tick = () => settingsStore.tick(new Date())
  const timer = setInterval(tick, CLOCK_TICK_MS)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        tick()
        syncStore.requestSync('visible')
      }
    })
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => syncStore.requestSync('online'))
    window.addEventListener('beforeunload', () => clearInterval(timer))
  }

  await syncStore.initialise()
  syncStore.requestSync('launch')

  // Once a practice day, and never blocking the launch. Silent when no folder
  // has been nominated or its permission has lapsed — Settings shows the state
  // and the drawer nudge escalates on its own.
  runAutoBackupIfDue({ db, settingsRepo: repos.settings, today: settingsStore.today })
    .then((result) => {
      if (result.ran) settingsStore.load()
    })
    .catch(() => {})

  app.config.globalProperties.$repos = repos
})
