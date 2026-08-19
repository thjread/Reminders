-- A repeat is a schedule, not a todo: it lives on its own and materialises
-- ordinary todos as each occurrence falls due. Nothing is created ahead of
-- time, so repeats never crowd the upcoming list.
CREATE TABLE repeats (
  id UUID PRIMARY KEY,
  userid UUID NOT NULL REFERENCES users(userid) ON DELETE CASCADE,
  title VARCHAR NOT NULL,
  -- "every 2 weeks" = every_n 2, every_unit 'week'
  every_n INTEGER NOT NULL,
  every_unit VARCHAR(8) NOT NULL,
  -- comma separated, 0 = Sunday; only meaningful for every_unit 'week'
  weekdays VARCHAR(16),
  -- minutes since midnight, read in the schedule's own timezone so that
  -- "5pm on Fridays" stays 5pm across daylight saving changes
  time_of_day INTEGER NOT NULL,
  timezone VARCHAR(64) NOT NULL,
  start_date DATE NOT NULL,
  -- occurrences have been materialised up to here (UTC); advanced by the
  -- generation loop in the same transaction that inserts them
  last_generated TIMESTAMP NOT NULL,
  create_time TIMESTAMP NOT NULL
);

CREATE INDEX repeats_userid_idx ON repeats (userid);

-- which schedule a todo came from, so the list can mark it and describe it.
-- Deleting a schedule leaves the todos it already produced alone: they are
-- real outstanding tasks, they just stop being part of a series.
ALTER TABLE todos
  ADD COLUMN repeat_id UUID REFERENCES repeats(id) ON DELETE SET NULL;
