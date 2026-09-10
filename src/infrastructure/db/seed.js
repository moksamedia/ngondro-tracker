/**
 * First-run seeding.
 *
 * A preset is a convenience for setup and nothing more: everything it writes
 * is an ordinary editable practice row from the moment it lands. Nothing here
 * is re-applied later, and nothing marks a practice as "belonging to" a
 * lineage — after seeding there is no preset, only practices.
 */

import { practicesFromPreset } from '../../domain/presets.js'

export async function seedFromPreset(repos, presetId, options = {}) {
  const existing = await repos.practices.all()
  const drafts = practicesFromPreset(presetId, {
    defaultTargetCount: options.defaultTargetCount ?? null,
    defaultMalaSize: options.defaultMalaSize ?? 108,
    startingSortOrder: existing.length,
    usedColors: existing.map((practice) => practice.color),
  })

  const created = []
  for (const draft of drafts) {
    created.push(await repos.practices.create({ ...draft, status: options.status || 'active' }))
  }
  return created
}
