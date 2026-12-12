# Accounts and sync on Supabase: plan

Written 2026-12-12. Nothing here is built yet.

**Goal.** People sign in, and their practice data syncs between their devices
through the Supabase project the OCR translation tool already uses
(`fqtacueqkymyiawfwdkg`). The app stays local-first: it works signed out and
offline, exactly as now.

**Approach.** Keep the sync engine in this repo and replace only what it talks
to. The Cloudflare Worker, D1 and the pairing token go; Supabase sign-in and two
Postgres functions take their place. The Worker looks never to have been
deployed (`wrangler.toml` still holds the placeholder database id), so the plan
assumes there is no server data to move.

## Decisions for Andrew

Each has a default the plan is written to. Settle 1–3 before Stage 1; the rest
can wait for the stage named.

| #   | Question                                                         | Default                                                                                                                                                |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Who can have an account?                                         | Invite only. Sign-up stays off; it is one switch for both apps. (The OCR code says it is off; confirm in the dashboard.)                               |
| 2   | How do people sign in?                                           | A code sent by email, no password. A link would open in Safari, not in the installed app, and sign in the wrong one.                                   |
| 3   | May OCR tool users sign in to the tracker with the same account? | Yes. Each person sees only their own data.                                                                                                             |
| 4   | Where is the app hosted? (Stage 6)                               | Vercel, where the OCR tool already is. Pick an address to keep: browser data and installed apps belong to the address.                                 |
| 5   | Which settings sync? (Stage 5)                                   | Day-start hour, default target, week start, time zone, rest-day allowance and the two estimate settings. Theme and backup settings stay on the device. |
| 6   | Sender name on sign-in emails (Stage 3)                          | Something neutral. Both apps share one sender, documented as `Tibetan OCR Translation`.                                                                |

## What sharing the project means

These are the risks the stages are built around.

1. **The OCR admin page must not be used to invite tracker users.** Its invite
   and create actions set `profiles.approved = true`, which opens the paid OCR
   and translation calls. Create tracker users in the Supabase dashboard
   instead. The existing signup trigger gives them an unapproved OCR profile,
   which is correct.
2. **Deleting someone in the OCR admin page would delete their practice
   history** if the tables cascade. They use `on delete restrict`, so the
   deletion fails until the tracker rows are removed on purpose.
3. **There is one migration history.** `supabase db push` expects every applied
   migration to be in the folder it runs from, so tracker migrations have to be
   applied from the OCR repo.
4. **There is one database for dev and production.** Applying the migration is a
   production change. It only adds things.
5. **The nightly backup covers only the `public` and `auth` schemas.** Tracker
   tables in their own schema would silently not be backed up until
   `scripts/db-backup.sh` is extended. The project is on the Free plan, which
   has no backups of its own.
6. **Email limits and templates are shared**, including the hourly cap on auth
   emails.

## Design

### Server: a new `ngondro` schema

```sql
create table ngondro.counters (
  user_id uuid primary key references auth.users(id) on delete restrict,
  seq     bigint not null default 0
);

create table ngondro.records (
  user_id    uuid not null references auth.users(id) on delete restrict,
  kind       text not null,          -- 'practices', 'entries', 'goals', 'preferences'
  id         text not null,
  data       jsonb not null,         -- the client's row, minus dirty and serverSeq
  updated_at timestamptz not null,
  deleted_at timestamptz,
  seq        bigint not null,
  primary key (user_id, kind, id)
);
create index records_pull on ngondro.records (user_id, seq);
```

**One table holding whole rows, not one table per type.** The server only orders
and stores changes; it never calculates with them. With `data` as JSON, a new
field or a new kind of row needs no migration in the other repo, and no column
list can silently drop a field.

**`user_id` is part of the key.** Restoring one person's backup into another
account reuses the same row ids; they must not collide.

**Two functions, both `security invoker`,** so row-level security still applies
if a function has a mistake:

- `push_changes(p_user_id uuid, p_changes jsonb)`
- `pull_changes(p_user_id uuid, p_since bigint)`

`p_user_id` must equal `auth.uid()` or the call fails. This stops a device that
switched accounts mid-sync from writing one person's rows into another's
account. The OCR tool had that bug (its ADR-008 amendment).

Responses keep the Worker's shape (`seq`, `applied`, `conflicts`, `clamped`),
plus `rejected` for rows that are malformed or over 32 KB. Rules:

