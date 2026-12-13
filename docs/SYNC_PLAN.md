# Sync between my own devices: plan

Written 2026-12-12. Stages 1 and 2 are built and reviewed; see "What building it
changed". Stage 3 is next. Nothing is deployed.

**Goal.** Andrew's practice data syncs between his own devices, with a copy on
a server. The app stays local-first: it works offline exactly as now.

**Approach.** Use what is already in this repo: the Cloudflare Worker and D1
database in `server/`, with one secret token and no accounts. It was built and
tested in September but never deployed. This plan fixes the faults a review
found in it, then deploys it.

**Why not accounts.** Only Andrew will use the app for the next year or so.
Accounts on Supabase would add sign-in, per-user access rules, a database shared
with the OCR tool and several new screens, all for one person. That plan is
parked in `docs/ACCOUNTS_AND_SYNC_PLAN.md`. Nothing here blocks it later: the
app on each device stays the same and only the server changes.

**Where the data lives.** The copy on each device is the one the app reads and
writes. The server holds a full copy of every row, passes changes between
devices, and settles disagreements. Sync is not backup: a mistaken delete syncs
like any other change, so the backup files still matter.

## Faults to fix first

All seven were confirmed on 2026-12-12 by running two simulated devices against
the current Worker. Each becomes a test that fails on the current code.

| Found                                                                                  | Result in the test                                | Fix                                         |
| -------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------- |
| A retry after a dropped connection, or "Re-send everything", is reported as a conflict | 5 rows sent, 5 reported as replaced; no data lost | Push rule 2 (Stage 1)                       |
| More than 5,000 unsent rows are refused while the cycle reports success                | 5,001 rows never sent, no error recorded          | Batches of 500 and honest errors (Stage 2)  |
| Two devices each log a clicker reading before seeing the other's                       | True total 70; both devices showed 120            | Counts recalculated, never synced (Stage 2) |
| An entry restored from a backup after its deletion had synced                          | Came back, then vanished at the next sync         | Push rule 3 and the restore rule (1 and 2)  |
| An edit from a device whose clock is a day slow                                        | 100 changed to 300 was thrown away                | Push rule 3 (Stage 1)                       |
| A goal set on two devices                                                              | Two active goals for one practice                 | Newest active goal wins when read (Stage 2) |
| An entry added on one device to a practice deleted on another                          | Stays stored but is never shown                   | Accepted; see "Known and accepted"          |

One more was found by reading the code and is not yet tested: the Worker reads
the counter, then writes it in a second step. Two devices pushing at the same
moment can be given the same number, and a third device can then miss one of
the two changes. Stage 1 fixes it.

## Design

### Push rules, in order

The server applies the first that fits. They live in `src/domain/merge.js`,
which the Worker already imports, so there is one definition and it is tested
without a server.

Each pushed row already carries `serverSeq`: the number this device last saw
for that row, or null if it has never sent it. The Worker reads it as `base`.

1. No stored row: accept.
2. Identical to the stored row in every synced column: report it as applied and
   change nothing.
3. `base` equals the stored row's number: no other device has changed the row
   since this one last saw it. Accept, without comparing clocks. This is also
   how a restore brings back a deleted row.
4. Otherwise two devices changed the row separately. A delete beats an edit;
   then the later `updatedAt` wins; a tie keeps the stored row. The losing
   device gets the stored row back and shows the "superseded" notice.

Times more than five minutes ahead of the server are pulled back before rule 4,
as now.

### Other server changes

- **The counter goes up inside the same transaction as the rows.** The batch
  adds one to the counter, writes each row with the counter's new value, and
  reads the value back last.
- **A row is written only if its stored version is still the one that was
  read.** If another push changed it in between, the row is not reported as
  applied; it stays unsent on the device and goes out again next cycle.
- **The response gives each accepted row's own number,** not one number for the
  whole push.
- **More than 500 rows in one push is an HTTP error.** The present limit of
  5,000 could never have worked on the free plan: see the limits below.
