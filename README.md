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
npm run build:android            # -> dist/capacitor, see "Android"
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
    amounts.js         how an amount reads: a count, or hours and minutes
    counting.js        entry values, meter delta chain
    dayTotals.js       day totals across practices, counts and minutes apart
    pathOfLiberation.js  Tergar's homework, level by level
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

src-capacitor/       the Android app: the same build inside a Capacitor shell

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

**Counts are raw repetitions, in the practice's own unit.** There is no mala
arithmetic anywhere — no conversion, no dual display, no mala-sized quick-add.
A practitioner counting on a mala does that arithmetic themselves and types the
number they arrived at.

## Sync

Hand-rolled, because one writer means the hard part of sync is absent. The
server is authoritative for **ordering only**: it assigns a monotonic sequence
to every accepted write and never arbitrates content beyond `resolvePush`,
which it imports from the client's own domain layer.

The watermark is a server-assigned sequence, never a timestamp. A timestamp
watermark keyed to client clocks means a device with a skewed clock either wins
every conflict forever or loses every one, and the failure is invisible until
the data is already wrong.

A pushed row carries the number this device last saw for it. The server takes
the first rule that fits: a row it has never seen is accepted; one identical to
what it holds changes nothing; one based on the version it holds is accepted
without comparing clocks; and only a row changed separately on two devices is
arbitrated, where a delete beats an edit and then the newer `updatedAt` wins.

A pull replaces any row that has nothing unsent and leaves the rest alone. It is
idempotent and the watermark advances only after the merge commits, so an
interrupted sync resumes rather than skips.

Two values are worked out on each device and never synced as changes: the count
of a clicker entry, which depends on the reading before it, and which goal is
active where two devices each set one.

## Setting up the server

The server is optional. The application is fully usable without it — it only
exists to move changes between devices and to hold a durable copy. Skip this
entirely if you only ever use one device, and come back to it when that stops
being true.

What gets deployed is one Cloudflare Worker with a D1 database attached. The
same Worker serves both the built application and the sync API, which is why
there is no CORS to configure and nothing to keep in step between two
deployments.

### Before you start

A Cloudflare account (the free tier is enough — one practitioner's data is
nowhere near the D1 storage limit or the Workers request limit), and:

```bash
npx wrangler login
```

That opens a browser once and stores the credential. Everything below assumes
you are in the project directory.

### 1. Create the database

```bash
npx wrangler d1 create ngondro
```

It prints a `database_id`. Open `wrangler.toml` and paste it over
`REPLACE_WITH_D1_DATABASE_ID`. Every remote command fails with a confusing
error until you do this, so do it now rather than later.

### 2. Create the tables

```bash
npm run db:migrate
```

This applies `server/migrations/*.sql` to the remote database and records what
it applied, so it is safe to re-run — it skips migrations already in place.

There is a separate local database for development, and it needs its own run:

```bash
npm run db:migrate:local
```

The local one lives in `.wrangler/state/` and is gitignored. The two never talk
to each other.

### 3. Set the pairing token

This one token is the entire auth model. There are no accounts and no login
screen — anyone holding it can read and write your practice record, so treat it
like a password.

```bash
openssl rand -base64 32          # generate one; copy the output
npx wrangler secret put SYNC_TOKEN
```

Paste it when prompted. It must be a **secret**, not a `var` in
`wrangler.toml` — a `var` would be committed to the repository in plain text.

### 4. Build and deploy

```bash
npm run build:pwa
npm run server:deploy
```

The build must come first: `wrangler.toml` points the assets binding at
`dist/pwa`, and deploying (or running `wrangler dev`) fails outright if that
directory does not exist yet.

Wrangler prints the deployed URL, something like
`https://ngondro.<your-subdomain>.workers.dev`. That is now both the
application and the API.

### 5. Check it works

```bash
curl https://ngondro.<your-subdomain>.workers.dev/api/health \
  -H "Authorization: Bearer <your token>"
```

Expect `{"ok":true,"seq":0}`. `seq` is the sequence counter and stays 0 until
the first write lands.

Without the header, or with the wrong token, you should get `401`. If you get
`503` instead, `SYNC_TOKEN` was never set and the server is failing closed
rather than open — go back to step 3.

### 6. Pair your devices

Open the deployed URL, go to **Settings → Sync**, and:

- **Leave "Server address" empty.** The app is being served by the same Worker
  that answers `/api`, so relative paths are correct. Only fill this in if you
  are running the client somewhere else — a local `npm run dev`, say — in which
  case put the full `https://…workers.dev` URL in.
- Paste the token into "Pairing token" and switch sync on.

On a second device, open the same URL and either paste the token again or use
**Show code** on the first device and scan the QR. Settings will show "Last
synced" and a count of unsent changes.

### Running it locally

Two processes, because the app and the Worker are served separately in
development:

```bash
echo 'SYNC_TOKEN=local-dev-token' > .dev.vars   # gitignored
npm run build:pwa                               # once, so wrangler will start
npm run server:dev                              # Worker + local D1 on :8787
npm run dev                                     # app on :9200
```

The Quasar dev server proxies `/api` to `127.0.0.1:8787`, so leave "Server
address" empty here too.

### Snapshotting the server

Sync is not backup, and that applies to the server copy as much as the client
one. `wrangler d1 export` produces a plain SQL dump:

```bash
npm run db:export -- ngondro-$(date +%F).sql
```

Keep the output somewhere the Worker cannot reach. Nothing schedules this yet —
it is a manual step until you decide where the dumps should live.

If you ever restore the server from one of these, use **Settings → Sync →
Re-send everything to the server** on each device. A restored server has no
record of what it already received, while the clients still believe everything
was sent. A device notices by itself when the server's counter is lower than its
own, but not if another device has pushed the counter past it first, so do this
on every device rather than relying on that.

### If something goes wrong

| Symptom                                                         | Cause                                                                                                      |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `wrangler dev` exits saying the assets directory does not exist | `npm run build:pwa` has not been run                                                                       |
| Every remote command errors oddly                               | `database_id` is still the placeholder in `wrangler.toml`                                                  |
| `/api/health` returns `503`                                     | `SYNC_TOKEN` secret was never set                                                                          |
| `/api/health` returns `401`                                     | Wrong token, or the `Authorization: Bearer` header is missing                                              |
| Settings says "Not paired with a server"                        | No token entered on this device                                                                            |
| Sync is on but nothing moves                                    | Check the "Last synced" line in Settings — failures are recorded quietly there by design, never as a popup |
| `no such table` from the API                                    | Migrations were applied locally but not remotely, or the reverse                                           |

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

Rows restored from a snapshot are sent at the next sync. One chosen over what
this device holds keeps the device's number for it, which is how a restore
undoes a deletion that had already synced.

Snapshot the server separately: `npm run db:export -- backup.sql`, kept
somewhere the Worker cannot reach.

## Android

`src-capacitor/` wraps the same application in Capacitor 8 as
`com.andrewhughes.ngondro`. Capacitor 9 needs Node 24. The build needs Android
Studio's SDK and Java:

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
npm install --prefix src-capacitor       # once
npm run build:android
adb install -r --user 0 dist/capacitor/android/apk/debug/app-debug.apk
```

`-r` replaces the app and keeps its data. `--user 0` keeps it out of Samsung's
Secure Folder, which is a second user on the phone.

- **The app has its own database.** It shares nothing with the browser. Move a
  record across with Export JSON and Import JSON, or with sync.
- **Uninstalling deletes that database.** So does moving to a build signed with
  a different key, because Android makes you uninstall first. This is a debug
  build, signed with this Mac's debug key. Export before either.
- **Sync needs the full server address** in Settings. The app is not served by
  the Worker, so leaving the address empty reaches nothing.
- **Exports go to the share sheet**, because an Android web view has no
  downloads. A backup is recorded only once an app has been chosen to receive
  it. Whether that app then kept the file cannot be known.
- The `@capacitor/*` packages are installed only in `src-capacitor`, so nothing
  outside `src/boot/capacitor.js` may import them.

## Tests

219, mostly of the domain layer. `TZ=UTC` is pinned. Domain, repository and
sync tests run in Node; page tests opt into happy-dom with a docblock.

The sync tests run the **real Worker against a real SQLite engine** via
`node:sqlite`, rather than a hand-written fake, so the migrations and SQL are
genuinely exercised. Two simulated devices writing offline are made to converge.

## Icons

Generated, not committed as opaque binaries: `node scripts/generate-icons.mjs`.