- Push locks the user's counter row **before** reading any records. Two devices
  pushing together are then handled in turn, and no pull can skip a number that
  commits late.
- An incoming row identical to the stored one counts as `applied` and does not
  move the counter. This fixes bug 1 below.
- Otherwise the rules are those in `src/domain/merge.js`: a delete beats an
  edit, then the newer edit wins, and a tie keeps the stored row. Times more
  than five minutes ahead of the server are pulled back.
- More than 500 rows in one call is an error, not a success with an `error`
  field.
- Pull is `stable`, so the counter and the rows come from one snapshot.

**Access:** row-level security on both tables with
`user_id = (select auth.uid())`; `authenticated` gets schema usage, select,
insert and update, and execute on the two functions; no delete; `anon` and
`public` get nothing.

### Client

- **Transport** (new): `pushChanges(payload)` and `pullChanges(since)` over
  Supabase. `syncClient.js` takes a transport instead of a URL and a token.
- **Owner stamp:** `syncState.ownerUserId` records whose data is on this device.
  The engine itself refuses to sync when the signed-in user is not the owner, so
  no screen can get this wrong.

| On sign-in, this device has | The account has | What happens                                                                |
| --------------------------- | --------------- | --------------------------------------------------------------------------- |
| nothing                     | anything        | Stamp the owner and pull                                                    |
| data, no owner              | nothing         | Stamp the owner, mark every row unsent, push                                |
| data, no owner              | data            | Ask: **combine**, or **use the account's data** (saves a backup file first) |
| data, same owner            | anything        | Sync as normal                                                              |
| data, another owner         | anything        | Refuse. Offer to save a backup file, clear this device, then continue       |

- **Combining can duplicate practices.** Two devices that both started from a
  preset have different ids for the same practice. The dialog says so. The
  first-run screen offers "Sign in" before the presets, which avoids it for new
  devices.
- **Signing out keeps the data on the device** and stops syncing. "Also remove
  it from this device" is a separate choice that states how many changes are
  unsent. Use `signOut({ scope: 'local' })`; the default signs out every device.
- **Being offline is not being signed out.** Show the stored owner's email even
  when the session cannot be refreshed, and never clear data because of it.

### Bugs to fix on the way

Both were confirmed on 2026-12-12 by running the current client against the
current Worker.

1. **False "superseded" notice.** If the connection drops after the server saves
   a push, the retry is reported as a conflict. "Re-send everything" does the
   same for every row: 5 rows sent, 5 reported as replaced. No data is lost, but
   first sign-in uses this path, so every new user would see it.
2. **Large pushes never arrive.** With 5,001 unsent rows the server refuses the
   push, the cycle reports success, no error is recorded, and all 5,001 stay
   unsent on every later attempt.

## Structure

| File                                           | Lines now               | Change                                                        |
| ---------------------------------------------- | ----------------------- | ------------------------------------------------------------- |
| `supabase/ngondro/0001_init.sql`               | new                     | Tables, rules and functions; tested here                      |
| `src/infrastructure/sync/supabaseTransport.js` | new                     | The only code that calls the two functions                    |
| `src/infrastructure/auth/authClient.js`        | new                     | The only code that calls Supabase sign-in                     |
| `src/stores/auth-store.js`                     | new                     | Who is signed in, and the sign-in steps                       |
| `src/domain/ownership.js`                      | new                     | The sign-in table above, as a pure function                   |
| `src/components/settings/SyncSection.vue`      | new                     | Sync status, moved out of `SettingsPage.vue`                  |
| `src/components/account/SignInPanel.vue`       | new                     | Email, then code                                              |
| `src/components/account/FirstSyncDialog.vue`   | new                     | Combine, replace or cancel                                    |
| `src/infrastructure/sync/syncClient.js`        | 282                     | Transport, batches, owner check                               |
| `src/stores/sync-store.js`                     | 131                     | Drops the URL and token                                       |
| `src/pages/SettingsPage.vue`                   | 758, **over the limit** | Shrinks: the sync section leaves first, in its own commit     |
| `src/infrastructure/db/repositories.js`        | 360                     | Stage 5 adds a preferences repository; put it in its own file |
| `src/components/FirstRunPanel.vue`             | 137                     | A "Sign in" option                                            |

State lives in two places: the session in `auth-store`, and everything about
this device's sync in the existing `syncState` table.

**Testing.**

