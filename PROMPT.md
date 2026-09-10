# Build prompt: Ngöndro Tracker

A single-user web application for tracking accumulation of Tibetan Buddhist
ngöndro (preliminary practices). Client-side only. No backend, no accounts,
no network calls.

---

## 1. Stack (decided)

| Concern | Choice | Why |
|---|---|---|
| Framework | Quasar (Vue 3 + Vite + Pinia) | Matches the existing Food Diary / goals projects; QTable, QDate, QInput are strong for data-entry UIs; dark mode built in |
| Build targets | SPA + PWA (`quasar build -m pwa`) | Installable, works fully offline |
| Local store | IndexedDB via **Dexie** | The client is the working copy; promise-based, versioned migrations, compound indexes |
| Server | **Cloudflare Workers + D1** | D1 is SQLite, so the migration model carries over; one Worker serves both the built app and the sync API from one origin, so there is no CORS; nothing sleeps or pauses |
| Sync | **Hand-rolled**, see §7 | One writer means the hard part of sync is absent; no vendor and no pricing page across a practice that runs for years |
| Charts | **ECharts** via `vue-echarts` | Native `calendar` coordinate system for the practice heatmap, which is the single most apt chart here |
| Testing | Vitest | Already used in Food Diary |

The application is **local-first**. Every read and write goes to the local
Dexie database and returns immediately. The server is a sync and backup target,
never a dependency of the running UI. The app must launch, log counts, edit
entries, delete entries and render every chart with the network off and the
server unreachable. A sync failure is an ordinary condition, not an error state.

Do not add an ORM, user accounts, or a login screen. This is a single-user
application; §7 covers how a device is authorised.

### Project layout

Mirror the existing Food Diary layering:

```
src/
  domain/                  # pure functions: no Vue, no Dexie, fully unit-tested
    presets.js             # lineage preset definitions
    counting.js            # mala conversion, meter-reading deltas
    practiceDay.js         # day-boundary resolution
    projections.js         # rates, ETA, required pace, on-track status
    merge.js               # conflict resolution: last-write-wins, delete-wins
    dateUtils.js
  infrastructure/
    db/                    # Dexie instance, schema versions, repositories
    sync/                  # push/pull client, watermark, dirty queue
    backup/                # export, import, file handles
  stores/                  # Pinia
  components/
  pages/
  layouts/
  router/

server/                    # Cloudflare Worker
  index.js                 # routes: /api/changes, static asset serving
  migrations/              # numbered .sql, applied with wrangler d1 migrations
  schema.sql
wrangler.toml
```

**Architectural rule:** every calculation in §5 lives in `src/domain/` as a
pure function taking plain objects and returning plain objects. No database
access, no Vue reactivity, no `Date.now()` reached for internally — pass
`today` in as an argument so tests can pin it. The projection math is the part
most likely to be subtly wrong, so it must be the part that is easiest to test.

The same rule binds `merge.js`. Conflict resolution takes two plain records and
returns one. It never touches Dexie, the network, or the clock.

---

## 2. Domain background

Ngöndro is a set of preliminary practices, each accumulated to a fixed count —
traditionally 100,000, or 111,111 including the customary ~10% supplement that
covers miscounting and imperfect repetitions. A practitioner works through them
over months or years, logging counts as they go.

The common set is refuge (usually with prostrations), bodhicitta, Vajrasattva
mantra recitation, mandala offerings, and guru yoga. Details vary by lineage:
counts, ordering, whether items are separate or combined, and whether extra
accumulations are added.

Ship these as **editable presets**, not as fixed structure:

- **Longchen Nyingtik (Nyingma)** — refuge, bodhicitta, Vajrasattva 100-syllable mantra, mandala offering, guru yoga; 111,111 each
- **Karma Kagyu four foundations** — refuge with prostrations, Vajrasattva, mandala, guru yoga; 111,111 each
- **Gelug** — prostrations, refuge, Vajrasattva, mandala, water bowl offerings, guru yoga (Migtsema); 100,000 each
- **Generic four foundations** — prostrations/refuge, Vajrasattva, mandala, guru yoga; 100,000 each

Two requirements around this:

1. Every preset value is editable, and users can create entirely arbitrary
   practices. Presets are a convenience for setup, nothing more.
