# Path of Liberation homework, tracked by hours: plan

Written 2026-12-12. **Finished the same day.** All three stages are built, merged
and reviewed, and the review's findings are fixed; see "What the review changed".

**Goal.** Log practice time against an hours target, and set up the homework
for any level of Tergar's Path of Liberation in one step.

**Approach.** Two pieces. First, practices can be measured in time as well as in
repetitions. Second, a dialog adds one level's homework as ordinary practices.
No database, server or backup format changes.

## The homework

From <https://www.tergarasia.org/path/Path-of-Liberation>, read 2026-12-12.

| Level | Nectar of the Path track         | Ngöndro track                                                                                                                                                                | Retreat days |
| ----- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 1     | 100 hours of Level 1 practice    | 27,777 prostrations; 50 hours on the four thoughts; 50 hours on bodhichitta; 25 hours on "Stillness, Movement and Awareness"; 25 hours on "All Phenomena Appear in the Mind" | 4            |
| 2     | 100 hours of Level 2 practice    | 111,111 hundred-syllable mantras; 27,777 prostrations; 50 hours on "Mind is Emptiness"                                                                                       | 4            |
| 3     | 100 hours of Level 3 practice    | 111,111 mandala offerings; 27,777 prostrations; 50 hours on "Emptiness is Spontaneous Presence"                                                                              | 7            |
| 4     | 100 hours of Level 4 practice    | 111,111 seven-line guru yoga supplications; 27,780 prostrations; 50 hours on "Spontaneous Presence is Self-liberated"                                                        | 7            |
| 5     | 100 hours of White Tara practice | 500 hours of White Tara practice, **or** 75 hours of it and 1,000,000 mantras                                                                                                | 7            |

A retreat day is at least 6 hours of that track's practice. Retreat practice is
part of the amounts above, not added to them.

**One disagreement between sources.** Tergar Hong Kong's page gives Level 5 of
the ngöndro track as 75 hours plus either 400 hours or 1,000,000 mantras. The
plan follows the page above. Every amount stays editable after it is added.

## Decisions for Andrew

Retreat days are settled: a counter of their own. The second keeps its default.

1. **Retreat days: a counter of their own (chosen 2026-12-12).** Adding a level also adds
   a small practice, "Level 1: Retreat days", with a target of 4. On a retreat
   day you log your sessions as usual and add 1 to it. You judge whether the day
   reached 6 hours.
   _Alternative:_ mark sessions as retreat and have the app count the days that
   reach 6 hours. That saves a tap a day. It needs each practice to record which
   level it belongs to, which is a new column on the device and the server, while
   the sync plan is changing both.
2. **Each level has its own prostrations (default).** This follows the homework
   table. If you already track prostrations as one 111,111 practice, untick them
   in the dialog and carry on with that one.

## Design

### Time is stored as whole minutes in the existing amount

For a practice with `kind: 'timed'`:

- `entry.count`, `openingBalance`, `targetCount` and a goal's `targetCount` are
  whole minutes. `unit` is `'minutes'`, so a CSV row or an older copy of the app
  still states the figure correctly.
- `inputMode` is always `'count'`. Counter readings are not offered.
- `durationMinutes` stays empty, since the amount already is the duration.

`projections.js` therefore needs no change, and the server's columns already
hold all of it. `PROMPT.md` reserved a separate `targetMinutes` for this. It
stays unused: goals only have `targetCount`, so a second target field would make
every reader choose between two.

**How a practice is measured is fixed when it is added.** 108 prostrations must
not become 108 minutes. It was first blocked only once there were entries, but a
backup or a second device can hold entries this one has never seen. A practice
added with the wrong measure is deleted and added again. `practices.update`
refuses the change, so no screen has to remember to.

### One module decides how an amount looks

`src/domain/amounts.js` takes a number and its practice. No component tests
`kind` to format a figure.

| Function                            | Counted                                         | Timed                        |
| ----------------------------------- | ----------------------------------------------- | ---------------------------- |
| `formatAmount(value, practice)`     | `4,320`                                         | `62h 30m`, `45m`, `100h`     |
| `formatAmountRate(value, practice)` | `108`                                           | `43m`                        |
| `amountUnit(practice)`              | `prostrations`                                  | empty; the figure carries it |
| `quickAddOptions(practice)`         | +10, +100, +500; only +1 if the target is ≤ 100 | +15m, +30m, +1h              |

Charts convert separately, in `src/components/charts/chartScale.js`: time is
plotted in hours, because a round number of minutes is not a round time.

The `+1` rule is for retreat days, where a stray `+100` would be absurd.

### Entering time

`DurationInput.vue` is two number fields, hours and minutes, giving whole
minutes. It is used for logging, editing, targets and opening balances. Both
fields bring up the number keypad on a phone. 90 in the minutes field is
accepted and means 1h 30m.