- **Pull is paged.** A new device fetches its history in pages of about 1,000
  rows. A page always ends on a whole number, never part-way through one push.

### On the device

- **Pull rule.** A row with unsent changes is left alone. Any other row takes
  the server's version. No clocks are compared.
- **Push in batches of 500,** applying each response before sending the next. A
  cycle that leaves rows behind reports the failure.
- **A row edited during its own push** keeps the edit and stays unsent, but
  still records its new number, so the next push meets rule 3.
- **Calculated values are never synced as changes.** Each device works them out
  from the rows it holds, so every device reaches the same answer.
  - _Counter readings._ An entry made from a clicker reading stores the
    reading; its count is the difference from the reading before. Counts are
    recalculated after every local change, pull and import, and a recalculated
    count alone never marks a row unsent.
  - _Active goal._ Where a practice has more than one goal marked active, the
    one created last is the active one and the rest read as superseded.
- **Restoring from a backup.** A backup row chosen over what the device holds
  keeps the device's number for that row and gets the current time, so rule 3
  accepts it. Rows new to the device drop the number saved in the backup.
- **A restored server is noticed.** If the server's counter is lower than this
  device's, every row is marked unsent, its number cleared, and the pull starts
  again from zero.

### Cloudflare's free plan

Read from Cloudflare's documentation on 2026-12-12.

| Limit                        | Free plan                                 | What it means here                                                 |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------ |
| Worker requests              | 100,000 a day                             | A device that stays open all day makes roughly 600                 |
| Processor time per request   | 10 ms, not counting waits on the database | The reason for batches of 500 and a paged pull; measure in Stage 3 |
| Database queries per request | 50; a batch counts as one                 | 500 rows needs about 8. 5,000 would have needed more than 50       |
| Values bound to one query    | 100                                       | Stored rows are already looked up 100 at a time                    |
| Rows written                 | 100,000 a day, index entries included     | An entry costs about 4, so about 25,000 entries a day              |
| Database size                | 500 MB                                    | Years of entries are a few megabytes                               |
| Going back in time           | Any minute in the last 7 days, no charge  | A real undo for the server copy                                    |

The pages do not say whether an idle Worker or database is ever paused or
removed, or whether serving the app's own files counts towards the request
limit.

## Structure

| File                                         | Lines now               | Change                                                                                       |
| -------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------- |
| `src/domain/merge.js`                        | 134                     | The four push rules; the simpler pull rule                                                   |
| `server/index.js`                            | 238                     | Counter, guarded writes, per-row numbers, 500 limit, paged pull                              |
| `server/testSupport.js`                      | 75                      | Report how many rows each statement changed, as D1 does                                      |
| `src/infrastructure/db/meterChain.js`        | new                     | Recalculates counter-reading counts for the repository, sync, import                         |
| `src/infrastructure/sync/syncClient.js`      | 282                     | Batches, per-row numbers, pull rule, pages, restored-server check                            |
| `src/infrastructure/sync/syncFaults.test.js` | new                     | The two-device tests for the faults above                                                    |
| `src/infrastructure/db/repositories.js`      | 360                     | Counter and goal reads                                                                       |
| `src/infrastructure/backup/exportImport.js`  | 281                     | The restore rule                                                                             |
| `src/components/FirstRunPanel.vue`           | 137                     | One line pointing a second device to pairing before it adds practices                        |
| `src/pages/SettingsPage.vue`                 | 758, **over the limit** | Not touched. If a stage finds it must be, move the sync section out first, in its own commit |

`syncClient.test.js` is 555 lines, which is why the new tests get their own
file. No new stored state: everything about this device's sync stays in the
`syncState` table.

**Testing.** The sync tests already run the real Worker against a real SQLite
engine, with two simulated devices. The new tests use the same harness. The
push rules are also tested alone as plain functions in `merge.test.js`.

## Stages

