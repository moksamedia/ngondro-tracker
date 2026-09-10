/**
 * Persistent storage.
 *
 * Without this, Safari evicts the database after roughly a week of inactivity
 * under Intelligent Tracking Prevention — which for a practice logged a few
 * times a week is an entirely ordinary gap. Treated as a core feature rather
 * than a Settings afterthought.
 */

export async function requestPersistentStorage () {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return null
  try {
    if (await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    return null
  }
}

export async function storageEstimate () {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null
  try {
    const { usage, quota } = await navigator.storage.estimate()
    return { usage, quota, ratio: quota ? usage / quota : null }
  } catch {
    return null
  }
}

export async function isPersisted () {
  if (typeof navigator === 'undefined' || !navigator.storage?.persisted) return null
  try {
    return await navigator.storage.persisted()
  } catch {
    return null
  }
}