2. The application must not present itself as doctrinally authoritative.
   Where a preset is offered, note plainly that a practitioner follows their
   own teacher's instructions. No explanatory Buddhist content, no
   interpretation of the practices, no instruction.

---

## 3. Data model

Dexie schema, version 1:

```js
db.version(1).stores({
  practices: 'id, sortOrder, status, dirty',
  entries:   'id, practiceId, practiceDate, [practiceId+practiceDate], createdAt, dirty',
  goals:     'id, practiceId, active, dirty',
  settings:  'key',
  syncState: 'key',   // lastSyncedSeq, lastSyncAt, deviceId, token
})
```

### Sync fields, on every replicated table

`practices`, `entries` and `goals` each carry these in addition to their own
columns. They are not optional and they are not added later.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | client-generated with `crypto.randomUUID()`, never a server sequence |
| `updatedAt` | ISO 8601 UTC | bumped on every local write; used only for conflict resolution |
| `deletedAt` | ISO 8601 UTC \| null | **the only delete**; a tombstone is a normal row with this set |
| `serverSeq` | int \| null | assigned by the server, null until first pushed |
| `dirty` | 0 \| 1 | local write not yet accepted by the server |

Three rules follow, and they bind the whole application:

1. **Nothing is ever hard-deleted**, on the client or the server. Deleting sets
   `deletedAt`, bumps `updatedAt`, and marks the row dirty.
2. **Every read filters `deletedAt == null`**, and that filter lives in the
   repository layer rather than in individual queries or components. If it lives
   at the call site, a deleted entry will surface in a chart six months from now.
3. **Tombstones are retained permanently.** Do not build purging. For one
   practitioner the volume is negligible, and purging risks resurrecting rows on
   a device that has been offline a long time.

Deleting a practice cascades by tombstoning its entries and goals individually,
each with its own `updatedAt`, so the deletion replicates row by row rather than
depending on the client to re-derive the cascade.

### practices

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | client-generated (`crypto.randomUUID()`) |
| `name` | string | e.g. "Prostrations & Refuge" |
| `description` | string | free text, optional |
| `kind` | `'counted' \| 'timed'` | timed practices log minutes, not repetitions |
| `unit` | string | repetitions, prostrations, mantras, offerings, bowls, or custom |
| `targetCount` | int \| null | e.g. 111111 |
| `targetMinutes` | int \| null | for `kind: 'timed'` |
| `malaSize` | int \| null | default 108; some traditions count a mala as 100 |
| `openingBalance` | int | counts accumulated before tracking began; default 0 |
| `color` | hex | used consistently across every chart |
| `sortOrder` | int | traditional sequence |
| `status` | `'planned' \| 'active' \| 'paused' \| 'completed' \| 'archived'` | |
| `startedOn` | `YYYY-MM-DD` \| null | |
| `completedOn` | `YYYY-MM-DD` \| null | |
| `createdAt` / `updatedAt` / `deletedAt` | ISO 8601 UTC | soft delete |

`openingBalance` matters for adoption: someone arriving with 40,000
prostrations already done must not have that distort their rate. See §5.

### entries

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `practiceId` | uuid | |
| `count` | int, **signed** | negative permitted for corrections |
| `practiceDate` | `YYYY-MM-DD` | the aggregation key — **stored, not derived at read time** |
| `occurredAt` | ISO 8601 UTC \| null | precise time when known |
| `durationMinutes` | int \| null | |
| `inputMode` | `'count' \| 'malas' \| 'meter'` | how the user entered it |
| `inputValue` | number | what they actually typed, e.g. `3` for three malas |
| `meterReading` | int \| null | running total from a counter, for `'meter'` mode |
| `kind` | `'accumulation' \| 'correction'` | |
| `note` | string | |
| `sessionLabel` | string \| null | e.g. "morning", "retreat" |
| `createdAt` / `updatedAt` / `deletedAt` | ISO 8601 UTC | |

`practiceDate` is computed once at write time and stored. It is never
recomputed on read. A practitioner who logs entries in Nepal and later opens
the app in California must not see their history silently shift by a day.

### goals