| Stage  | Work                                  | Model, effort      |
| ------ | ------------------------------------- | ------------------ |
| 1      | Server rules and the Worker           | Opus 5.5, high     |
| 2      | The device: engine, calculated values | Opus 5.5, high     |
| Review | A fresh session reads stages 1 and 2  | Opus 5.5, high     |
| 3      | Deploy, pair two devices, check       | Sonnet 5.5, medium |
| 4      | Sync settings (optional)              | Sonnet 5.5, medium |

**Order.** One after another; stages 1 and 2 both change `merge.js`.

**Changing model.** Stages 1 and 2 are one Opus session started from this file.
The review is a fresh session. Stages 3 and 4 are sessions started on Sonnet.

### Stage 1: server rules and the Worker

**Files:** `src/domain/merge.js`, `src/domain/merge.test.js`, `server/index.js`,
`server/worker.test.js`, `server/testSupport.js`.

**Copy:** the style of `merge.test.js` for the rules and of `worker.test.js`
for the Worker.

**Watch for:**

- "Identical" compares the columns listed in `server/tables.js`, after the same
  tidying the Worker applies before storing. A stored `1` and an incoming
  `true` are the same value.
- D1 does not undo a batch because an `UPDATE` matched no rows. The guarded
  write has to be checked from the row counts the batch returns.
- A page of a pull must not split one push across two pages.

**Done when:** the existing Worker tests pass, changed where the four rules
differ, and these hold:

- an identical re-push is applied and the counter does not move;
- an edit with a matching `base` is accepted although its time is a day old;
- a live row with a matching `base` replaces a stored deleted row;
- with a `base` that does not match, a delete beats a later edit;
- 501 rows is an HTTP error;
- two pushes prepared from the same reading of the counter end with different
  numbers, and a row changed between a push's read and its write is not
  reported as applied;
- a pull of 2,500 rows arrives in pages and loses none.

### Stage 2: the device

**Files:** `syncClient.js`, `merge.js` (the pull rule), `meterChain.js` (new),
`repositories.js` (entries and goals), `exportImport.js`, `FirstRunPanel.vue`,
`syncFaults.test.js` (new), and the existing tests.

1. Send, store and use per-row numbers; apply the pull rule; push in batches;
   follow pull pages; report rows left behind in `lastSyncError`.
2. Add the restored-server check.
3. Move the counter-reading recalculation into `meterChain.js`. It writes the
   corrected count without changing `updatedAt` or marking the row unsent. Call
   it for each practice touched by a local change, a pull, a conflict that took
   the server's row, and an import.
4. Make the goal reads return one active goal per practice: the newest.
5. Apply the restore rule in `applyImport`.
6. On the first-run screen, add one line above the presets: a device joining an
   existing record should pair in Settings first. Two devices that each start
   from a preset end up with every practice twice.

**Keep:** the check that an edit made during a push is not overwritten, and the
single transaction that merges a pull and saves its position.

**Done when:** `npm test` and `npm run lint` pass, and each of these has a
two-device test that fails on the old code:

- a retry after a lost response, and "Re-send everything", show no notice;
- 5,001 unsent rows all arrive;
- two clicker readings logged apart total 70 on both devices;
- a restored entry survives the next sync and reaches the second device;
- an edit from a device with a slow clock is kept;
- a goal set on two devices leaves one active goal, the same on both.

### Review

A fresh session gets this file and the diff, not the authors' reasoning. Ask it
for ways a change could be lost, skipped or brought back wrongly, and for
anything the free-plan limits would break. Fix what it finds before Stage 3.

### Stage 3: deploy and check

The steps are in `README.md` under "Setting up the server". Update that section
and the test count as part of this stage.

**Andrew does these himself:** `npx wrangler login`; generating the token and
entering it with `npx wrangler secret put SYNC_TOKEN`; pasting the token into
Settings on each device.

**Ask Andrew before each of these:** creating the database, applying the
migration to it, and deploying.

**Then, on the deployed address:**

