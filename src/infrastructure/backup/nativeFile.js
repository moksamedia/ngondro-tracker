/**
 * Saving a file from the Android app.
 *
 * The web view has no downloads: clicking a blob link does nothing and reports
 * nothing. The file is written to the app's private cache instead and handed
 * to the share sheet, where it can go to Drive, email or another device.
 *
 * The Capacitor plugins are passed in rather than imported, because they are
 * installed only for the Android build (see `boot/capacitor.js`).
 */

const EXPORT_FOLDER = 'exports'

export function createNativeSaver({ Filesystem, Share }) {
  /**
   * True once the file has been handed to another app, false if the share
   * sheet was closed. Throws if the file could not be written or shared.
   */
  return async function saveNatively(filename, contents) {
    // An export is the whole practice record, so old ones are not left lying
    // around. Not removed after sharing: the other app may still be reading.
    await Filesystem.rmdir({ path: EXPORT_FOLDER, directory: 'CACHE', recursive: true }).catch(
      () => {},
    )
    const { uri } = await Filesystem.writeFile({
      path: `${EXPORT_FOLDER}/${filename}`,
      directory: 'CACHE',
      data: contents,
      encoding: 'utf8',
      recursive: true,
    })

    try {
      const { activityType } = await Share.share({ files: [uri], dialogTitle: `Save ${filename}` })
      // Empty when the sheet went away without an app being chosen, as it does
      // if the phone locks while it is open.
      return Boolean(activityType)
    } catch (error) {
      if (/cancell?ed/i.test(error?.message || '')) return false
      throw error
    }
  }
}