Goals are a **history**, not a single mutable row — mirroring the
`goal_versions` pattern already used in Food Diary. Revising a target date
supersedes the previous goal rather than overwriting it, so "I originally
aimed for June and moved it to September" stays visible.

| Field | Type |
|---|---|
| `id` | uuid |
| `practiceId` | uuid |
| `targetDate` | `YYYY-MM-DD` \| null |
| `targetCount` | int \| null (falls back to `practice.targetCount`) |
| `rationale` | string |
| `active` | 0 \| 1 |
| `createdAt` / `supersededAt` | ISO 8601 UTC |

### settings

Key/value rows: `dayStartHour` (default 4), `defaultMalaSize` (108),
`defaultTargetCount` (111111), `weekStart` (monday), `theme`,
`recentWindowDays` (30), `ewmaHalfLifeDays` (21), `lastBackupAt`,
`backupDirHandle`.

`syncState` is a separate table and is **local only**. It never replicates.
It holds `lastSyncedSeq`, `lastSyncAt`, `deviceId` and the pairing token.

---

## 4. Counting semantics

Four behaviours that separate a usable practice tracker from a generic counter.
Implement all four.

**Malas.** Practitioners count in malas, not raw numbers. Entry accepts
"3 malas" and stores `count: 324` with `inputMode: 'malas'`, `inputValue: 3`.
Display counts in both units wherever there is room. Quick-add buttons offer
+1 mala, +5 malas, +1 round of 100.

**Running totals (meter mode).** Many practitioners keep a cumulative tally on
a clicker or a sheet of paper. They do not know "how many today", they know
"the counter now reads 14,300". Accept a `meterReading` and derive the delta
against the last reading before that point in time. When a meter entry is
edited or inserted mid-history, recompute the delta chain for that practice.
Deltas are canonical; the reading is retained for auditing.

**Backdating.** Logging from a paper tally days later is the normal case, not
an edge case. `practiceDate` is freely editable and defaults to today. Keep
`createdAt` distinct so the audit trail survives.

**Corrections.** Counts get adjusted — miscounted malas, or a teacher's
instruction that something does not count. Allow negative entries flagged as
`kind: 'correction'`, shown distinctly in the entries table. Displayed
progress clamps at zero and never shows a negative total.

**Practice-day boundary.** Sessions run before dawn and past midnight. A
session logged at 01:30 belongs to the previous practice day when
`dayStartHour` is 4:

```
practiceDate(timestamp, dayStartHour, tz):
  local = timestamp in tz
  return local.hour < dayStartHour ? local.date - 1 day : local.date
```

---

## 5. Projections

This is the substance of the application. Implement it precisely.

### Aggregates

```
loggedTotal = sum(entries.count)              // excludes openingBalance
total       = openingBalance + loggedTotal
target      = activeGoal.targetCount ?? practice.targetCount
remaining   = max(0, target - total)

start        = practice.startedOn ?? min(entries.practiceDate)
elapsedDays  = daysBetween(start, today) + 1
activeDays   = count of distinct practiceDate with a positive daily sum
consistency  = activeDays / elapsedDays        // 0..1
```

**`openingBalance` is excluded from every rate calculation.** It counts toward
progress and toward `remaining`, never toward velocity. Including it would
make a new user's first day look like an implausible burst and throw the
estimate wildly optimistic.

### Rates

Four, all in counts per calendar day, computed over `loggedTotal` only:

```
rateOverall = loggedTotal / elapsedDays                      // honest long-run, gaps included
rateRecent  = sum(last recentWindowDays) / recentWindowDays  // current momentum
rateEwma    = EWMA of the daily series, half-life 21 days    // headline
rateActive  = loggedTotal / activeDays                       // what you do when you do sit down
```

### Estimated completion

```
eta(rate) = remaining <= 0 ? 'complete'
          : rate <= 0      ? null
          : today + ceil(remaining / rate) days
```

Present a **range**, never a single false-precision date. Headline
`eta(rateEwma)`; bounds from `eta(rateRecent)` and `eta(rateOverall)`. Label
them in plain words — "at your pace over the last 30 days" — rather than
printing a bare date and implying certainty.

**Confidence guard.** If `elapsedDays < 14` or `activeDays < 5`, suppress all
dates and show "not enough history yet". Without this, day two of practice
projects completion next week, which is worse than showing nothing.