1. Measure a 500-row push and a full pull. If either is refused for processor
   time, lower the batch and page sizes.
2. Bring over the data entered at `localhost:9200`: export it there and import
   it at the new address. Browsers keep the two separate.
3. Pair a second device and run the check below.
4. Try "going back in time" once on the server copy, so the first use is not
   during a real problem.

**Choose the address once.** The data on each device and the installed app
belong to the address they were opened at.

**Final check, with Andrew, on a computer and a phone:** add an entry on each
while offline; reconnect and see both on both; log a clicker reading on each and
see the same total; delete an entry and see it go; restore it from a backup file
and see it return on both.

### Stage 4: sync settings (optional)

Devices that disagree about the day-start hour file a 2 a.m. entry under
different days, so this is worth doing if settings ever differ between devices.

**Files:** a new `server/migrations/0002_preferences.sql`, `server/tables.js`,
`db.js`, a new `preferencesRepo.js`, `repositories.js` (one line),
`settings-store.js`, `exportImport.js`, and tests.

1. Add a `preferences` table on the server and in a new Dexie version, one row
   per setting, and add it to `REPLICATED_TABLES`. Use that list in the database
   transactions instead of naming the tables.
2. Sync the day-start hour, default target, week start, time zone, rest-day
   allowance and the two estimate settings. Theme and backup settings stay on
   the device. Only settings Andrew has changed get a row.
3. Reset `lastSyncedSeq` to 0 in the same upgrade. An older version of the app
   pulls past rows it does not recognise and would never fetch them again.
4. Raise `EXPORT_SCHEMA_VERSION` and keep old backups importable.

**Done when:** changing the day-start hour on one test device changes it on the
other, and a version 1 backup still imports.

## What building it changed

Stages 1 and 2 followed the design above, with these differences.

- **"Identical" leaves out the count of a clicker entry.** Each device works
  that out for itself, so the server's copy can be out of date on every device.
  Comparing it made "Re-send everything" report conflicts again.
- **"Re-send everything" keeps the number on rows still unsent.** Clearing it
  undid a restore: the row then looked like a rival to its own deletion, and
  the deletion won. Settings tells people to press it after restoring. A
  restored server still clears every number.
- **The restored-server check is one extra request a cycle,** to `/api/health`
  before the push. An open device makes roughly 900 requests a day, not 600.
- **The restored-server check can miss.** If another device pushes the counter
  past this device's number first, it is no longer lower. "Re-send everything"
  on each device repairs it, so that step stays in the README.
- **"Re-send everything" syncs first,** and queues nothing if the server cannot
  be reached. Found in review: on a device that was behind, it deleted an entry
  again that another device had restored, and undid an edit from a slow clock.
- **A backup row takes the current time only where it was chosen** over a row
  ahead of it. Found in review: stamping rows that were merely newer than the
  copy here let an old backup beat a later edit not yet pulled. The number is
  what rule 3 needs; the time is not.
- **The server passes over a row it cannot store:** an entry or goal with no
  practice, or an entry with no date. Found in review: one such row, which only
  a damaged backup could hold, stopped the device from sending or receiving
  anything. The row now stays on the device, which reports "1 change was not
  accepted" at every sync for as long as it is there.
- **Deleting the goal supersedes any others still stored as active.** Found in
  review: after two devices had each set a goal, deleting the newer brought the
  older back.

## Known and accepted

- **An entry added to a practice that another device deleted** stays stored and
  is never shown. It appears in a JSON export.
- **When two devices change the same row separately, one change is dropped.**
  The device that lost says so in Settings.
- **Anyone holding the token can read and change everything.** It is the only
  credential.

## Left out

- **Accounts.** See `docs/ACCOUNTS_AND_SYNC_PLAN.md`.
- **Live updates.** Sync already runs at launch, on focus, on reconnect, after a
  change and every five minutes.
- **A scheduled export of the server copy.** Seven days of going back in time
  and the device's own backup files cover it for one person.
