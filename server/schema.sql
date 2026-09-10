-- Reference copy of the full server schema.
--
-- The authoritative definition is the numbered migrations in ./migrations,
-- applied with `wrangler d1 migrations apply`. This file is here so the shape
-- can be read in one place without replaying them.
--
-- Columns are camelCase to match the client rows exactly. Rows travel over the
-- wire verbatim in both directions, so a snake_case translation layer would be
-- one more place for a field to be dropped silently.

CREATE TABLE IF NOT EXISTS practices (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  kind           TEXT NOT NULL DEFAULT 'counted',
  unit           TEXT NOT NULL DEFAULT 'repetitions',
  targetCount    INTEGER,
  targetMinutes  INTEGER,
  malaSize       INTEGER,
  openingBalance INTEGER NOT NULL DEFAULT 0,
  color          TEXT NOT NULL DEFAULT '#A3543D',
  sortOrder      INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'active',
  startedOn      TEXT,
  completedOn    TEXT,
  createdAt      TEXT NOT NULL,
  updatedAt      TEXT NOT NULL,
  deletedAt      TEXT,
  seq            INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS entries (
  id              TEXT PRIMARY KEY,
  practiceId      TEXT NOT NULL,
  count           INTEGER NOT NULL DEFAULT 0,
  practiceDate    TEXT NOT NULL,
  occurredAt      TEXT,
  durationMinutes INTEGER,
  inputMode       TEXT NOT NULL DEFAULT 'count',
  inputValue      REAL,
  meterReading    INTEGER,
  kind            TEXT NOT NULL DEFAULT 'accumulation',
  note            TEXT NOT NULL DEFAULT '',
  sessionLabel    TEXT,
  createdAt       TEXT NOT NULL,
  updatedAt       TEXT NOT NULL,
  deletedAt       TEXT,
  seq             INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS goals (
  id            TEXT PRIMARY KEY,
  practiceId    TEXT NOT NULL,
  targetDate    TEXT,
  targetCount   INTEGER,
  rationale     TEXT NOT NULL DEFAULT '',
  active        INTEGER NOT NULL DEFAULT 1,
  supersededAt  TEXT,
  createdAt     TEXT NOT NULL,
  updatedAt     TEXT NOT NULL,
  deletedAt     TEXT,
  seq           INTEGER NOT NULL DEFAULT 0
);

-- Every pull is "everything since this sequence", so each replicated table is
-- indexed on seq.
CREATE INDEX IF NOT EXISTS practices_seq ON practices (seq);
CREATE INDEX IF NOT EXISTS entries_seq ON entries (seq);
CREATE INDEX IF NOT EXISTS goals_seq ON goals (seq);
CREATE INDEX IF NOT EXISTS entries_practice ON entries (practiceId);
CREATE INDEX IF NOT EXISTS goals_practice ON goals (practiceId);

-- A single-row counter that issues sequence numbers. Incremented and read in
-- the same batch as the rows it stamps, so a partial push cannot leave a gap
-- that a client watermark would step over.
CREATE TABLE IF NOT EXISTS sync_counter (
  id    INTEGER PRIMARY KEY CHECK (id = 1),
  value INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO sync_counter (id, value) VALUES (1, 0);
