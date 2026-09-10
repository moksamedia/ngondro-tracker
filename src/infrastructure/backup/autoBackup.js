/**
 * Automatic snapshots, when a folder has been nominated.
 *
 * Runs at most once a practice day. The point of the folder is that it is
 * somewhere this application cannot reach again — pointed at a synced folder,
 * it is the one copy a bug here cannot write over.
 */

import { exportSnapshot, snapshotToJson, suggestedFilename } from './exportImport.js'
import {
  isUsableDirectoryHandle,
  pruneSnapshots,
  verifyPermission,
  writeSnapshotToDirectory,
} from './fileSystem.js'

export async function runAutoBackupIfDue({ db, settingsRepo, today }) {
  const settings = await settingsRepo.all()
  const handle = settings.backupDirHandle
  if (!isUsableDirectoryHandle(handle)) return { ran: false, reason: 'no-folder' }

  const lastDay = settings.lastBackupAt ? String(settings.lastBackupAt).slice(0, 10) : null
  if (lastDay === today) return { ran: false, reason: 'already-today' }

  // Silent when permission has lapsed: re-granting needs a user gesture, and
  // a backup is not worth interrupting someone mid-session for. Settings
  // shows the state, and the drawer nudge escalates on its own.
  const permission = await verifyPermission(handle)
  if (permission !== 'granted') return { ran: false, reason: 'no-permission' }

  return runBackup({ db, settingsRepo, handle, today })
}

export async function runBackup({ db, settingsRepo, handle, today }) {
  const snapshot = await exportSnapshot(db)
  const filename = suggestedFilename(snapshot)
  await writeSnapshotToDirectory(handle, filename, snapshotToJson(snapshot))
  await settingsRepo.set('lastBackupAt', snapshot.exportedAt)
  const pruned = await pruneSnapshots(handle, today)
  return { ran: true, filename, pruned: pruned.length, counts: snapshot.counts }
}
