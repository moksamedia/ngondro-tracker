/**
 * Android only. `quasar.config.js` loads this in Capacitor mode alone: these
 * packages are installed in `src-capacitor`, so a web build cannot resolve them.
 */
import { defineBoot } from '#q-app/wrappers'
import { Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { setFileSaver } from '../infrastructure/backup/fileSystem.js'
import { createNativeSaver } from '../infrastructure/backup/nativeFile.js'

export default defineBoot(() => {
  setFileSaver(createNativeSaver({ Filesystem, Share }))
})