### The overview must not add minutes to repetitions

Today the heatmap sums every practice, and all practices share one chart axis.
On that axis 100 hours (6,000 minutes) would lie flat beneath 111,111. One
**Counts / Time** switch sets both panels, shown only when both kinds exist.

Time on the heatmap is timed practice plus any minutes recorded against counted
sessions.

### Adding a level

**On the home screen (built).** With no practices yet, the home screen offers a
card for each track beside the lineage presets. Choose a level and "Use this"
adds its homework. Ngöndro Level 5 appears twice, once for each of its two
options. Each level has the shape of a preset (`pathOfLiberation.js`), and
`findPreset` knows about them, so adding one needs no new store code.

**Once there are practices (built).** The home screen then shows the overview,
so the cards are out of reach. `LevelDialog.vue`, opened from the Practices
page, covers the next level and anyone who already has practices:

1. Choose a track and a level.
2. Each requirement has a tick box and an "Already done" amount, which becomes
   the opening balance. It counts towards progress and not towards the pace.
3. Add. They become ordinary, editable practices named with their level, for
   example "Level 1: Bodhichitta".

Only the chosen level is added. Planned practices appear on the overview, so
adding all five would fill it. The standing note that your own teacher's
instructions come first is shown in both places.

## Structure

No new stored state. The overview switch is local to its panel.

| File                                           | Lines now               | Change                                                                   | Stage |
| ---------------------------------------------- | ----------------------- | ------------------------------------------------------------------------ | ----- |
| `src/domain/amounts.js` and test               | new                     | The table above                                                          | 1     |
| `src/domain/dayTotals.js` and test             | new                     | Day totals across practices, counts and minutes kept apart               | 1     |
| `src/components/DurationInput.vue` and test    | new                     | Hours and minutes in, whole minutes out                                  | 1     |
| `src/components/OverviewCharts.vue` and test   | new                     | The two overview panels and their switch, moved out of the page          | 1     |
| `src/domain/counting.js`                       | 151                     | Loses `quickAddOptions`, which moves to `amounts.js`                     | 1     |
| `src/stores/practice-store.js`                 | 291                     | `combinedDailyTotals` calls `dayTotals.js`                               | 1     |
| `src/components/QuickAdd.vue`                  | 378                     | Time input and shortcuts; hides the counter and "Minutes" when timed     | 1     |
| `src/components/EntryDialog.vue`               | 240                     | The same                                                                 | 1     |
| `src/components/PracticeForm.vue`              | 246                     | "Measured by: count or time"; time inputs for target and opening balance | 1     |
| `src/components/PracticeCard.vue`              | 126                     | Uses `amounts.js`                                                        | 1     |
| `src/pages/OverviewPage.vue`                   | 153                     | Shrinks                                                                  | 1     |
| `src/components/charts/` (4 charts, 2 helpers) | 116–155 (charts)        | Use `chartScale`; heatmap legend takes a formatter                       | 1     |
| `TodayPanel`, `StatsPanel`, `EntriesTable`     | 175, 168, 292           | Use `amounts.js`; the table's inline edit uses `DurationInput`           | 2     |
| `src/components/GoalEditor.vue`                | 369                     | Use `amounts.js` and `DurationInput`                                     | 2     |
| `src/pages/PracticeDetailPage.vue`             | 252                     | Use `amounts.js`                                                         | 2     |
| `src/infrastructure/backup/exportImport.js`    | 281                     | Daily-totals CSV: separate totals for counts and minutes                 | 2     |
| `src/domain/pathOfLiberation.js` and test      | new                     | The homework table as data, each level in the shape of a preset          | built |
| `src/components/LevelDialog.vue` and test      | new                     | The dialog                                                               | 3     |
| `src/pages/PracticesPage.vue`                  | 206                     | The button; `amounts.js` in its table                                    | 3     |
| `src/components/FirstRunPanel.vue`             | 137, now 100            | A card for each track; the card itself moved to `PresetCard.vue`         | built |
| `PresetCard.vue`, `PathTrackCard.vue`          | new                     | One starting set; the same with a level to choose                        | built |
| `src/pages/SettingsPage.vue`                   | 758, **over the limit** | Not touched                                                              |       |

Every other file stays under 500 lines. `QuickAdd.vue` is the one to watch. If it
passes 420, move its "More options" block into its own component.

**Testing.** The pure modules get plain unit tests. New components are mounted
on their own. `src/test/pages.test.js` (279 lines) gets a timed practice for
each page, in a new `src/test/timedPages.test.js` using the same harness.

## Stages

| Stage  | Work                                      | Model, effort      |
| ------ | ----------------------------------------- | ------------------ |
| 1      | Timed practices: storing, logging, charts | Opus 5.5, high     |
| 2      | The remaining screens and the CSV         | Sonnet 5.5, medium |
| 3      | Path of Liberation levels                 | Sonnet 5.5, medium |
| Review | A fresh session reads the whole diff      | Opus 5.5, medium   |