### Required pace, given a target date

```
daysLeft = daysBetween(today, targetDate)
if daysLeft <= 0 → overdue state

perDay       = remaining / daysLeft
perWeek      = perDay * 7
perMonth     = perDay * 30.437
perActiveDay = consistency > 0 ? perDay / consistency : null
```

Render each in malas alongside raw counts.

`perActiveDay` is the honest number and most trackers omit it. Someone who
practices four days a week needs roughly 700 on the days they practice, not
the 400/day the naive arithmetic suggests. Show it prominently.

### On-track status

```
planStart   = activeGoal.createdAt date ?? practice.startedOn
totalSpan   = daysBetween(planStart, targetDate)
elapsedSpan = daysBetween(planStart, today)
expected    = target * clamp(elapsedSpan / totalSpan, 0, 1)
deltaCount  = total - expected
deltaDays   = perDay > 0 ? deltaCount / perDay : 0

status = deltaDays >= 1 ? 'ahead' : deltaDays <= -1 ? 'behind' : 'on track'
```

Express the gap **in days**, not in counts. "Four days behind pace" is legible;
"1,847 counts behind" requires arithmetic the user should not have to do.

### Consistency over streaks

Track current and longest streak of consecutive practice days, respecting
`dayStartHour`. But give `consistency` the prominent position and keep streaks
secondary. Ngöndro runs for years; a UI that makes a missed day feel like a
broken chain is working against the practice. Support an optional configurable
rest-day allowance so one missed day does not reset a streak.

---

## 6. Pages

### Overview

- One card per active practice: name, progress ring, count against target, percent, estimated completion, on-track chip
- Combined cumulative chart, one line per practice, with dashed required-pace reference lines
- Calendar heatmap of all practice over the last year
- **Today panel** — today's totals against today's required target per practice
- **Quick add** — large and thumb-friendly: practice selector, number pad, mala shortcuts. This is the most-used control in the application. Reaching it must never take more than one tap from the overview.

### Practice detail

- Header: progress ring, total against target, start date, estimated completion range
- Cumulative burn-up: actual against the required-pace line to target date
- Daily/weekly/monthly bars with a rolling-average overlay
- Calendar heatmap for this practice
- Statistics: current rates, consistency, best day, active days, average session, total time where durations were logged
- Entries table: date, count, malas, duration, note; inline edit, delete, add backdated, paginate, export CSV
- Goal editor with a live "what this means" panel — per day, per week, per month, per active day, in malas
- **What-if slider** — drag a completion date and watch the required daily pace update live. This directly serves the stated need to set daily and weekly targets, and it is far more useful than a static number.

### Practices management

Add, edit, reorder, archive, set targets and units and mala size and colour,
seed from a lineage preset.

### Settings and data

Day-start hour, timezone, week start, theme, rest-day allowance, and the
backup controls from §7.

---

## 7. Sync

Local-first with a hand-rolled sync loop. The client is the working copy and is
always authoritative for its own writes. The server exists to move changes
between devices and to hold a durable copy.

The server is authoritative for **ordering only**. It assigns a monotonic
sequence number to every accepted write. It never arbitrates content beyond the
merge rules below.

### Authorising a device

Single user, so there are no accounts and no login screen. Generate one long
random token, store it as a Worker secret, and require it as a bearer token on
every request. The client keeps it in `syncState`.

Settings displays the token and offers it as a QR code. Pairing a second device
means scanning or pasting it once. That is the entire auth model. Do not build
a users table.

### Watermark

The client stores `lastSyncedSeq`. A pull asks for everything the server has
accepted since that sequence.

The watermark is a **server-assigned sequence, never a timestamp**. This is the
point of the design. A timestamp watermark keyed to client clocks means a device
with a skewed clock either wins every conflict forever or loses every one, and
the failure is invisible until data is already wrong.

### Protocol

```
GET /api/changes?since=<seq>
Authorization: Bearer <token>

200 {
  "seq": 1487,
  "practices": [ ...full rows... ],
  "entries":   [ ...full rows... ],
  "goals":     [ ...full rows... ]
}
```

