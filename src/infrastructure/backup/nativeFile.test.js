/**
 * Exports from the Android app.
 *
 * Rationale: the answer decides whether a backup is recorded as made, so
 * every way the share sheet can end without the file going anywhere has to
 * come back as "not saved".
 */
import { describe, expect, it, vi } from 'vitest'
import { createNativeSaver } from './nativeFile.js'

function fakes({ share = async () => ({ activityType: 'com.google.android.apps.docs' }) } = {}) {
  const Filesystem = {
    rmdir: vi.fn(async () => {}),
    writeFile: vi.fn(async ({ path }) => ({ uri: `file:///cache/${path}` })),
  }
  const Share = { share: vi.fn(share) }
  return { Filesystem, Share, save: createNativeSaver({ Filesystem, Share }) }
}

describe('createNativeSaver', () => {
  it('writes the file and shares that same file', async () => {
    const { Filesystem, Share, save } = fakes()
    expect(await save('backup.json', '{"practice":"ngöndro"}')).toBe(true)
    expect(Filesystem.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'exports/backup.json',
        directory: 'CACHE',
        data: '{"practice":"ngöndro"}',
        encoding: 'utf8',
      }),
    )
    expect(Share.share.mock.calls[0][0].files).toEqual(['file:///cache/exports/backup.json'])
  })

  it('clears the last export first, and copes when there is none', async () => {
    const { Filesystem, save } = fakes()
    Filesystem.rmdir.mockRejectedValueOnce(new Error('Directory does not exist'))
    expect(await save('backup.json', '{}')).toBe(true)
    expect(Filesystem.rmdir.mock.invocationCallOrder[0]).toBeLessThan(
      Filesystem.writeFile.mock.invocationCallOrder[0],
    )
  })

  it('is not saved when the share sheet is closed', async () => {
    const { save } = fakes({
      share: async () => {
        throw new Error('Share canceled')
      },
    })
    expect(await save('backup.json', '{}')).toBe(false)
  })

  it('is not saved when the sheet goes away with no app chosen', async () => {
    const { save } = fakes({ share: async () => ({ activityType: '' }) })
    expect(await save('backup.json', '{}')).toBe(false)
  })

  it('reports a real failure rather than hiding it', async () => {
    const { Filesystem, Share, save } = fakes()
    Filesystem.writeFile.mockRejectedValueOnce(new Error('no space left'))
    await expect(save('backup.json', '{}')).rejects.toThrow('no space left')
    expect(Share.share).not.toHaveBeenCalled()
  })
})
