import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDatabase } from './db.js'
import { createRepositories } from './repositories.js'
import { seedFromPreset } from './seed.js'

let db
let repos

beforeEach(() => {
  db = createDatabase(`ngondro-seed-${Date.now()}`)
  repos = createRepositories(db)
})

afterEach(() => db.delete())

it('puts a preset after the practices already there, even after a deletion', async () => {
  const [first] = await seedFromPreset(repos, 'generic-four')
  await repos.practices.remove(first.id)
  await seedFromPreset(repos, 'pol-nectar-1')

  expect((await repos.practices.all()).map(({ name, sortOrder }) => [name, sortOrder])).toEqual([
    ['Vajrasattva', 1],
    ['Mandala Offering', 2],
    ['Guru Yoga', 3],
    ['Level 1: Nectar of the Path', 4],
    ['Level 1: Retreat days', 5],
  ])
})