```
POST /api/changes
Authorization: Bearer <token>
{
  "practices": [...], "entries": [...], "goals": [...]    // dirty rows only
}

200 {
  "seq": 1502,
  "applied":   ["<id>", ...],
  "conflicts": [ { "table": "entries", "id": "<id>", "server": { ...row... } } ]
}
```

Tombstones travel as **complete rows with `deletedAt` set**, not as bare
identifiers. Sending only ids is the more common design and is cheaper on the
wire, but it forces a second code path in the merge and it discards the
`updatedAt` needed to resolve a delete racing an edit. Rows here are small and
the traffic is one person's, so uniformity is worth more than bytes.

### Merge rules

Pure, in `src/domain/merge.js`, and tested before the network code is written:

```
mergeRecord(local, remote):
  if !local                                 -> remote
  if remote.deletedAt && !local.deletedAt   -> remote     // delete wins
  if local.deletedAt  && !remote.deletedAt  -> local      // delete wins
  if remote.updatedAt > local.updatedAt     -> remote
  else                                      -> local
```

**Delete wins over a newer edit.** One device editing an entry while another
deletes it is close to hypothetical for a single user, but the rule must be
written down and tested rather than left to whichever branch happens to run.
Predictable beats clever.

The server applies the same function. On push, a row whose stored `updatedAt` is
newer than the incoming one is rejected and returned in `conflicts` with the
server's version attached.

### Clock skew

`updatedAt` is client wall-clock and is used **only** for conflict resolution.
Ordering and the watermark come from `serverSeq`.

The server clamps any incoming `updatedAt` to no more than a few minutes ahead
of its own clock. Without the clamp, one device with a badly wrong clock wins
every conflict from then on, including ones years in the future.

### The sync cycle

1. Push dirty rows.
2. Apply returned conflicts, overwriting local.
3. Clear `dirty` and store `serverSeq` on applied rows.
4. Pull with `since = lastSyncedSeq`.
5. Merge pulled rows, skipping any row still marked dirty locally.
6. Set `lastSyncedSeq` to the returned `seq`.

Pull must be idempotent: replaying the same response twice changes nothing.
Advance the watermark only after the merge has committed, so an interrupted sync
resumes rather than skips.

Run the cycle on launch, on regaining connectivity, after a local write with a
short debounce, and on a slow timer. Never block the UI on it. Never show a
modal on failure. Surface it as a quiet "last synced" line in Settings, with a
pending-changes count.

### Server storage

D1 tables mirror the client tables, plus `seq INTEGER` on each replicated table
and a single-row counter that issues sequence numbers. Increment the counter and
stamp the rows in the same batch, so a partial push cannot leave a gap that a
watermark would step over.

Use numbered `.sql` migrations under `server/migrations/`, applied with
`wrangler d1 migrations`. Same model as the `schema_migrations` table in Food
Diary.

### Out of scope

Realtime push, websockets, multi-user access, per-field merging, operational
transforms, CRDTs. One writer makes all of it unnecessary. Do not add a sync
library.

---

## 8. Backup and durability

**Sync is not backup.** Sync faithfully replicates whatever happened, including
a bad migration, a tombstone bug, or an accidental mass delete. Once that
propagates, every device agrees on the damage. Periodic snapshots that nothing
can write back over are the only defence, and they are the reason this section
exists even though §7 already copies data off the device.

Browsers also discard data on their own. Treat all of the following as core
features, not Settings afterthoughts.

1. Call `navigator.storage.persist()` on first run and surface the granted or
   denied state in Settings. Without this Safari will evict the database after
   roughly a week of inactivity under Intelligent Tracking Prevention.
2. Full JSON export and import, always available, covering every table plus a
   schema version.
3. CSV export of entries, per practice and combined.
4. Where the File System Access API is available, let the user nominate a
   backup folder once, hold the directory handle in IndexedDB, and write
   snapshots there automatically. Pointing it at a synced folder gives durable
   off-device backup with no server.
5. Show **"last backed up N days ago"** on the overview, escalating in
   prominence as it ages. This is the one nudge in the application that earns
   its place.

Import must be idempotent on `id` and must never silently drop rows. Prompt on
collision.

Snapshot the server too. `wrangler d1 export` produces a plain SQL dump; run it
on a schedule and keep the output somewhere the Worker cannot reach.

