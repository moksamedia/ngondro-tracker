# Ngöndro Tracker

A single-user web application for tracking accumulation of Tibetan Buddhist
ngöndro practices. Local-first: every read and write goes to a local IndexedDB
database and returns immediately. The server is a sync and backup target, never
a dependency of the running UI.

The application takes no doctrinal position. Lineage presets are a convenience
for setup and nothing more — every value they write is editable afterwards, and
arbitrary practices can be created from scratch. Follow your own teacher's
instructions.

## Running it

```bash
npm install --legacy-peer-deps   # npm's peer resolver trips on the vitest tree
npm run dev                      # http://localhost:9200
npm test                         # 219 tests
npm run lint
npm run build:pwa                # -> dist/pwa
```

`--legacy-peer-deps` is needed because npm 10's peer resolution crashes on the
`vitest` / `@vitest/coverage-v8` optional-peer graph. pnpm handles it without
the flag.

## Layout

```
src/
  domain/            pure functions — no Vue, no Dexie, no clock
    dateUtils.js       civil-date arithmetic in UTC day-numbers
    practiceDay.js     the dayStartHour boundary
    counting.js        mala conversion, meter delta chain
    presets.js         lineage presets and the practice palette
    projections.js     rates, estimates, required pace, on-track, streaks
    merge.js           conflict resolution, shared with the server
    formatting.js      display formatting
  infrastructure/
    db/                Dexie instance, schema, repositories, seeding
    sync/              the push/pull client
    backup/            export, import, folder snapshots, persistence
  stores/            Pinia — repositories injected at boot, never imported
  components/        including charts/
  pages/  layouts/  router/  boot/
  test/              page-mounting harness

server/              Cloudflare Worker + D1
  index.js             /api/changes
  tables.js            per-table column allowlist
  migrations/          numbered .sql
```

**The architectural rule:** every calculation lives in `src/domain/` as a pure
function taking plain objects. `today` is always an argument, never read from
the clock, so tests can pin it. The projection maths is the part most likely to
be subtly wrong, so it is the part that is easiest to test.

## The decisions worth knowing

**`openingBalance` counts toward progress and never toward velocity.** Someone
arriving with 40,000 prostrations already done sees them in their total and in
what remains, but they are excluded from all four rates. Including them would
make a new user's first day look like an implausible burst.

**Estimates are a range, never a single date**, and are suppressed entirely
below 14 elapsed days or 5 active days. On day two, a naive projection says
"next week", which is worse than showing nothing.

**Consistency leads; streaks are secondary.** Ngöndro runs for years, and a UI
that makes a missed day feel like a broken chain works against the practice.
A configurable rest-day allowance lets a gap pass, and today never breaks a
streak — it is not over yet.

**Nothing is ever hard-deleted.** Deleting sets `deletedAt`. Every repository
read filters tombstones, so no future query can forget to. Tombstones are kept
permanently — for one practitioner the volume is negligible, and purging risks
resurrecting rows on a device that has been offline a long time.

**The first counter reading sets a baseline and counts nothing.** "My clicker
reads 14,300" says nothing about how much was done since tracking began. Counts
from before tracking belong in `openingBalance`, and the entry form says so.

## Sync

Hand-rolled, because one writer means the hard part of sync is absent. The
server is authoritative for **ordering only**: it assigns a monotonic sequence
to every accepted write and never arbitrates content beyond `mergeRecord`,
which it imports from the client's own domain layer.

The watermark is a server-assigned sequence, never a timestamp. A timestamp
watermark keyed to client clocks means a device with a skewed clock either wins
every conflict forever or loses every one, and the failure is invisible until
the data is already wrong.

Merge rules, in order: a delete beats an edit in both directions, then newer
`updatedAt` wins, then local. A locally dirty row is never overwritten by a
pull. The pull is idempotent and the watermark advances only after the merge
commits, so an interrupted sync resumes rather than skips.

### Deploying the server

```bash
npx wrangler d1 create ngondro          # paste the id into wrangler.toml
npm run db:migrate                      # or db:migrate:local
head -c 32 /dev/urandom | base64        # generate a token
npx wrangler secret put SYNC_TOKEN      # paste it
npm run build:pwa && npm run server:deploy
```

One Worker serves the built application and the API from one origin, so there
is no CORS. Paste the token into Settings on each device, or scan the QR code
there. That is the entire auth model — there are no accounts. Treat the token
like a password.

For local development, put the token in `.dev.vars` (gitignored) and run
`npm run server:dev` alongside `npm run dev`; the dev server proxies `/api`.

## Backup

**Sync is not backup.** Sync replicates whatever happened, including a bad
migration or an accidental mass delete — and once that propagates, every device
agrees on the damage. Snapshots that nothing can write back over are the only
defence.

- Full JSON export and import, always available. Import reuses the sync merge,
  so re-importing an applied backup is a no-op and an old backup cannot
  resurrect a row deleted since. Rows this device is ahead of are reported
  rather than silently dropped or silently overwritten.
- CSV export, per practice and combined.
- Where the File System Access API exists (Chrome, Edge), nominate a folder
  once and a snapshot is written daily, with tapered retention. Pointing it at
  a synced folder gives durable off-device backup with no server.
- `navigator.storage.persist()` is requested on first run. Without it Safari
  evicts the database after about a week of inactivity.

Restoring from a snapshot clears `serverSeq` and `lastSyncedSeq`, so restored
rows re-push as fresh writes rather than being treated as already synced.

Snapshot the server separately: `npm run db:export -- backup.sql`, kept
somewhere the Worker cannot reach.

## Tests

219, mostly of the domain layer. `TZ=UTC` is pinned. Domain, repository and
sync tests run in Node; page tests opt into happy-dom with a docblock.

The sync tests run the **real Worker against a real SQLite engine** via
`node:sqlite`, rather than a hand-written fake, so the migrations and SQL are
genuinely exercised. Two simulated devices writing offline are made to converge.

## Icons

Generated, not committed as opaque binaries: `node scripts/generate-icons.mjs`.
