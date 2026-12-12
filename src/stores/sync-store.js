/**
 * Sync status and scheduling.
 *
 * The cycle runs on launch, on regaining connectivity, after a local write
 * with a short debounce, and on a slow timer. It never blocks the UI and
 * never raises a modal — the outcome surfaces as a quiet "last synced" line
 * in Settings with a pending-changes count.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { createSyncClient } from '../infrastructure/sync/syncClient.js'
import { DEFAULT_SYNC_STATE } from '../infrastructure/db/repositories.js'
import { usePracticeStore } from './practice-store.js'

const WRITE_DEBOUNCE_MS = 4000
const SLOW_TIMER_MS = 5 * 60 * 1000

export const useSyncStore = defineStore('sync', () => {
  let _repos = null
  let _client = null
  let _debounce = null
  let _timer = null
  let _running = false

  const state = ref({ ...DEFAULT_SYNC_STATE })
  const syncing = ref(false)
  const pending = ref(0)
  const lastResult = ref(null)

  function setRepositories(repos) {
    _repos = repos
    _client = createSyncClient({ db: repos.db, syncStateRepo: repos.syncState })
  }

  async function initialise() {
    if (!_repos) return
    state.value = await _repos.syncState.all()
    if (!state.value.deviceId) {
      state.value.deviceId = await _client.ensureDeviceId()
    }
    await refreshPending()
    if (_timer) clearInterval(_timer)
    _timer = setInterval(() => requestSync('timer'), SLOW_TIMER_MS)
  }

  async function refreshPending() {
    if (!_client) return 0
    pending.value = await _client.pendingCount()
    return pending.value
  }

  /** Never awaited by a write path; the UI does not wait on the network. */
  function requestSync(reason = 'manual') {
    if (!_client || !state.value.enabled) return
    if (_debounce) clearTimeout(_debounce)
    const delay = reason === 'write' ? WRITE_DEBOUNCE_MS : 0
    _debounce = setTimeout(() => {
      runCycle(reason)
    }, delay)
  }

  async function runCycle(reason = 'manual') {
    if (!_client || _running) return null
    _running = true
    syncing.value = true
    try {
      const result = await _client.cycle()
      lastResult.value = { ...result, reason }
      state.value = await _repos.syncState.all()
      await refreshPending()
      // Also after a failure: an earlier batch or page may already have landed.
      if (result.pull?.merged || result.push?.conflicts) {
        await usePracticeStore().loadAll()
      }
      return result
    } finally {
      _running = false
      syncing.value = false
    }
  }

  async function saveConnection({ serverUrl, token, enabled }) {
    if (!_repos) return
    await _repos.syncState.setMany({
      serverUrl: serverUrl ?? state.value.serverUrl,
      token: token ?? state.value.token,
      enabled: enabled ?? state.value.enabled,
    })
    state.value = await _repos.syncState.all()
  }

  /** Clears the superseded-changes notice once it has been read. */
  async function dismissSupersede() {
    if (!_repos) return
    await _repos.syncState.set('lastSupersede', null)
    state.value = await _repos.syncState.all()
  }

  /** Used after restoring a snapshot: everything re-pushes as a fresh write. */
  async function resetMarkers() {
    if (!_client) return
    await _client.resetSyncMarkers()
    state.value = await _repos.syncState.all()
    await refreshPending()
  }

  const lastSyncedLabel = computed(() => {
    if (!state.value.lastSyncAt) return 'never'
    return state.value.lastSyncAt
  })

  // Same-origin deployment leaves `serverUrl` empty, so the token alone
  // decides whether this device is paired.
  const configured = computed(() => Boolean(state.value.token))

  return {
    state,
    syncing,
    pending,
    lastResult,
    configured,
    lastSyncedLabel,
    setRepositories,
    initialise,
    requestSync,
    runCycle,
    refreshPending,
    saveConnection,
    dismissSupersede,
    resetMarkers,
  }
})
