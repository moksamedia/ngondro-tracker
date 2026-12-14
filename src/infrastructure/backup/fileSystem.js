/**
 * Automatic snapshots to a nominated folder.
 *
 * Where the File System Access API exists, the practitioner picks a folder
 * once and the handle is kept in IndexedDB. Pointing it at a synced folder —
 * iCloud Drive, Dropbox, a NAS mount — gives durable off-device backup with
 * no server involved at all, which is the point: it is the one copy that a
 * bug in this application cannot write over.
 *
 * Safari and Firefox do not implement directory handles. Everything here
 * degrades to `supportsDirectoryBackup() === false` and the manual download
 * path in Settings.
 */

import { daysBetween } from '../../domain/dateUtils.js'

export function supportsDirectoryBackup() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

export function supportsFileDownload() {
  return typeof document !== 'undefined'
}

/** Prompts the practitioner to nominate a folder. Requires a user gesture. */
export async function pickBackupDirectory() {
  if (!supportsDirectoryBackup()) throw new Error('This browser cannot write to a folder directly.')
  return window.showDirectoryPicker({
    id: 'ngondro-backups',
    mode: 'readwrite',
    startIn: 'documents',
  })
}

/**
 * A handle that came back from JSON rather than from IndexedDB has no methods.
 * Checking before use keeps a dead one from reading as a configured folder.
 */
export function isUsableDirectoryHandle(handle) {
  return Boolean(
    handle &&
    typeof handle.queryPermission === 'function' &&
    typeof handle.getFileHandle === 'function',
  )
}

/**
 * Permission for a stored handle is not permanent — it lapses between
 * sessions, and re-requesting it needs a user gesture. `prompt: false` checks
 * quietly so the UI can show the state without interrupting anyone.
 */
export async function verifyPermission(handle, { prompt = false } = {}) {
  if (!isUsableDirectoryHandle(handle)) return 'none'
  try {
    const options = { mode: 'readwrite' }
    const current = await handle.queryPermission(options)
    if (current === 'granted') return 'granted'
    if (!prompt) return current
    return await handle.requestPermission(options)
  } catch {
    return 'none'
  }
}

export async function writeSnapshotToDirectory(handle, filename, contents) {
  const permission = await verifyPermission(handle, { prompt: true })
  if (permission !== 'granted')
    throw new Error('Permission to write to the backup folder was not granted.')

  const file = await handle.getFileHandle(filename, { create: true })
  const writable = await file.createWritable()
  await writable.write(contents)
  await writable.close()
  return filename
}

/** Existing snapshots in the folder, newest first. */
export async function listSnapshots(handle) {
  const permission = await verifyPermission(handle)
  if (permission !== 'granted') return []

  const names = []
  for await (const [name, entry] of handle.entries()) {
    if (entry.kind === 'file' && /^ngondro-backup-.*\.json$/.test(name)) names.push(name)
  }
  return names.sort().reverse()
}

/**
 * Tapered retention: keep every snapshot from the last fortnight, then one a
 * week, then one a month. A practice runs for years, and a folder holding one
 * file per day for five of them is a folder nobody will ever look in.
 */
export async function pruneSnapshots(
  handle,
  today,
  { keepDailyDays = 14, keepWeeklyWeeks = 12 } = {},
) {
  const names = await listSnapshots(handle)
  const keep = new Set()
  const weekly = new Set()
  const monthly = new Set()

  for (const name of names) {
    const date = name.slice('ngondro-backup-'.length, 'ngondro-backup-'.length + 10)
    const age = daysBetween(date, today)
    if (age <= keepDailyDays) {
      keep.add(name)
    } else if (age <= keepWeeklyWeeks * 7) {
      const week = `${date.slice(0, 4)}-W${Math.floor(new Date(date).getTime() / (7 * 86400000))}`
      if (!weekly.has(week)) {
        weekly.add(week)
        keep.add(name)
      }
    } else {
      const month = date.slice(0, 7)
      if (!monthly.has(month)) {
        monthly.add(month)
        keep.add(name)
      }
    }
  }

  const removed = []
  for (const name of names) {
    if (keep.has(name)) continue
    try {
      await handle.removeEntry(name)
      removed.push(name)
    } catch {
      // A file that cannot be removed is not worth failing a backup over.
    }
  }
  return removed
}

let saver = downloadFile

/** Replaces the browser download, for a platform that has none. */
export function setFileSaver(replacement) {
  saver = replacement || downloadFile
}

/**
 * Gives the practitioner a file to keep. Resolves to whether it was saved,
 * which is false if they backed out, so nothing records a backup not made.
 */
export async function saveFile(filename, contents, type = 'application/json') {
  return saver(filename, contents, type)
}

function downloadFile(filename, contents, type) {
  if (!supportsFileDownload()) return false
  const blob = new Blob([contents], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

export async function readFileAsText(file) {
  return typeof file.text === 'function'
    ? file.text()
    : new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsText(file)
      })
}

/** Days since the last backup, or null if there has never been one. */
export function backupAge(lastBackupAt, today) {
  if (!lastBackupAt) return null
  return daysBetween(String(lastBackupAt).slice(0, 10), today)
}

/**
 * How loudly to mention it. The escalation is the one nudge in this
 * application that earns its place — everything else about it is silent.
 */
export function backupUrgency(age) {
  if (age === null) return 'never'
  if (age <= 7) return 'fine'
  if (age <= 30) return 'due'
  return 'overdue'
}