- The SQL runs in Vitest on PGlite (Postgres in WebAssembly, a new dev
  dependency) with stand-ins for `auth.users` and `auth.uid()`. This keeps the
  present rule that sync tests run the real server code, not a fake.
- One set of merge cases runs against both `merge.js` and the SQL, because the
  rules now exist in two languages.
- PGlite has a single connection, so the locking test runs in Stage 3 against a
  local Supabase.

## Stages

| Stage  | Work                                              | Model, effort      | Repo     |
| ------ | ------------------------------------------------- | ------------------ | -------- |
| 1      | Server SQL and its tests                          | Opus 5.5, high     | this one |
| 2      | Client engine: transport, batches, ownership      | Opus 5.5, high     | this one |
| Review | Fresh session reads stages 1–2                    | Opus 5.5, high     | this one |
| 3      | Backup, migration, go live on the shared database | Opus 5.5, high     | OCR tool |
| 4      | Sign-in and settings screens                      | Sonnet 5.5, medium | this one |
| 5      | Sync settings                                     | Sonnet 5.5, medium | this one |
| 6      | Host it, remove the Worker, try it on two devices | Sonnet 5.5, medium | this one |

**Order.** 1, 2, review, 3. Then 4 and 5 can run at once in separate worktrees;
they share no files if the lists below are kept. 6 comes last.

**Changing model.** Stages 1 and 2 are one Opus session. The review and Stage 3
are each a fresh session. Stages 4 and 5 are sessions started on Sonnet, and 6
can continue from either. Every session starts from this file.

### Stage 1: server SQL

**Files:** `supabase/ngondro/0001_init.sql`, `supabase/ngondro/testSupport.js`,
`supabase/ngondro/sync.test.js`, `src/domain/mergeCases.js`, `package.json`,
`vitest.config.js` (add the test folder).

**Copy:** `server/testSupport.js` for running real SQL in tests, and
`server/worker.test.js` for the cases to carry over.

**Watch for:**

- A malformed `updatedAt` must not fail the whole push. `merge.js` treats it as
  "now"; check it with `pg_input_is_valid` before casting.
- Clamped times must come back in the exact `toISOString()` format.
- Postgres lets everyone execute new functions by default. Revoke from `public`
  explicitly.

**Done when:** every case in `worker.test.js` except the token ones passes on the
SQL; the shared merge cases agree in both languages; user A cannot read or write
user B's rows; a mismatched `p_user_id` fails; an identical re-push is `applied`
with the counter unmoved; 501 rows is an error.

### Stage 2: client engine

**Files:** `supabaseTransport.js`, `authClient.js`, `auth-store.js`,
`ownership.js`, `syncClient.js`, `sync-store.js`, `src/boot/db.js`,
`DEFAULT_SYNC_STATE` in `repositories.js`, and their tests.

**Work:**

1. Put the transport behind `syncClient.js` and run the existing two-device
   tests against the Stage 1 SQL.
2. Push in batches of 500, applying each response before sending the next. Take
   the list of unsent rows once at the start, so a refused row cannot cause an
   endless loop.
3. Record refused rows in `lastSyncError`. A cycle that leaves rows behind must
   not report success.
4. Add the owner stamp and the sign-in table.
5. If the server's counter is lower than this device's, the server was restored
   from a backup: mark every row unsent and start again from zero.
6. Use `REPLICATED_TABLES` in the database transactions instead of naming the
   three tables, so Stage 5 does not have to edit them.

**Keep:** the check that an edit made during a push is not overwritten, and the
single transaction that merges a pull and saves its position.

**Done when:** all existing sync tests pass on the new transport; both bugs above
have a test that fails on the old code; every row of the sign-in table has a
test; user B signing in on user A's device sends nothing.

### Review

A fresh Opus session gets this file and the diff, not the authors' reasoning.
Ask it for ways one user could see or overwrite another's data, ways a change
could be lost or skipped, and differences between `merge.js` and the SQL. Fix
what it finds before Stage 3.

### Stage 3: the shared database (in `~/Development/ocr-translation-tool`)

Read that repo's `CLAUDE.md`, `supabase/CLAUDE.md` and
`docs/development-cycle.md` first.

1. **Backup first.** Extend `scripts/db-backup.sh` to write `schema-ngondro.sql`
   and `data-ngondro.sql` as extra files, with the same checks for empty output,
   and add them to the manifest and `RESTORE.md`. The existing files do not
   change.
