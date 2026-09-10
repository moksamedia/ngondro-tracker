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
| Storage | IndexedDB via **Dexie** | Promise-based, versioned migrations, compound indexes; raw IndexedDB is not worth hand-rolling |
| Charts | **ECharts** via `vue-echarts` | Native `calendar` coordinate system for the practice heatmap, which is the single most apt chart here |
| Testing | Vitest | Already used in Food Diary |
| Hosting | Static files anywhere | No server to run or secure |

Do **not** add a backend, an ORM, authentication, or any remote API. All data
lives in the browser.

### Project layout

Mirror the existing Food Diary layering:

```
src/
  domain/                  # pure functions: no Vue, no Dexie, fully unit-tested
    presets.js             # lineage preset definitions
    counting.js            # mala conversion, meter-reading deltas
    practiceDay.js         # day-boundary resolution
    projections.js         # rates, ETA, required pace, on-track status
    dateUtils.js
  infrastructure/
    db/                    # Dexie instance, schema versions, repositories
    backup/                # export, import, auto-backup, file handles
  stores/                  # Pinia
  components/
  pages/
  layouts/
  router/
```

**Architectural rule:** every calculation in §5 lives in `src/domain/` as a
pure function taking plain objects and returning plain objects. No database
access, no Vue reactivity, no `Date.now()` reached for internally — pass
`today` in as an argument so tests can pin it. The projection math is the part
most likely to be subtly wrong, so it must be the part that is easiest to test.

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
  practices: 'id, sortOrder, status',
  entries:   'id, practiceId, practiceDate, [practiceId+practiceDate], createdAt',
  goals:     'id, practiceId, active',
  settings:  'key',
})
```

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

## 7. Backup and durability

Client-side storage means the browser owns the data, and browsers discard data.
Treat this as a core feature, not a Settings afterthought.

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

Client-generated UUIDs, `updatedAt`, and soft deletes are already in the schema
so that device sync remains possible later. Do not build sync now.

---

## 8. Design and tone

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

## 9. Build order

1. Dexie schema, repositories, settings, seed presets
2. Practice CRUD and the practices management page
3. Entry logging: quick add, mala mode, meter mode, backdating, corrections
4. `src/domain/projections.js` with its full test suite, ahead of any chart work
5. Practice detail: statistics, entries table, goal editor, what-if slider
6. Charts: burn-up, daily bars, calendar heatmap
7. Overview: cards, combined chart, today panel
8. Export, import, auto-backup, persistent storage request
9. PWA polish: offline shell, install prompt, icons

---

## 10. Tests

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

---

## Decisions still open

Marked for Andrew — the build can proceed on the defaults given.

1. **Default target: 111,111 or 100,000?** Defaulting to 111,111, editable per practice and as a global setting.
2. **Which lineage preset is selected by default?** Defaulting to none — the user picks on first run.
3. **Combined refuge and prostrations, or separate practices?** Defaulting to a single combined practice in presets that pair them, since they are counted together.
4. **Timed practices in v1?** The schema carries `kind: 'timed'`. Building counted practices first and treating timed as a stretch item.
5. **Is a session concept needed?** Currently duration lives on the entry and there is no separate session entity. Simpler, and sufficient unless you want multiple counts attached to one sitting.