Restoring from a snapshot means clearing `serverSeq` and `lastSyncedSeq` so the
restored rows re-push as fresh writes rather than being treated as already
synced and skipped.

---

## 9. Design and tone

The application should feel like a practice journal, not a fitness tracker.
Quiet typography, generous spacing, restrained colour, comfortable in dark mode.

**Explicitly excluded:** badges, achievements, confetti, celebratory
animations, encouraging exclamations, streak-loss warnings, social features,
sharing, comparison, leaderboards.

Charts use the practice's assigned colour consistently across every view. Never
encode meaning by colour alone — the heatmap needs a legend and tooltips.
Ensure adequate contrast in both themes.

Progress is stated plainly: the number, the target, the estimate, the pace.

---

## 10. Build order

1. Dexie schema **including the §3 sync fields**, repositories with tombstone
   filtering built in, settings, seed presets
2. Practice CRUD and the practices management page
3. Entry logging: quick add, mala mode, meter mode, backdating, corrections
4. `src/domain/projections.js` with its full test suite, ahead of any chart work
5. Practice detail: statistics, entries table, goal editor, what-if slider
6. Charts: burn-up, daily bars, calendar heatmap
7. Overview: cards, combined chart, today panel
8. Export, import, persistent storage request
9. `src/domain/merge.js` and its tests, then the Worker, the D1 schema, the
   `/api/changes` endpoints, and the client sync loop
10. PWA polish: offline shell, install prompt, icons

Sync lands late but its schema lands first. The fields in §3 must be present
from step 1, because retrofitting `deletedAt` onto a table that has already
been hard-deleting rows means the deletions are simply gone.

Write `merge.js` and its tests before any network code. It is the piece that
silently corrupts data when wrong, and it is fully testable with two plain
objects and no server.

---

## 11. Tests

Unit-test the domain layer thoroughly. These cases in particular:

- An entry at 01:30 with `dayStartHour: 4` lands on the previous `practiceDate`
- A daylight-saving transition day aggregates correctly
- Editing or inserting a meter entry mid-history recomputes downstream deltas
- `openingBalance` counts toward progress and is excluded from every rate
- Estimates are suppressed below 14 days elapsed or 5 active days
- A negative correction cannot drive displayed progress below zero
- `perActiveDay` correctly divides by consistency
- A target date in the past yields the overdue state, not a negative pace
- Changing the device timezone does not move existing entries between days
- Import of a previously exported file is a no-op

And for the merge and sync layer:

- A remote delete beats a local edit with a newer `updatedAt`, and the reverse
- A row with a newer `updatedAt` wins when neither side is deleted
- A locally dirty row is not clobbered by a pull that contains an older version
- Applying the same pull response twice leaves the database unchanged
- The watermark advances only after a merge commits; an interrupted pull resumes
- Applying a tombstone removes the row from every repository query, not just the
  one that fetched it
- Deleting a practice tombstones its entries and goals, and each replicates
- A client claiming an `updatedAt` far in the future is clamped and does not win
  every subsequent conflict
- Two simulated devices, each writing offline, converge to identical state after
  a push and pull on both
- A push rejected for conflict leaves the local row dirty and retryable

---

## Decisions still open

Marked for Andrew — the build can proceed on the defaults given.

1. **Default target: 111,111 or 100,000?** Defaulting to 111,111, editable per practice and as a global setting.
2. **Which lineage preset is selected by default?** Defaulting to none — the user picks on first run.
3. **Combined refuge and prostrations, or separate practices?** Defaulting to a single combined practice in presets that pair them, since they are counted together.
4. **Timed practices in v1?** The schema carries `kind: 'timed'`. Building counted practices first and treating timed as a stretch item.
5. **Is a session concept needed?** Currently duration lives on the entry and there is no separate session entity. Simpler, and sufficient unless you want multiple counts attached to one sitting.
6. **How does a second device get paired?** Defaulting to a token shown in Settings, copyable as text and as a QR code. The alternative is a short-lived pairing code, which is more work for one user.
7. **Where do server snapshots go?** `wrangler d1 export` is specified in §8, but nothing schedules it yet. Defaulting to a manual step until you say where the dumps should land.