2. Copy `0001_init.sql` into `supabase/migrations/` under a new timestamp. Add a
   check in the tracker repo that the two copies are identical.
3. Add `supabase/tests/ngondro_rls.sql`, modelled on `rls_sync_tables.sql`. The
   grant check in `db-push.sh` only reads `public`, so this test is what guards
   the new functions.
4. Add `ngondro` to `[api].schemas` in `config.toml`. Run everything on a local
   Supabase (Docker must be running), including two pushes at once.
5. Record the decision in that repo's log, including the rule about invites.
6. **Ask Andrew before this step:** `npm run db:backup`, then `npm run db:push`.
7. Run the backup again and confirm the two new files are there and not empty.

**Andrew, in the Supabase dashboard:**

- Data API settings: **add** `ngondro` to the exposed schemas, keeping the ones
  already there.
- Email template for magic links: show the code (`{{ .Token }}`) to tracker
  users. Try a condition on `{{ .RedirectTo }}` so OCR emails stay as they are;
  that needs the tracker's address in the allowed redirect list. Send a test
  from both apps.
- Create your own tracker account if you need one, and a second test account:
  Authentication → Users → Add user, confirmed automatically, with a long random
  password nobody keeps.

**Done when:** a script signed in as the test user can push and pull on the real
project, cannot see another user's rows, and the OCR tool still signs in and
syncs.

### Stage 4: screens

**Files:** `SettingsPage.vue`, `SyncSection.vue`, `SignInPanel.vue`,
`FirstSyncDialog.vue`, `FirstRunPanel.vue`, `MainLayout.vue`, and tests.

1. Move the sync section out of `SettingsPage.vue` with no other change. Commit.
2. Replace the address, token and QR code with the account and sign-in.
3. Build the first-sync dialog from the sign-in table.
4. Offer "Sign in" on the first-run screen, above the presets.

Sign in with `shouldCreateUser: false`. Show the same message whether or not the
address has an account, as the OCR tool's `Login.vue` does. Say plainly on the
panel that practice data is stored on the server and that its administrator can
technically read it.

**Copy:** the page tests in `src/test/pages.test.js`.

**Done when:** each path in the sign-in table can be completed on screen, signing
out offers both choices, and each new component has a test.

### Stage 5: settings sync

**Files:** `db.js`, a new `preferencesRepo.js`, `repositories.js` (one line),
`settings-store.js`, `exportImport.js`, and tests. No `.vue` files.

1. Add a `preferences` table in a new Dexie version, one row per setting with the
   setting's name as its id, and add it to `REPLICATED_TABLES`.
2. Move the settings in decision 5 into it during the upgrade. Only settings the
   person has changed have a row, so defaults never overwrite a real choice.
3. `settings-store.js` keeps its interface; callers do not change. Reload it
   after a pull that changed preferences.
4. Raise `EXPORT_SCHEMA_VERSION` and keep old backups importable.

**Rule for later:** any upgrade that adds a synced table must also reset
`lastSyncedSeq` to 0. An older version of the app pulls past rows it does not
recognise and would otherwise never fetch them again.

**Done when:** changing the day-start hour on one test device changes it on the
other, and a version 1 backup still imports.

### Stage 6: hosting and clean-up

1. Deploy the PWA build as static files. Unknown paths return `index.html`;
   `index.html` and `sw.js` must not be cached.
2. Remove `server/`, `wrangler.toml`, the Worker scripts and proxy, `wrangler`
   and `qrcode`. Keep `merge.js`: the client still uses it.
3. Rewrite the README's sync and server sections.
4. Bring over any data already entered at `localhost:9200`: export it there and
   import it at the new address. Browsers keep the two separate.

**Final check, with Andrew, on a computer and a phone:** sign in on both; add an
entry on each while offline; reconnect and see both entries on both; delete one
and see it go; sign out and in again; sign in as the test user and confirm none
of Andrew's data appears or is sent.

## Left out

- **Live updates.** Sync already runs at launch, on focus, on reconnect, after a
  change and every five minutes.
- **Encrypting data so the server cannot read it.** Possible later, because the
  server never looks inside `data` except at two dates.
- **Deleting your own account from the app.** For now Andrew removes the tracker
  rows, then the user.
- **A separate Supabase project.** The `ngondro` schema can be exported and moved
  on its own if sharing stops being comfortable.