**Order.** Stage 1 first: it settles the pattern. Stages 2 and 3 share no source
files, so they can then run at once, each in its own worktree. Only stage 2 adds
to `timedPages.test.js`; stage 3 keeps to its own test files.

**Changing model.** Each stage is a session started on the model named, from
this file.

**Alongside the sync plan.** `docs/SYNC_PLAN.md` Stage 2 also edits
`exportImport.js`, in a different part. Do not run it at the same time as stage
2 here in one checkout. Otherwise the two plans can
go in either order.

### Stage 1: timed practices

**Copy:** `formatting.js` and its test for the pure modules; `GoalEditor.vue`
for how a component reads a projection.

**Watch for:**

- Minutes are whole numbers everywhere they are stored. Hours exist only in what
  is shown and typed.
- When Quick Add switches to a timed practice, a chosen "Counter" mode and a
  half-typed count must be cleared.
- `PracticeForm` does not save `kind` today. Nor does it clear `unit` when the
  measure changes.
- "Default target" in Settings is a count (111,111). It must not prefill a timed
  practice's target.
- `heatmapPieces` writes its own labels, so a timed legend would read in bare
  minutes without the formatter.

**Also:** "returns history newest first" in `repositories.test.js` fails now and
then, because it creates two goals in the same millisecond. Give them fixed,
different times.

**Done when:** `npm test` and `npm run lint` pass, and tests show:

- 45 minutes logged on a 100-hour practice shows `45m` of `100h`, and is stored
  as 45 with an empty `durationMinutes`;
- an opening balance of 40h counts towards progress and not towards the pace;
- a practice with entries cannot change its measure;
- with one timed and one counted practice, no total adds the two, and the switch
  appears; with one kind it does not;
- a timed practice survives an export and import, and a sync between two
  simulated devices, unchanged.

Then check it in the browser at phone and desktop widths: log, edit, undo.

### Stage 2: the remaining screens and the CSV

**Copy:** how `PracticeCard.vue` uses `amounts.js` after stage 1, and how
`EntryDialog.vue` uses `DurationInput`.

Replace each `formatCount` or `formatRate` that shows an amount. Leave those that
show days, entries or streaks. In `EntriesTable`, hide the "Minutes" column for a
timed practice and label its entries "time".

**Done when:** tests and lint pass; `timedPages.test.js` mounts the detail page
and the overview with a timed practice and finds no bare minute figure such as
`6,000`; a counted practice's pages read exactly as before; the daily-totals CSV
never sums minutes with counts.

### Stage 3: adding a level to existing practices

The homework data and the home-screen cards are built. What is left is
`LevelDialog.vue` and its button on the Practices page.

**Copy:** `PathTrackCard.vue` for choosing a level; `PracticeForm.vue` for the
dialog; `seed.js` for continuing the sort order and colours of the practices
already there.

Take the drafts from `practicesFromPreset`, drop the unticked ones, set the
opening balances and save each with the store's `createPractice`. "Already done"
uses `DurationInput` for a timed requirement.

**Done when:** tests and lint pass; the dialog lists every level of both tracks;
an unticked requirement is not created; an "Already done" of 12h 30m becomes an
opening balance of 750; new practices sort after the existing ones and take
unused colours. `PracticesPage` shows no bare minute figure for a timed practice.

### Review

A fresh session gets this file and the diff, not the authors' reasoning. Ask it
for any place hours and minutes are confused, any total that mixes kinds, any
counted practice whose display changed, and any figure that differs from the
homework table.

## What the review changed

- The goal editor kept the last practice's target when you moved to another, so
  27,777 prostrations could be saved as 462h 57m. It now starts afresh for each.
- The measure is fixed at creation, as above. Restoring an old backup could
  otherwise turn 10 hours into 600 prostrations.
- Emptying an amount in the entries table no longer saves it as nothing done,
  and Enter saves a time there.
- The overview opens on time for a level measured in hours. A small counter such
  as retreat days is left out of that choice.
- A pace that rounds to nothing reads `<1`, not `0`.
- Switching a new practice between count and time gives back what was typed.
- The overview's legend stays on one line.
- Entries whose practice was deleted elsewhere are left off the overview.
- The review broke the code 18 ways and the tests missed 15. Those areas now have
  tests, each proved by breaking the code it covers.

## Left out

- **A session timer.** You type the time afterwards. A start and stop button
  would be a natural next addition, as its own component feeding Quick Add.
- **A level progress summary.** Each requirement shows its own progress.
  Completing a level is marking its practices completed.
- **Joy of Living homework.** The same timed practices would hold it, added by
  hand.
